// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import Database from 'better-sqlite3'
import { randomBytes } from 'crypto'
import { mkdtempSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { beforeEach, describe, expect, it } from 'vitest'
import { openStore, SCHEMA_VERSION, type Store } from '../../main/store'
import { UNDO_AFTER_V41 } from '../../main/store/__tests__/undo'
import { Signer } from '../../main/signer'
import { ASK, MODES, setAutonomy, whyNotSelfAnswer, type Autonomy } from '../autonomy'
import { answer, answerFromBoard, deleteSession, pendingMessages, popMessages, postDecision, setRemoved, touchSession } from '../board'
import { onlyTheUserAnswers, recordedByClaude } from '../proof'
import { settle } from '../stale'
import {
  addFinding, answerFinding, applyRuling, closeFinding, ESCALATION_ITEM, ESCALATION_OPTIONS, findingLines, findingsFactOf, findingsOf, findingsReportLines,
  MAX_ROUNDS, parsePlace, reopenFinding, sendFindings, withdrawFinding, type Finding
} from '../review-findings'
import { checkHandOver, finishPiece, passPiece, teamBrief } from '../team'
import type { GateFact } from '../gate'

// The review loop (SIGNOFF-62, step 2): findings go from the reviewer straight to the implementer, two rounds at
// most, and only a real disagreement reaches the user. Made-up shop content.
let db: Store
let signer: Signer
const CHANGED = ['app/gift_card.rb', 'app/order.rb']
const NO_GATE: GateFact = { state: 'not set', head: 'c0ffee' }
const member = (id: string, lead: string, role: string, title: string): void => {
  touchSession(db, id, { cwd: '/repo', title, via: 'chat', branch: `ABC-12-${id}`, ticket: 'ABC-12' })
  db.prepare('UPDATE sessions SET parent_id = ?, role = ? WHERE id = ?').run(lead, role, id)
}
const add = (at: string, text: string, by = 'rev', of = 'imp'): Finding => addFinding(db, by, { of, at, text, changed: CHANGED })
const told = (session: string): string[] => popMessages(db, session).map((m) => m.text)
const states = (): string[] => findingsOf(db, 'imp').map((f) => `#${f.id} ${f.state}`)
const signed = (id: string): boolean => signer.signed(db, 'decision', id)
// The user answers a card in the app: recorded, signed, and a review ruling applied (ipc-board.ts board:answer).
const inApp = (id: string, text: string): string[] => db.transaction(() => {
  answerFromBoard(db, id, text)
  signer.sign(db, 'decision', id, 'window')
  return applyRuling(db, id, signed)
})()
// Two full rounds on one finding that stays disputed.
const twoRounds = (): Finding => {
  const f = add('app/order.rb:3', 'total rounds down for a negative amount')
  sendFindings(db, 'rev', 'imp')
  answerFinding(db, 'imp', f.id, { disagree: 'a total is never negative: Order validates it' })
  reopenFinding(db, 'rev', f.id, 'the validation is skipped for refunds')
  sendFindings(db, 'rev', 'imp')
  answerFinding(db, 'imp', f.id, { disagree: 'refunds do not call total' })
  return f
}

beforeEach(() => {
  db = openStore(join(mkdtempSync(join(tmpdir(), 'findings-')), 'b.db'))
  signer = new Signer(randomBytes(32))
  touchSession(db, 'lead', { cwd: '/repo', title: 'Gift cards', via: 'chat', branch: 'ABC-12-cards', ticket: 'ABC-12' })
  db.prepare("UPDATE sessions SET workflow = 'parallel' WHERE id = 'lead'").run()
  member('imp', 'lead', 'implementer', 'API')
  member('imp2', 'lead', 'implementer', 'UI')
  member('rev', 'lead', 'reviewer', 'reviewer')
  // Another team on the same board.
  touchSession(db, 'lead-b', { cwd: '/other', title: 'Refunds', via: 'chat', ticket: 'ABC-30' })
  db.prepare("UPDATE sessions SET workflow = 'parallel' WHERE id = 'lead-b'").run()
  member('rev-b', 'lead-b', 'reviewer', 'reviewer')
  for (const s of ['lead', 'imp', 'imp2', 'rev', 'rev-b']) popMessages(db, s)
})

describe('who may do what', () => {
  it('only a reviewer of the same team records, sends, closes, reopens and withdraws', () => {
    const REVIEWER = 'signoff finding add, send, close, reopen and withdraw are for the reviewer in a team'
    expect(() => add('app/order.rb:3', 'x', 'imp')).toThrow(REVIEWER) // the implementer on its own piece
    expect(() => add('app/order.rb:3', 'x', 'imp2')).toThrow(REVIEWER)
    expect(() => add('app/order.rb:3', 'x', 'lead')).toThrow(REVIEWER)
    expect(() => add('app/order.rb:3', 'x', 'rev-b')).toThrow('imp is not an implementer in this team')
    expect(() => add('app/order.rb:3', 'x', 'rev', 'rev')).toThrow('rev is not an implementer in this team')
    expect(() => add('app/order.rb:3', 'x', 'rev', 'lead')).toThrow('lead is not an implementer in this team')
    const f = add('app/order.rb:3', 'total rounds down')
    expect(() => sendFindings(db, 'imp', 'imp')).toThrow(REVIEWER)
    expect(() => sendFindings(db, 'rev-b', 'imp')).toThrow('imp is not an implementer in this team')
    sendFindings(db, 'rev', 'imp')
    answerFinding(db, 'imp', f.id, { fixed: 'uses round' })
    // The implementer cannot close its own finding, and neither can another team's reviewer.
    for (const act of [closeFinding, (d: Store, s: string, id: number) => withdrawFinding(d, s, id, 'x'), (d: Store, s: string, id: number) => reopenFinding(d, s, id, 'x')]) {
      expect(() => act(db, 'imp', f.id)).toThrow(REVIEWER)
      expect(() => act(db, 'rev-b', f.id)).toThrow('imp is not an implementer in this team')
    }
    expect(states()).toEqual(['#1 fixed'])
    expect(closeFinding(db, 'rev', f.id).state).toBe('closed')
  })

  it('only the session whose piece it is on answers a finding, and only once it was sent', () => {
    const f = add('app/order.rb:3', 'total rounds down')
    expect(() => answerFinding(db, 'imp', f.id, { fixed: 'x' })).toThrow('finding #1 was not sent to you yet')
    sendFindings(db, 'rev', 'imp')
    for (const other of ['rev', 'imp2', 'lead', 'rev-b']) expect(() => answerFinding(db, other, f.id, { fixed: 'x' })).toThrow('finding #1 is not on your piece: only the session whose piece it is on answers it')
    expect(() => answerFinding(db, 'imp', f.id, {})).toThrow('one of --fixed "<what changed>" or --disagree "<why>"')
    expect(() => answerFinding(db, 'imp', f.id, { fixed: 'a', disagree: 'b' })).toThrow('one of --fixed')
    expect(() => answerFinding(db, 'imp', 99, { fixed: 'x' })).toThrow('no finding #99')
    expect(answerFinding(db, 'imp', f.id, { fixed: 'uses round now' })).toMatchObject({ state: 'fixed', reply: 'Fixed: uses round now' })
    // Changed before the reviewer looked: the new answer replaces the old one.
    expect(answerFinding(db, 'imp', f.id, { disagree: 'on reflection it is right as it is' })).toMatchObject({ state: 'disputed', reply: 'Disagrees: on reflection it is right as it is' })
  })

  it('a finding names a file the piece changed, or says why another file counts', () => {
    expect(parsePlace('./app/order.rb:12')).toEqual({ file: 'app/order.rb', line: 12 })
    expect(parsePlace('app/order.rb')).toEqual({ file: 'app/order.rb', line: null })
    expect(() => add('app/cart.rb:9', 'caller not updated')).toThrow('app/cart.rb is not a file this piece changed (app/gift_card.rb, app/order.rb). Name one of them, or say why this file counts: --elsewhere "<why>"')
    expect(() => add('app/order.rb:3', '  ')).toThrow('say what is wrong: --text "..."')
    const f = addFinding(db, 'rev', { of: 'imp', at: 'app/cart.rb:9', text: 'caller not updated', elsewhere: 'it calls Order#total', changed: CHANGED })
    expect(f).toMatchObject({ id: 1, piece: 'imp', reviewer: 'rev', round: 1, file: 'app/cart.rb', line: 9, state: 'open', elsewhere: 'it calls Order#total', sent_at: null })
    expect(add('app/gift_card.rb', 'no spec for the whole class')).toMatchObject({ file: 'app/gift_card.rb', line: null })
  })
})

describe('rounds', () => {
  it('send goes to the implementer alone, as one message, and the piece is at work again', () => {
    add('app/order.rb:3', 'total rounds down\nfor a negative amount')
    addFinding(db, 'rev', { of: 'imp', at: 'app/cart.rb:9', text: 'caller not updated', elsewhere: 'it calls Order#total', changed: CHANGED })
    db.prepare("UPDATE sessions SET state = 'done' WHERE id = 'imp'").run()
    expect(sendFindings(db, 'rev', 'imp')).toMatchObject({ round: 1, sent: [{ id: 1 }, { id: 2 }] })
    expect(pendingMessages(db, 'imp').map((m) => m.by)).toEqual(['session rev'])
    expect(told('imp')).toEqual([[
      'Review findings on your piece "API", round 1 of 2, from reviewer reviewer (rev): 2 findings.',
      '#1 app/order.rb:3', '   total rounds down', '   for a negative amount',
      '#2 app/cart.rb:9 (not changed by you: it calls Order#total)', '   caller not updated',
      'Answer each one: signoff finding answer --id N --fixed "<what changed>" or --disagree "<why>". Then commit and run signoff done again.'
    ].join('\n')])
    for (const other of ['lead', 'rev', 'imp2', 'rev-b', 'lead-b']) expect(told(other)).toEqual([])
    expect(db.prepare("SELECT count(*) AS n FROM decisions").get()).toEqual({ n: 0 }) // nothing reached the user's board
    expect(db.prepare("SELECT state, note FROM sessions WHERE id = 'imp'").get()).toEqual({ state: 'working', note: 'review findings, round 1' })
    expect(() => sendFindings(db, 'rev', 'imp')).toThrow('nothing to send for imp: record a finding first (signoff finding add), or reopen one')
  })

  it('the piece is handed over again only when each finding has an answer, and the reviewer is told which', () => {
    const a = add('app/order.rb:3', 'total rounds down')
    const b = add('app/gift_card.rb:1', 'no expiry')
    sendFindings(db, 'rev', 'imp')
    told('imp')
    answerFinding(db, 'imp', a.id, { fixed: 'uses round' })
    expect(() => checkHandOver(db, 'imp', 'fixed it')).toThrow('answer each finding before signoff done: #2 (signoff finding answer --id N --fixed "<what changed>" or --disagree "<why>")')
    expect(() => finishPiece(db, 'imp', 'fixed it', NO_GATE)).toThrow('answer each finding before signoff done: #2')
    answerFinding(db, 'imp', b.id, { disagree: 'cards do not expire in this shop' })
    expect(finishPiece(db, 'imp', 'fixed it', NO_GATE)).toEqual(['lead', 'rev'])
    expect(told('rev')).toEqual(['implementer "API" (imp) finished on branch ABC-12-imp in /repo: fixed it. No gate is set for this repo: nothing ran. Findings answered: #1 fixed, #2 disputed (signoff finding list --of imp).'])
  })

  it('the reviewer closes a good fix, reopens a bad one, and withdraws what the implementer was right about', () => {
    const [a, b, c] = [add('app/order.rb:3', 'rounds down'), add('app/gift_card.rb:1', 'no expiry'), add('app/gift_card.rb:7', 'code is not unique')]
    expect(() => closeFinding(db, 'rev', a.id)).toThrow('finding #1 is open: only one the implementer answered as fixed is closed')
    expect(() => reopenFinding(db, 'rev', a.id, 'x')).toThrow('finding #1 is open: only one the implementer answered is reopened')
    sendFindings(db, 'rev', 'imp')
    answerFinding(db, 'imp', a.id, { fixed: 'uses round' })
    answerFinding(db, 'imp', b.id, { disagree: 'cards do not expire here' })
    answerFinding(db, 'imp', c.id, { fixed: 'added a unique index' })
    expect(() => closeFinding(db, 'rev', b.id)).toThrow('finding #2 is disputed: only one the implementer answered as fixed is closed (to accept its point: signoff finding withdraw)')
    closeFinding(db, 'rev', a.id)
    expect(withdrawFinding(db, 'rev', b.id, 'the shop has no expiry rule')).toMatchObject({ state: 'withdrawn', text: 'no expiry\nWithdrawn: the shop has no expiry rule' })
    expect(() => withdrawFinding(db, 'rev', b.id, 'again')).toThrow('finding #2 is already withdrawn')
    expect(() => reopenFinding(db, 'rev', c.id, ' ')).toThrow('say what is still wrong: --text "..."')
    expect(reopenFinding(db, 'rev', c.id, 'the index is not in the migration')).toEqual({ escalated: null, finding: expect.objectContaining({ state: 'open', round: 2, sent_at: null, text: 'code is not unique\nReopened: the index is not in the migration', reply: 'Fixed: added a unique index' }) })
    expect(states()).toEqual(['#1 closed', '#2 withdrawn', '#3 open'])
    told('imp')
    // Round two carries only what is open again, and says it is the last.
    expect(sendFindings(db, 'rev', 'imp')).toMatchObject({ round: 2, sent: [{ id: 3 }] })
    expect(told('imp')[0].split('\n')).toEqual([
      'Review findings on your piece "API", round 2 of 2, from reviewer reviewer (rev): 1 finding.', '#3 app/gift_card.rb:7', '   code is not unique', '   Reopened: the index is not in the migration',
      'Answer each one: signoff finding answer --id N --fixed "<what changed>" or --disagree "<why>". Then commit and run signoff done again.',
      'This is the last round: what is still not agreed after it goes to the user.'
    ])
    expect(answerFinding(db, 'imp', c.id, { fixed: 'migration added' }).reply).toBe('Fixed: added a unique index\nThen: Fixed: migration added')
    expect(findingsFactOf(db, 'imp')).toEqual({ open: 0, fixed: 1, disputed: 0, closed: 1, withdrawn: 1, round: 2, escalation: null })
  })

  it('pass is refused with a finding that is open, fixed but not closed, or disputed, and says which', () => {
    const [a, b, c, d] = [add('app/order.rb:3', 'one'), add('app/order.rb:4', 'two'), add('app/order.rb:5', 'three'), add('app/order.rb:6', 'four')]
    expect(() => passPiece(db, 'rev', 'imp', 'ok', NO_GATE)).toThrow('not passed: 4 findings not settled: #1 open, not sent, #2 open, not sent, #3 open, not sent, #4 open, not sent. Close, reopen or withdraw each one (signoff finding close | reopen | withdraw), and send what is open (signoff finding send)')
    sendFindings(db, 'rev', 'imp')
    answerFinding(db, 'imp', a.id, { fixed: 'done' })
    answerFinding(db, 'imp', b.id, { disagree: 'no' })
    answerFinding(db, 'imp', d.id, { fixed: 'done' })
    expect(() => passPiece(db, 'rev', 'imp', 'ok', NO_GATE)).toThrow('not passed: 4 findings not settled: #1 fixed, not closed yet, #2 disputed, #3 open, #4 fixed, not closed yet.')
    closeFinding(db, 'rev', a.id)
    closeFinding(db, 'rev', d.id)
    withdrawFinding(db, 'rev', b.id, 'fair')
    expect(() => passPiece(db, 'rev', 'imp', 'ok', NO_GATE)).toThrow('not passed: 1 finding not settled: #3 open.')
    expect(told('lead')).toEqual([]) // no refused pass reached the lead
    withdrawFinding(db, 'rev', c.id, 'not worth it')
    expect(passPiece(db, 'rev', 'imp', 'ok', NO_GATE)).toBe('lead')
    expect(told('lead')[0]).toContain('reviewer passed implementer "API" (imp): ok. No gate is set for this repo: nothing ran; no finding is open (2 closed, 2 withdrawn). Merge branch ABC-12-imp')
    // An implementer cannot pass its own piece, with or without findings.
    expect(() => passPiece(db, 'imp', 'imp', 'ok', NO_GATE)).toThrow('signoff pass is for the reviewer in a team')
  })
})

describe('escalation', () => {
  it('a third round is not sent: the app posts one card to the user with both positions, once', () => {
    const f = twoRounds()
    const g = add('app/gift_card.rb:1', 'no expiry')
    sendFindings(db, 'rev', 'imp') // still round 2? no: two rounds are used up, so this is the third
    told('imp')
    expect(findingsOf(db, 'imp').map((x) => [x.id, x.state, x.escalation])).toEqual([[1, 'disputed', 'ABC-12/F1'], [2, 'open', 'ABC-12/F1']])
    const d = db.prepare('SELECT id, session_id, ticket, kind, level, status, action, autonomy_item, question, options, draft FROM decisions').all() as Record<string, string | null>[]
    expect(d).toEqual([{
      id: 'ABC-12/F1', session_id: 'rev', ticket: 'ABC-12', kind: 'findings', level: 'ask', status: 'open', action: null, autonomy_item: ESCALATION_ITEM,
      question: 'Review of "API": the reviewer and the implementer do not agree on 2 findings. Who is right?', options: JSON.stringify(ESCALATION_OPTIONS),
      draft: [
        'Piece "API" (session imp). 2 review rounds are used up, and these are not agreed:', '',
        '**1. `app/order.rb:3`** (finding #1)', '',
        '- **Reviewer:** total rounds down for a negative amount  \n  Reopened: the validation is skipped for refunds',
        '- **Implementer:** Disagrees: a total is never negative: Order validates it  \n  Then: Disagrees: refunds do not call total', '',
        '**2. `app/gift_card.rb:1`** (finding #2)', '',
        '- **Reviewer:** no expiry', '- **Implementer:** no reply (raised after the last round)'
      ].join('\n')
    }])
    expect(f.id).toBe(1)
    expect(g.round).toBe(MAX_ROUNDS + 1)
    // Sending again, or adding one more, rebuilds the same card: still one.
    add('app/gift_card.rb:7', 'code is not unique')
    expect(sendFindings(db, 'rev', 'imp')).toEqual({ escalated: 'ABC-12/F1' })
    expect(db.prepare('SELECT id, question FROM decisions').all()).toEqual([{ id: 'ABC-12/F1', question: 'Review of "API": the reviewer and the implementer do not agree on 3 findings. Who is right?' }])
    // The implementer heard once that it went to the user; nobody else heard anything.
    expect(told('imp')).toEqual([])
    expect(told('lead')).toEqual([])
    expect(findingsFactOf(db, 'imp').escalation).toBe('ABC-12/F1')
  })

  it('the implementer is told once that the user decides', () => {
    twoRounds()
    told('imp')
    expect(reopenFinding(db, 'rev', 1, 'refunds do call total: see Refund#amount').escalated).toBe('ABC-12/F1')
    expect(told('imp')).toEqual(['You and the reviewer do not agree on 1 finding after 2 rounds: the user decides (ABC-12/F1). Wait for the ruling before you change those parts: #1.'])
  })

  it('a disputed finding reopened after round two goes to the user at once; a fix reopened then waits for send', () => {
    const f = add('app/order.rb:3', 'rounds down')
    const g = add('app/gift_card.rb:1', 'no expiry')
    sendFindings(db, 'rev', 'imp')
    answerFinding(db, 'imp', f.id, { fixed: 'a' })
    answerFinding(db, 'imp', g.id, { disagree: 'b' })
    reopenFinding(db, 'rev', f.id, 'c')
    reopenFinding(db, 'rev', g.id, 'd')
    expect(db.prepare('SELECT count(*) AS n FROM decisions').get()).toEqual({ n: 0 }) // round one: nothing for the user yet
    sendFindings(db, 'rev', 'imp')
    answerFinding(db, 'imp', f.id, { fixed: 'e' })
    answerFinding(db, 'imp', g.id, { disagree: 'f' })
    expect(reopenFinding(db, 'rev', f.id, 'still wrong').escalated).toBeNull() // a fix: goes with the next send
    expect(db.prepare('SELECT count(*) AS n FROM decisions').get()).toEqual({ n: 0 })
    expect(reopenFinding(db, 'rev', g.id, 'still disagree').escalated).toBe('ABC-12/F1')
    expect((db.prepare("SELECT item FROM decisions WHERE id = 'ABC-12/F1'").get() as { item: string }).item).toContain('"findings":[1,2]')
  })

  it('"Reviewer is right": the findings are open again, the implementer must fix them, and both are told', () => {
    twoRounds()
    reopenFinding(db, 'rev', 1, 'refunds do call total')
    for (const s of ['imp', 'rev', 'lead']) told(s)
    expect(inApp('ABC-12/F1', 'Reviewer is right')).toEqual(['imp', 'rev'])
    expect(findingsOf(db, 'imp')[0]).toMatchObject({ state: 'open', ruling: 'the reviewer is right: the implementer fixes it', escalation: 'ABC-12/F1' })
    expect(told('imp')[0].split('\n').slice(0, 3)).toEqual(['The user ruled on ABC-12/F1: the reviewer is right.', 'Do that for each of these, answer it with signoff finding answer --id N --fixed "<what changed>", commit, then run signoff done again:', '#1 app/order.rb:3'])
    // The reviewer posted the card, so it also gets the board's own "the user answered" message.
    expect(told('rev')).toEqual([expect.stringContaining('The user answered ABC-12/F1'), 'The user ruled on ABC-12/F1: the reviewer is right. The implementer was told to act on #1. Close each when it is done as ruled (signoff finding close --id N).'])
    expect(told('lead')).toEqual([])
    // The implementer cannot disagree with the user's ruling.
    expect(() => answerFinding(db, 'imp', 1, { disagree: 'still no' })).toThrow('the user ruled on finding #1 (ABC-12/F1): fix it, then answer with --fixed')
    answerFinding(db, 'imp', 1, { fixed: 'total guards refunds' })
    closeFinding(db, 'rev', 1)
    expect(passPiece(db, 'rev', 'imp', 'ok', NO_GATE)).toBe('lead')
    // Applying the same answer again changes nothing.
    expect(applyRuling(db, 'ABC-12/F1', signed)).toEqual([])
    expect(states()).toEqual(['#1 closed'])
  })

  it('"Implementer is right": the findings are withdrawn and the piece can be passed', () => {
    twoRounds()
    reopenFinding(db, 'rev', 1, 'refunds do call total')
    for (const s of ['imp', 'rev']) told(s)
    expect(inApp('ABC-12/F1', 'Implementer is right')).toEqual(['imp', 'rev'])
    expect(findingsOf(db, 'imp')[0]).toMatchObject({ state: 'withdrawn', ruling: 'the implementer is right: withdrawn' })
    expect(told('imp')).toEqual(['The user ruled on ABC-12/F1: you are right. 1 finding withdrawn (#1); nothing to change for them.'])
    expect(told('rev')[1]).toBe('The user ruled on ABC-12/F1: the implementer is right. The app withdrew #1. Pass the piece when nothing else is open.')
    expect(passPiece(db, 'rev', 'imp', 'ok', NO_GATE)).toBe('lead')
  })

  it('"Neither": the user\'s comment becomes the ruling, the findings are open again, and both are told', () => {
    twoRounds()
    reopenFinding(db, 'rev', 1, 'refunds do call total')
    for (const s of ['imp', 'rev']) told(s)
    inApp('ABC-12/F1', 'Neither: keep total as it is, but raise on a negative amount')
    expect(findingsOf(db, 'imp')[0]).toMatchObject({ state: 'open', ruling: "the user's own ruling: keep total as it is, but raise on a negative amount" })
    expect(told('imp')[0].split('\n')[0]).toBe('The user ruled on ABC-12/F1: neither side as it stands. Their ruling: keep total as it is, but raise on a negative amount.')
    expect(told('rev')[1]).toBe('The user ruled on ABC-12/F1: neither side as it stands. Their ruling: keep total as it is, but raise on a negative amount. The implementer was told to act on #1. Close each when it is done as ruled (signoff finding close --id N).')
    expect(findingLines(db, 'imp').at(-1)).toBe("   The user ruled (ABC-12/F1): the user's own ruling: keep total as it is, but raise on a negative amount")
    // A fix the reviewer still does not accept goes to the user again, as a new card.
    answerFinding(db, 'imp', 1, { fixed: 'raises ArgumentError' })
    reopenFinding(db, 'rev', 1, 'it raises the wrong error')
    expect(sendFindings(db, 'rev', 'imp')).toEqual({ escalated: 'ABC-12/F2' })
    expect(findingsOf(db, 'imp')[0]).toMatchObject({ escalation: 'ABC-12/F2', ruling: null })
  })

  it('a session cannot answer the card: not with answer or settle, in any mode, and not by writing the row', () => {
    twoRounds()
    reopenFinding(db, 'rev', 1, 'refunds do call total')
    const id = 'ABC-12/F1'
    const full: Autonomy = { mode: 'full', items: [...MODES.full.items], plan: false }
    for (const s of ['rev', 'imp', 'lead']) {
      db.prepare("UPDATE sessions SET mode = 'auto' WHERE id = ?").run(s)
      for (const mode of ['ask', 'planFirst', 'full']) {
        setAutonomy(db, s, { mode })
        for (const how of ['answer', 'settle'] as const)
          expect(whyNotSelfAnswer(db, s, id, { how, chatSettledNeedsCard: true, fallback: full, signed: () => true })).toEqual({ why: 'only the user rules on a review disagreement', ordinary: false })
      }
    }
    expect(whyNotSelfAnswer(db, 'rev', id, { how: 'answer', chatSettledNeedsCard: true, fallback: ASK, signed: () => true })).not.toBeNull()
    expect(onlyTheUserAnswers(db, id)).toBe(true)
    // A session that writes the row itself: as "decided in the chat", and as Claude's own.
    settle(db, id, 'imp', 'Implementer is right', false)
    expect([recordedByClaude(db, 'decision', id), signer.who(db, 'decision', id)]).toEqual([false, null])
    expect(() => applyRuling(db, id, signed)).toThrow("ABC-12/F1: only the user's own answer in Signoff AI rules on review findings")
    answer(db, id, 'Implementer is right', 'claude (Full auto)')
    expect([recordedByClaude(db, 'decision', id), signer.who(db, 'decision', id)]).toEqual([false, null])
    expect(() => applyRuling(db, id, signed)).toThrow('only the user\'s own answer')
    answer(db, id, 'Implementer is right', 'board') // it even claims to be the board: still not signed
    expect(() => applyRuling(db, id, signed)).toThrow('only the user\'s own answer')
    expect(states()).toEqual(['#1 open'])
    expect(() => passPiece(db, 'rev', 'imp', 'ok', NO_GATE)).toThrow('not passed: 1 finding not settled')
  })

  it('a card reworded after the app posted it rules on nothing, and the answer is not kept', () => {
    twoRounds()
    reopenFinding(db, 'rev', 1, 'refunds do call total')
    // The implementer posts over the open card with its own text (the CLI allows a re-post of an open decision).
    postDecision(db, { ticket: 'ABC-12', number: 'F1', session: 'imp', question: 'Is the implementer right?', options: ['Implementer is right'], draft: 'The reviewer agrees now.' })
    expect(() => inApp('ABC-12/F1', 'Implementer is right')).toThrow('ABC-12/F1 was changed after the app posted it, so the answer rules on nothing.')
    expect(db.prepare("SELECT status, answer FROM decisions WHERE id = 'ABC-12/F1'").get()).toEqual({ status: 'open', answer: null })
    expect(states()).toEqual(['#1 open'])
    // The reviewer sends again and the app posts the card afresh, from the rows.
    expect(sendFindings(db, 'rev', 'imp')).toEqual({ escalated: 'ABC-12/F1' })
    expect(inApp('ABC-12/F1', 'Reviewer is right')).toEqual(['imp', 'rev'])
  })

  it('answering any other card applies nothing', () => {
    postDecision(db, { ticket: 'ABC-12', number: 'D1', session: 'lead', question: 'Round up?', options: ['Up', 'Down'] })
    expect(inApp('ABC-12/D1', 'Up')).toEqual([])
  })

  it('needs the lead to have a ticket, since the card is posted under it', () => {
    twoRounds()
    db.prepare("UPDATE sessions SET ticket = NULL WHERE id = 'lead'").run()
    expect(() => reopenFinding(db, 'rev', 1, 'x')).toThrow('the lead session lead has no ticket, and a card for the user needs one')
    expect(states()).toEqual(['#1 disputed']) // the reopen was not kept either
  })
})

describe('reading', () => {
  it('the implementer lists what was sent to it; the reviewer and the lead see the team\'s', () => {
    const f = add('app/order.rb:3', 'rounds down')
    addFinding(db, 'rev', { of: 'imp2', at: 'app/order.rb:9', text: 'form has no label', changed: CHANGED })
    expect(findingLines(db, 'imp')).toEqual([]) // not sent yet
    expect(findingLines(db, 'rev')).toEqual(['#1 [open, not sent] round 1  app/order.rb:3  (piece imp)', '   rounds down', '#2 [open, not sent] round 1  app/order.rb:9  (piece imp2)', '   form has no label'])
    sendFindings(db, 'rev', 'imp')
    answerFinding(db, 'imp', f.id, { fixed: 'uses round' })
    expect(findingLines(db, 'imp')).toEqual(['#1 [fixed] round 1  app/order.rb:3', '   rounds down', '   > Fixed: uses round'])
    expect(findingLines(db, 'lead', 'imp')).toEqual(['#1 [fixed] round 1  app/order.rb:3  (piece imp)', '   rounds down', '   > Fixed: uses round'])
    expect(() => findingLines(db, 'imp', 'imp2')).toThrow('imp2 is not a piece of yours')
    expect(findingLines(db, 'rev-b')).toEqual([])
  })

  it('the result report gets the review per piece, and what is not settled under Not verified', () => {
    const [a, b] = [add('app/order.rb:3', 'one'), add('app/order.rb:4', 'two')]
    sendFindings(db, 'rev', 'imp')
    answerFinding(db, 'imp', a.id, { fixed: 'x' })
    answerFinding(db, 'imp', b.id, { disagree: 'y' })
    closeFinding(db, 'rev', a.id)
    const pieces = [{ id: 'imp', title: 'API' }, { id: 'imp2', title: 'UI' }]
    expect(findingsReportLines(db, pieces)).toEqual({ checks: ['Review, "API": 2 findings in 1 round: 1 closed, 0 withdrawn'], notVerified: ['"API": finding #2 (app/order.rb:4) is disputed by the implementer'] })
  })
})

describe('the briefs', () => {
  it('the reviewer records findings with the commands and no longer posts them to the board', () => {
    const brief = teamBrief(db, 'rev').join('\n')
    expect(brief).not.toMatch(/post your findings|as decisions or a review/)
    expect(brief).toContain('Record each finding; do not post findings to the board: signoff finding add --of <its session id> --at <file:line> --text "<what is wrong>"')
    expect(brief).toContain('signoff finding send --of <its session id>: the implementer gets them as one message, nobody else does.')
    expect(brief).toContain('signoff finding close --id N (the fix is good), reopen --id N --text "<what is still wrong>" or withdraw --id N --text "<why>"')
    expect(brief).toContain('2 rounds at most; after that the app puts what is not agreed to the user, with both positions.')
    expect(brief).toContain('It is refused while a finding is not closed or withdrawn, or the gate is not green on the piece\'s current commit.')
  })

  it('the implementer is told about the gate, how to answer findings, and the round limit; the lead what a pass means', () => {
    db.prepare("UPDATE sessions SET base_branch = 'ABC-12-cards' WHERE id = 'imp'").run()
    const brief = teamBrief(db, 'imp').join('\n')
    expect(brief).toContain('The app first runs the repo\'s gate commands on that commit')
    expect(brief).toContain('Red: you get the failing output and nobody is told; fix, commit, run it again.')
    expect(brief).toContain('Answer each: signoff finding answer --id N --fixed "<what changed>" or --disagree "<why>"')
    expect(brief).toContain('2 rounds at most; after that the user decides.')
    expect(teamBrief(db, 'lead').at(-1)).toContain('When the reviewer passes a piece (a pass means no finding is open and the gate is green on its commit, or the message says no gate is set), merge its branch into yours')
  })
})

describe('the store', () => {
  it('an upgrade from version 40 keeps every row and its signatures, and adds the three tables', () => {
    const path = join(mkdtempSync(join(tmpdir(), 'findings-v40-')), 'board.db')
    const first = openStore(path)
    touchSession(first, 's', { ticket: 'ABC-12' })
    postDecision(first, { ticket: 'ABC-12', number: 'D1', session: 's', question: 'Round up?', options: ['Up', 'Down'] })
    answerFromBoard(first, 'ABC-12/D1', 'Up')
    signer.sign(first, 'decision', 'ABC-12/D1', 'window')
    first.close()
    // As version 41 left it: none of the three tables.
    const old = new Database(path)
    old.exec(UNDO_AFTER_V41)
    old.pragma('user_version = 41')
    old.close()
    db = openStore(path)
    expect(db.pragma('user_version', { simple: true })).toBe(SCHEMA_VERSION)
    expect(SCHEMA_VERSION).toBeGreaterThanOrEqual(42)
    expect(db.prepare('SELECT id, status, answer FROM decisions').all()).toEqual([{ id: 'ABC-12/D1', status: 'answered', answer: 'Up' }])
    expect(signer.who(db, 'decision', 'ABC-12/D1')).toBe('user') // the signature moved with the remade table and still fits
    for (const t of ['gate_runs', 'hand_overs', 'review_findings']) expect(db.prepare(`SELECT count(*) AS n FROM ${t}`).get()).toEqual({ n: 0 })
    signer.seal(db, 'gate', '1', 'app', ['x']) // the new kind is accepted
    expect(signer.sealed(db, 'gate', '1', ['x'])).toBe(true)
  })

  it('deleting a session takes its gate runs, their seals, its hand-overs and the findings on its piece', () => {
    add('app/order.rb:3', 'rounds down')
    db.prepare("INSERT INTO gate_runs (session_id, repo, sha, label, command, status, output, started_at, ended_at) VALUES ('imp', '/repo', 'c0ffee', 'test', 'true', 'passed', '', 't', 't')").run()
    signer.seal(db, 'gate', '1', 'app', ['x'])
    db.prepare("INSERT INTO hand_overs (session_id, sha, gate, at) VALUES ('imp', 'c0ffee', 'green', 't')").run()
    setRemoved(db, 'imp', true)
    deleteSession(db, 'imp')
    for (const t of ['gate_runs', 'hand_overs', 'review_findings']) expect(db.prepare(`SELECT count(*) AS n FROM ${t}`).get()).toEqual({ n: 0 })
    expect(db.prepare("SELECT count(*) AS n FROM signatures WHERE kind = 'gate'").get()).toEqual({ n: 0 })
  })
})
