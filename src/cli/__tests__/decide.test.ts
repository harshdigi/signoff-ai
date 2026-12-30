// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { join, realpathSync, tmpdir } from '../../shared/path'
import { execFileSync, spawnSync } from 'child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { runAsync, startTestApp, type TestApp } from '../../main/__tests__/test-app'
import { openStore } from '../../main/store'
import { answer, postDecision, queueMessage, submitReview } from '../../shared/board'
import { saveSettings } from '../../main/settings'
import { REQUIREMENT_ITEM, RESULT_ITEM, setAutonomy } from '../../shared/autonomy'
import { GOD_MODE_BRIEF, setGodMode } from '../../shared/project-map'
import { pathWith, runnable, sh, WINDOWS } from '../../main/__tests__/any-system'

// Runs the bundled CLI (npm run build:cli first; `npm test` does it) against a throwaway store.
const CLI = join(__dirname, '../../../out/cli/decide.cjs')
let dir: string
const decide = (args: string[], env: Record<string, string> = {}, input?: string): { code: number; out: string; err: string } => {
  const r = spawnSync('node', [CLI, ...args], {
    encoding: 'utf8', cwd: dir, input,
    env: { PATH: process.env.PATH!, DECISION_IDE_DB: join(dir, 'board.db'), CLAUDE_CODE_SESSION_ID: 'test-runner', ...env }
  })
  return { code: r.status ?? -1, out: r.stdout.trim(), err: r.stderr.trim() }
}
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'decide-cli-'))
})
// SIGNOFF-61: some commands ask the running app (whose answer is this, a permission prompt, a terminal answer). A
// test that needs it starts a stand-in for the app in this process (running()) and runs the CLI without blocking
// (decideAsync), so the stand-in can answer. Without it the CLI finds no socket: "the app is not running".
let app: TestApp | null = null
const running = async (): Promise<TestApp> => (app = await startTestApp(dir, openStore(join(dir, 'board.db'))))
afterEach(() => { app?.stop(); app = null })
const decideAsync = (args: string[], env: Record<string, string> = {}, input?: string): Promise<{ code: number; out: string; err: string }> =>
  runAsync('node', [CLI, ...args], { cwd: dir, input, env: { PATH: process.env.PATH!, DECISION_IDE_DB: join(dir, 'board.db'), CLAUDE_CODE_SESSION_ID: 'test-runner', ...env } })
const S = ['--session', 's1']

describe('decide CLI', () => {
  it('docs: needs a flow docs folder, then finds docs by file and by words', () => {
    expect(decide(['docs', 'find', 'order']).err).toContain('no flow docs folder is set')
    const docs = join(dir, 'docs')
    mkdirSync(join(docs, 'orders'), { recursive: true })
    writeFileSync(join(docs, 'orders', 'CLAUDE.md'), '# Orders\n## Order quote\n- `app/models/order.rb:3`\n')
    const db = openStore(join(dir, 'board.db'))
    saveSettings(db, { flowDocs: docs })
    db.close()
    expect(decide(['docs', 'find', 'quote']).out).toBe(`orders/CLAUDE.md  (Order quote)\nRead: cat "${docs}/<doc>"`)
    expect(decide(['docs', 'for', 'app/models/order.rb']).out).toBe(`orders/CLAUDE.md:3  [Order quote]  -> app/models/order.rb:3\nRead: cat "${docs}/<doc>"`)
    expect(decide(['docs', 'for', 'app/models/none.rb']).out).toBe('No flow doc is anchored on app/models/none.rb. Try: signoff docs find <words>')
  })

  it('team propose parses roles into a setup proposal; bad roles are refused', () => {
    decide(['register', '--ticket', 'KA-1', ...S])
    const r = decide(['team', 'propose', '--ticket', 'KA-1', '--id', 'D9', '--name', 'Per ticket', '--role', 'implementer :: N :: Builds one ticket', '--role', 'reviewer :: 1 :: Senior engineer', ...S])
    expect(r).toMatchObject({ code: 0, out: 'KA-1/D9' })
    const db = openStore(join(dir, 'board.db'))
    expect(JSON.parse((db.prepare('SELECT item FROM decisions WHERE id = ?').get('KA-1/D9') as { item: string }).item)).toEqual({
      id: 'per-ticket', name: 'Per ticket', description: '', goodFor: [], notFor: [],
      team: [{ role: 'implementer', count: null, does: 'Builds one ticket' }, { role: 'reviewer', count: 1, does: 'Senior engineer' }]
    })
    db.close()
    expect(decide(['team', 'propose', '--ticket', 'KA-1', '--id', 'D10', '--name', 'X', '--role', 'implementer :: many :: x', ...S]).err).toBe('signoff: --role count is a number or N: implementer :: many :: x')
  })

  it('team propose --reads-only marks a role that never edits code (SIGNOFF-40-TEAMS/D1)', () => {
    decide(['register', '--ticket', 'KA-1', ...S])
    expect(decide(['team', 'propose', '--ticket', 'KA-1', '--id', 'D11', '--name', 'Oncall', '--role', 'investigator :: N :: Reads prod', '--reads-only', 'investigator', ...S])).toMatchObject({ code: 0, out: 'KA-1/D11' })
    const db = openStore(join(dir, 'board.db'))
    expect(JSON.parse((db.prepare('SELECT item FROM decisions WHERE id = ?').get('KA-1/D11') as { item: string }).item).team).toEqual([{ role: 'investigator', count: null, does: 'Reads prod', readsOnly: true }])
    db.close()
    expect(decide(['team', 'propose', '--ticket', 'KA-1', '--id', 'D12', '--name', 'Y', '--role', 'a :: 1 :: x', '--reads-only', 'b', ...S]).err).toBe('signoff: --reads-only names no --role: b')
  })

  it('post, list, answer, ack keep the prototype output', async () => {
    expect(decide([...S, 'post', '--ticket', 'abc-1', '--id', 'd1', '--question', 'Q?', '--ref', 'abc-1/d0'])).toMatchObject({ code: 0, out: 'ABC-1/D1' })
    expect(decide(['list', '--ticket', 'ABC-1']).out).toBe('ABC-1/D1 [open] Q?  (refs ABC-1/D0)')
    await running() // an answer from the terminal is confirmed in the app, which signs it
    expect((await decideAsync(['answer', '--ticket', 'ABC-1', '--id', 'D1', '--text', 'yes'])).code).toBe(0)
    expect(decide(['list']).out).toBe('ABC-1/D1 [answered] Q?  (refs ABC-1/D0)\n    -> yes')
    expect(decide([...S, 'ack', '--ticket', 'ABC-1', '--id', 'D1']).out).toBe('ok')
  })

  it('post --level inform settles it at once and list marks it', () => {
    expect(decide([...S, 'post', '--ticket', 'K-2', '--id', 'D1', '--question', 'Which error?', '--level', 'inform', '--recommend', 'Reuse InvalidEmail', '--evidence', 'app/errors.rb:12']).out).toBe('K-2/D1')
    expect(decide(['list', '--ticket', 'K-2']).out).toBe('K-2/D1 [answered · inform] Which error?\n    -> Reuse InvalidEmail')
    expect(decide([...S, 'post', '--ticket', 'K-2', '--id', 'D2', '--question', 'Q', '--level', 'maybe'])).toMatchObject({ code: 1, err: 'signoff: --level is ask, inform or auto' })
  })

  it('subtask add / set / list record the plan', () => {
    const db = openStore(join(dir, 'board.db'))
    db.prepare("INSERT INTO tickets (key, folder, strategy, created_at, updated_at) VALUES ('ABC-7', '/w', 'main', 't', 't')").run()
    db.close()
    expect(decide(['subtask', 'add', '--ticket', 'ABC-7', '--title', 'Add column', '--decision', 'D1']).out).toBe('ABC-7 #1 [planned] Add column  implements ABC-7/D1')
    expect(decide(['subtask', 'set', '--ticket', 'ABC-7', '--idx', '1', '--jira', 'abc-9013']).out).toBe('ABC-7 #1 [planned] Add column (ABC-9013)  implements ABC-7/D1')
    expect(decide(['subtask', 'list', '--ticket', 'ABC-7']).out).toBe('ABC-7 #1 [planned] Add column (ABC-9013)  implements ABC-7/D1')
    // A ticket the app has not seen is set up on the first step (any session can keep a plan).
    expect(decide(['subtask', 'add', '--ticket', 'ABC-99', '--title', 'x'])).toMatchObject({ code: 0, out: 'ABC-99 #1 [planned] x' })
    expect(decide(['subtask', 'nope', '--ticket', 'ABC-7']).code).toBe(2)
  })

  it('recall finds earlier decisions by topic', () => {
    decide([...S, 'post', '--ticket', 'ABC-4', '--id', 'D1', '--question', 'Store the customer VAT or the business id?'])
    const db = openStore(join(dir, 'board.db'))
    answer(db, 'ABC-4/D1', 'The VAT, backfilled', 'board')
    db.close()
    const out = decide(['recall', 'customer', 'vat']).out
    expect(out).toMatch(/^\[decision ABC-4\/D1 · ABC-4 · \d{4}-\d{2}-\d{2}\] Store the customer VAT or the business id\?: The \[VAT\], backfilled/)
    expect(decide(['recall', 'nothing-like-this']).out).toBe('nothing found')
    expect(decide(['recall']).code).toBe(2)
  })

  it('errors use the prototype wording and exit codes', () => {
    expect(decide([...S, 'post', '--ticket', 'ABC-1', '--id', 'D2', '--question', 'Push', '--action', 'terminal'])).toMatchObject({ code: 1, err: 'signoff: --action terminal needs --command' })
    expect(decide(['post', '--ticket', 'ABC-1', '--question', 'Q'])).toMatchObject({ code: 2, err: 'signoff: --id is required' })
    expect(decide(['nope']).code).toBe(2)
  })

  it('wait times out with exit 2 and wakes on an answer the app signed', async () => {
    decide([...S, 'post', '--ticket', 'ABC-1', '--id', 'D1', '--question', 'Q?'])
    const waitArgs = [...S, 'wait', '--ticket', 'ABC-1', '--id', 'D1', '--timeout', '1', '--interval', '0.2']
    const t = decide(waitArgs)
    expect(t.code).toBe(2)
    expect(JSON.parse(t.out)).toEqual({ type: 'timeout', still_open: ['ABC-1/D1'] })
    const a = await running()
    expect(await decideAsync(['answer', '--ticket', 'ABC-1', '--id', 'D1', '--text', 'go'])).toMatchObject({ code: 0, out: 'ok' })
    const w = await decideAsync([...waitArgs.slice(0, -3), '2', '--interval', '0.2'])
    expect(w.code).toBe(0)
    expect(JSON.parse(w.out)).toMatchObject({ type: 'answer', id: 'ABC-1/D1', answer: 'go', by: 'user' })
    // SIGNOFF-61, the app not running: nothing can check the signature, so your answer reads as not answered yet.
    a.stop()
    app = null
    const closed = decide(waitArgs)
    expect([closed.code, JSON.parse(closed.out), closed.err]).toEqual([2, { type: 'timeout', still_open: ['ABC-1/D1'] }, 'signoff: ABC-1/D1 has an answer that Signoff AI did not sign (written from outside the app, or the app is not running): still waiting for the user'])
    // What Claude may settle itself needs no signature, so it is an answer with the app closed too; `by` says whose.
    decide([...S, 'post', '--ticket', 'ABC-1', '--id', 'D2', '--question', 'Name?', '--recommend', 'GiftCard :: matches the table', '--level', 'inform', '--evidence', 'app/models/gift_card.rb:1 :: the table name'])
    const own = decide([...S, 'wait', '--ticket', 'ABC-1', '--id', 'D2', '--timeout', '1', '--interval', '0.2'])
    expect([own.code, JSON.parse(own.out)]).toMatchObject([0, { type: 'answer', id: 'ABC-1/D2', by: 'claude' }])
  })

  it('wait --review: accepted counts when the user submitted it in the app, or Claude accepted its own', async () => {
    writeFileSync(join(dir, 'p.diff'), '# a.rb  (new)\n+x\n')
    expect(decide([...S, 'propose', '--ticket', 'ABC-1', '--title', 'PR 1', '--patch', 'p.diff']).out).toBe('R-1\n  C1 a.rb')
    const a = await running()
    const db = openStore(join(dir, 'board.db'))
    // The last line: a board message waiting for the session is printed before it.
    const wait = async (): Promise<[number, { type: string }]> => { const r = await decideAsync([...S, 'wait', '--review', 'R-1', '--timeout', '1', '--interval', '0.2']); return [r.code, JSON.parse(r.out.split('\n').at(-1)!)] }
    // Marked accepted in the store by something that is not the app.
    db.prepare("UPDATE review_changes SET verdict = 'accept' WHERE review_id = 'R-1'").run()
    db.prepare("UPDATE reviews SET status = 'accepted', submitted_at = 't' WHERE id = 'R-1'").run()
    expect(await wait()).toEqual([2, { type: 'timeout', review: 'R-1' }])
    // The app opened it again, so it can be submitted for real.
    expect(db.prepare("SELECT status, note FROM reviews WHERE id = 'R-1'").get()).toEqual({ status: 'open', note: 'An answer here was not made in the app, so it does not count. Submit it again.' })
    db.transaction(() => { submitReview(db, 'R-1', { version: 1 }); a.signer.sign(db, 'review', 'R-1', 'window') })()
    expect(await wait()).toMatchObject([0, { type: 'review', id: 'R-1', status: 'accepted', by: 'user' }])
    db.close()
  })

  it('propose prints the review and its files; review shows verdicts', () => {
    writeFileSync(join(dir, 'p.diff'), '# a.rb  (new)\n+x\n\n# b.rb  (new)\n+y\n')
    expect(decide([...S, 'propose', '--ticket', 'ABC-1', '--title', 'PR 1', '--patch', 'p.diff']).out).toBe('R-1\n  C1 a.rb\n  C2 b.rb')
    expect(decide(['review', '--id', 'R-1']).out).toBe('R-1 [open] PR 1\n  C1 a.rb: pending\n  C2 b.rb: pending')
  })

  it('propose again updates the open review; it says so, and what left it', () => {
    writeFileSync(join(dir, 'p.diff'), '# a.rb  (new)\n+x\n\n# b.rb  (new)\n+y\n\n# c.rb  (new)\n+z\n')
    decide([...S, 'propose', '--ticket', 'ABC-1', '--title', 'PR 1', '--patch', 'p.diff'])
    writeFileSync(join(dir, 'p2.diff'), '# a.rb  (new)\n+x\n\n# b.rb  (new)\n+y2\n')
    expect(decide([...S, 'propose', '--ticket', 'ABC-1', '--title', 'PR 1', '--patch', 'p2.diff']).out)
      .toBe('R-1\n  C1 a.rb (same diff as before)\n  C2 b.rb\nupdates R-1 in place (version 2): it is still open, keep waiting on it\nno longer in it: c.rb')
    writeFileSync(join(dir, 'p3.diff'), '# d.rb  (new)\n+w\n')
    expect(decide([...S, 'propose', '--ticket', 'ABC-1', '--title', 'PR 1', '--patch', 'p3.diff', '--review', 'R-1']).out).toContain('updates R-1 in place (version 3)')
  })

  it('withdraw takes a review id in the decision syntax too', () => {
    writeFileSync(join(dir, 'p.diff'), '# a.rb  (new)\n+x\n')
    decide([...S, 'propose', '--ticket', 'ABC-1', '--title', 'PR 1', '--patch', 'p.diff'])
    expect(decide([...S, 'withdraw', '--ticket', 'ABC-1', '--id', 'R-1', '--reason', 'replaced by R-2']).out).toBe('ok')
    expect(decide(['review', '--id', 'R-1']).out).toBe('R-1 [dismissed] PR 1\n  overall note: Withdrawn by its session: replaced by R-2\n  C1 a.rb: pending')
  })

  it('register keeps the folder the session was recorded in, wherever the command runs', () => {
    decide([...S, 'register'])
    const elsewhere = mkdtempSync(join(tmpdir(), 'elsewhere-'))
    const r = spawnSync('node', [CLI, ...S, 'register', '--ticket', 'ABC-9'], {
      encoding: 'utf8', cwd: elsewhere,
      env: { PATH: process.env.PATH!, DECISION_IDE_DB: join(dir, 'board.db'), CLAUDE_CODE_SESSION_ID: 'test-runner' }
    })
    const out = JSON.parse(r.stdout)
    expect([realpathSync(out.cwd), out.ticket]).toEqual([realpathSync(dir), 'ABC-9'])
  })

  it('register --cwd moves the session to that folder and reads its branch there; a missing folder is refused', () => {
    const before = JSON.parse(decide([...S, 'register']).out)
    const repo = mkdtempSync(join(tmpdir(), 'repo-'))
    execFileSync('git', ['init', '-q', '-b', 'KA-7-work'], { cwd: repo })
    const out = JSON.parse(decide([...S, 'register', '--cwd', repo]).out)
    expect([realpathSync(out.cwd), out.branch, out.ticket]).toEqual([realpathSync(repo), 'KA-7-work', 'KA-7'])
    expect(out.start_cwd).toBe(before.cwd) // Claude still starts where it was started
    expect(decide([...S, 'register', '--cwd', join(repo, 'nope')]).err).toContain('no folder')
  })

  it('register --base pins the diff base, refuses an unknown ref, and --base auto clears it', () => {
    const repo = mkdtempSync(join(tmpdir(), 'repo-'))
    const g = (...a: string[]): string => execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...a], { cwd: repo, encoding: 'utf8' })
    g('init', '-q', '-b', 'main')
    g('commit', '-q', '--allow-empty', '-m', 'init')
    decide([...S, 'register', '--cwd', repo])
    expect(JSON.parse(decide([...S, 'register', '--base', 'main']).out).base_pin).toBe('main')
    expect(decide([...S, 'register', '--base', 'nope']).err).toContain('no ref nope')
    expect(JSON.parse(decide([...S, 'register', '--base', 'auto']).out).base_pin).toBeNull()
  })

  it('a moved folder survives the session-start hook while it is inside the folder Claude runs in', () => {
    const sub = join(dir, 'repo-wt')
    mkdirSync(sub)
    decide([...S, 'register', '--cwd', sub])
    const id = S[S.indexOf('--session') + 1]
    const hookAt = (cwd: string): string => (decide(['hook', 'session-start'], {}, JSON.stringify({ session_id: id, cwd })), JSON.parse(decide([...S, 'register']).out).cwd)
    expect(realpathSync(hookAt(dir))).toBe(realpathSync(sub))
    const other = mkdtempSync(join(tmpdir(), 'other-'))
    execFileSync('git', ['init', '-q'], { cwd: other })
    expect(realpathSync(hookAt(other))).toBe(realpathSync(other))
  })

  it('a restart in the folder it was started in keeps the folder it works in, also one outside it', () => {
    decide([...S, 'register'])
    const outside = mkdtempSync(join(tmpdir(), 'outside-'))
    execFileSync('git', ['init', '-q'], { cwd: outside })
    decide([...S, 'register', '--cwd', outside])
    decide(['hook', 'session-start'], {}, JSON.stringify({ session_id: S[S.indexOf('--session') + 1], cwd: dir }))
    const { cwd, start_cwd } = JSON.parse(decide([...S, 'register']).out)
    expect([cwd, start_cwd].map((f) => realpathSync(f))).toEqual([outside, dir].map((f) => realpathSync(f)))
  })

  it('session-start from $HOME or a folder outside git keeps the recorded folder and transcript, gone or not', () => {
    const home = realpathSync(mkdtempSync(join(tmpdir(), 'home-')))
    const plain = realpathSync(mkdtempSync(join(tmpdir(), 'plain-')))
    const wt = join(realpathSync(dir), 'wt')
    mkdirSync(wt)
    decide([...S, 'register', '--cwd', wt])
    const db = openStore(join(dir, 'board.db'))
    db.prepare('UPDATE sessions SET transcript = ? WHERE id = ?').run('/t/s1.jsonl', 's1')
    const row = (): unknown => db.prepare('SELECT cwd, transcript FROM sessions WHERE id = ?').get('s1')
    const start = (cwd: string): unknown => decide(['hook', 'session-start'], { HOME: home }, JSON.stringify({ session_id: 's1', cwd, transcript_path: join(cwd, 'x.jsonl') })).code
    expect([start(home), row()]).toEqual([0, { cwd: wt, transcript: '/t/s1.jsonl' }])
    expect([start(plain), row()]).toEqual([0, { cwd: wt, transcript: '/t/s1.jsonl' }])
    rmSync(wt, { recursive: true })
    expect([start(home), row()]).toEqual([0, { cwd: wt, transcript: '/t/s1.jsonl' }])
    db.close()
  })

  it('session-start in a git folder for a session with no folder yet registers it there, as before', () => {
    const repo = realpathSync(mkdtempSync(join(tmpdir(), 'repo-')))
    execFileSync('git', ['init', '-q', '-b', 'KA-3-fix'], { cwd: repo })
    decide(['hook', 'session-start'], {}, JSON.stringify({ session_id: 'fresh', cwd: repo, transcript_path: '/t/fresh.jsonl' }))
    const db = openStore(join(dir, 'board.db'))
    expect(db.prepare('SELECT cwd, branch, ticket, transcript FROM sessions WHERE id = ?').get('fresh')).toEqual({ cwd: repo, branch: 'KA-3-fix', ticket: 'KA-3', transcript: '/t/fresh.jsonl' })
    db.close()
  })

  it('register --parent nests this session under another one, by the start of its id', () => {
    decide(['--session', 'lead-session-1', 'register'])
    const out = JSON.parse(decide([...S, 'register', '--parent', 'lead-sess']).out)
    expect(out.parent_id).toBe('lead-session-1')
  })

  it('Discuss: post and propose refuse and nothing is posted; Decide posts again', () => {
    decide([...S, 'register'])
    const db = openStore(join(dir, 'board.db'))
    db.prepare("UPDATE sessions SET autonomy = ? WHERE id = 's1'").run(JSON.stringify({ mode: 'ask', items: [], plan: false, discuss: true }))
    const r = decide([...S, 'post', '--ticket', 'ABC-1', '--id', 'D1', '--question', 'Q?', '--option', 'A', '--option', 'B'])
    expect([r.code === 0, r.err]).toEqual([false, expect.stringContaining('this session is in Discuss mode: nothing is posted')])
    expect(decide([...S, 'autonomy']).out).toContain('Mode: Discuss.')
    expect(db.prepare('SELECT COUNT(*) AS n FROM decisions').get()).toEqual({ n: 0 })
    db.prepare("UPDATE sessions SET autonomy = ? WHERE id = 's1'").run(JSON.stringify({ mode: 'ask', items: [], plan: false, discuss: false }))
    expect(decide([...S, 'post', '--ticket', 'ABC-1', '--id', 'D1', '--question', 'Q?', '--option', 'A', '--option', 'B']).out).toContain('ABC-1/D1')
  })

  it('autonomy: an item handed to Claude is settled at once and recorded; others wait; locked ones always ask', async () => {
    decide([...S, 'register'])
    const post = (...extra: string[]): string => decide([...S, 'post', '--ticket', 'ABC-1', ...extra]).out
    // Ask as you go (the default): naming the item changes nothing.
    expect(post('--id', 'D1', '--question', 'Name?', '--recommend', 'GiftCard :: matches the table', '--item', 'impl.details')).toBe('ABC-1/D1\nwaits for the user: impl.details is not handed to Claude in this session')
    const db = openStore(join(dir, 'board.db'))
    setAutonomy(db, 's1', { mode: 'planFirst' })
    // Autonomy is paused unless Claude Code itself is in Auto mode.
    expect(post('--id', 'D7', '--question', 'Paused?', '--recommend', 'x', '--item', 'impl.details').split('\n')[1]).toBe('waits for the user: Claude Code is in an unknown mode, not Auto: autonomy is paused')
    db.prepare("UPDATE sessions SET mode = 'auto' WHERE id = 's1'").run()
    // Plan first: until the plan card is approved, even a handed-over item waits.
    expect(post('--id', 'D8', '--question', 'Early?', '--recommend', 'x', '--item', 'impl.details').split('\n')[1]).toBe('waits for the user: Plan first: the plan is not approved yet; post it with signoff plan and wait for the answer')
    writeFileSync(join(dir, 'plan.md'), '1. Add GiftCard\n2. Redeem at checkout\n')
    expect(decide([...S, 'plan', '--ticket', 'ABC-1', '--id', 'D9', '--file', 'plan.md']).out).toBe('ABC-1/D9')
    expect(db.prepare("SELECT action, draft, autonomy_item AS item FROM decisions WHERE id = 'ABC-1/D9'").get()).toEqual({ action: 'consent', draft: '1. Add GiftCard\n2. Redeem at checkout', item: 'plan' })
    answer(db, 'ABC-1/D9', 'Approve', 'you')
    // SIGNOFF-61: an approval the app did not sign is not the user's (anything can write that row). Still waits.
    const a = await running()
    const postA = async (...extra: string[]): Promise<string> => (await decideAsync([...S, 'post', '--ticket', 'ABC-1', ...extra])).out
    expect((await postA('--id', 'D10', '--question', 'Forged plan?', '--recommend', 'x', '--item', 'impl.details')).split('\n')[1]).toBe('waits for the user: Plan first: the plan is not approved yet; post it with signoff plan and wait for the answer')
    // The app opened the plan card again; the user approves it there, which the app signs.
    expect(db.prepare("SELECT status FROM decisions WHERE id = 'ABC-1/D9'").get()).toEqual({ status: 'open' })
    db.transaction(() => { answer(db, 'ABC-1/D9', 'Approve', 'board'); a.signer.sign(db, 'decision', 'ABC-1/D9', 'window') })()
    expect(await postA('--id', 'D2', '--question', 'Helper name?', '--recommend', 'redeem! :: one verb', '--item', 'impl.details')).toBe('ABC-1/D2\nsettled by claude (Plan first, then run): go ahead, no need to wait')
    expect(db.prepare("SELECT status, answer, answered_by, autonomy_item AS item FROM decisions WHERE id = 'ABC-1/D2'").get()).toEqual({ status: 'answered', answer: 'redeem! :: one verb', answered_by: 'claude (Plan first, then run)', item: 'impl.details' })
    expect((await postA('--id', 'D3', '--question', 'Commit?', '--action', 'consent', '--item', 'ship.commit')).split('\n')[1]).toBe('settled by claude (Plan first, then run): go ahead, no need to wait')
    expect((db.prepare("SELECT answer FROM decisions WHERE id = 'ABC-1/D3'").get() as { answer: string }).answer).toBe('Approve')
    expect((await postA('--id', 'D4', '--question', 'Push?', '--action', 'consent', '--item', 'ship.push')).split('\n')[1]).toBe('waits for the user: ship.push is not handed to Claude in this session')
    setAutonomy(db, 's1', { mode: 'full' })
    expect((await postA('--id', 'D5', '--question', 'Merge?', '--action', 'consent', '--item', 'lock.merge')).split('\n')[1]).toBe('waits for the user: lock.merge always asks')
    expect((await decideAsync([...S, 'post', '--ticket', 'ABC-1', '--id', 'D6', '--question', 'x', '--item', 'impl.nope'])).err).toBe('signoff: unknown autonomy item: impl.nope')
  })

  it('autonomy: with impl.reviews handed over, a proposal is accepted at once and says so', async () => {
    decide([...S, 'register'])
    const db = openStore(join(dir, 'board.db'))
    setAutonomy(db, 's1', { mode: 'planFirst' })
    db.prepare("UPDATE sessions SET mode = 'auto' WHERE id = 's1'").run()
    postDecision(db, { ticket: 'ABC-1', number: 'D1', session: 's1', question: 'Approve the plan?', action: 'consent', item: 'plan' })
    answer(db, 'ABC-1/D1', 'Approve', 'you')
    ;(await running()).signer.sign(db, 'decision', 'ABC-1/D1', 'window') // the plan approval is the user's: signed by the app
    writeFileSync(join(dir, 'p.diff'), '# a.rb  (new)\n+x\n')
    expect((await decideAsync([...S, 'propose', '--ticket', 'ABC-1', '--title', 'PR 1', '--patch', 'p.diff'])).out).toBe('R-1\n  C1 a.rb\naccepted by claude (Plan first, then run): apply it now, no need to wait')
    expect(decide(['review', '--id', 'R-1']).out).toBe('R-1 [accepted] PR 1\n  overall note: Accepted by claude (Plan first, then run)\n  C1 a.rb: accept')
  })

  it('propose: unlabelled summary points are refused and nothing is posted (SIGNOFF-44-REVIEW/D4)', () => {
    writeFileSync(join(dir, 'p.diff'), '# a.rb  (new)\n+x\n')
    writeFileSync(join(dir, 's.md'), 'Why:\n- [verified a.rb:1] adds x\n- probably fine\n  - [inferred] nested is labelled\n')
    const r = decide([...S, 'propose', '--ticket', 'ABC-1', '--title', 'PR 1', '--patch', 'p.diff', '--summary-file', 's.md'])
    expect([r.code, r.err]).toEqual([1, 'signoff: each summary point starts with [verified <file:line or test>] or [inferred]; not labelled:\n  - probably fine'])
    expect(decide(['list']).out).not.toContain('R-1')
    writeFileSync(join(dir, 's.md'), 'Why:\n- [verified a.rb:1] adds x\n- [inferred] callers are internal\n')
    expect(decide([...S, 'propose', '--ticket', 'ABC-1', '--title', 'PR 1', '--patch', 'p.diff', '--summary-file', 's.md']).code).toBe(0)
  })

  it('propose: a sensitive change waits for the user even under Full auto; Claude can mark one too; others still auto-accept (D1, D2)', () => {
    decide([...S, 'register'])
    const db = openStore(join(dir, 'board.db'))
    setAutonomy(db, 's1', { mode: 'full' })
    db.prepare("UPDATE sessions SET mode = 'auto' WHERE id = 's1'").run()
    writeFileSync(join(dir, 'm.diff'), '# db/migrate/2026_add_x.rb  (new)\n+add_column :x, :y\n')
    expect(decide([...S, 'propose', '--ticket', 'ABC-1', '--title', 'Mig', '--patch', 'm.diff', '--assumption', 'table is small']).out)
      .toBe('R-1\n  C1 db/migrate/2026_add_x.rb\nsensitive (migration): waits for the user')
    expect(decide(['review', '--id', 'R-1']).out).toBe('R-1 [open] Mig\n  C1 db/migrate/2026_add_x.rb: pending')
    writeFileSync(join(dir, 'p.diff'), '# app/x.rb  (new)\n+x = 1\n')
    expect(decide([...S, 'propose', '--ticket', 'ABC-2', '--title', 'Mine', '--patch', 'p.diff', '--sensitive', 'app/x.rb: merchant contract, Acme tier']).out)
      .toBe('R-2\n  C1 app/x.rb\nsensitive (claude): waits for the user')
    expect(decide([...S, 'propose', '--ticket', 'ABC-3', '--title', 'Plain', '--patch', 'p.diff', '--assumption', 'x is unused']).out)
      .toBe('R-3\n  C1 app/x.rb\naccepted by claude (Full auto): apply it now, no need to wait')
    // No checks list any more: sensitive reviews record why, and nothing to tick (the user removed that section).
    const rows = db.prepare('SELECT id, sensitive, checks FROM reviews ORDER BY id').all() as { id: string; sensitive: string | null; checks: string | null }[]
    expect(rows.map((r) => [r.id, r.sensitive && JSON.parse(r.sensitive), r.checks])).toEqual([
      ['R-1', [{ area: 'migration', why: ['db/migrate/2026_add_x.rb'] }], null],
      ['R-2', [{ area: 'claude', why: ['app/x.rb: merchant contract, Acme tier'] }], null],
      ['R-3', null, null]
    ])
  })

  it('an action says what kind it is; a sensitive label names a file (SIGNOFF-72)', () => {
    const ask = (...more: string[]): { out: string; err: string; code: number } => decide([...S, 'post', '--ticket', 'ABC-1', '--id', 'D1', '--question', 'Go?', '--action', 'consent', '--force', ...more])
    const refused = ask()
    expect([refused.code, refused.err]).toEqual([1, expect.stringContaining('say what kind of action this is with --item')])
    for (const id of ['ship.commit', 'ship.build', 'lock.deploy', 'none']) expect(refused.err).toContain(`  ${id}: `)
    expect(ask('--item', 'none').out).toBe('ABC-1/D1')
    expect(ask('--item', 'ship.commit, lock.deploy').out).toBe('ABC-1/D1\nwaits for the user: lock.deploy always asks')
    writeFileSync(join(dir, 'p.diff'), '# app/x.rb  (new)\n+x = 1\n')
    const vague = decide([...S, 'propose', '--ticket', 'ABC-1', '--title', 'T', '--patch', 'p.diff', '--sensitive', 'Changes something important'])
    expect([vague.code, vague.err]).toEqual([1, expect.stringContaining('--sensitive names a file of this change')])
  })

  it('"stop asking" holds for every worktree of that project, and only for it (SIGNOFF-72)', () => {
    const git = (cwd: string, ...a: string[]): void => void execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd })
    const [shop, blog, tree] = ['shop', 'blog', 'shop-tree'].map((n) => join(realpathSync(dir), n))
    for (const r of [shop, blog]) { mkdirSync(r); git(r, 'init', '-q'); git(r, 'commit', '-q', '--allow-empty', '-m', 'x') }
    git(shop, 'worktree', 'add', '-q', tree)
    decide([...S, 'register'])
    const db = openStore(join(dir, 'board.db'))
    saveSettings(db, { standing: [{ project: shop, item: 'ship.commit', on: true, since: '2027-01-01' }] })
    let n = 0
    const from = (cwd: string, item: string): string => {
      db.prepare("UPDATE sessions SET mode = 'auto', cwd = ? WHERE id = 's1'").run(cwd)
      return decide([...S, 'post', '--ticket', 'ABC-1', '--id', `D${++n}`, '--question', 'Go?', '--action', 'consent', '--item', item]).out.split('\n')[1]
    }
    const settled = 'settled by claude (you said to stop asking for this here): go ahead, no need to wait'
    expect([from(shop, 'ship.commit'), from(tree, 'ship.commit')]).toEqual([settled, settled])
    expect([from(blog, 'ship.commit'), from(shop, 'ship.commit,ship.push')]).toEqual(['waits for the user: ship.commit is not handed to Claude in this session', 'waits for the user: ship.push is not handed to Claude in this session'])
  })

  it('propose: with a code graph, lists what else the change affects; a broken graph is said, not fatal (SIGNOFF-46-GRAPH)', () => {
    const repo = realpathSync(dir)
    execFileSync('git', ['init', '-q'], { cwd: repo })
    mkdirSync(join(repo, 'graphify-out'))
    writeFileSync(join(repo, 'graphify-out', 'graph.json'), JSON.stringify({
      nodes: [{ id: 'm', label: 'migrate()', source_file: 'db/migrate/x.rb' }, { id: 'svc', label: 'svc.rb', source_file: 'app/svc.rb' }],
      edges: [{ source: 'svc', target: 'm', relation: 'calls' }]
    }))
    const bin = join(repo, 'bin')
    mkdirSync(bin)
    writeFileSync(join(bin, 'graphify'), '#!/bin/sh\necho "$@" >> "$GRAPHIFY_LOG"\n[ -n "$GRAPHIFY_FAIL" ] && { echo "graph broke" >&2; exit 1; }\nexit 0\n')
    runnable(join(bin, 'graphify'))
    const env = { PATH: pathWith(bin, process.env.PATH), GRAPHIFY_LOG: join(repo, 'g.log') }
    decide([...S, 'register', '--cwd', repo], env)
    writeFileSync(join(repo, 'm.diff'), '# db/migrate/x.rb  (new)\n+add_column :x, :y\n')
    expect(decide([...S, 'propose', '--ticket', 'ABC-1', '--title', 'Mig', '--patch', 'm.diff'], env).out)
      .toBe('R-1\n  C1 db/migrate/x.rb\nalso affects 1 file outside the diff (code graph)\nsensitive (migration): waits for the user')
    expect(readFileSync(join(repo, 'g.log'), 'utf8')).toBe(`update ${repo} --no-cluster\n`)
    expect(readFileSync(join(repo, '.git', 'info', 'exclude'), 'utf8')).toContain('graphify-out/')
    const db = openStore(join(dir, 'board.db'))
    const row = db.prepare("SELECT impact, checks FROM reviews WHERE id = 'R-1'").get() as { impact: string; checks: string | null }
    expect(JSON.parse(row.impact).files).toEqual([{ file: 'app/svc.rb', via: ['migrate() (calls)'] }])
    expect(row.checks).toBeNull()
    const failed = decide([...S, 'propose', '--ticket', 'ABC-2', '--title', 'Mig 2', '--patch', 'm.diff'], { ...env, GRAPHIFY_FAIL: '1' })
    expect(failed.out.split('\n').slice(0, 3)).toEqual(['R-2', '  C1 db/migrate/x.rb', expect.stringMatching(/^code graph not used: Command failed: .*graphify(\.exe)? update/)])
  })

  it('propose: lists related paths not changed, the other callers of what the diff calls (SIGNOFF-51)', () => {
    const repo = realpathSync(dir)
    execFileSync('git', ['init', '-q'], { cwd: repo })
    mkdirSync(join(repo, 'graphify-out'))
    writeFileSync(join(repo, 'graphify-out', 'graph.json'), JSON.stringify({
      nodes: [{ id: 'pay', label: 'charge()', source_file: 'app/pay.rb' }, { id: 'otp', label: 'verify()', source_file: 'app/otp.rb' }, { id: 'refund', label: 'refund()', source_file: 'app/refund.rb' }],
      edges: [{ source: 'pay', target: 'otp', relation: 'calls' }, { source: 'refund', target: 'otp', relation: 'calls' }]
    }))
    const bin = join(repo, 'bin')
    mkdirSync(bin)
    writeFileSync(join(bin, 'graphify'), '#!/bin/sh\nexit 0\n')
    runnable(join(bin, 'graphify'))
    const env = { PATH: pathWith(bin, process.env.PATH) }
    decide([...S, 'register', '--cwd', repo], env)
    writeFileSync(join(repo, 'p.diff'), '# app/pay.rb\n@@ -1 +1 @@\n-a\n+b\n')
    expect(decide([...S, 'propose', '--ticket', 'ABC-1', '--title', 'Pay', '--patch', 'p.diff'], env).out)
      .toBe('R-1\n  C1 app/pay.rb\nalso affects 0 files outside the diff (code graph)\nrelated paths not changed: 1 file call what your diff calls; intended? (code graph)')
    const db = openStore(join(dir, 'board.db'))
    expect(JSON.parse((db.prepare("SELECT impact FROM reviews WHERE id = 'R-1'").get() as { impact: string }).impact).related).toEqual({ files: [{ file: 'app/refund.rb', via: ['verify()'] }], more: 0 })
  })

  it('map: add checks the name near the line, then link, prop, trace and show build on the repo map (SIGNOFF-51)', () => {
    const repo = realpathSync(dir)
    execFileSync('git', ['init', '-q'], { cwd: repo })
    mkdirSync(join(repo, 'app'))
    writeFileSync(join(repo, 'app', 'otp.rb'), 'class OtpService\n  EXPIRES_IN = 5\n  def verify(code)\n  end\nend\n')
    writeFileSync(join(repo, 'app', 'orders.rb'), 'class OrdersController\nend\n')
    decide([...S, 'register', '--cwd', repo])
    expect(decide([...S, 'map', 'add', '--name', 'OtpService', '--kind', 'service', '--file', 'app/otp.rb', '--line', '1', '--about', 'One-time codes']).out).toBe('#1 OtpService: verified (app/otp.rb:1)')
    expect(decide([...S, 'map', 'add', '--name', 'Mailer', '--kind', 'client', '--file', join(repo, 'app/orders.rb'), '--line', '1']).out).toBe('#2 Mailer: inferred (Mailer is not within 5 lines of app/orders.rb:1)')
    expect(decide([...S, 'map', 'add', '--name', 'OrdersController', '--kind', 'endpoint', '--file', 'app/orders.rb', '--line', '1', '--module', 'Orders']).out).toBe('#3 OrdersController: verified (app/orders.rb:1)')
    expect(decide([...S, 'map', 'add', '--name', 'X', '--kind', 'widget', '--file', 'a', '--line', '1'])).toMatchObject({ code: 2, err: 'signoff: --kind is one of endpoint, service, table, job, client, screen, other' })
    expect(decide([...S, 'map', 'link', '--from', 'OrdersController', '--to', '1', '--label', 'verify']).out).toBe('link 1: OrdersController -> 1 (verify)')
    expect(decide([...S, 'map', 'prop', '--entity', 'OtpService', '--key', 'expiry', '--label', 'Expires after', '--value', '5', '--options', '3,5,10', '--bind', 'app/otp.rb:2']).out).toBe('expiry = 5 @ app/otp.rb:2')
    expect(decide([...S, 'map', 'trace', '--title', 'Verify a code', '--step', 'OrdersController :: POST /verify', '--step', 'OtpService :: verify']).out).toBe('trace 1: Verify a code (2 steps, inferred)')
    expect(decide([...S, 'map', 'trace', '--title', 'Bad', '--step', 'Nobody :: x', '--step', 'OtpService :: y'])).toMatchObject({ code: 1, err: 'signoff: no map entity named Nobody in this repo (signoff map show lists them)' })
    expect(decide([...S, 'map', 'show']).out).toBe([
      `Project map of ${repo}: 3 entities, 1 links (inferred = not checked in code)`,
      'Orders/', '  #3 endpoint OrdersController  app/orders.rb:1', '      -> OtpService (verify)',
      'app/', '  #1 service OtpService  app/otp.rb:1  One-time codes', '      expiry = 5 @ app/otp.rb:2', '  #2 client Mailer  app/orders.rb:1  [inferred]',
      'trace Verify a code [inferred]: OrdersController :: POST /verify  >  OtpService :: verify'
    ].join('\n'))
    expect(decide([...S, 'map', 'draw'])).toMatchObject({ code: 2, err: 'signoff: signoff map add | link | prop | trace | show' })
  })

  it('map: a session in a folder that holds several repos uses --repo, and says so when it is missing (SIGNOFF-51)', () => {
    const parent = realpathSync(dir)
    const repo = join(parent, 'svc')
    mkdirSync(join(repo, 'app'), { recursive: true })
    execFileSync('git', ['init', '-q'], { cwd: repo })
    writeFileSync(join(repo, 'app', 'otp.rb'), 'class OtpService\nend\n')
    decide([...S, 'register', '--cwd', parent])
    expect(decide([...S, 'map', 'show'])).toMatchObject({ code: 1, err: `signoff: not in a git repo: ${parent} (run it inside the repo, or pass --repo <path>)` })
    expect(decide([...S, 'map', 'show', '--repo', join(parent, 'nope')])).toMatchObject({ code: 1, err: `signoff: not a git repo: ${join(parent, 'nope')}` })
    expect(decide([...S, 'map', 'add', '--repo', repo, '--name', 'OtpService', '--kind', 'service', '--file', 'app/otp.rb', '--line', '1']).out).toBe('#1 OtpService: verified (app/otp.rb:1)')
    expect(decide([...S, 'map', 'show', '--repo', repo]).out.split('\n')[0]).toBe(`Project map of ${repo}: 1 entities, 0 links (inferred = not checked in code)`)
  })

  it('map add --suggested --reason records a candidate; show lists suggestions apart (SIGNOFF-51)', () => {
    const repo = realpathSync(dir)
    execFileSync('git', ['init', '-q'], { cwd: repo })
    mkdirSync(join(repo, 'app'))
    writeFileSync(join(repo, 'app', 'otp.rb'), 'class OtpService\nend\n')
    writeFileSync(join(repo, 'app', 'refund.rb'), 'class RefundService\nend\n')
    decide([...S, 'register', '--cwd', repo])
    expect(decide([...S, 'map', 'add', '--name', 'OtpService', '--kind', 'service', '--file', 'app/otp.rb', '--line', '1']).out).toBe('#1 OtpService: verified (app/otp.rb:1)')
    expect(decide([...S, 'map', 'add', '--name', 'RefundService', '--kind', 'service', '--file', 'app/refund.rb', '--line', '1', '--suggested', '--reason', 'also sends codes']).out)
      .toBe('#2 RefundService: suggested, verified (app/refund.rb:1)')
    expect(decide([...S, 'map', 'add', '--name', 'X', '--kind', 'service', '--file', 'app/otp.rb', '--line', '1', '--suggested'])).toMatchObject({ code: 2, err: 'signoff: --reason is required' })
    expect(decide([...S, 'map', 'add', '--name', 'X', '--kind', 'service', '--file', 'app/otp.rb', '--line', '1', '--reason', 'why'])).toMatchObject({ code: 2, err: 'signoff: --reason goes with --suggested' })
    expect(decide([...S, 'map', 'show']).out).toBe([
      `Project map of ${repo}: 1 entities, 0 links (inferred = not checked in code)`, 'app/', '  #1 service OtpService  app/otp.rb:1',
      'Suggested, waiting for the user to accept or dismiss (1):', '  #2 service RefundService  app/refund.rb:1  why: also sends codes'
    ].join('\n'))
    const db = openStore(join(dir, 'board.db'))
    expect(db.prepare('SELECT name, status, reason FROM map_entities ORDER BY id').all()).toEqual([
      { name: 'OtpService', status: 'accepted', reason: null }, { name: 'RefundService', status: 'suggested', reason: 'also sends codes' }
    ])
  })

  it('hook session-start tells a God mode session to keep the map, only while the beta and the session have it on (SIGNOFF-51)', () => {
    const brief = (): string => JSON.parse(decide(['hook', 'session-start'], {}, JSON.stringify({ session_id: 'g1', cwd: dir })).out).hookSpecificOutput.additionalContext
    expect(brief()).not.toContain(GOD_MODE_BRIEF)
    const db = openStore(join(dir, 'board.db'))
    saveSettings(db, { betaGodMode: true })
    expect(brief()).toContain(GOD_MODE_BRIEF)
    setGodMode(db, 'g1', false)
    expect(brief()).not.toContain(GOD_MODE_BRIEF)
    db.close()
  })

  it('signoff graph: only the read-only commands, against this repo\'s graph; says when there is none', () => {
    expect(decide(['graph', 'extract', '.']).err).toBe('signoff: signoff graph query|explain|path|affected ...   asks the code graph of this repo')
    execFileSync('git', ['init', '-q'], { cwd: dir })
    const bin = join(dir, 'bin')
    mkdirSync(bin)
    writeFileSync(join(bin, 'graphify'), '#!/bin/sh\necho "ran: $@"\n')
    runnable(join(bin, 'graphify'))
    const env = { PATH: pathWith(bin, process.env.PATH) }
    expect(decide(['graph', 'query', 'refund'], env).err).toBe('signoff: no code graph for this repo yet (the user builds it in Settings → Code graph)')
    mkdirSync(join(dir, 'graphify-out'))
    writeFileSync(join(dir, 'graphify-out', 'graph.json'), '{"nodes":[],"edges":[]}')
    const top = realpathSync(dir)
    // The update before it runs quietly; only the answer is printed.
    expect(decide(['graph', 'affected', 'Refund'], env).out).toBe(`ran: affected Refund --graph ${top}/graphify-out/graph.json`)
  })

  it('register for another session never takes this process tty or pid', () => {
    const out = JSON.parse(decide(['--session', 'someone-else', 'register']).out)
    expect([out.tty, out.pid]).toEqual([null, null])
  })

  it('hook session-start registers the session and hands over the ticket decisions', () => {
    spawnSync('git', ['init', '-q', '-b', 'feat/abc-12-login'], { cwd: dir })
    decide([...S, 'post', '--ticket', 'ABC-12', '--id', 'D1', '--question', 'Q?'])
    const r = decide(['hook', 'session-start'], {}, JSON.stringify({ session_id: 's2', cwd: dir, source: 'startup' }))
    expect(r.code).toBe(0)
    expect(JSON.parse(r.out)).toEqual({ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext:
      '# Signoff AI session\nRegistered on the board as session s2.\n' +
      'Ticket: ABC-12. Decisions on the board for it (cite them by id; do not re-ask settled ones):\nABC-12/D1 [open] Q?' +
      '\n\nAutonomy: Ask as you go. Nothing is handed to you: every decision and action waits for the user.' } })
  })

  it('hook session-start leaves a ready mark for this run (the chat types only after it); compact does not', () => {
    const at = (): unknown => {
      const db = openStore(join(dir, 'board.db'))
      const r = db.prepare('SELECT status, at_ms FROM session_activity WHERE session_id = ?').get('s4') as { status: string; at_ms: number } | undefined
      db.close()
      return r
    }
    const before = Date.now()
    decide(['hook', 'session-start'], {}, JSON.stringify({ session_id: 's4', cwd: dir, source: 'resume' }))
    const ready = at() as { status: string; at_ms: number }
    expect(ready.status).toBe('idle')
    expect(ready.at_ms).toBeGreaterThanOrEqual(before)
    decide(['hook', 'session-start'], {}, JSON.stringify({ session_id: 's4', cwd: dir, source: 'compact' }))
    expect(at()).toEqual(ready)
  })

  it('hook session-start without an issue key asks Claude to set one', () => {
    const r = decide(['hook', 'session-start'], {}, JSON.stringify({ session_id: 's3', cwd: dir }))
    expect(JSON.parse(r.out).hookSpecificOutput.additionalContext).toBe('# Signoff AI session\nRegistered on the board as session s3.\n' +
      'Ticket: none (the branch has no issue key). Set one before posting: signoff register --ticket <KEY>' +
      '\n\nAutonomy: Ask as you go. Nothing is handed to you: every decision and action waits for the user.')
  })

  it('signoff monitor starts a watch only when after.monitor is handed to the session', () => {
    decide([...S, 'register'])
    const r = decide([...S, 'monitor'])
    expect([r.code, r.out]).toEqual([1, 'waits for the user: after.monitor is not handed to Claude in this session; they start it from Ship'])
  })

  it('signoff autonomy prints what the session may settle itself', () => {
    decide([...S, 'register'])
    expect(decide([...S, 'autonomy']).out).toBe('Autonomy: Ask as you go. Nothing is handed to you: every decision and action waits for the user.')
    setAutonomy(openStore(join(dir, 'board.db')), 's1', { items: ['impl.fixes', 'ship.commit'] })
    expect(decide([...S, 'autonomy']).out).toBe('Autonomy: Custom. You may settle these yourself (name them with --item): impl.fixes, ship.commit. Everything else waits for the user. This applies only while your Claude Code mode is Auto.')
  })

  it('hook stop delivers queued messages once and never blocks twice', () => {
    const stop = (active = false): { code: number; out: string } => decide(['hook', 'stop'], {}, JSON.stringify({ session_id: 's1', stop_hook_active: active }))
    expect(stop()).toMatchObject({ code: 0, out: '' })
    decide([...S, 'register'])
    const db = openStore(join(dir, 'board.db'))
    queueMessage(db, 's1', 'look at D1', 'board')
    db.close()
    expect(stop(true)).toMatchObject({ code: 0, out: '' })
    // A helper agent of the session stops: the message is the session's own and stays queued for it.
    expect(decide(['hook', 'stop'], {}, JSON.stringify({ session_id: 's1', agent_id: 'a1', agent_type: 'general-purpose' }))).toMatchObject({ code: 0, out: '' })
    expect(JSON.parse(stop().out)).toEqual({ decision: 'block', reason: 'Messages from the decision board (sent by the user):\n\nlook at D1' })
    expect(stop()).toMatchObject({ code: 0, out: '' })
  })

  it('hook session-start --terminal hands over the protocol and profile for sessions outside the app', () => {
    const res = join(__dirname, '../../../resources')
    const r = decide(['hook', 'session-start', '--terminal'], { DECISION_IDE_RESOURCES: res }, JSON.stringify({ session_id: 's9', cwd: dir }))
    const ctx = JSON.parse(r.out).hookSpecificOutput.additionalContext as string
    expect(ctx.startsWith('# Decision protocol')).toBe(true)
    expect(ctx).toContain('## The user: developer')
    expect(ctx).toContain('# Signoff AI session\nRegistered on the board as session s9.')
    expect(decide(['hook', 'session-start', '--terminal'], { DECISION_IDE_APP: '1', DECISION_IDE_RESOURCES: res }, JSON.stringify({ session_id: 's8', cwd: dir }))).toMatchObject({ code: 0, out: '' })
    expect(decide(['hook', 'session-start', '--terminal'], {}, JSON.stringify({ session_id: 's9', cwd: dir }))).toMatchObject({ code: 1, err: 'signoff hook: --terminal needs DECISION_IDE_RESOURCES (set by the decide launcher)' })
  })

  it('hook permission: the app files the prompt and signs your answer; no answer in time, or no app, leaves it to the terminal', async () => {
    decide([...S, 'register'])
    const a = await running()
    const db = openStore(join(dir, 'board.db'))
    const input = (cmd: string): string => JSON.stringify({ session_id: 's1', tool_name: 'Bash', tool_input: { command: cmd }, tool_use_id: 'tu' })
    const pending = (): { id: string }[] => db.prepare("SELECT id FROM approvals WHERE status = 'pending'").all() as { id: string }[]
    // A standing "allow for this chat" written by something else (SIGNOFF-61) allows nothing: the prompt still waits.
    db.prepare("INSERT INTO approvals (id, session_id, tool_name, input, status, scope, result, created_at) VALUES ('P-1', 's1', 'Bash', ?, 'allowed', 'chat', 'x', 't')").run(JSON.stringify({ command: 'npm test' }))
    const asked = decideAsync(['hook', 'permission'], {}, input('npm test'))
    for (let i = 0; i < 100 && !pending().length; i++) await new Promise((r) => setTimeout(r, 50))
    a.desk.answer(pending()[0].id, { allow: true, scope: 'chat' })
    const allowed = { hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'allow', updatedInput: { command: 'npm test' } } } }
    expect(JSON.parse((await asked).out)).toEqual(allowed)
    // Yours, so it stands: the same call is answered at once.
    expect(JSON.parse((await decideAsync(['hook', 'permission'], {}, input('npm test'))).out)).toEqual(allowed)
    const r = await decideAsync(['hook', 'permission'], { DECISION_IDE_PERMISSION_WAIT_MS: '300' }, input('rm -rf build'))
    expect(r).toMatchObject({ code: 0, out: '' })
    expect(db.prepare("SELECT status FROM approvals WHERE input LIKE '%rm -rf build%'").get()).toEqual({ status: 'terminal' })
    // The app is not running: no card, no decision; Claude Code asks in the terminal at once.
    a.stop()
    app = null
    const count = (): number => (db.prepare('SELECT COUNT(*) AS n FROM approvals').get() as { n: number }).n
    const before = count()
    expect(decide(['hook', 'permission'], {}, input('npm test'))).toEqual({ code: 0, out: '', err: '' })
    expect(count()).toBe(before)
    db.close()
  })

  it('post keeps the context points and the cost of a wrong choice; subtask add sets up an unseen ticket', () => {
    decide([...S, 'register', '--ticket', 'ABC-9'])
    expect(decide([...S, 'post', '--ticket', 'ABC-9', '--id', 'D1', '--question', 'Show sessions to partners?', '--context', 'Status is new', '--context', 'Partners lack ids',
      '--option', 'List :: one more endpoint', '--option', 'No list :: smaller', '--recommend', 'List :: needed for polling', '--if-wrong', 'Easy to add later'])).toMatchObject({ code: 0, out: 'ABC-9/D1' })
    expect(decide([...S, 'subtask', 'add', '--ticket', 'ABC-9', '--title', 'Session status'])).toMatchObject({ code: 0, out: 'ABC-9 #1 [planned] Session status' })
    const db = openStore(join(dir, 'board.db'))
    expect(db.prepare("SELECT context, if_wrong FROM decisions WHERE id = 'ABC-9/D1'").get()).toEqual({ context: JSON.stringify(['Status is new', 'Partners lack ids']), if_wrong: 'Easy to add later' })
    expect(db.prepare("SELECT key, folder FROM tickets WHERE key = 'ABC-9'").get()).toEqual({ key: 'ABC-9', folder: realpathSync(dir) })
    db.close()
  })

  it('comment reply records the answer against #cN so it shows by the code', () => {
    const db = openStore(join(dir, 'board.db'))
    const id = Number(db.prepare("INSERT INTO comments (session_id, root, path, start_line, end_line, code, text, status, created_at, updated_at) VALUES ('s1', '/r', 'a.rb', 1, 1, 'x', 'why?', 'sent', 't', 't')").run().lastInsertRowid)
    db.close()
    expect(decide([...S, 'comment', 'list'])).toMatchObject({ code: 0, out: `#c${id} a.rb:1-1 why?` })
    expect(decide([...S, 'comment', 'reply', '--id', `c${id}`, '--text', 'Because of the page size.'])).toMatchObject({ code: 0, out: `#c${id} answered` })
    const after = openStore(join(dir, 'board.db'))
    expect(after.prepare('SELECT status, reply FROM comments WHERE id = ?').get(id)).toEqual({ status: 'answered', reply: 'Because of the page size.' })
    after.close()
  })

  it('reply keeps the line breaks of --text-file; --text still works', () => {
    decide([...S, 'register', '--ticket', 'ABC-7'])
    expect(decide([...S, 'post', '--ticket', 'ABC-7', '--id', 'D1', '--question', 'Which limit?']).code).toBe(0)
    writeFileSync(join(dir, 'answer.md'), '- Today: only the US and EU stores use it.\n- The UK store joins with ABC-1.\n')
    expect(decide([...S, 'reply', '--ticket', 'ABC-7', '--id', 'D1', '--text-file', join(dir, 'answer.md')])).toMatchObject({ code: 0, out: 'ok' })
    expect(decide([...S, 'reply', '--ticket', 'ABC-7', '--id', 'D1', '--text', 'One line.'])).toMatchObject({ code: 0, out: 'ok' })
    expect(decide([...S, 'reply', '--ticket', 'ABC-7', '--id', 'D1']).err).toContain('--text is required')
    const db = openStore(join(dir, 'board.db'))
    expect(db.prepare("SELECT who, text FROM decision_thread WHERE decision_id = 'ABC-7/D1' ORDER BY id").all()).toEqual([
      { who: 's1', text: '- Today: only the US and EU stores use it.\n- The UK store joins with ABC-1.' },
      { who: 's1', text: 'One line.' }
    ])
    db.close()
  })

  it('Stop hook asks once about decisions the chat moved past; settle closes them', () => {
    decide([...S, 'register', '--ticket', 'ABC-8'])
    decide([...S, 'post', '--ticket', 'ABC-8', '--id', 'D1', '--question', 'Which limit?'])
    const db = openStore(join(dir, 'board.db'))
    db.prepare("UPDATE decisions SET created_at = '2026-10-14T09:00:00Z' WHERE id = 'ABC-8/D1'").run()
    db.close()
    const t = join(dir, 'chat.jsonl')
    writeFileSync(t, JSON.stringify({ type: 'user', timestamp: '2026-10-14T10:00:00Z', message: { content: 'just use 5k, skip the card' } }) + '\n')
    const stop = (): string => decide(['hook', 'stop'], {}, JSON.stringify({ session_id: 's1', transcript_path: t })).out
    expect(JSON.parse(stop()).reason).toContain('- ABC-8/D1: Which limit?')
    expect(stop()).toBe('') // asked once
    // Off in Settings: no ask, even for a new stale decision.
    decide([...S, 'post', '--ticket', 'ABC-8', '--id', 'D2', '--question', 'Which currency?'])
    const db2 = openStore(join(dir, 'board.db'))
    db2.prepare("UPDATE decisions SET created_at = '2026-10-14T09:00:00Z' WHERE id = 'ABC-8/D2'").run()
    saveSettings(db2, { tidyDecisions: false })
    db2.close()
    expect(stop()).toBe('')
    expect(decide([...S, 'settle', '--ticket', 'ABC-8', '--id', 'D1', '--text', '5k per day', '--done'])).toMatchObject({ code: 0, out: 'ok' })
    expect(decide([...S, 'list', '--ticket', 'ABC-8']).out).toContain('ABC-8/D1 [applied]')
  })

  it('split reads "Title :: task" pieces; done reports to the lead', () => {
    decide([...S, 'register', '--ticket', 'KA-1'])
    const db = openStore(join(dir, 'board.db'))
    db.prepare("UPDATE sessions SET workflow = 'implement-review' WHERE id = 's1'").run()
    db.close()
    expect(decide([...S, 'split', '--ticket', 'KA-1', '--id', 'D2', '--piece', 'API :: add GET /x :: with paging'])).toMatchObject({ code: 0, out: 'KA-1/D2' })
    expect(decide([...S, 'split', '--ticket', 'KA-1', '--id', 'D3', '--piece', 'no task here'])).toMatchObject({ code: 2, err: 'signoff: --piece needs "Title :: what to do": no task here' })
    const after = openStore(join(dir, 'board.db'))
    expect(JSON.parse((after.prepare("SELECT item FROM decisions WHERE id = 'KA-1/D2'").get() as { item: string }).item).pieces[0]).toEqual({ title: 'API', task: 'add GET /x :: with paging', role: 'implementer' })
    after.close()
  })

  it('hook session-start records where Claude Code saves the conversation and the shared tmux session it runs in', () => {
    decide(['hook', 'session-start'], { DECISION_IDE_TMUX: 'claude-1' }, JSON.stringify({ session_id: 's7', cwd: dir, transcript_path: '/x/s7.jsonl' }))
    const db = openStore(join(dir, 'board.db'))
    expect(db.prepare("SELECT transcript, tmux FROM sessions WHERE id = 's7'").get()).toEqual({ transcript: '/x/s7.jsonl', tmux: 'claude-1' })
    db.close()
  })

  it('hook failures exit 1, never 2', () => {
    expect(decide(['hook', 'stop'], {}, '{}')).toMatchObject({ code: 1, err: 'signoff hook: hook input has no session_id' })
  })

  it('hook activity records live status per session; it never fails the turn (exit 0, error on stderr)', () => {
    openStore(join(dir, 'board.db')).close()
    const act = (event: string, input: object): { code: number; err: string } => decide(['hook', 'activity', event], {}, JSON.stringify({ session_id: 's1', ...input }))
    const row = (): unknown => { const db = openStore(join(dir, 'board.db')); const r = db.prepare('SELECT status, detail FROM session_activity').get(); db.close(); return r }
    expect(act('PreToolUse', { tool_name: 'Bash', tool_input: { command: 'npm test' } })).toMatchObject({ code: 0, err: '' })
    expect(row()).toEqual({ status: 'working', detail: 'Bash: npm test' })
    act('Notification', { notification_type: 'permission_prompt', message: 'Claude needs your permission to use Bash' })
    expect(row()).toEqual({ status: 'waiting', detail: 'permission' })
    act('Stop', {})
    expect(row()).toEqual({ status: 'done', detail: null })
    expect(decide(['hook', 'activity', 'Stop'], {}, '{}')).toEqual({ code: 0, out: '', err: 'signoff hook activity: hook input has no session_id' })
    expect(decide(['hook', 'activity', 'Stop'], { DECISION_IDE_DB: join(dir, 'missing.db') }, '{"session_id":"s1"}')).toMatchObject({ code: 0, err: expect.stringContaining('signoff hook activity:') })
  })

  it('the plugin wrappers (signoff, and decide, its old name) run the app\'s client beside them, never the app binary as Node', async () => {
    const db = openStore(join(dir, 'board.db'))
    await running()
    const env = { PATH: '/usr/bin:/bin', SystemRoot: process.env.SystemRoot ?? '', DECISION_IDE_DB: join(dir, 'board.db'), CLAUDE_CODE_SESSION_ID: 'test-runner' }
    const bin = join(__dirname, '../../../resources/decision-protocol/bin')
    // Windows: Claude Code runs them in Git Bash.
    const runWrapper = (name: string, args: string[], o: Parameters<typeof runAsync>[2]): ReturnType<typeof runAsync> => (WINDOWS ? runAsync(sh(), [join(bin, name), ...args], { ...o, env: { ...o.env, PATH: process.env.PATH! } }) : runAsync(join(bin, name), args, o))
    for (const name of ['signoff', 'decide']) {
      expect(readFileSync(join(bin, name), 'utf8')).not.toContain('ELECTRON_RUN_AS_NODE')
      expect(await runWrapper(name, ['hook', 'activity', 'UserPromptSubmit'], { cwd: dir, env, input: JSON.stringify({ session_id: name, prompt: 'hi' }) })).toEqual({ code: 0, out: '', err: '' })
      expect(await runWrapper(name, ['list'], { cwd: dir, env })).toEqual({ code: 0, out: '', err: '' })
    }
    expect(db.prepare('SELECT session_id, status, detail FROM session_activity ORDER BY session_id').all()).toEqual([{ session_id: 'decide', status: 'working', detail: null }, { session_id: 'signoff', status: 'working', detail: null }])
    db.close()
    // With the app closed a hook does nothing and does not fail; a command says why.
    app!.stop()
    app = null
    expect(await runWrapper('signoff', ['hook', 'stop'], { cwd: dir, env, input: '{}' })).toEqual({ code: 0, out: '', err: '' })
    expect(await runWrapper('signoff', ['list'], { cwd: dir, env })).toEqual({ code: 1, out: '', err: 'signoff: Signoff AI is not running, or was updated and needs a restart. Open or restart the app, then run this again.' })
  })
})

// The developer switch as the app writes it (main/developer-mode.ts), beside the store.
const developerTools = (on: boolean): void => writeFileSync(join(dir, 'developer-tools.json'), JSON.stringify({ on, migrated: false, changedAt: '2026-12-24T10:00:00.000Z' }))

// SIGNOFF-60: add-ons and builds of your copy need developer tools, which only the user turns on.
describe('developer tools off', () => {
  const off = 'signoff: developer tools are off in Signoff AI, so add-ons and builds of your copy do nothing. Only the user can turn them on: Settings → General → Developer tools.'
  it('signoff addon and signoff core say so, and leave no build request behind', () => {
    for (const args of [['addon', 'list'], ['addon', 'check', 'x'], ['core', 'status'], ['core', 'build', '--no-wait']]) expect(decide(args)).toEqual({ code: 1, out: '', err: off })
    developerTools(false)
    expect(decide(['core', 'build', '--no-wait'])).toEqual({ code: 1, out: '', err: off })
    const db = openStore(join(dir, 'board.db'))
    expect(db.prepare("SELECT 1 FROM settings WHERE key = 'coreBuildRequest'").get()).toBeUndefined()
    db.close()
    developerTools(true)
    expect(decide(['addon', 'list'])).toMatchObject({ code: 0, out: `no add-ons in ${join(dir, 'addons')}` })
  })
})

// SIGNOFF-59 step 3: signoff addon check | list, on the add-ons folder beside the store.
describe('signoff addon', () => {
  beforeEach(() => developerTools(true))
  const addon = (id: string, files: Record<string, string>, manifest: Record<string, unknown> = {}): void => {
    mkdirSync(join(dir, 'addons', id), { recursive: true })
    writeFileSync(join(dir, 'addons', id, 'addon.json'), JSON.stringify({ id, name: id, version: '1.0.0', api: 1, entry: 'main.js', permissions: [], description: 'x', ...manifest }))
    for (const [f, text] of Object.entries(files)) writeFileSync(join(dir, 'addons', id, f), text)
  }

  it('check: a good add-on passes, without running it', () => {
    addon('good', {
      'main.js': "// @ts-check\n/** @param {import('../addon-api').SignoffApi} s */\nimport { greet } from './util.js'\nexport function activate(s) { throw new Error('ran') }\n",
      'util.js': 'export const greet = () => "hi" // see https://example.com\n'
    })
    expect(decide(['addon', 'check', 'good'])).toEqual({ code: 0, out: 'good: ok', err: '' })
  })

  it('check: a bad manifest, a syntax error, an unknown permission and bad imports each give a line', () => {
    addon('broken', { 'main.js': 'export function activate(s) { s.x( }\n' })
    expect(decide(['addon', 'check', 'broken'])).toEqual({ code: 1, out: "main.js:1: SyntaxError: Unexpected token '}'", err: '' })
    addon('perm', { 'main.js': 'export function activate() {}\n' }, { permissions: ['network'] })
    expect(decide(['addon', 'check', 'perm'])).toEqual({ code: 1, out: 'addon.json: unknown permission network', err: '' })
    addon('noentry', {}, { entry: 'gone.js' })
    expect(decide(['addon', 'check', 'noentry'])).toEqual({ code: 1, out: 'addon.json: entry gone.js does not exist', err: '' })
    addon('imports', { 'main.js': "import React from 'react'\nimport './missing'\nimport '../other/x.js'\nexport function activate() {}\n" })
    expect(decide(['addon', 'check', 'imports']).out.split('\n')).toEqual([
      'main.js: imports "react": an add-on can import only its own files (./name.js)',
      'main.js: imports "./missing": no such file (give the full name, with .js)',
      'main.js: imports "../other/x.js": it is outside the add-on folder'
    ])
    expect(decide(['addon', 'check', 'nothere'])).toMatchObject({ code: 1, out: `no add-on nothere in ${join(dir, 'addons')}` })
    expect(decide(['addon', 'check'])).toMatchObject({ code: 2, err: 'signoff: signoff addon check <id> | list' })
  })

  // SIGNOFF-61: a code add-on waits until you allowed it in the app's macOS dialog; the CLI only reports that.
  it('list: each add-on with its version and status; the examples folder is not one', () => {
    expect(decide(['addon', 'list']).out).toBe(`no add-ons in ${join(dir, 'addons')}`)
    addon('good', { 'main.js': 'export function activate() {}\n' })
    addon('asks', { 'main.js': 'export function activate() {}\n' }, { permissions: ['files.read'] })
    addon('bad', {}, { entry: 'gone.js' })
    mkdirSync(join(dir, 'addons', 'examples', 'hello'), { recursive: true })
    expect(decide(['addon', 'list'])).toEqual({ code: 0, err: '', out: [
      'asks  v1.0.0  needs-approval (not allowed yet; adds permission files.read)',
      'bad  not loaded: entry gone.js does not exist',
      'good  v1.0.0  needs-approval (not allowed yet)'
    ].join('\n') })
  })
})

// SIGNOFF-59 step 6: signoff core status | build | log, on the private copy beside the store.
describe('signoff core', () => {
  beforeEach(() => developerTools(true))
  it('status before the copy exists; build --no-wait leaves one request for the app; log once there is one', () => {
    expect(decide(['core', 'status'])).toEqual({ code: 0, out: 'no private copy yet (it is made when Customize Signoff opens); source: https://github.com/harshdigi/signoff-ai', err: '' })
    expect(decide(['core', 'log']).err).toBe('signoff: no build log yet (signoff core build)')
    expect(decide(['core', 'build', '--no-wait'])).toEqual({ code: 0, out: 'build requested; the app builds it (it must be running)', err: '' })
    const db = openStore(join(dir, 'board.db'))
    const row = db.prepare("SELECT value FROM settings WHERE key = 'coreBuildRequest'").get() as { value: string }
    db.close()
    expect(JSON.parse(row.value).at).toBeGreaterThan(0)
    mkdirSync(join(dir, 'core-builds'), { recursive: true })
    writeFileSync(join(dir, 'core-builds/build.log'), 'a\nb\nc\n')
    expect(decide(['core', 'log', '--lines', '2']).out).toBe('b\nc')
    expect(decide(['core', 'nope']).code).toBe(2)
  })

  it('status of a copy: base, your commits, the request and the staged build', () => {
    const core = join(dir, 'core')
    mkdirSync(core)
    const g = (...a: string[]): string => execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@t.invalid', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...a], { cwd: core, encoding: 'utf8' }).trim()
    g('init', '-q', '-b', 'mine')
    g('commit', '-q', '--allow-empty', '-m', 'base')
    const base = g('rev-parse', 'HEAD')
    g('commit', '-q', '--allow-empty', '-m', 'mine')
    const db = openStore(join(dir, 'board.db'))
    saveSettings(db, { coreSource: '/src/signoff' })
    db.prepare("INSERT INTO settings (key, value) VALUES ('coreCopy', ?)").run(JSON.stringify({ base, baseVersion: '1.0.8', staged: { sha: 'abcdef1234567890', path: '/x', at: 1 } }))
    db.close()
    decide(['core', 'build', '--no-wait'])
    const out = decide(['core', 'status']).out.split('\n')
    expect(out.slice(0, 4)).toEqual([`copy: ${core} (branch mine, never pushed)`, 'source: /src/signoff', `based on: ${base} (app 1.0.8)`, 'your commits on mine: 1'])
    expect(out[4]).toMatch(/^build requested at .*; waits for the app to take it$/)
    expect(out[5]).toBe('staged: abcdef123456; the user restarts into it from Add-ons ("Restart to use your build")')
  })

  it('status shows why the copy is refused', () => {
    const db = openStore(join(dir, 'board.db'))
    db.prepare("INSERT INTO settings (key, value) VALUES ('coreCopy', ?)").run(JSON.stringify({ blocked: 'This app was built from uncommitted changes.' }))
    db.close()
    expect(decide(['core', 'status']).out.split('\n')).toEqual(['no private copy yet (it is made when Customize Signoff opens); source: https://github.com/harshdigi/signoff-ai', 'refused: This app was built from uncommitted changes.'])
  })
})

// SIGNOFF-60: the user signs off, so a session does not answer its own decisions.
describe('a session does not answer its own decisions', () => {
  // The environment of a command run inside a session the app started (main/protocol.ts, main/chat.ts).
  const inApp = { DECISION_IDE_APP: '1', DECISION_IDE_SESSION: 's1', CLAUDE_CODE_SESSION_ID: 's1' }
  const no = (id: string, why: string): string => `signoff: a session cannot answer its own decision ${id}: ${why}.`
  // An ordinary question: the session is told how to note what the chat decided. Anything else waits for the user.
  const noted = (id: string, why: string): string => {
    const [ticket, number] = id.split('/')
    return `${no(id, why)} If the user settled it in the chat, note that on its card: signoff reply --ticket ${ticket} --id ${number} --text "Settled in the chat: <what was decided>". Then tell the user to confirm it on the card, and keep working from what they said.`
  }
  const waits = (id: string, why: string): string => `${no(id, why)} Wait for the user to answer it on its card.`
  const status = (id: string): string => {
    const db = openStore(join(dir, 'board.db'))
    const r = db.prepare('SELECT status FROM decisions WHERE id = ?').get(id) as { status: string }
    db.close()
    return r.status
  }
  const fullAuto = (mode: string): void => {
    const db = openStore(join(dir, 'board.db'))
    setAutonomy(db, 's1', { mode: 'full' })
    db.prepare('UPDATE sessions SET mode = ? WHERE id = ?').run(mode, 's1')
    db.close()
  }

  it('answer and settle are refused inside a session; from your own terminal answer works once, after you confirm it in the app', async () => {
    decide([...S, 'post', '--ticket', 'ABC-1', '--id', 'D1', '--question', 'Which limit?'])
    const why = "it was posted without an autonomy item (--item), so it is the user's to answer"
    expect(decide(['answer', '--ticket', 'ABC-1', '--id', 'D1', '--text', 'yes'], inApp)).toEqual({ code: 1, out: '', err: noted('ABC-1/D1', why) })
    expect(decide([...S, 'settle', '--ticket', 'ABC-1', '--id', 'D1', '--text', '5k', '--done'], inApp)).toEqual({ code: 1, out: '', err: noted('ABC-1/D1', why) })
    // Any command Claude Code runs carries CLAUDECODE, also in a session started in your own terminal.
    expect(decide(['answer', '--ticket', 'ABC-1', '--id', 'D1', '--text', 'yes'], { CLAUDECODE: '1', CLAUDE_CODE_SESSION_ID: 's1' }).err).toBe(noted('ABC-1/D1', why))
    // Naming another session does not help: the session is the one the command runs in.
    expect(decide(['--session', 'other', 'settle', '--ticket', 'ABC-1', '--id', 'D1', '--text', '5k'], { CLAUDECODE: '1', CLAUDE_CODE_SESSION_ID: 'ghost' }).err).toBe(waits('ABC-1/D1', 'this session is not on the board'))
    expect(status('ABC-1/D1')).toBe('open')
    // The note the refusal asks for goes on the card, and the user's own terminal still answers.
    expect(decide([...S, 'reply', '--ticket', 'ABC-1', '--id', 'D1', '--text', 'Settled in the chat: 5k per day'], inApp)).toMatchObject({ code: 0, out: 'ok' })
    expect(status('ABC-1/D1')).toBe('open')
    // SIGNOFF-61: only the app records an answer of yours. Closed: nothing is recorded.
    expect(decide(['answer', '--ticket', 'ABC-1', '--id', 'D1', '--text', '5k'])).toEqual({ code: 1, out: '', err: 'signoff: Signoff AI is not running, and only the app can record your answer. Open it, then answer on the card or run this again.' })
    expect(status('ABC-1/D1')).toBe('open')
    // Running: it asks you in a dialog. Cancel records nothing; confirm records and signs it.
    const a = await running()
    a.confirm.say = false
    expect(await decideAsync(['answer', '--ticket', 'ABC-1', '--id', 'D1', '--text', '5k'])).toEqual({ code: 1, out: '', err: 'signoff: ABC-1/D1 was not answered: it was not confirmed in Signoff AI' })
    expect(status('ABC-1/D1')).toBe('open')
    a.confirm.say = true
    expect(await decideAsync(['answer', '--ticket', 'ABC-1', '--id', 'D1', '--text', '5k'])).toMatchObject({ code: 0, out: 'ok' })
    expect(a.confirm.asked).toEqual([{ id: 'ABC-1/D1', text: '5k' }, { id: 'ABC-1/D1', text: '5k' }])
    const db = openStore(join(dir, 'board.db'))
    expect([a.signer.who(db, 'decision', 'ABC-1/D1'), db.prepare("SELECT origin FROM signatures WHERE ref = 'ABC-1/D1'").get()]).toEqual(['user', { origin: 'dialog' }])
    db.close()
    expect(await decideAsync(['answer', '--ticket', 'ABC-1', '--id', 'D1', '--text', '6k'])).toEqual({ code: 1, out: '', err: 'signoff: ABC-1/D1 is answered, not open' })
  })

  it('a decision whose kind is handed to Claude can still be settled by the session, while Claude Code is in Auto', () => {
    decide([...S, 'register', '--ticket', 'ABC-2'])
    fullAuto('default')
    // Posted while autonomy is paused (Manual), so it waits.
    expect(decide([...S, 'post', '--ticket', 'ABC-2', '--id', 'D1', '--question', 'Helper name?', '--item', 'impl.details', '--recommend', 'build_quote']).out).toBe('ABC-2/D1\nwaits for the user: Claude Code is in default mode, not Auto: autonomy is paused')
    expect(decide([...S, 'settle', '--ticket', 'ABC-2', '--id', 'D1', '--text', 'build_quote'], inApp).err).toBe(noted('ABC-2/D1', 'Claude Code is in default mode, not Auto: autonomy is paused'))
    fullAuto('auto')
    expect(decide([...S, 'settle', '--ticket', 'ABC-2', '--id', 'D1', '--text', 'build_quote', '--done'], inApp)).toEqual({ code: 0, out: 'ok', err: '' })
    expect(status('ABC-2/D1')).toBe('applied')
  })

  it('a plan, an approval, a terminal action and an always-ask item are never answered by a session, whatever its autonomy', () => {
    decide([...S, 'register', '--ticket', 'ABC-3'])
    fullAuto('auto')
    writeFileSync(join(dir, 'plan.md'), '1. Add the column\n2. Backfill\n')
    expect(decide([...S, 'plan', '--ticket', 'ABC-3', '--id', 'D1', '--file', 'plan.md'], inApp).out).toBe('ABC-3/D1')
    for (const cmd of [['answer', '--ticket', 'ABC-3', '--id', 'D1', '--text', 'Approve'], [...S, 'settle', '--ticket', 'ABC-3', '--id', 'D1', '--text', 'Approve']])
      expect(decide(cmd, inApp)).toEqual({ code: 1, out: '', err: waits('ABC-3/D1', 'only the user approves a plan') })
    decide([...S, 'post', '--ticket', 'ABC-3', '--id', 'D2', '--question', 'Push?', '--action', 'terminal', '--command', 'git push'], inApp)
    expect(decide([...S, 'settle', '--ticket', 'ABC-3', '--id', 'D2', '--text', 'Done'], inApp).err).toBe(waits('ABC-3/D2', 'only the user runs a terminal action'))
    // An approval the session did not get from its autonomy when it posted (an always-ask item never is).
    decide([...S, 'post', '--ticket', 'ABC-3', '--id', 'D3', '--question', 'Merge the pull request?', '--action', 'consent', '--item', 'lock.merge'], inApp)
    expect(decide([...S, 'settle', '--ticket', 'ABC-3', '--id', 'D3', '--text', 'Approve'], inApp).err).toBe(waits('ABC-3/D3', 'only the user approves or declines an action'))
    decide([...S, 'post', '--ticket', 'ABC-3', '--id', 'D4', '--question', 'Delete the old table?', '--item', 'lock.delete'], inApp)
    expect(decide([...S, 'settle', '--ticket', 'ABC-3', '--id', 'D4', '--text', 'Yes'], inApp).err).toBe(waits('ABC-3/D4', 'lock.delete always asks'))
    // SIGNOFF-61, from your own terminal: settle records "decided in the chat", which never counts for these.
    for (const n of ['D1', 'D2', 'D3', 'D4'])
      expect(decide([...S, 'settle', '--ticket', 'ABC-3', '--id', n, '--text', 'Approve']).err).toBe(`signoff: ABC-3/${n} is only the user's to answer: answer it on its card, or run signoff answer (Signoff AI asks you to confirm it)`)
    expect(['D1', 'D2', 'D3', 'D4'].map((n) => status(`ABC-3/${n}`))).toEqual(['open', 'open', 'open', 'open'])
  })

  it('the Stop hook tells the session exactly what to run for a question settled in the chat', () => {
    decide([...S, 'post', '--ticket', 'ABC-4', '--id', 'D1', '--question', 'Which limit?'])
    const db = openStore(join(dir, 'board.db'))
    db.prepare("UPDATE decisions SET created_at = '2026-10-14T09:00:00Z' WHERE id = 'ABC-4/D1'").run()
    db.close()
    const t = join(dir, 'chat.jsonl')
    writeFileSync(t, JSON.stringify({ type: 'user', timestamp: '2026-10-14T10:00:00Z', message: { content: 'just use 5k, skip the card' } }) + '\n')
    const reason = JSON.parse(decide(['hook', 'stop'], inApp, JSON.stringify({ session_id: 's1', transcript_path: t })).out).reason as string
    const command = /signoff reply --ticket ABC-4 --id D1 --text "Settled in the chat: <what was decided>"/.exec(reason)
    expect(command).not.toBeNull()
    // The command it names works inside the session and leaves the card open.
    expect(decide([...S, 'reply', '--ticket', 'ABC-4', '--id', 'D1', '--text', 'Settled in the chat: 5k per day'], inApp)).toMatchObject({ code: 0, out: 'ok' })
    expect(status('ABC-4/D1')).toBe('open')
  })
})

// SIGNOFF-62, step 1: the requirement the user signs before the work, and the result card the app works out.
describe('the requirement and the result', () => {
  const inApp = { DECISION_IDE_APP: '1', DECISION_IDE_SESSION: 's1', CLAUDE_CODE_SESSION_ID: 's1' }
  const REQUIRE = [...S, 'require', '--ticket', 'abc-12', '--id', 'D1', '--goal', 'Customers can pay with a gift card', '--criterion', 'A valid card lowers the total', '--criterion', 'An expired card is refused', '--out-of-scope', 'Buying gift cards']
  const row = (id: string): Record<string, string | null> => {
    const db = openStore(join(dir, 'board.db'))
    const r = db.prepare('SELECT status, kind, action, autonomy_item, answer, draft, question FROM decisions WHERE id = ?').get(id) as Record<string, string | null>
    db.close()
    return r
  }
  // The user answers a card in the app: saved and signed in one go (main/ipc-board.ts board:answer).
  const answerInApp = (a: TestApp, id: string, text: string): void => {
    const db = openStore(join(dir, 'board.db'))
    db.transaction(() => { answer(db, id, text, 'board'); a.signer.sign(db, 'decision', id, 'window') })()
    db.close()
  }
  const builtFile = (text = '- [verified app/models/gift_card.rb:48] redeem! lowers the order total\n- [inferred] Support re-issues lost cards by hand\n'): string => { writeFileSync(join(dir, 'built.md'), text); return 'built.md' }

  it('require posts the requirement card and says it waits; a requirement with no criterion or no goal is refused', async () => {
    expect(decide(REQUIRE)).toEqual({ code: 0, err: '', out: 'ABC-12/D1\nversion 1 of the requirement for ABC-12, 2 criteria: waits for the user. Build nothing against it until they approve (signoff wait --ticket ABC-12 --id D1)' })
    expect(row('ABC-12/D1')).toEqual({
      status: 'open', kind: 'requirement', action: 'consent', autonomy_item: REQUIREMENT_ITEM, answer: null, question: 'Approve the requirement for ABC-12?',
      draft: '# Requirement: ABC-12 (version 1)\n\n**Goal:** Customers can pay with a gift card\n\n## Done means\n1. A valid card lowers the total\n2. An expired card is refused\n\n## Out of scope\n- Buying gift cards'
    })
    expect(decide([...S, 'require', '--ticket', 'ABC-13', '--id', 'D1', '--goal', 'x'])).toMatchObject({ code: 1, err: 'signoff: a requirement needs at least one criterion: --criterion "what must be true when it is done"' })
    expect(decide([...S, 'require', '--ticket', 'ABC-13', '--id', 'D1', '--criterion', 'x'])).toMatchObject({ code: 2, err: 'signoff: --goal is required' })
    // Once the user answered it, the same card cannot carry other criteria.
    const a = await running()
    answerInApp(a, 'ABC-12/D1', 'Approve')
    expect(decide([...REQUIRE, '--criterion', 'Something more'])).toMatchObject({ code: 1, err: 'signoff: ABC-12/D1 is already answered: its requirement cannot be edited. A change is a new version on a new card: signoff require with a new --id' })
    expect(decide([...REQUIRE.map((x) => (x === 'D1' ? 'D2' : x)), '--criterion', 'A used-up card is refused']).out).toMatch(/^ABC-12\/D2\nversion 2 of the requirement for ABC-12, 3 criteria/)
  })

  it('requirement prints the signed requirement and where each criterion stands; unsigned, it says what to do', async () => {
    decide([...S, 'register', '--ticket', 'ABC-12'])
    expect(decide([...S, 'requirement'])).toEqual({ code: 1, out: '', err: 'signoff: no requirement is signed for ABC-12. Post one and wait for the user to approve it: signoff require --ticket ABC-12 --id D<n> --goal "..." --criterion "..." [--criterion "..."]' })
    decide(REQUIRE)
    expect(decide([...S, 'requirement']).err).toBe('signoff: the requirement for ABC-12 (ABC-12/D1, version 1) is not approved yet: wait for the user on its card')
    // A row that says approved, with the app closed: nothing can check it.
    const db = openStore(join(dir, 'board.db'))
    answer(db, 'ABC-12/D1', 'Approve', 'board')
    db.close()
    expect(decide([...S, 'requirement']).err).toBe('signoff: Signoff AI is not running, and only the app can check the approval on a requirement. Open it, then run this again.')
    // The app running: an answer it did not sign does not count, and the card is open again.
    const a = await running()
    expect((await decideAsync([...S, 'requirement'])).err).toBe('signoff: the requirement for ABC-12 (ABC-12/D1, version 1) is not approved yet: wait for the user on its card')
    answerInApp(a, 'ABC-12/D1', 'Approve')
    await decideAsync([...S, 'test', 'add', '--title', 'Pay with a card', '--criterion', '1'])
    await decideAsync([...S, 'test', 'set', '--idx', '1', '--status', 'pass', '--evidence', 'spec/checkout_spec.rb:12 green'])
    const shown = await decideAsync(['requirement', '--ticket', 'abc-12'])
    expect(shown.code).toBe(0)
    expect(shown.out.split('\n').slice(1)).toEqual([
      'Goal: Customers can pay with a gift card',
      '1. [met] A valid card lowers the total  (1 of 1 cases pass: #1 pass)',
      '2. [not verified] An expired card is refused  (no test case tied to it)',
      'Out of scope: Buying gift cards'
    ])
    expect(shown.out.split('\n')[0]).toMatch(/^ABC-12: requirement version 1, approved by the user \S+ \(ABC-12\/D1\)$/)
  })

  it('test add and test set --criterion: refused unless it is a criterion of the signed requirement', async () => {
    const a = await running()
    decide(REQUIRE)
    expect(await decideAsync([...S, 'test', 'add', '--title', 'Pay with a card', '--criterion', '1'])).toEqual({ code: 1, out: '', err: 'signoff: the requirement for ABC-12 (ABC-12/D1, version 1) is not approved yet: wait for the user on its card' })
    answerInApp(a, 'ABC-12/D1', 'Approve')
    expect(await decideAsync([...S, 'test', 'add', '--title', 'Pay with a card', '--criterion', '3'])).toEqual({ code: 1, out: '', err: 'signoff: criterion 3 is not in the signed requirement of ABC-12 (version 1 has 1 to 2)' })
    expect(decide([...S, 'test', 'list']).out).toBe('') // the refused case was not added
    expect((await decideAsync([...S, 'test', 'add', '--title', 'Pay with a card', '--criterion', 'one'])).err).toBe('signoff: --criterion is one number: a criterion of the signed requirement (signoff requirement lists them)')
    expect((await decideAsync([...S, 'test', 'add', '--title', 'Pay with a card', '--criterion', '1'])).out).toBe('#1 [pending] Pay with a card  (criterion 1 of requirement version 1)')
    expect(decide([...S, 'test', 'add', '--title', 'Old smoke test']).out).toBe('#2 [pending] Old smoke test')
    expect((await decideAsync([...S, 'test', 'set', '--idx', '2', '--criterion', '5'])).err).toBe('signoff: criterion 5 is not in the signed requirement of ABC-12 (version 1 has 1 to 2)')
    expect((await decideAsync([...S, 'test', 'set', '--idx', '2', '--criterion', '2'])).out).toBe('#2 [pending] Old smoke test  (criterion 2 of requirement version 1)')
    expect((await decideAsync([...S, 'test', 'set', '--idx', '2', '--criterion', '2', '--status', 'fail', '--evidence', 'expired card went through'])).out).toBe('#2 [fail by claude] Old smoke test  (criterion 2 of requirement version 1)')
    expect(decide([...S, 'test', 'set', '--idx', '2'])).toMatchObject({ code: 2, err: 'signoff: test set needs --status, --criterion or both' })
    const db = openStore(join(dir, 'board.db'))
    expect(db.prepare('SELECT idx, criterion, criterion_version, verified_session FROM test_cases ORDER BY idx').all()).toEqual([{ idx: 1, criterion: 1, criterion_version: 1, verified_session: null }, { idx: 2, criterion: 2, criterion_version: 1, verified_session: 's1' }])
    db.close()
  })

  it('deliver is refused without a signed requirement, and says how to post one', async () => {
    decide([...S, 'register', '--ticket', 'ABC-12'])
    const args = [...S, 'deliver', '--ticket', 'ABC-12', '--id', 'D5', '--built-file', builtFile()]
    expect(decide(args)).toEqual({ code: 1, out: '', err: 'signoff: Signoff AI is not running, and only the app can check the approval on a requirement. Open it, then run this again.' })
    const a = await running()
    expect(await decideAsync(args)).toEqual({ code: 1, out: '', err: 'signoff: no requirement is signed for ABC-12. Post one and wait for the user to approve it: signoff require --ticket ABC-12 --id D<n> --goal "..." --criterion "..." [--criterion "..."]' })
    decide(REQUIRE)
    expect((await decideAsync(args)).err).toBe('signoff: the requirement for ABC-12 (ABC-12/D1, version 1) is not approved yet: wait for the user on its card')
    // Declined by the user: still nothing to deliver against.
    answerInApp(a, 'ABC-12/D1', 'Change: also cover used-up cards')
    expect((await decideAsync(args)).err).toBe("signoff: no version of the requirement for ABC-12 carries the user's approval (the last card, ABC-12/D1, is answered). Post a new version and wait for it: signoff require --ticket ABC-12 --id D<n> --goal \"...\" --criterion \"...\" [--criterion \"...\"]")
    expect(row('ABC-12/D5')).toBeUndefined()
  })

  it('deliver posts the result card with the report the app worked out; the user signature covers its text', async () => {
    const a = await running()
    a.checks.diffStat = ' app/models/gift_card.rb | 12 ++++\n 1 file changed, 12 insertions(+)'
    decide([...S, 'register', '--ticket', 'ABC-12']) // the session's folder: where the files changed are read
    decide(REQUIRE)
    answerInApp(a, 'ABC-12/D1', 'Approve')
    await decideAsync([...S, 'test', 'add', '--title', 'Pay with a card', '--criterion', '1'])
    await decideAsync([...S, 'test', 'set', '--idx', '1', '--status', 'pass', '--evidence', 'spec/checkout_spec.rb:12 green'])
    await decideAsync([...S, 'test', 'add', '--title', 'Expired card', '--criterion', '2'])
    await decideAsync([...S, 'test', 'set', '--idx', '2', '--status', 'fail', '--evidence', 'expired card went through'])
    const deliver = [...S, 'deliver', '--ticket', 'ABC-12', '--id', 'D5', '--built-file']
    expect((await decideAsync([...deliver, builtFile('- redeem! lowers the order total\n')])).err).toBe('signoff: each point of what was built starts with [verified <file:line or test>] or [inferred]; not labelled:\n  - redeem! lowers the order total')
    expect((await decideAsync([...deliver, builtFile('It works.\n')])).err).toBe('signoff: the built file has no points; write what was built as "- [verified <file:line or test>] ..." or "- [inferred] ..." lines')
    expect(await decideAsync([...deliver, builtFile()])).toEqual({ code: 0, err: '', out: 'ABC-12/D5\n1 of 2 met, 0 not verified, 1 not met. Waits for the user: only they accept a result (signoff wait --ticket ABC-12 --id D5)' })
    const card = row('ABC-12/D5')
    expect(card).toMatchObject({ status: 'open', kind: 'result', action: 'consent', autonomy_item: RESULT_ITEM, question: 'Accept the result for ABC-12? 1 of 2 met, 0 not verified, 1 not met.' })
    expect(card.draft!.split('\n')).toEqual([
      '# Result: ABC-12', '', '**1 of 2 met, 0 not verified, 1 not met.**', '',
      '## Requirement', '- Goal: Customers can pay with a gift card', expect.stringMatching(/^- Signed by you: \d{4}-\d\d-\d\d \d\d:\d\d, version 1 \(ABC-12\/D1\)$/), '',
      '## Was it met',
      '1. **Met**: A valid card lowers the total', '   - 1 of 1 passing, verified by Claude', '   - #1 Pay with a card: pass, checked by the builder. Evidence: spec/checkout_spec.rb:12 green',
      '2. **Not met**: An expired card is refused', '   - 0 of 1 passing, verified by Claude', '   - #2 Expired card: fail, checked by the builder. Evidence: expired card went through', '',
      '## Key decisions', '- No choice between options was put on the board for this ticket.', '- Claude settled no decision alone.', '',
      '## What was built', '- [verified app/models/gift_card.rb:48] redeem! lowers the order total', '- [inferred] Support re-issues lost cards by hand', '',
      'Files changed:', '', '```', ' app/models/gift_card.rb | 12 ++++', ' 1 file changed, 12 insertions(+)', '```', '', 'No review on this ticket touched a sensitive area.', '',
      '## Checks run', '- Test plan: 1 of 2 cases passing, 1 failing, 0 pending, 0 blocked', '- Spec files: none changed on this ticket.', '',
      '## Not verified', '- #1 Pay with a card: checked by the builder only', '- Inferred, not checked: Support re-issues lost cards by hand', '- Out of scope, so not built and not checked: Buying gift cards'
    ])
    // Your answer in the app signs the report as it reads. A report changed afterwards is nobody's answer.
    answerInApp(a, 'ABC-12/D5', 'Send back: the expired case must pass')
    const db = openStore(join(dir, 'board.db'))
    expect(a.signer.who(db, 'decision', 'ABC-12/D5')).toBe('user')
    db.prepare("UPDATE decisions SET draft = replace(draft, '1 of 2 met, 0 not verified, 1 not met', 'All 2 criteria met') WHERE id = 'ABC-12/D5'").run()
    expect(a.signer.who(db, 'decision', 'ABC-12/D5')).toBe(null)
    db.close()
    // An answered result card is not rewritten; the next result is a new card.
    expect((await decideAsync([...deliver, builtFile()])).err).toBe('signoff: ABC-12/D5 is already answered: a new result goes on a new card (signoff deliver with a new --id)')
    expect((await decideAsync([...deliver.map((x) => (x === 'D5' ? 'D1' : x)), builtFile()])).err).toBe('signoff: ABC-12/D1 is already another decision; give the result its own --id')
  })

  it('neither card is answered or settled by a session, in Ask as you go, Plan first, Factory and Full auto', async () => {
    const a = await running()
    decide(REQUIRE)
    const waits = (id: string, why: string): string => `signoff: a session cannot answer its own decision ${id}: ${why}. Wait for the user to answer it on its card.`
    const refusedEverywhere = async (id: string, yes: string, why: string): Promise<void> => {
      for (const mode of ['ask', 'planFirst', 'factory', 'full']) {
        const db = openStore(join(dir, 'board.db'))
        setAutonomy(db, 's1', { mode })
        db.prepare("UPDATE sessions SET mode = 'auto' WHERE id = 's1'").run()
        db.close()
        const [ticket, number] = id.split('/')
        expect(await decideAsync(['answer', '--ticket', ticket, '--id', number, '--text', yes], inApp), mode).toEqual({ code: 1, out: '', err: waits(id, why) })
        expect(await decideAsync([...S, 'settle', '--ticket', ticket, '--id', number, '--text', yes, '--done'], inApp), mode).toEqual({ code: 1, out: '', err: waits(id, why) })
        // From a terminal outside the session, settle is "decided in the chat", which never counts for these.
        expect((await decideAsync([...S, 'settle', '--ticket', ticket, '--id', number, '--text', yes])).err, mode).toBe(`signoff: ${id} is only the user's to answer: answer it on its card, or run signoff answer (Signoff AI asks you to confirm it)`)
        expect(row(id).status, mode).toBe('open')
      }
    }
    // Plan first with its plan approved hands the most to Claude: still not these.
    writeFileSync(join(dir, 'plan.md'), '1. Add the model\n')
    decide([...S, 'plan', '--ticket', 'ABC-12', '--id', 'D8', '--file', 'plan.md'])
    answerInApp(a, 'ABC-12/D8', 'Approve')
    await refusedEverywhere('ABC-12/D1', 'Approve', 'only the user approves a requirement')
    answerInApp(a, 'ABC-12/D1', 'Approve')
    expect((await decideAsync([...S, 'deliver', '--ticket', 'ABC-12', '--id', 'D5', '--built-file', builtFile()], inApp)).code).toBe(0)
    await refusedEverywhere('ABC-12/D5', 'Accept', 'only the user accepts a result')
    // Posting one of its own under these items is refused too: they are not kinds a session can name.
    expect(await decideAsync([...S, 'post', '--ticket', 'ABC-12', '--id', 'D6', '--question', 'Requirement met?', '--item', RESULT_ITEM, '--level', 'inform', '--recommend', 'Accept', '--evidence', 'x'], inApp)).toMatchObject({ code: 1, err: 'signoff: unknown autonomy item: result' })
    // A row a session writes itself is nobody's answer, so no signed requirement and no accepted result come of it.
    const db = openStore(join(dir, 'board.db'))
    db.prepare("UPDATE decisions SET status = 'answered', answer = 'Accept', answered_by = 'board', answered_at = 't' WHERE id = 'ABC-12/D5'").run()
    expect(a.signer.who(db, 'decision', 'ABC-12/D5')).toBe(null)
    db.close()
  })

  it('Discuss: no requirement and no result is posted', () => {
    decide([...S, 'register', '--ticket', 'ABC-12'])
    const db = openStore(join(dir, 'board.db'))
    saveSettings(db, { discuss: true })
    db.close()
    expect(decide(REQUIRE)).toMatchObject({ code: 2, err: 'signoff: this session is in Discuss mode: nothing is posted. Talk it through in the chat; the user switches to Decide when it is time to act.' })
    expect(row('ABC-12/D1')).toBeUndefined()
  })
})
