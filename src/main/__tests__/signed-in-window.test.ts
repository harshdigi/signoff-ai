// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { randomBytes } from 'crypto'
import { mkdtempSync, readdirSync, readFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { planApproved, PLAN_ITEM } from '../../shared/autonomy'
import { addReview, postDecision, touchSession } from '../../shared/board'
import { approveTarget, firstPick, optionClick, optionKey, optionNames, recommendedOption, type OptionAct } from '../../renderer/src/board/sign-off'
import { Signer } from '../signer'
import { openStore, type Store } from '../store'

// SIGNOFF-61 with the restyled cards (look, part two): every way of answering a card in the window ends in the
// main process's board:answer or board:submit, which sign in the same transaction. The window's side is taken from
// its own rules (renderer/board/sign-off.ts: what the Approve button, ⌘Enter and a click answer); the main side is
// the real handler, with only Electron's ipcMain stood in for.
const handlers = new Map<string, (...a: unknown[]) => unknown>()
vi.mock('electron', () => ({ ipcMain: { handle: (channel: string, fn: (...a: unknown[]) => unknown) => void handlers.set(channel, fn) } }))
vi.mock('../window-send', () => ({ sendTo: () => {} }))

const root = join(__dirname, '../../..')
let db: Store
let signer: Signer
let stop: () => void
// What the page does: window.api.board.answer(id, text), which the preload sends on board:answer.
const windowAnswers = (id: string, text: string): unknown => handlers.get('board:answer')!({}, id, text)
const proof = (id: string): unknown => ({ ...(db.prepare('SELECT status, answer, answered_by FROM decisions WHERE id = ?').get(id) as object), who: signer.who(db, 'decision', id), origin: (db.prepare("SELECT origin FROM signatures WHERE kind = 'decision' AND ref = ?").get(id) as { origin: string } | undefined)?.origin })
const signedAs = (answer: string): unknown => ({ status: 'answered', answer, answered_by: 'board', who: 'user', origin: 'window' })
const OPTIONS = ['Up :: in the customer\'s favour', 'Down :: as today']
const RECOMMEND = 'Up :: matches refunds'
const question = (n: string): string => postDecision(db, { ticket: 'ABC-1', number: n, session: 's', question: 'Round up or down?', options: OPTIONS, recommend: RECOMMEND })
const names = optionNames(OPTIONS)
const recommended = recommendedOption(OPTIONS, RECOMMEND)
const answerOf = (a: OptionAct | { move: number } | null): string => {
  if (!a || !('answer' in a)) throw new Error(`expected an answer, got ${JSON.stringify(a)}`)
  return a.answer
}

beforeEach(async () => {
  handlers.clear()
  db = openStore(join(mkdtempSync(join(tmpdir(), 'signed-window-')), 'board.db'))
  touchSession(db, 's', {})
  signer = new Signer(randomBytes(32))
  const { registerBoardIpc } = await import('../ipc-board')
  stop?.()
  stop = registerBoardIpc(db, () => null, () => 'running', signer)
})

describe('answering a card in the window is signed', () => {
  it('the Approve button ("Approve A") and ⌘Enter on the card: the recommended option, signed', () => {
    expect([names, recommended]).toEqual([['Up', 'Down'], 'Up'])
    // Setting off (the default): Approve answers the recommended option; ⌘Enter on the card is the same button.
    const approve = approveTarget(false, firstPick(false, recommended), recommended)!
    windowAnswers(question('D1'), approve)
    expect(proof('ABC-1/D1')).toEqual(signedAs('Up'))
    windowAnswers(question('D2'), approveTarget(false, null, recommended)!) // ⌘Enter: cardKeyDown sends the same text
    expect(proof('ABC-1/D2')).toEqual(signedAs('Up'))
  })

  it('a click, Enter or Space on an option (setting off) answers that option, signed', () => {
    windowAnswers(question('D1'), answerOf(optionClick(false, 'Down')))
    windowAnswers(question('D2'), answerOf(optionKey({ key: 'Enter', meta: false }, 1, names, false, null)))
    windowAnswers(question('D3'), answerOf(optionKey({ key: ' ', meta: false }, 0, names, false, null)))
    windowAnswers(question('D4'), answerOf(optionKey({ key: 'Enter', meta: true }, 1, names, false, null)))
    expect(['D1', 'D2', 'D3', 'D4'].map((n) => proof(`ABC-1/${n}`))).toEqual([signedAs('Down'), signedAs('Down'), signedAs('Up'), signedAs('Down')])
  })

  it('pick, then Approve (the setting on): picking signs nothing; Approve or ⌘Enter signs the picked option', () => {
    const id = question('D1')
    // A click or Enter only selects: nothing is sent, so nothing is answered or signed.
    expect([optionClick(true, 'Down'), optionKey({ key: 'Enter', meta: false }, 1, names, true, recommended)]).toEqual([{ select: 'Down' }, { select: 'Down' }])
    expect(proof(id)).toEqual({ status: 'open', answer: null, answered_by: null, who: null, origin: undefined })
    // Nothing picked and nothing recommended: no Approve at all.
    expect(approveTarget(true, firstPick(true, null), null)).toBe(null)
    windowAnswers(id, approveTarget(true, 'Down', recommended)!) // the Approve button
    expect(proof(id)).toEqual(signedAs('Down'))
    windowAnswers(question('D2'), answerOf(optionKey({ key: 'Enter', meta: true }, 0, names, true, 'Down'))) // ⌘Enter on an option
    expect(proof('ABC-1/D2')).toEqual(signedAs('Down'))
  })

  it('Approve and Decline on an action card, and on a plan: signed, and only then does Plan first count it', () => {
    const plan = postDecision(db, { ticket: 'ABC-1', number: 'D1', session: 's', question: 'Approve the plan?', action: 'consent', draft: '1. Add GiftCard', item: PLAN_ITEM })
    const signed = (id: string): boolean => signer.signed(db, 'decision', id)
    expect(planApproved(db, 's', signed)).toBe(false)
    windowAnswers(plan, 'Approve') // the card's Approve button, and ⌘Enter on a consent card
    expect([proof(plan), planApproved(db, 's', signed)]).toEqual([signedAs('Approve'), true])
    const push = postDecision(db, { ticket: 'ABC-1', number: 'D2', session: 's', question: 'Push?', action: 'consent' })
    windowAnswers(push, 'Decline')
    expect(proof(push)).toEqual(signedAs('Decline'))
  })

  it('a signed-off review is signed with its files', () => {
    const r = addReview(db, { ticket: 'ABC-1', session: 's', title: 'PR', patch: '# a.rb  (new)\n+x\n# b.rb  (new)\n+y\n', sensitive: [], checks: [], impact: null }).id
    expect(handlers.get('board:submit')!({}, r, 1, 'fine')).toBe('accepted')
    expect([signer.who(db, 'review', r), db.prepare("SELECT origin FROM signatures WHERE kind = 'review' AND ref = ?").get(r)]).toEqual(['user', { origin: 'window' }])
  })
})

// A tripwire: the places that record an answer. A new one must be signed too, and added here on purpose.
describe('every place that records an answer', () => {
  const read = (p: string): string => readFileSync(join(root, p), 'utf8')
  it('in the main process they are these, and each signs', () => {
    const RECORDS = /answerFromBoard\(|submitReview\(|answerApproval\(|adoptTeam\(|recordStarted\(|answerDecision\(|\bb\.answer\(/
    const files = readdirSync(join(root, 'src/main')).filter((f) => f.endsWith('.ts') && RECORDS.test(read(`src/main/${f}`))).sort()
    expect(files).toEqual(['approval-desk.ts', 'index.ts', 'ipc-board.ts', 'ipc-ide.ts', 'teams.ts'])
    for (const f of ['approval-desk.ts', 'index.ts', 'ipc-board.ts', 'ipc-ide.ts']) expect(read(`src/main/${f}`), f).toMatch(/signer\.sign\(/)
    // teams.ts records "Started N" for a split you approved; its one caller signs right after (ipc-ide.ts split:start).
    expect(read('src/main/ipc-ide.ts')).toMatch(/await teams\.start\(decision, keep\)\n\s+proof\.signer\.sign\(db, 'decision', decision, 'window'\)/)
    expect(read('src/main/ipc-ide.ts')).toContain("ipcMain.handle('approval:answer', (_e, id: string, ans: Answer) => proof.desk.answer(id, ans))")
  })

  it('in the window they all go through board:answer, board:submit, approval:answer, split:start or workflows:adopt', () => {
    const preload = read('src/preload/index.ts')
    for (const line of ["answer: (id: string, text: string) => ipcRenderer.invoke('board:answer', id, text)", "ipcRenderer.invoke('approval:answer', id, ans)", "ipcRenderer.invoke('board:submit'", "ipcRenderer.invoke('split:start'", "ipcRenderer.invoke('workflows:adopt'"]) expect(preload).toContain(line)
    // The restyled card: its option clicks, its Approve button and ⌘Enter all call the one `answer` helper.
    const cards = read('src/renderer/src/board/Cards.tsx')
    // The helper has one way out to main, board.answer. Before it, only this: "Neither" on a review disagreement
    // opens the comment box (SIGNOFF-62), whose own button sends what you wrote through board.answer too.
    expect(cards).toContain("const answer = async (text: string): Promise<void> => (asksComment(d.kind, text) ? setPanel('other') : run(() => window.api.board.answer(d.id, text)))")
    // A one-click answer is held a few seconds with Undo (SIGNOFF-64), then leaves by the same board.answer.
    expect(cards).toContain("if (confirm || asksComment(d.kind, text)) return void answer(text)\n    heldAnswers.hold(d.id, text, () => act(() => window.api.board.answer(d.id, text), refresh))")
    expect(cards.match(/heldAnswers\.hold\(/g)).toHaveLength(1)
    expect(cards).toContain("const take = (a: OptionAct): void => { if (holding) return; if ('answer' in a) answerOption(a.answer); else setPicked(a.select) }")
    expect(cards).toMatch(/onClick=\{\(\) => answerOption\(approve\)\}/)
    // An approval answers with its own yes word (sign-off.ts consentWords): Approve, or Accept on a result card.
    expect(cards).toMatch(/const text = d\.action === 'consent' \? words\.yes : approve\n(.*\n){3}\s+if \(d\.action === 'consent'\) void answer\(text\)\n\s+else answerOption\(text\)/)
    expect(cards).toMatch(/onClick=\{\(\) => void answer\(words\.yes\)\}/)
  })
})
