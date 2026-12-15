// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { execFileSync, spawnSync } from 'child_process'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { beforeEach, describe, expect, it } from 'vitest'
import { openStore } from '../../main/store'
import { answer, postDecision, queueMessage } from '../../shared/board'
import { saveSettings } from '../../main/settings'
import { setAutonomy } from '../../shared/autonomy'
import { GOD_MODE_BRIEF, setGodMode } from '../../shared/project-map'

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

  it('post, list, answer, ack keep the prototype output', () => {
    expect(decide([...S, 'post', '--ticket', 'abc-1', '--id', 'd1', '--question', 'Q?', '--ref', 'abc-1/d0'])).toMatchObject({ code: 0, out: 'ABC-1/D1' })
    expect(decide(['list', '--ticket', 'ABC-1']).out).toBe('ABC-1/D1 [open] Q?  (refs ABC-1/D0)')
    expect(decide(['answer', '--ticket', 'ABC-1', '--id', 'D1', '--text', 'yes']).code).toBe(0)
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
    decide(['answer', '--ticket', 'ABC-4', '--id', 'D1', '--text', 'The VAT, backfilled'])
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

  it('wait times out with exit 2 and wakes on an answer', () => {
    decide([...S, 'post', '--ticket', 'ABC-1', '--id', 'D1', '--question', 'Q?'])
    const t = decide([...S, 'wait', '--ticket', 'ABC-1', '--id', 'D1', '--timeout', '1', '--interval', '0.2'])
    expect(t.code).toBe(2)
    expect(JSON.parse(t.out)).toEqual({ type: 'timeout', still_open: ['ABC-1/D1'] })
    decide(['answer', '--ticket', 'ABC-1', '--id', 'D1', '--text', 'go'])
    const w = decide([...S, 'wait', '--ticket', 'ABC-1', '--id', 'D1', '--timeout', '2', '--interval', '0.2'])
    expect(w.code).toBe(0)
    expect(JSON.parse(w.out)).toMatchObject({ type: 'answer', id: 'ABC-1/D1', answer: 'go' })
  })

  it('propose prints the review and its files; review shows verdicts', () => {
    writeFileSync(join(dir, 'p.diff'), '# a.rb  (new)\n+x\n\n# b.rb  (new)\n+y\n')
    expect(decide([...S, 'propose', '--ticket', 'ABC-1', '--title', 'PR 1', '--patch', 'p.diff']).out).toBe('R-1\n  C1 a.rb\n  C2 b.rb')
    expect(decide(['review', '--id', 'R-1']).out).toBe('R-1 [open] PR 1\n  C1 a.rb: pending\n  C2 b.rb: pending')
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
    decide([...S, 'register'])
    const repo = mkdtempSync(join(tmpdir(), 'repo-'))
    execFileSync('git', ['init', '-q', '-b', 'KA-7-work'], { cwd: repo })
    const out = JSON.parse(decide([...S, 'register', '--cwd', repo]).out)
    expect([realpathSync(out.cwd), out.branch, out.ticket]).toEqual([realpathSync(repo), 'KA-7-work', 'KA-7'])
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

  it('autonomy: an item handed to Claude is settled at once and recorded; others wait; locked ones always ask', () => {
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
    expect(post('--id', 'D2', '--question', 'Helper name?', '--recommend', 'redeem! :: one verb', '--item', 'impl.details')).toBe('ABC-1/D2\nsettled by claude (Plan first, then run): go ahead, no need to wait')
    expect(db.prepare("SELECT status, answer, answered_by, autonomy_item AS item FROM decisions WHERE id = 'ABC-1/D2'").get()).toEqual({ status: 'answered', answer: 'redeem! :: one verb', answered_by: 'claude (Plan first, then run)', item: 'impl.details' })
    expect(post('--id', 'D3', '--question', 'Commit?', '--action', 'consent', '--item', 'ship.commit').split('\n')[1]).toBe('settled by claude (Plan first, then run): go ahead, no need to wait')
    expect((db.prepare("SELECT answer FROM decisions WHERE id = 'ABC-1/D3'").get() as { answer: string }).answer).toBe('Approve')
    expect(post('--id', 'D4', '--question', 'Push?', '--action', 'consent', '--item', 'ship.push').split('\n')[1]).toBe('waits for the user: ship.push is not handed to Claude in this session')
    setAutonomy(db, 's1', { mode: 'full' })
    expect(post('--id', 'D5', '--question', 'Merge?', '--action', 'consent', '--item', 'lock.merge').split('\n')[1]).toBe('waits for the user: lock.merge always asks')
    expect(decide([...S, 'post', '--ticket', 'ABC-1', '--id', 'D6', '--question', 'x', '--item', 'impl.nope']).err).toBe('signoff: unknown autonomy item: impl.nope')
  })

  it('autonomy: with impl.reviews handed over, a proposal is accepted at once and says so', () => {
    decide([...S, 'register'])
    const db = openStore(join(dir, 'board.db'))
    setAutonomy(db, 's1', { mode: 'planFirst' })
    db.prepare("UPDATE sessions SET mode = 'auto' WHERE id = 's1'").run()
    postDecision(db, { ticket: 'ABC-1', number: 'D1', session: 's1', question: 'Approve the plan?', action: 'consent', item: 'plan' })
    answer(db, 'ABC-1/D1', 'Approve', 'you')
    writeFileSync(join(dir, 'p.diff'), '# a.rb  (new)\n+x\n')
    expect(decide([...S, 'propose', '--ticket', 'ABC-1', '--title', 'PR 1', '--patch', 'p.diff']).out).toBe('R-1\n  C1 a.rb\naccepted by claude (Plan first, then run): apply it now, no need to wait')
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
    expect(decide([...S, 'propose', '--ticket', 'ABC-2', '--title', 'Mine', '--patch', 'p.diff', '--sensitive', 'merchant contract: Acme tier']).out)
      .toBe('R-2\n  C1 app/x.rb\nsensitive (claude): waits for the user')
    expect(decide([...S, 'propose', '--ticket', 'ABC-3', '--title', 'Plain', '--patch', 'p.diff', '--assumption', 'x is unused']).out)
      .toBe('R-3\n  C1 app/x.rb\naccepted by claude (Full auto): apply it now, no need to wait')
    // No checks list any more: sensitive reviews record why, and nothing to tick (the user removed that section).
    const rows = db.prepare('SELECT id, sensitive, checks FROM reviews ORDER BY id').all() as { id: string; sensitive: string | null; checks: string | null }[]
    expect(rows.map((r) => [r.id, r.sensitive && JSON.parse(r.sensitive), r.checks])).toEqual([
      ['R-1', [{ area: 'migration', why: ['db/migrate/2026_add_x.rb'] }], null],
      ['R-2', [{ area: 'claude', why: ['merchant contract: Acme tier'] }], null],
      ['R-3', null, null]
    ])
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
    writeFileSync(join(bin, 'graphify'), '#!/bin/sh\necho "$@" >> "$GRAPHIFY_LOG"\n[ -n "$GRAPHIFY_FAIL" ] && { echo "graph broke" >&2; exit 1; }\nexit 0\n', { mode: 0o755 })
    const env = { PATH: `${bin}:${process.env.PATH}`, GRAPHIFY_LOG: join(repo, 'g.log') }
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
    expect(failed.out.split('\n').slice(0, 3)).toEqual(['R-2', '  C1 db/migrate/x.rb', expect.stringMatching(/^code graph not used: Command failed: .*graphify update/)])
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
    writeFileSync(join(bin, 'graphify'), '#!/bin/sh\nexit 0\n', { mode: 0o755 })
    const env = { PATH: `${bin}:${process.env.PATH}` }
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
    writeFileSync(join(bin, 'graphify'), '#!/bin/sh\necho "ran: $@"\n', { mode: 0o755 })
    const env = { PATH: `${bin}:${process.env.PATH}` }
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

  it('hook permission: an answer in the app becomes the decision; no answer in time leaves it to the terminal', () => {
    decide([...S, 'register'])
    const db = openStore(join(dir, 'board.db'))
    // A standing "allow for this chat" answers at once (no waiting in this test).
    db.prepare("INSERT INTO approvals (id, session_id, tool_name, input, status, scope, result, created_at) VALUES ('P-1', 's1', 'Bash', ?, 'allowed', 'chat', 'x', 't')").run(JSON.stringify({ command: 'npm test' }))
    db.close()
    const input = (cmd: string): string => JSON.stringify({ session_id: 's1', tool_name: 'Bash', tool_input: { command: cmd }, tool_use_id: 'tu' })
    expect(JSON.parse(decide(['hook', 'permission'], {}, input('npm test')).out)).toEqual({ hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'allow', updatedInput: { command: 'npm test' } } } })
    const r = decide(['hook', 'permission'], { DECISION_IDE_PERMISSION_WAIT_MS: '300' }, input('rm -rf build'))
    expect(r).toMatchObject({ code: 0, out: '' })
    const after = openStore(join(dir, 'board.db'))
    expect(after.prepare("SELECT status FROM approvals WHERE input LIKE '%rm -rf build%'").get()).toEqual({ status: 'terminal' })
    after.close()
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

  it('the plugin wrapper sends status hooks to the small hook bundle, which writes the same row', () => {
    openStore(join(dir, 'board.db')).close()
    const wrapper = join(__dirname, '../../../resources/decision-protocol/bin/signoff')
    const r = spawnSync(wrapper, ['hook', 'activity', 'UserPromptSubmit'], {
      encoding: 'utf8', cwd: dir, input: JSON.stringify({ session_id: 's2', prompt: 'hi' }),
      env: { PATH: process.env.PATH!, DECISION_IDE_DB: join(dir, 'board.db'), DECISION_IDE_CLI: CLI, DECISION_IDE_NODE: process.execPath }
    })
    expect({ code: r.status, err: r.stderr }).toEqual({ code: 0, err: '' })
    const db = openStore(join(dir, 'board.db'))
    expect(db.prepare('SELECT session_id, status, detail FROM session_activity').all()).toEqual([{ session_id: 's2', status: 'working', detail: null }])
    db.close()
  })

  it('the plugin wrapper runs this CLI with the app-provided node', () => {
    const wrapper = join(__dirname, '../../../resources/decision-protocol/bin/decide')
    const env = { PATH: process.env.PATH!, DECISION_IDE_DB: join(dir, 'board.db'), CLAUDE_CODE_SESSION_ID: 'test-runner' }
    const ok = spawnSync(wrapper, ['list'], { encoding: 'utf8', cwd: dir, env: { ...env, DECISION_IDE_CLI: CLI, DECISION_IDE_NODE: process.execPath } })
    expect(ok.status).toBe(0)
    const bare = spawnSync(wrapper, ['list'], { encoding: 'utf8', cwd: dir, env })
    expect(bare.status).not.toBe(0)
    expect(bare.stderr).toContain('DECISION_IDE_CLI is not set')
  })
})
