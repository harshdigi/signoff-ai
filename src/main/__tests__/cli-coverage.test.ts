// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { join, slashed } from '../../shared/path'
import { execFileSync, spawn } from 'child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'fs'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { pendingApprovals } from '../../shared/approvals'
import { answer, queueMessage } from '../../shared/board'
import { saveSettings } from '../settings'
import { openStore, type Store } from '../store'
import { CLIENT, liveCommands, runAsync, startTestApp, type TestApp } from './test-app'
import { folderFor } from './any-system'

// SIGNOFF-61 (finding H7), after the switch: every command the old CLI took must still work when it goes through
// the app's socket (the real signoff client, the real server; commands run with plain node where the app uses its
// utility process). One board for the whole file, used like a session uses it.
let dir: string
let repo: string
let db: Store
let app: TestApp
const S1 = { CLAUDE_CODE_SESSION_ID: 's1' }
type Ran = { code: number; out: string; err: string }
const signoff = (args: string[], o: { env?: Record<string, string>; input?: string; cwd?: string } = {}): Promise<Ran> =>
  runAsync(CLIENT, args, { cwd: o.cwd ?? repo, env: { PATH: process.env.PATH!, HOME: dir, DECISION_IDE_DB: join(dir, 'board.db'), ...S1, ...o.env }, input: o.input })
const until = async (ok: () => boolean, ms = 8000): Promise<void> => {
  for (let i = 0; i < ms / 50 && !ok(); i++) await new Promise((r) => setTimeout(r, 50))
  if (!ok()) throw new Error('timed out waiting')
}
const git = (...args: string[]): string => execFileSync('git', args, { cwd: repo, encoding: 'utf8' })

beforeAll(async () => {
  dir = folderFor('cli-cov-')
  repo = join(dir, 'shop_service')
  mkdirSync(join(repo, 'app'), { recursive: true })
  writeFileSync(join(repo, 'app', 'order.rb'), 'class Order\n  def total\n    1\n  end\nend\n')
  git('init', '-q')
  git('symbolic-ref', 'HEAD', 'refs/heads/ABC-1-gift-cards')
  git('-c', 'user.name=t', '-c', 'user.email=t@t.invalid', 'add', '.')
  git('-c', 'user.name=t', '-c', 'user.email=t@t.invalid', '-c', 'commit.gpgsign=false', 'commit', '-q', '-m', 'first')
  mkdirSync(join(dir, 'docs', 'orders'), { recursive: true })
  writeFileSync(join(dir, 'docs', 'orders', 'CLAUDE.md'), '# Orders\n## Order total\n- `app/order.rb:2`\n')
  db = openStore(join(dir, 'board.db'))
  saveSettings(db, { flowDocs: join(dir, 'docs') })
  app = await startTestApp(dir, db)
})
afterAll(() => app.stop())

// What each command the old CLI printed in its usage does through the socket. One entry per command name; the test
// below fails when a command is in the usage and not here.
//   served: it ran as the CLI runs it (its own output or its own refusal).
//   refused: deliberately not served, with a message that says why.
type Step = { args: string[]; input?: string; env?: Record<string, string>; code: number; out?: RegExp; err?: RegExp }
const file = (name: string, text: string): string => { writeFileSync(join(repo, name), text); return name }
const COMMANDS: Record<string, { how: 'served' | 'refused'; steps: () => Step[] }> = {
  register: { how: 'served', steps: (): Step[] => [{ args: ['register', '--ticket', 'ABC-1', '--title', 'Gift cards'], code: 0, out: /"id":"s1".*"ticket":"ABC-1".*"branch":"ABC-1-gift-cards"/ }] },
  status: { how: 'served', steps: (): Step[] => [{ args: ['status', '--state', 'working', '--note', 'reading the code'], code: 0, out: /"note":"reading the code"/ }] },
  autonomy: { how: 'served', steps: (): Step[] => [{ args: ['autonomy'], code: 0, out: /^Autonomy: Ask as you go\./ }] },
  post: { how: 'served', steps: (): Step[] => [
    { args: ['post', '--ticket', 'ABC-1', '--id', 'D1', '--question', 'Round up or down?', '--option', 'Up :: in the customer\'s favour', '--option', 'Down :: as today', '--recommend', 'Up :: matches refunds', '--evidence', 'app/order.rb:2 :: total', '--context', 'Seen in checkout', '--if-wrong', 'a cent per order'], code: 0, out: /^ABC-1\/D1$/ },
    { args: ['post', '--ticket', 'ABC-1', '--id', 'D2', '--question', 'Which error?', '--level', 'inform', '--recommend', 'Reuse InvalidEmail', '--evidence', 'app/order.rb:1'], code: 0, out: /^ABC-1\/D2$/ },
    { args: ['post', '--ticket', 'ABC-1', '--id', 'D3', '--question', 'Push?', '--action', 'terminal', '--command', 'git push'], code: 0, out: /^ABC-1\/D3$/ },
    { args: ['post', '--ticket', 'ABC-1', '--question', 'no id'], code: 2, err: /^signoff: --id is required$/ }
  ] },
  list: { how: 'served', steps: (): Step[] => [{ args: ['list', '--ticket', 'ABC-1', '--open'], code: 0, out: /^ABC-1\/D1 \[open\] Round up or down\?/ }] },
  plan: { how: 'served', steps: (): Step[] => [{ args: ['plan', '--ticket', 'ABC-1', '--id', 'D4', '--file', file('plan.md', '1. Add GiftCard\n2. Redeem at checkout\n')], code: 0, out: /^ABC-1\/D4$/ }] },
  // SIGNOFF-62: the requirement card, where it stands, and the result card (which needs the requirement approved).
  require: { how: 'served', steps: (): Step[] => [
    { args: ['require', '--ticket', 'ABC-1', '--id', 'D20', '--goal', 'Totals round up', '--criterion', 'A total of 1.5 shows 2', '--out-of-scope', 'Refunds'], code: 0, out: /^ABC-1\/D20\nversion 1 of the requirement for ABC-1, 1 criterion: waits for the user\./ },
    { args: ['require', '--ticket', 'ABC-1', '--id', 'D21', '--goal', 'No criteria'], code: 1, err: /^signoff: a requirement needs at least one criterion/ }
  ] },
  requirement: { how: 'served', steps: (): Step[] => [{ args: ['requirement'], code: 1, err: /^signoff: the requirement for ABC-1 \(ABC-1\/D20, version 1\) is not approved yet/ }] },
  deliver: { how: 'served', steps: (): Step[] => [
    { args: ['deliver', '--ticket', 'ABC-1', '--id', 'D22', '--built-file', file('built.md', '- [verified app/order.rb:3] rounds up\n')], code: 1, err: /^signoff: the requirement for ABC-1 \(ABC-1\/D20, version 1\) is not approved yet/ },
    { args: ['deliver', '--ticket', 'ABC-1', '--id', 'D22', '--built-file', file('built-bare.md', '- rounds up\n')], code: 1, err: /^signoff: each point of what was built starts with \[verified/ }
  ] },
  cost: { how: 'served', steps: (): Step[] => [
    { args: ['cost'], code: 0, out: /^Time and cost of this session\nSession +Role +Time +Turns +Tokens in +Tokens out +Cost \(USD\)\nGift cards +session +not recorded +not recorded +not recorded +not recorded +not recorded\nTime: not recorded\./ },
    { args: ['cost', '--ticket', 'ABC-1'], code: 0, out: /^Time and cost of ABC-1, 1 session\n[^\n]+\nGift cards [^\n]+\nTotal +not recorded +not recorded +not recorded +not recorded +not recorded\nTime: not recorded\.\nCost: not recorded/ },
    { args: ['cost', '--ticket', 'ABC-404'], code: 1, err: /^signoff: no session is recorded for ABC-404$/ }
  ] },
  wait: { how: 'served', steps: (): Step[] => [
    { args: ['wait', '--ticket', 'ABC-1', '--id', 'D1', '--timeout', '1', '--interval', '0.2'], code: 2, out: /^\{"type":"timeout","still_open":\["ABC-1\/D1"\]\}$/ },
    { args: ['wait', '--ticket', 'ABC-1', '--id', 'D2', '--timeout', '1', '--interval', '0.2'], code: 0, out: /"type":"answer","id":"ABC-1\/D2".*"by":"claude"/ },
    { args: ['wait', '--ticket', 'ABC-1', '--id', 'D99'], code: 1, err: /^signoff: unknown decision\(s\) ABC-1\/D99$/ }
  ] },
  reply: { how: 'served', steps: (): Step[] => [
    { args: ['reply', '--ticket', 'ABC-1', '--id', 'D1', '--text', 'Settled in the chat: up'], code: 0, out: /^ok$/ },
    { args: ['reply', '--ticket', 'ABC-1', '--id', 'D1', '--text-file', file('reply.txt', '- point one\n- point two\n')], code: 0, out: /^ok$/ }
  ] },
  answer: { how: 'served', steps: (): Step[] => [
    { args: ['answer', '--ticket', 'ABC-1', '--id', 'D1', '--text', 'Up'], env: { CLAUDECODE: '1' }, code: 1, err: /^signoff: a session cannot answer its own decision ABC-1\/D1/ },
    // From the user's own terminal (no session marks): confirmed in the app, which signs it.
    { args: ['--session', 's1', 'answer', '--ticket', 'ABC-1', '--id', 'D1', '--text', 'Up'], env: { CLAUDE_CODE_SESSION_ID: '' }, code: 0, out: /^ok$/ }
  ] },
  ack: { how: 'served', steps: (): Step[] => [{ args: ['ack', '--ticket', 'ABC-1', '--id', 'D1'], code: 0, out: /^ok$/ }] },
  settle: { how: 'served', steps: (): Step[] => [
    { args: ['post', '--ticket', 'ABC-1', '--id', 'D5', '--question', 'Limit?'], code: 0 },
    { args: ['settle', '--ticket', 'ABC-1', '--id', 'D5', '--text', '5k'], env: { CLAUDECODE: '1' }, code: 1, err: /note that on its card: signoff reply --ticket ABC-1 --id D5/ },
    { args: ['settle', '--ticket', 'ABC-1', '--id', 'D3', '--text', 'done'], code: 1, err: /^signoff: ABC-1\/D3 is only the user's to answer/ },
    { args: ['settle', '--ticket', 'ABC-1', '--id', 'D5', '--text', '5k', '--done'], code: 0, out: /^ok$/ }
  ] },
  withdraw: { how: 'served', steps: (): Step[] => [
    { args: ['post', '--ticket', 'ABC-1', '--id', 'D6', '--question', 'Moot?'], code: 0 },
    { args: ['withdraw', '--ticket', 'ABC-1', '--id', 'D6', '--reason', 'answered by D1'], code: 0, out: /^ok$/ }
  ] },
  propose: { how: 'served', steps: (): Step[] => [
    { args: ['propose', '--ticket', 'ABC-1', '--title', 'Round up', '--patch', file('p.diff', 'diff --git a/app/order.rb b/app/order.rb\n--- a/app/order.rb\n+++ b/app/order.rb\n@@ -2,3 +2,3 @@\n   def total\n-    1\n+    2\n   end\n'), '--summary-file', file('sum.md', '- [verified app/order.rb:3] rounds up\n- [inferred] nothing else reads it\n')], code: 0, out: /^R-1\n {2}C1 app\/order\.rb$/ },
    { args: ['propose', '--ticket', 'ABC-1', '--title', 'x', '--patch', 'p.diff', '--summary=- not labelled'], code: 1, err: /each summary point starts with \[verified/ }
  ] },
  review: { how: 'served', steps: (): Step[] => [{ args: ['review', '--id', 'R-1'], code: 0, out: /^R-1 \[open\] Round up\n {2}C1 app\/order\.rb: pending$/ }] },
  'review-reply': { how: 'served', steps: (): Step[] => [{ args: ['review-reply', '--id', 'R-1', '--change', 'C1', '--text', 'Because refunds round up'], code: 0, out: /^ok$/ }] },
  comment: { how: 'served', steps: (): Step[] => [
    { args: ['comment', 'list'], code: 0, out: /^$/ },
    { args: ['comment', 'reply', '--id', 'c999', '--text', 'x'], code: 1, err: /^signoff: no comment/ }
  ] },
  recall: { how: 'served', steps: (): Step[] => [{ args: ['recall', 'round', 'up'], code: 0, out: /\[decision ABC-1\/D1 · ABC-1 · \d{4}-\d\d-\d\d\]/ }] },
  visuals: { how: 'served', steps: (): Step[] => [{ args: ['visuals'], code: 0, out: /^# Visual blocks: reference\n[\s\S]*## flow\n[\s\S]*## live\n/ }] },
  docs: { how: 'served', steps: (): Step[] => [
    { args: ['docs', 'for', 'app/order.rb'], code: 0, out: /^orders\/CLAUDE\.md:3 {2}\[Order total\] {2}-> app\/order\.rb:2/ },
    { args: ['docs', 'find', 'total'], code: 0, out: /^orders\/CLAUDE\.md/ },
    { args: ['docs', 'touched'], code: 0, out: /orders\/CLAUDE\.md|No flow doc is anchored on the files you changed/ },
    { args: ['docs', 'verify'], code: 0, out: /1 anchors checked, 0 broken/ }
  ] },
  map: { how: 'served', steps: (): Step[] => [
    { args: ['map', 'add', '--name', 'Order', '--kind', 'service', '--file', 'app/order.rb', '--line', '1', '--module', 'Orders', '--about', 'an order'], code: 0, out: /^#\d+ Order: verified \(app\/order\.rb:1\)$/ },
    { args: ['map', 'add', '--name', 'total', '--kind', 'other', '--file', 'app/order.rb', '--line', '2'], code: 0, out: /total: verified/ },
    { args: ['map', 'link', '--from', 'Order', '--to', 'total', '--label', 'computes'], code: 0, out: /^link \d+: Order -> total \(computes\)$/ },
    { args: ['map', 'prop', '--entity', 'total', '--key', 'rounding', '--label', 'Rounding', '--value', 'up', '--options', 'up,down', '--bind', 'app/order.rb:3'], code: 0, out: /^rounding = up @ app\/order\.rb:3$/ },
    { args: ['map', 'trace', '--title', 'Checkout', '--step', 'Order :: starts', '--step', 'total :: adds up'], code: 0, out: /^trace \d+: Checkout \(2 steps, inferred\)$/ },
    { args: ['map', 'show'], code: 0, out: /Order/ }
  ] },
  subtask: { how: 'served', steps: (): Step[] => [
    { args: ['subtask', 'add', '--ticket', 'ABC-1', '--title', 'Model', '--decision', 'D1'], code: 0, out: /^ABC-1 #1 \[.*\] Model {2}implements ABC-1\/D1/ },
    { args: ['subtask', 'set', '--ticket', 'ABC-1', '--idx', '1', '--status', 'done'], code: 0, out: /^ABC-1 #1 \[done\] Model/ },
    { args: ['subtask', 'list', '--ticket', 'ABC-1'], code: 0, out: /^ABC-1 #1 \[done\] Model/ }
  ] },
  test: { how: 'served', steps: (): Step[] => [
    { args: ['test', 'add', '--title', 'Rounds up', '--steps', 'buy one', '--expected', '2'], code: 0, out: /^#1 \[pending\] Rounds up$/ },
    { args: ['test', 'set', '--idx', '1', '--status', 'pass', '--evidence', 'spec ran'], code: 0, out: /^#1 \[pass by claude\] Rounds up$/ },
    { args: ['test', 'list'], code: 0, out: /^#1 \[pass by claude\] Rounds up$/ },
    { args: ['test', 'set', '--idx', '1', '--criterion', '1'], code: 1, err: /^signoff: the requirement for ABC-1 \(ABC-1\/D20, version 1\) is not approved yet/ }
  ] },
  run: { how: 'served', steps: (): Step[] => [
    { args: ['run', 'add', '--label', 'Server', '--command', 'bin/dev', '--group', 'launch'], code: 0, out: /^launch\tServer\tbin\/dev$/ },
    { args: ['run', 'list'], code: 0, out: /^launch\tServer\tbin\/dev$/ },
    { args: ['run', 'remove', '--label', 'Server'], code: 0, out: /^$/ },
    // SIGNOFF-62: the group gate, the repo's own checks the app runs before a team hand-over.
    { args: ['run', 'add', '--label', 'test', '--command', 'true', '--group', 'gate'], code: 0, out: /^gate\ttest\ttrue$/ },
    { args: ['run', 'remove', '--label', 'test'], code: 0, out: /^$/ }
  ] },
  // SIGNOFF-62: a session proposes a repo's gate; the user signs it (gate-cli.test.ts runs the whole way).
  gate: { how: 'served', steps: (): Step[] => [
    { args: ['gate', 'suggest'], code: 0, out: /^No gate is set for .*shop_service\.\nNo check found: / },
    { args: ['gate', 'propose', '--ticket', 'ABC-1', '--id', 'D30', '--command', 'test :: make test', '--found', 'test :: Makefile:1'], code: 1, err: /^signoff: test: Makefile is not a file in this repo\. / },
    // Inside a Claude session the gate group is not a session's to write.
    { args: ['run', 'add', '--label', 'test', '--command', 'true', '--group', 'gate'], env: { CLAUDECODE: '1' }, code: 1, err: /^signoff: a session does not set or change a repo's gate\. / }
  ] },
  team: { how: 'served', steps: (): Step[] => [
    { args: ['team', 'list'], code: 0, out: /\S/ },
    { args: ['team', 'propose', '--ticket', 'ABC-1', '--id', 'D7', '--name', 'Per ticket', '--role', 'implementer :: N :: Builds one ticket', '--role', 'reviewer :: 1 :: Reads it', '--reads-only', 'reviewer'], code: 0, out: /^ABC-1\/D7$/ },
    { args: ['team', 'use', '--workflow', 'no-such-setup'], code: 1, err: /^signoff: / }
  ] },
  split: { how: 'served', steps: (): Step[] => [{ args: ['split', '--ticket', 'ABC-1', '--id', 'D8', '--piece', 'Model :: add the table'], code: 1, err: /^signoff: / }] },
  done: { how: 'served', steps: (): Step[] => [{ args: ['done', '--summary', 'finished'], code: 1, err: /^signoff: / }] },
  pass: { how: 'served', steps: (): Step[] => [{ args: ['pass', '--of', 'nobody'], code: 1, err: /^signoff: / }] },
  // SIGNOFF-62: the review loop. s1 is in no team here, so each is the CLI's own refusal (gate-cli.test.ts runs a team).
  finding: { how: 'served', steps: (): Step[] => [
    { args: ['finding', 'list'], code: 0, out: /^no findings$/ },
    { args: ['finding', 'send', '--of', 's1'], code: 1, err: /^signoff: signoff finding add, send, close, reopen and withdraw are for the reviewer in a team$/ },
    { args: ['finding', 'answer', '--id', '1', '--fixed', 'x'], code: 1, err: /^signoff: no finding #1$/ },
    { args: ['finding', 'nope'], code: 2, err: /^signoff: finding add \| send \| close \| reopen \| withdraw \| answer \| list$/ }
  ] },
  // SIGNOFF-62, step 3: where a factory job stands. s1 leads no setup with stages, so its ticket has none.
  job: { how: 'served', steps: (): Step[] => [
    { args: ['job'], code: 1, err: /^signoff: no job for ABC-1\. A job starts when a session leads a team setup with stages/ },
    { args: ['job', 'set'], code: 2, err: /^signoff: signoff job \[--ticket K\] \| events/ }
  ] },
  inbox: { how: 'served', steps: (): Step[] => [{ args: ['inbox'], code: 0, out: /The user answered ABC-1\/D1|^$/ }] },
  monitor: { how: 'served', steps: (): Step[] => [{ args: ['monitor'], code: 1, out: /^waits for the user: after\.monitor is not handed to Claude in this session; they start it from Ship$/ }] },
  // graphify may or may not be on this Mac; either way the answer is the CLI's own.
  graph: { how: 'served', steps: (): Step[] => [
    { args: ['graph', 'query', 'Order'], code: 1, err: /^signoff: (graphify is not installed|no code graph for this repo yet)/ },
    { args: ['graph', 'build'], code: 2, err: /^signoff: signoff graph query\|explain\|path\|affected/ }
  ] },
  // Developer tools are off on this board: both say so. On: served like the rest (the last two steps).
  addon: { how: 'served', steps: (): Step[] => [{ args: ['addon', 'list'], code: 1, err: /^signoff: developer tools are off in Signoff AI/ }] },
  core: { how: 'served', steps: (): Step[] => [{ args: ['core', 'status'], code: 1, err: /^signoff: developer tools are off in Signoff AI/ }] },
  hook: { how: 'served', steps: (): Step[] => [
    { args: ['hook', 'session-start'], input: JSON.stringify({ session_id: 's2', cwd: repo, transcript_path: join(dir, 't.jsonl') }), code: 0, out: /"hookEventName":"SessionStart".*Registered on the board as session s2/ },
    { args: ['hook', 'session-start', '--terminal'], input: JSON.stringify({ session_id: 's3', cwd: repo }), code: 0, out: /Signoff AI session/ },
    { args: ['hook', 'session-start', '--terminal'], input: JSON.stringify({ session_id: 's4', cwd: repo }), env: { DECISION_IDE_APP: '1' }, code: 0, out: /^$/ },
    { args: ['hook', 'stop'], input: JSON.stringify({ session_id: 's1', stop_hook_active: false }), code: 0, out: /^(\{"decision":"block".*)?$/ },
    { args: ['hook', 'activity', 'UserPromptSubmit'], input: JSON.stringify({ session_id: 's1', prompt: 'hi' }), code: 0, out: /^$/ },
    { args: ['hook', 'search-limit'], input: JSON.stringify({ session_id: 's1', tool_name: 'Bash', tool_input: { command: 'npm test' }, cwd: repo }), env: { DECISION_IDE_APP: '1' }, code: 0, out: /^$/ },
    ...(process.platform === 'darwin' ? [{ args: ['hook', 'search-limit'], input: JSON.stringify({ session_id: 's1', tool_name: 'Bash', tool_input: { command: 'find ~ -name x' }, cwd: repo }), env: { DECISION_IDE_APP: '1' }, code: 0, out: /^\{"hookSpecificOutput":\{"hookEventName":"PreToolUse","permissionDecision":"deny","permissionDecisionReason":"Signoff AI stopped this search/ }] : []),
    // The status line of a session the app started: Claude Code's own numbers are recorded, and a line comes back.
    { args: ['hook', 'statusline'], input: JSON.stringify({ session_id: 's1', cost: { total_cost_usd: 0.84 } }), env: { DECISION_IDE_SESSION: 's1' }, code: 0, out: /est\. \$0\.84$/ },
    { args: ['hook', 'nope'], input: JSON.stringify({ session_id: 's1' }), code: 1, err: /^signoff hook: hook is session-start, permission or stop$/ }
  ] },
  // No folder is open on this board, so no Claude is started: the answer is the CLI's own.
  ask: { how: 'served', steps: (): Step[] => [{ args: ['ask', 'what', 'is', 'open'], code: 1, out: /^(No project folder yet\. Open one in Signoff AI first\.|Claude Code is not installed\. Open Signoff AI and finish Setup\.)$/ }] },
  'import-prototype': { how: 'served', steps: (): Step[] => [{ args: ['import-prototype'], code: 2, err: /^signoff: import-prototype needs the path to board\.json$/ }] },
  // Not served: an MCP server talks on stdin for as long as it lives, and the app runs commands with no stdin.
  // Nothing the app or its hooks start uses it (permission prompts come through the PermissionRequest hook).
  mcp: { how: 'refused', steps: (): Step[] => [{ args: ['mcp'], env: { DECISION_IDE_SESSION: 's1' }, code: 2, err: /^signoff: mcp runs only as its own Node program; permission prompts come through the PermissionRequest hook$/ }] }
}

describe('every command of the old CLI, through the app\'s socket', () => {
  let usage = ''
  it('the usage itself is served, and names exactly the commands listed here', async () => {
    const help = await signoff(['--help'])
    expect(help.code).toBe(0)
    usage = help.out
    const named = [...usage.matchAll(/^ {2}([a-z][a-z-]*)\b/gm)].map((m) => m[1])
    expect(named.sort()).toEqual(Object.keys(COMMANDS).sort())
    // The same list as the switch in the CLI's source: a command added there without usage text is caught too.
    const source = readFileSync(join(slashed(__dirname), '../../cli/decide.ts'), 'utf8')
    const inSwitch = [...source.matchAll(/^ {4}case '([a-z-]+)':/gm)].map((m) => m[1])
    const early = [...source.matchAll(/^ {2}if \(cmd === '([a-z-]+)'\)/gm)].map((m) => m[1])
    expect([...new Set([...inSwitch, ...early])].sort()).toEqual(Object.keys(COMMANDS).sort())
  })

  for (const [name, c] of Object.entries(COMMANDS)) {
    it(`${name}: ${c.how}`, async () => {
      for (const s of c.steps()) {
        const r = await signoff(s.args, { env: s.env, input: s.input })
        const shown = `signoff ${s.args.join(' ')} -> ${JSON.stringify(r)}`
        expect(r.code, shown).toBe(s.code)
        if (s.out) expect(r.out, shown).toMatch(s.out)
        if (s.err) expect(r.err, shown).toMatch(s.err)
        // Never the client's or the server's own failure: the command reached the CLI.
        expect(r.err, shown).not.toMatch(/Signoff AI is not running|closed before the command finished|bad request|unknown command/)
      }
    })
  }

  it('the permission hook is served by the app itself and waits for the answer made in it', async () => {
    const asked = signoff(['hook', 'permission'], { input: JSON.stringify({ session_id: 's1', tool_name: 'Bash', tool_input: { command: 'bin/rails test' }, tool_use_id: 'tu9' }) })
    await until(() => pendingApprovals(db).length === 1)
    app.desk.answer(pendingApprovals(db)[0].id, { allow: false, message: 'not on this branch' })
    expect(JSON.parse((await asked).out)).toEqual({ hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'deny', message: 'not on this branch' } } })
  })

  it('with developer tools on, addon and core are served too', async () => {
    writeFileSync(join(dir, 'developer-tools.json'), JSON.stringify({ on: true, migrated: false, changedAt: '2026-12-28T10:00:00.000Z' }))
    mkdirSync(join(dir, 'addons', 'good'), { recursive: true })
    writeFileSync(join(dir, 'addons', 'good', 'addon.json'), JSON.stringify({ id: 'good', name: 'good', version: '1.0.0', api: 1, entry: 'main.js', permissions: [], description: 'x' }))
    writeFileSync(join(dir, 'addons', 'good', 'main.js'), 'export function activate() {}\n')
    // list: the app answers it (only the app can tell which approvals are yours: it signs them, addon-approvals.ts).
    expect(await signoff(['addon', 'list'])).toEqual({ code: 0, err: '', out: 'good  v1.0.0  needs-approval (not allowed yet)' })
    // Allowed in the app's dialog: ready. The same line would not come from the approvals file alone:
    await app.addons.review('good', async () => ({ ok: true, trust: false }))
    expect(await signoff(['addon', 'list'])).toEqual({ code: 0, err: '', out: 'good  v1.0.0  ready' })
    const approvals = join(dir, 'addon-approvals.json')
    const kept = JSON.parse(readFileSync(approvals, 'utf8')) as { approvals: Record<string, { trustChanges: boolean }>; asked: Record<string, string> }
    // one written from outside the app (here: "trust changes" switched on by hand) counts for nothing.
    writeFileSync(approvals, JSON.stringify({ ...kept, approvals: { good: { ...kept.approvals.good, trustChanges: true } } }))
    expect(await signoff(['addon', 'list'])).toEqual({ code: 0, err: '', out: 'good  v1.0.0  needs-approval (not allowed yet)' })
    writeFileSync(approvals, JSON.stringify(kept))
    expect(await signoff(['addon', 'list'])).toEqual({ code: 0, err: '', out: 'good  v1.0.0  ready' })
    expect(await signoff(['addon', 'list', 'extra'])).toMatchObject({ code: 2, err: 'signoff: signoff addon check <id> | list' })
    expect(await signoff(['addon', 'check', 'good'])).toMatchObject({ code: 0, out: 'good: ok' })
    writeFileSync(join(dir, 'addons', 'good', 'main.js'), 'export function activate() { }}\n')
    expect(await signoff(['addon', 'check', 'good'])).toMatchObject({ code: 1, out: expect.stringMatching(/^main\.js:1: SyntaxError/) })
    expect(await signoff(['core', 'status'])).toMatchObject({ code: 0, out: expect.stringMatching(/\S/) })
    expect(await signoff(['core', 'build', '--no-wait'])).toMatchObject({ code: 0, out: 'build requested; the app builds it (it must be running)' })
    expect(await signoff(['core', 'log'])).toMatchObject({ code: 1, err: 'signoff: no build log yet (signoff core build)' })
    writeFileSync(join(dir, 'developer-tools.json'), JSON.stringify({ on: false, migrated: false, changedAt: '2026-12-28T10:00:00.000Z' }))
  })
})

describe('large inputs and outputs over the socket', () => {
  const MB = 1024 * 1024
  it('a 3 MB patch, a long summary file and a 1 MB draft file arrive whole (the command reads them in the client\'s folder)', async () => {
    const hunk = (i: number): string => `diff --git a/lib/f${i}.rb b/lib/f${i}.rb\n--- a/lib/f${i}.rb\n+++ b/lib/f${i}.rb\n@@ -1 +1 @@\n-${'a'.repeat(60)}\n+${`é${i} `.repeat(4000)}\n`
    let patch = ''
    for (let i = 0; patch.length < 3 * MB; i++) patch += hunk(i)
    const summary = Array.from({ length: 400 }, (_, i) => `- [verified lib/f${i}.rb:1] line ${i} ${'x'.repeat(200)}`).join('\n')
    const r = await signoff(['propose', '--ticket', 'ABC-2', '--title', 'Big', '--patch', file('big.diff', patch), '--summary-file', file('big.md', summary)])
    expect(r.code, r.err).toBe(0)
    const id = r.out.split('\n')[0]
    const files = r.out.split('\n').filter((l) => /^ {2}C\d+ /.test(l)).length
    const stored = db.prepare('SELECT SUM(LENGTH(diff)) AS chars, COUNT(*) AS n FROM review_changes WHERE review_id = ?').get(id) as { chars: number; n: number }
    expect([files, stored.n, stored.chars > 2.9 * MB]).toEqual([stored.n, stored.n, true])
    expect((db.prepare('SELECT summary FROM reviews WHERE id = ?').get(id) as { summary: string }).summary).toBe(summary)
    const draft = `${'Dear team, ünïcode and "quotes".\n'.repeat(Math.ceil(MB / 32))}`
    expect(await signoff(['post', '--ticket', 'ABC-2', '--id', 'D1', '--question', 'Send it?', '--action', 'consent', '--item', 'none', '--draft-file', file('draft.txt', draft)])).toMatchObject({ code: 0, out: 'ABC-2/D1' })
    expect((db.prepare("SELECT draft FROM decisions WHERE id = 'ABC-2/D1'").get() as { draft: string }).draft).toBe(draft.trim())
  }, 60_000)

  // Linux takes at most 128 KB in one argument, Windows 32,767 characters in a whole command line; longer text goes in a file (--text-file).
  const LINES = { linux: 3500, win32: 1100 }[process.platform as string] ?? 7500
  it('a very long --text argument and a 5 MB hook input reach the app whole', async () => {
    const text = `Points:\n${'- a long point with ünïcode\n'.repeat(LINES)}`.trim()
    expect(text.length).toBeGreaterThan(LINES * 26)
    expect(await signoff(['reply', '--ticket', 'ABC-2', '--id', 'D1', '--text', text])).toMatchObject({ code: 0, out: 'ok' })
    expect((db.prepare("SELECT text FROM decision_thread WHERE decision_id = 'ABC-2/D1' ORDER BY id DESC LIMIT 1").get() as { text: string }).text).toBe(text)
    // A Write call carries the whole file in the hook's input.
    const content = 'x'.repeat(5 * MB)
    const asked = signoff(['hook', 'permission'], { input: JSON.stringify({ session_id: 's1', tool_name: 'Write', tool_input: { file_path: 'big.txt', content }, tool_use_id: 'big' }) })
    await until(() => pendingApprovals(db).length === 1)
    const p = pendingApprovals(db)[0]
    expect((JSON.parse(p.input) as { content: string }).content.length).toBe(5 * MB)
    app.desk.answer(p.id, { allow: true })
    const printed = await asked
    expect([printed.code, printed.err, app.log, printed.out.length > 5 * MB]).toEqual([0, '', [], true])
    const back = JSON.parse(printed.out) as { hookSpecificOutput: { decision: { updatedInput: { content: string } } } }
    expect(back.hookSpecificOutput.decision.updatedInput.content.length).toBe(5 * MB)
    // The same size through a hook that runs as a child (its input goes by file).
    const started = await signoff(['hook', 'session-start'], { input: JSON.stringify({ session_id: 's5', cwd: repo, padding: content }) })
    expect([started.code, started.out.includes('Registered on the board as session s5')]).toEqual([0, true])
  }, 60_000)

  it('3 MB of output comes back whole and in order', async () => {
    const big = Array.from({ length: 30_000 }, (_, i) => `line ${i} ${'é'.repeat(90)}`).join('\n')
    queueMessage(db, 's1', big, 'board')
    const r = await signoff(['inbox'])
    // Two-byte characters all through: one cut at a chunk or frame edge would show as a wrong length.
    const got = r.out.slice(r.out.indexOf('line 0 '))
    expect([r.code, got.length, got === big, r.err]).toEqual([0, big.length, true, ''])
  }, 60_000)
})

describe('a wait in the background, and what ends it', () => {
  it('stays quiet through many of the app\'s keep-alive frames, then returns the answer', async () => {
    await signoff(['post', '--ticket', 'ABC-3', '--id', 'D1', '--question', 'Long wait?'])
    const waiting = signoff(['wait', '--ticket', 'ABC-3', '--id', 'D1', '--timeout', '3000', '--interval', '1'])
    await new Promise((r) => setTimeout(r, 6500)) // six keep-alive frames with nothing else on the socket
    db.transaction(() => { answer(db, 'ABC-3/D1', 'go', 'board'); app.signer.sign(db, 'decision', 'ABC-3/D1', 'window') })()
    const r = await waiting
    expect([r.code, JSON.parse(r.out.split('\n').at(-1)!), r.err]).toEqual([0, { type: 'answer', id: 'ABC-3/D1', answer: 'go', answered_at: expect.any(String), by: 'user' }, ''])
  }, 30_000)

  it('the session interrupts it (the client is killed): its command in the app stops too, and the board is as it was', async () => {
    await signoff(['post', '--ticket', 'ABC-3', '--id', 'D2', '--question', 'Interrupted?'])
    const before = liveCommands.size
    const child = spawn(CLIENT, ['wait', '--ticket', 'ABC-3', '--id', 'D2', '--timeout', '3000'], { cwd: repo, env: { PATH: process.env.PATH!, HOME: dir, DECISION_IDE_DB: join(dir, 'board.db'), ...S1 }, stdio: 'ignore' })
    await until(() => liveCommands.size === before + 1)
    child.kill('SIGKILL')
    await until(() => liveCommands.size === before)
    expect(db.prepare("SELECT status FROM decisions WHERE id = 'ABC-3/D2'").get()).toEqual({ status: 'open' })
  }, 30_000)

  it('the app quits while it waits: the command ends at once with 1 and says so; nothing hangs', async () => {
    const waiting = signoff(['wait', '--ticket', 'ABC-3', '--id', 'D2', '--timeout', '3000'])
    await until(() => liveCommands.size >= 1)
    app.stop()
    expect(await waiting).toEqual({ code: 1, out: '', err: 'signoff: Signoff AI closed before the command finished.' })
    await until(() => liveCommands.size === 0)
    expect(await signoff(['hook', 'stop'], { input: '{}' })).toEqual({ code: 0, out: '', err: '' })
    expect(db.pragma('integrity_check', { simple: true })).toBe('ok')
  }, 30_000)
})
