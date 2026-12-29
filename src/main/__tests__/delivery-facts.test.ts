// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { randomBytes } from 'crypto'
import { mkdtempSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { beforeEach, describe, expect, it } from 'vitest'
import { addReview, answer, postDecision, touchSession } from '../../shared/board'
import { postResult } from '../../shared/delivery'
import { recordGateRun, recordHandOver } from '../../shared/gate'
import { applyGateSetup, postGateSetup } from '../../shared/gate-setup'
import { approvedRequirements, postRequirement, tieCase } from '../../shared/requirement'
import { addCase, setCase } from '../../shared/testplan'
import { gatherDelivery, resultView, type DeliverySources } from '../delivery-facts'
import { addRun } from '../runs'
import { Signer } from '../signer'
import { openStore, type Store } from '../store'

// SIGNOFF-62, step 1: the facts behind a result report are read where they are recorded, with the app's own proof
// of who answered. One gather serves the Result view and signoff deliver.
let db: Store
const signer = new Signer(randomBytes(32))
const src: DeliverySources = { who: (d) => signer.who(db, 'decision', d), specChecks: async () => ({ specs: [], runs: [] }), diffStat: async (cwd) => ` (files changed in ${cwd})` }
const inApp = (id: string, text: string): void => db.transaction(() => { answer(db, id, text, 'board'); signer.sign(db, 'decision', id, 'window') })()
const section = (md: string, title: string): string[] => md.split(`## ${title}\n`)[1].split('\n## ')[0].trimEnd().split('\n')
const BUILT = '- [verified app/models/gift_card.rb:48] redeem! lowers the order total\n'
beforeEach(() => {
  db = openStore(join(mkdtempSync(join(tmpdir(), 'delivery-facts-')), 'board.db'))
  touchSession(db, 'lead', { ticket: 'ABC-12', cwd: '/work/shop_service' })
  postRequirement(db, { ticket: 'ABC-12', number: 'D1', session: 'lead', goal: 'Customers can pay with a gift card', criteria: ['A valid card lowers the total', 'An expired card is refused'] })
})

describe('gathering a result report', () => {
  it('no requirement approved by the user: refused, with where it stands', async () => {
    expect(await gatherDelivery(db, 'ABC-12', 'lead', src, BUILT)).toEqual({ refused: 'the requirement for ABC-12 (ABC-12/D1, version 1) is not approved yet: wait for the user on its card' })
    db.prepare("UPDATE decisions SET status = 'answered', answer = 'Approve', answered_by = 'board', answered_at = 't' WHERE id = 'ABC-12/D1'").run()
    expect(await gatherDelivery(db, 'ABC-12', 'lead', src, BUILT)).toEqual({ refused: "no version of the requirement for ABC-12 carries the user's approval (the last card, ABC-12/D1, is answered). Post a new version and wait for it: signoff require --ticket ABC-12 --id D<n> --goal \"...\" --criterion \"...\" [--criterion \"...\"]" })
    expect(await resultView(db, 'lead', src)).toEqual({ plan: 'ABC-12', delivery: null, posted: { decision: 'ABC-12/D1', version: 1, status: 'answered' }, card: null })
    touchSession(db, 'loose', {})
    expect(await resultView(db, 'loose', src)).toEqual({ plan: null, delivery: null, posted: null, card: null })
  })

  it('who chose each decision comes from the proof, not from what the row says; a reads-only session is not the builder', async () => {
    inApp('ABC-12/D1', 'Approve')
    const signed = approvedRequirements(db, 'ABC-12', (d) => src.who(d) === 'user').at(-1)!
    // A team: the lead's setup has a reviewer, which only reads.
    db.prepare("UPDATE sessions SET workflow = 'review' WHERE id = 'lead'").run()
    touchSession(db, 'reviewer-1', { ticket: 'ABC-12' })
    db.prepare("UPDATE sessions SET role = 'reviewer', parent_id = 'lead' WHERE id = 'reviewer-1'").run()
    addCase(db, 'ABC-12', { title: 'Pay with a card' })
    addCase(db, 'ABC-12', { title: 'Expired card' })
    tieCase(db, 'ABC-12', 1, 1, signed)
    tieCase(db, 'ABC-12', 2, 2, signed)
    setCase(db, 'ABC-12', 1, { status: 'pass', by: 'claude', session: 'lead', evidence: 'spec ran' })
    setCase(db, 'ABC-12', 2, { status: 'pass', by: 'claude', session: 'reviewer-1', evidence: 'ran it against the branch' })
    // Decisions: one you chose, one Claude settled, one a row claims but nobody signed, one open.
    postDecision(db, { ticket: 'ABC-12', number: 'D2', session: 'lead', question: 'Round the balance up or down?', options: ['Up :: in the customer favour', 'Down :: as refunds do'], recommend: 'Down :: matches refunds' })
    inApp('ABC-12/D2', 'Down')
    postDecision(db, { ticket: 'ABC-12', number: 'D3', session: 'lead', question: 'Which error?', options: ['Reuse CardExpired', 'A new error'], recommend: 'Reuse CardExpired :: already defined', level: 'inform', evidence: ['app/errors.rb:4'] })
    postDecision(db, { ticket: 'ABC-12', number: 'D4', session: 'lead', question: 'Keep the old endpoint?', options: ['Yes', 'No'] })
    db.prepare("UPDATE decisions SET status = 'answered', answer = 'Yes', answered_by = 'board', answered_at = 't' WHERE id = 'ABC-12/D4'").run()
    postDecision(db, { ticket: 'ABC-12', number: 'D5', session: 'lead', question: 'Two cards on one order?', options: ['Yes', 'No'] })
    addReview(db, { ticket: 'ABC-12', session: 'lead', title: 'Redeem', patch: '# app/payments/redeem.rb  (new)\n+x\n', sensitive: [{ area: 'money', why: ['app/payments/redeem.rb'] }], checks: [], impact: null })
    const g = await gatherDelivery(db, 'ABC-12', 'lead', src, BUILT)
    if ('refused' in g) throw new Error(g.refused)
    expect(g.version).toBe(1)
    expect(g.delivery.verdict.line).toBe('All 2 criteria met')
    expect(g.delivery.criteria.map((c) => c.cases)).toEqual([[{ idx: 1, status: 'pass', checker: 'the builder' }], [{ idx: 2, status: 'pass', checker: 'another session' }]])
    expect(section(g.delivery.markdown, 'Key decisions')).toEqual([
      '1. Round the balance up or down? **Down**, chosen by you (ABC-12/D2). Why: matches refunds',
      '2. Which error? **Reuse CardExpired**, chosen by Claude (ABC-12/D3). Why: already defined',
      '3. Keep the old endpoint? **Yes**, its answer was not made in the app, so it does not count (ABC-12/D4)',
      '4. Two cards on one order? still open, waiting for you (ABC-12/D5)',
      '- Claude settled 1 decision alone:', '  - ABC-12/D3 Which error? → Reuse CardExpired'
    ])
    expect(section(g.delivery.markdown, 'What was built').slice(1)).toEqual(['', 'Files changed:', '', '```', ' (files changed in /work/shop_service)', '```', '', 'Sensitive areas the reviews touched:', '- Payments and money (R-1): app/payments/redeem.rb'])
    expect(g.delivery.notVerified).toEqual(['#1 Pay with a card: checked by the builder only', 'ABC-12/D4: its answer was not made in the app'])
  })

  it('Checks run says who set the gate a team\'s pieces ran: the card you signed, or commands added outside one', async () => {
    const REPO = '/work/shop_service'
    inApp('ABC-12/D1', 'Approve')
    db.prepare("UPDATE sessions SET workflow = 'implement-review' WHERE id = 'lead'").run()
    touchSession(db, 'imp', { ticket: 'ABC-12', title: 'API', cwd: '/work/worktrees/shop_service/ABC-12-api' })
    db.prepare("UPDATE sessions SET role = 'implementer', parent_id = 'lead' WHERE id = 'imp'").run()
    const checks = async (): Promise<string[]> => {
      const g = await gatherDelivery(db, 'ABC-12', 'lead', { ...src, sealed: () => true }, BUILT)
      if ('refused' in g) throw new Error(g.refused)
      return section(g.delivery.markdown, 'Checks run').slice(2)
    }
    // No gate ran for the piece: nothing to say about who set it.
    expect(await checks()).toEqual([])
    // Set from your terminal or the Run panel, and run by the app at the hand-over.
    addRun(db, REPO, { label: 'test', command: 'bin/rails test', group: 'gate' })
    recordGateRun(db, { session_id: 'imp', repo: REPO, sha: 'c0ffee1234567', label: 'test', command: 'bin/rails test', status: 'passed', output: '', started_at: 't', ended_at: 't' })
    recordHandOver(db, 'imp', { state: 'green', sha: 'c0ffee1234567', commands: ['test'] })
    expect(await checks()).toEqual(['- Gate commands were set outside a signed card (shop_service: 1 command)', '- Gate, "API": green on commit c0ffee1234: test (bin/rails test)'])
    // The same gate proposed as a card and approved by you in the app.
    const card = postGateSetup(db, { ticket: 'ABC-12', number: 'D7', session: 'lead', repo: REPO, commands: ['test :: bin/rails test'], found: ['test :: bin/rails:1'] }, () => null)
    db.prepare("UPDATE decisions SET status = 'answered', answer = 'Approve', answered_by = 'board', answered_at = '2026-12-29T10:00:00+05:30' WHERE id = ?").run(card)
    expect((await checks())[0]).toBe('- Gate commands were set outside a signed card (shop_service: 1 command)') // a row that only reads approved
    db.prepare("UPDATE decisions SET status = 'open', answer = NULL, answered_by = NULL, answered_at = NULL WHERE id = ?").run(card)
    db.transaction(() => { inApp(card, 'Approve'); applyGateSetup(db, card, { signed: (d) => signer.signed(db, 'decision', d), sourceProblem: () => null, waitingJobs: () => [] }) })()
    const day = (db.prepare('SELECT answered_at FROM decisions WHERE id = ?').get(card) as { answered_at: string }).answered_at.slice(0, 10)
    expect(await checks()).toEqual([`- Gate for shop_service: 1 command, approved by you on ${day} (ABC-12/D7)`, '- Gate, "API": green on commit c0ffee1234: test (bin/rails test)'])
  })

  it('the Result view: the report as it stands now, and the state of the newest result card', async () => {
    inApp('ABC-12/D1', 'Approve')
    // Before signoff deliver: the report is there, and says Claude has not listed what was built.
    const before = await resultView(db, 'lead', src)
    expect(before.card).toBe(null)
    expect(section(before.delivery!.markdown, 'What was built')[0]).toBe('- Claude has not listed what was built yet (signoff deliver).')
    const g = await gatherDelivery(db, 'ABC-12', 'lead', src, BUILT)
    if ('refused' in g) throw new Error(g.refused)
    postResult(db, { ticket: 'ABC-12', number: 'D9', session: 'lead', version: g.version, built: BUILT, delivery: g.delivery })
    const waiting = await resultView(db, 'lead', src)
    expect(waiting.card).toEqual({ id: 'ABC-12/D9', state: 'waiting', at: null, current: true })
    expect(waiting.delivery!.markdown).toBe(g.delivery.markdown) // the view carries the card's points
    // A case recorded after the card was posted: the view moves on, and says the card is older.
    addCase(db, 'ABC-12', { title: 'Late case' })
    expect((await resultView(db, 'lead', src)).card).toMatchObject({ state: 'waiting', current: false })
    // A row that says accepted is not your acceptance; your answer in the app is.
    db.prepare("UPDATE decisions SET status = 'answered', answer = 'Accept', answered_by = 'board', answered_at = 't' WHERE id = 'ABC-12/D9'").run()
    expect((await resultView(db, 'lead', src)).card).toMatchObject({ state: 'not counted' })
    db.prepare("UPDATE decisions SET status = 'open', answer = NULL, answered_by = NULL, answered_at = NULL WHERE id = 'ABC-12/D9'").run()
    inApp('ABC-12/D9', 'Send back: tie a case to each criterion')
    expect((await resultView(db, 'lead', src)).card).toMatchObject({ state: 'sent back' })
    // A second result on a new card replaces nothing that was answered; accepted in the app, it reads accepted.
    const again = await gatherDelivery(db, 'ABC-12', 'lead', src, BUILT)
    if ('refused' in again) throw new Error(again.refused)
    postResult(db, { ticket: 'ABC-12', number: 'D10', session: 'lead', version: again.version, built: BUILT, delivery: again.delivery })
    inApp('ABC-12/D10', 'Accept')
    expect((await resultView(db, 'lead', src)).card).toMatchObject({ id: 'ABC-12/D10', state: 'accepted', current: true })
  })
})
