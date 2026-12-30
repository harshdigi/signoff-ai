// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { join } from '../../shared/path'
import { writeFileSync } from 'fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { answerFromBoard, pendingMessages, popMessages } from '../../shared/board'
import { GATE_NOT_SET, gateRuns } from '../../shared/gate'
import { findingsOf } from '../../shared/review-findings'
import { customRuns, gateCommands } from '../runs'
import { teamRepo, type TeamRepo } from './gate-fixture'
import { CLI, CLIENT, runAsync, startTestApp, type TestApp } from './test-app'

// The gate and the review loop as sessions use them (SIGNOFF-62, step 2): the real signoff client, the app's socket,
// the CLI as the app runs it, real git, and the gate commands run by the app.
// Real git and real processes: slow when the machine is busy with other test runs.
vi.setConfig({ testTimeout: 60_000 })
let t: TeamRepo
let app: TestApp
type Ran = { code: number; out: string; err: string }
const as = (session: string, args: string[], o: { cwd?: string; env?: Record<string, string> } = {}): Promise<Ran> =>
  runAsync(CLIENT, args, { cwd: o.cwd ?? (session === 'imp' ? t.worktree : t.repo), env: { PATH: process.env.PATH!, HOME: t.dir, DECISION_IDE_DB: join(t.dir, 'board.db'), CLAUDE_CODE_SESSION_ID: session, ...o.env } })
const ok = async (session: string, args: string[]): Promise<string> => {
  const r = await as(session, args)
  expect(r, `signoff ${args.join(' ')}`).toMatchObject({ code: 0, err: '' })
  return r.out
}
const told = (session: string): string[] => popMessages(t.db, session).map((m) => m.text)
// You set a gate command from your own terminal (no Claude session's marks in the environment).
const gate = (label: string, command: string): Promise<string> => ok('lead', ['run', 'add', '--label', label, '--command', command, '--group', 'gate'])
// The marks of a command run inside a Claude session: Claude Code's own, or the app's (cli/decide.ts insideClaudeSession).
const IN_SESSION: Record<string, string>[] = [{ CLAUDECODE: '1' }, { DECISION_IDE_APP: '1' }]
const NO_SESSION_SETS_A_GATE = 'signoff: a session does not set or change a repo\'s gate. Propose it as one card the user signs: signoff gate suggest, then signoff gate propose'

beforeEach(async () => {
  t = teamRepo()
  app = await startTestApp(t.dir, t.db)
})
afterEach(() => app.stop())

describe('gate commands', () => {
  it('from your own terminal signoff run add --group gate sets them; they are kept under the repo, also when set from a worktree', async () => {
    expect(await gate('test', 'bin/rails test')).toBe('gate\ttest\tbin/rails test')
    const r = await as('lead', ['run', 'add', '--label', 'lint', '--command', 'bin/rubocop', '--group', 'gate'], { cwd: t.worktree })
    expect(r).toMatchObject({ code: 0, out: 'gate\ttest\tbin/rails test\ngate\tlint\tbin/rubocop' })
    expect(gateCommands(t.db, t.repo)).toEqual([{ label: 'test', command: 'bin/rails test' }, { label: 'lint', command: 'bin/rubocop' }])
    expect(customRuns(t.db, t.worktree)).toEqual([])
    expect(await as('lead', ['run', 'add', '--label', 'x', '--command', 'y', '--group', 'checks'])).toMatchObject({ code: 2, err: 'signoff: --group is one of launch, console, test, seed, other, gate' })
    expect(await as('lead', ['run', 'add', '--label', 'x', '--command', 'y', '--group', 'gate', '--folder', t.dir])).toMatchObject({ code: 1, err: `signoff: ${t.dir} is not inside a git repository: a gate command belongs to a repo` })
    expect(await ok('lead', ['run', 'remove', '--label', 'lint'])).toBe('gate\ttest\tbin/rails test')
  })

  it('inside a Claude session nobody sets or changes the gate, the lead included; they are told to propose it', async () => {
    await gate('test', 'false')
    for (const env of IN_SESSION) {
      for (const who of ['lead', 'imp', 'rev']) {
        expect(await as(who, ['run', 'add', '--label', 'test', '--command', 'true', '--group', 'gate'], { env })).toMatchObject({ code: 1, out: '', err: NO_SESSION_SETS_A_GATE })
        expect(await as(who, ['run', 'add', '--label', 'lint', '--command', 'bin/rubocop', '--group', 'gate', '--folder', t.repo], { env })).toMatchObject({ code: 1, err: NO_SESSION_SETS_A_GATE })
        expect(await as(who, ['run', 'remove', '--label', 'test'], { env })).toMatchObject({ code: 1, err: NO_SESSION_SETS_A_GATE })
      }
      // Naming no session, or another one, changes nothing: the marks are the environment's.
      expect(await as('lead', ['run', 'add', '--label', 'test', '--command', 'true', '--group', 'gate', '--session', 'nobody'], { env })).toMatchObject({ code: 1, err: NO_SESSION_SETS_A_GATE })
    }
    expect(gateCommands(t.db, t.repo)).toEqual([{ label: 'test', command: 'false' }])
    // Its other run commands are still a session's own, and it can list the gate.
    expect(await as('lead', ['run', 'add', '--label', 'Server', '--command', 'bin/dev', '--group', 'launch'], { env: IN_SESSION[0] })).toMatchObject({ code: 0, out: 'gate\ttest\tfalse\nlaunch\tServer\tbin/dev' })
    expect(await as('lead', ['run', 'remove', '--label', 'Server'], { env: IN_SESSION[0] })).toMatchObject({ code: 0, out: 'gate\ttest\tfalse' })
  })

  it('a team member named from a terminal cannot add, replace or remove the gate its own piece must pass', async () => {
    await gate('test', 'false')
    const no = 'signoff: a team member does not change the gate its own piece must pass: the user sets the gate commands, or approves a gate card (signoff gate propose)'
    for (const who of ['imp', 'rev']) {
      expect(await as(who, ['run', 'add', '--label', 'test', '--command', 'true', '--group', 'gate'])).toMatchObject({ code: 1, err: no })
      expect(await as(who, ['run', 'remove', '--label', 'test'])).toMatchObject({ code: 1, err: no })
      expect(await as(who, ['run', 'remove', '--label', 'test', '--folder', t.repo])).toMatchObject({ code: 1, err: no })
    }
    expect(gateCommands(t.db, t.repo)).toEqual([{ label: 'test', command: 'false' }])
    // Its other run commands are still its own.
    expect(await ok('imp', ['run', 'add', '--label', 'Server', '--command', 'bin/dev', '--group', 'launch'])).toBe('launch\tServer\tbin/dev')
  })
})

describe('signoff gate: a session proposes the gate, and only your approval saves it', () => {
  const MAKEFILE = '.PHONY: test lint\ntest:\n\ttest -f app/order.rb\n\nlint:\n\t! grep -rn "binding.pry" app\n'
  const PROPOSE = ['gate', 'propose', '--ticket', 'ABC-12', '--id', 'D7', '--command', 'test :: make test', '--found', 'test :: Makefile:2', '--command', 'lint :: make lint', '--found', 'lint :: Makefile:5',
    '--skipped', 'bin/e2e :: needs a browser', '--context', 'CI: none found.']
  const inSession = { env: IN_SESSION[0] }

  it('suggest prints the checks the repo\'s files name, each with its place, and says so when it finds none', async () => {
    expect(await ok('lead', ['gate', 'suggest'])).toBe(`No gate is set for ${t.repo}.\nNo check found: its package.json, Makefile, bin/, Gemfile, pyproject.toml, go.mod and CI files name no test, lint, type or build command. Propose nothing from a guess: ask the user how this repo is checked.`)
    writeFileSync(join(t.repo, 'Makefile'), MAKEFILE)
    await gate('old', 'make check')
    // From a worktree too: the gate belongs to the repo, so its main checkout is read.
    const r = await as('imp', ['gate', 'suggest'], inSession)
    expect(r).toMatchObject({ code: 0, err: '' })
    expect(r.out.split('\n')).toEqual([
      `Gate of ${t.repo} today: old (make check)`,
      'Checks its files name (kind, label, command, where it is named). Nothing was run:',
      'test\ttest\tmake test\tMakefile:2', 'lint\tlint\tmake lint\tMakefile:5',
      'Read the CI config and the repo\'s docs to confirm, then propose the ones that should gate a hand-over as one card:',
      '  signoff gate propose --ticket <KEY> --id D<n> --command "label :: command" --found "label :: path:line" [--command ... --found ...] [--skipped "command :: why it is left out"]'
    ])
    expect(await as('lead', ['gate', 'suggest', '--folder', t.dir])).toMatchObject({ code: 1, err: `signoff: ${t.dir} is not inside a git repository: a gate belongs to a repo` })
    expect(await as('lead', ['gate', 'set'])).toMatchObject({ code: 2, err: 'signoff: gate suggest [--folder F] | propose --ticket K --id Dn --command "label :: command" --found "label :: path:line" ...' })
  })

  it('propose posts one card and saves nothing; a command no file names, or one that always passes, is refused', async () => {
    writeFileSync(join(t.repo, 'Makefile'), MAKEFILE)
    expect(await as('lead', ['gate', 'propose', '--ticket', 'ABC-12', '--id', 'D7', '--command', 'test :: bin/rails test', '--found', 'test :: Makefile:2'], inSession))
      .toMatchObject({ code: 1, out: '', err: 'signoff: test: Makefile:2 does not name it: neither "bin/rails test" nor "rails" is within 5 lines of that line. A gate command is one the repo already names: nothing is invented' })
    expect(await as('lead', ['gate', 'propose', '--ticket', 'ABC-12', '--id', 'D7', '--command', 'test :: make test'], inSession)).toMatchObject({ code: 1, err: expect.stringMatching(/^signoff: test: no place in the repo names it\./) })
    expect(await as('lead', ['gate', 'propose', '--ticket', 'ABC-12', '--id', 'D7', '--command', 'test :: make test || true', '--found', 'test :: Makefile:2'], inSession))
      .toMatchObject({ code: 1, err: 'signoff: test: "make test || true" always passes (ends in || true), so it checks nothing. A gate command must be able to fail' })
    expect(await as('lead', ['gate', 'propose', '--ticket', 'ABC-12', '--command', 'test :: make test', '--found', 'test :: Makefile:2'], inSession)).toMatchObject({ code: 2, err: 'signoff: --id is required' })
    expect(t.db.prepare('SELECT count(*) AS n FROM decisions').get()).toEqual({ n: 0 })

    const r = await as('lead', PROPOSE, inSession)
    expect(r).toMatchObject({ code: 0, err: '', out: 'ABC-12/D7\nwaits for the user: only they approve a repo\'s gate, and Signoff AI saves it when they do (signoff wait --ticket ABC-12 --id D7). Until then the gate stays as it is: not set' })
    const d = t.db.prepare("SELECT kind, status, autonomy_item, session_id, draft FROM decisions WHERE id = 'ABC-12/D7'").get() as Record<string, string>
    expect(d).toMatchObject({ kind: 'gate-setup', status: 'open', autonomy_item: 'gate.setup', session_id: 'lead' })
    expect(d.draft).toContain('1. **test** (tests): `make test`, found at `Makefile:2`\n2. **lint** (lint): `make lint`, found at `Makefile:5`')
    expect(d.draft).toContain('Replaces: none set.')
    expect(d.draft).toContain('- `bin/e2e`: needs a browser')
    expect(gateCommands(t.db, t.repo)).toEqual([])
    // In Discuss mode nothing is posted.
    t.db.prepare("UPDATE sessions SET autonomy = ? WHERE id = 'rev'").run(JSON.stringify({ mode: 'ask', items: [], plan: false, discuss: true }))
    expect(await as('rev', [...PROPOSE.slice(0, 5), 'D8', ...PROPOSE.slice(6)], inSession)).toMatchObject({ code: 2, err: 'signoff: this session is in Discuss mode: nothing is posted. Talk it through in the chat; the user switches to Decide when it is time to act.' })
  })

  it('no session answers, settles or posts under the gate card, in any autonomy mode', async () => {
    writeFileSync(join(t.repo, 'Makefile'), MAKEFILE)
    await ok('lead', PROPOSE)
    for (const mode of ['ask', 'planFirst', 'factory', 'full']) {
      for (const who of ['lead', 'imp', 'rev']) {
        t.db.prepare("UPDATE sessions SET mode = 'auto', autonomy = ? WHERE id = ?").run(JSON.stringify({ mode, items: mode === 'ask' ? [] : ['plan.naming', 'impl.reviews', 'impl.details', 'ship.commit'], plan: mode === 'planFirst' }), who)
        expect(await as(who, ['answer', '--ticket', 'ABC-12', '--id', 'D7', '--text', 'Approve'], inSession), `${mode} ${who}`).toMatchObject({ code: 1, err: expect.stringMatching(/^signoff: a session cannot answer its own decision ABC-12\/D7: only the user approves a repo's gate\. Wait for the user to answer it on its card\.$/) })
        expect(await as(who, ['settle', '--ticket', 'ABC-12', '--id', 'D7', '--text', 'Approve'], inSession), `${mode} ${who}`).toMatchObject({ code: 1, err: expect.stringMatching(/^signoff: a session cannot answer its own decision ABC-12\/D7: only the user approves a repo's gate\./) })
      }
    }
    expect(app.confirm.asked).toEqual([]) // no dialog was even raised
    expect(await as('lead', ['post', '--ticket', 'ABC-12', '--id', 'D9', '--question', 'Use make test as the gate?', '--item', 'gate.setup'], inSession)).toMatchObject({ code: 1, err: 'signoff: unknown autonomy item: gate.setup' })
    // From a terminal, "decided in the chat" never counts for it either.
    expect(await as('lead', ['settle', '--ticket', 'ABC-12', '--id', 'D7', '--text', 'Approve'])).toMatchObject({ code: 1, err: expect.stringMatching(/^signoff: ABC-12\/D7 is only the user's to answer/) })
    expect([t.db.prepare("SELECT status FROM decisions WHERE id = 'ABC-12/D7'").get(), gateCommands(t.db, t.repo)]).toEqual([{ status: 'open' }, []])
  })

  it('approved by you: the app saves the gate, tells the session, and the next hand-over runs it', async () => {
    writeFileSync(join(t.repo, 'Makefile'), MAKEFILE)
    await ok('lead', PROPOSE)
    // Turned down in the dialog: nothing is recorded and nothing saved.
    app.confirm.say = false
    expect(await as('lead', ['answer', '--ticket', 'ABC-12', '--id', 'D7', '--text', 'Approve'])).toMatchObject({ code: 1, err: 'signoff: ABC-12/D7 was not answered: it was not confirmed in Signoff AI' })
    expect(gateCommands(t.db, t.repo)).toEqual([])
    app.confirm.say = true
    expect(await ok('lead', ['answer', '--ticket', 'ABC-12', '--id', 'D7', '--text', 'Approve'])).toBe('ok')
    expect(gateCommands(t.db, t.repo)).toEqual([{ label: 'test', command: 'make test' }, { label: 'lint', command: 'make lint' }])
    expect(told('lead')).toEqual(['The user approved ABC-12/D7: Signoff AI saved 2 commands as the gate of shop_service (test, lint). It runs them on each piece\'s commit at signoff done. Change nothing else for this.'])
    const head = t.commit('Makefile', MAKEFILE)
    expect(await ok('imp', ['done', '--summary', 'gift cards added'])).toBe(`told: lead, rev\nGate green on commit ${head.slice(0, 10)} (test, lint)`)
  })

  it('a job stopped at its gate for no gate: signoff job names the commands, then the card, then the hand-over', async () => {
    writeFileSync(join(t.repo, 'Makefile'), MAKEFILE)
    const inApp = (id: string, text: string): void => t.db.transaction(() => { answerFromBoard(t.db, id, text); app.signer.sign(t.db, 'decision', id, 'window') })()
    expect((await ok('lead', ['team', 'use', '--workflow', 'feature'])).split('\n').at(-1)).toMatch(/^Job ABC-12\/J1 started\./)
    await ok('lead', ['require', '--ticket', 'ABC-12', '--id', 'D1', '--goal', 'Customers can pay with a gift card', '--criterion', 'A valid card lowers the total'])
    inApp('ABC-12/D1', 'Approve')
    t.commit('app/gift_card.rb', 'class GiftCard\nend\n')
    expect(await ok('imp', ['done', '--summary', 'gift cards added'])).toBe(`told: lead, rev\n${GATE_NOT_SET}`)
    const job = async (who: string): Promise<string[]> => (await ok(who, ['job'])).split('\n')
    expect((await job('lead')).slice(-3)).toEqual([
      'Waits on the lead:', '- No checks are set up for the repo of "API", so the gate cannot run. The lead proposes them as one card for you to approve.',
      'Next for you (lead): signoff gate suggest   (the repo\'s own checks, each with the place that names it), then: signoff gate propose --ticket ABC-12 --id D<n> --command "label :: command" --found "label :: path:line" [--command ... --found ...]'
    ])
    await ok('lead', PROPOSE)
    expect((await job('lead')).slice(-3)).toEqual(['Waits on the user:', '- The gate card ABC-12/D7 waits for your approval: the checks for the repo of "API".', 'Next for you (lead): signoff wait --ticket ABC-12 --id D7   (only the user answers it)'])
    for (const who of ['lead', 'imp', 'rev']) told(who)
    await ok('lead', ['answer', '--ticket', 'ABC-12', '--id', 'D7', '--text', 'Approve'])
    expect(told('lead')).toEqual([
      expect.stringMatching(/^The user approved ABC-12\/D7: Signoff AI saved 2 commands as the gate of shop_service \(test, lint\)\./),
      'The gate of shop_service is set (ABC-12/D7: test, lint). Your job ABC-12/J1 waited for it. Each piece goes through it now: tell "API" to run signoff done again.'
    ])
    expect((await job('imp')).slice(-3)).toEqual(['Waits on the implementer:', '- The checks have not run on "API" yet.', 'Next for you (implementer): Make the checks pass on your branch, commit, then: signoff done --summary "<what you fixed>"'])
    const head = t.commit('Makefile', MAKEFILE)
    expect(await ok('imp', ['done', '--summary', 'gift cards added'])).toBe(`told: lead, rev\nGate green on commit ${head.slice(0, 10)} (test, lint)`)
    expect((await job('lead')).find((l) => l.includes('[current]'))).toMatch(/^4\. \[current\] Review/)
  })
})

describe('signoff done', () => {
  it('red: refused, the failing command and its last lines go to the implementer, and nobody else hears of it', async () => {
    await gate('lint', 'echo app/gift_card.rb:1 missing frozen string literal&& exit 1') // sh and Windows' cmd both read this
    await gate('test', 'true')
    const head = t.commit('app/gift_card.rb', 'class GiftCard\nend\n')
    const r = await as('imp', ['done', '--summary', 'gift cards added'])
    expect(r.code).toBe(1)
    expect(r.out).toBe('')
    expect(r.err.split('\n')).toEqual([
      `signoff: the gate is red on commit ${head.slice(0, 10)}: the piece is not handed over, and nobody was told. Fix it, commit, then run signoff done again.`,
      expect.stringMatching(/^lint failed \(echo app\/gift_card\.rb:1 missing frozen string literal&& exit 1, \d+ s\)\. Its last lines:$/),
      '  app/gift_card.rb:1 missing frozen string literal', '  Exit 1.'
    ])
    expect([told('lead'), told('rev'), told('imp')]).toEqual([[], [], []])
    expect(t.db.prepare("SELECT state FROM sessions WHERE id = 'imp'").get()).toEqual({ state: 'working' })
    expect(gateRuns(t.db, 'imp').map((x) => [x.label, x.status])).toEqual([['lint', 'failed'], ['test', 'passed']])
  })

  it('green: handed over, and the lead and the reviewer read which commit the gate was green on', async () => {
    await gate('test', 'true')
    const head = t.commit('app/gift_card.rb', 'class GiftCard\nend\n')
    expect(await ok('imp', ['done', '--summary', 'gift cards added'])).toBe(`told: lead, rev\nGate green on commit ${head.slice(0, 10)} (test)`)
    const text = `implementer "API" (imp) finished on branch ABC-12-cards-api in ${t.worktree}: gift cards added. Gate green on commit ${head.slice(0, 10)} (test).`
    expect([told('lead'), told('rev')]).toEqual([[text], [text]])
    expect(t.db.prepare("SELECT state FROM sessions WHERE id = 'imp'").get()).toEqual({ state: 'done' })
    expect(await ok('imp', ['done', '--summary', 'again'])).toBe(`told: lead, rev\nGate green on commit ${head.slice(0, 10)} (test) (already run on this commit, not run again)`)
  })

  it('not committed: refused with "commit first"', async () => {
    await gate('test', 'true')
    writeFileSync(join(t.worktree, 'app', 'gift_card.rb'), 'class GiftCard\nend\n')
    const r = await as('imp', ['done', '--summary', 'gift cards added'])
    expect(r).toMatchObject({ code: 1, out: '', err: `signoff: commit first: 1 file is not committed in ${t.worktree}. The gate runs on a commit, and the reviewer reads that commit.\n  ?? app/gift_card.rb` })
    expect([told('lead'), told('rev'), gateRuns(t.db, 'imp')]).toEqual([[], [], []])
  })

  it('no gate set: handed over, and the implementer, the lead and the reviewer all read that nothing ran', async () => {
    t.commit('app/gift_card.rb', 'class GiftCard\nend\n')
    expect(await ok('imp', ['done', '--summary', 'gift cards added'])).toBe(`told: lead, rev\n${GATE_NOT_SET}`)
    for (const who of ['lead', 'rev']) expect(told(who)[0]).toMatch(/gift cards added\. No gate is set for this repo: nothing ran\.$/)
    expect(await ok('rev', ['pass', '--of', 'imp', '--summary', 'reads well'])).toBe('told: lead')
    expect(told('lead')[0]).toContain('reads well. No gate is set for this repo: nothing ran; no findings.')
  })

  it('a role that reads only has no gate and needs no app; a piece that edits code is not handed over with the app closed', async () => {
    t.commit('app/gift_card.rb', 'class GiftCard\nend\n')
    const closed = (session: string, args: string[]): Promise<Ran> => runAsync('node', [CLI, ...args], { cwd: t.repo, env: { PATH: process.env.PATH!, HOME: t.dir, DECISION_IDE_DB: join(t.dir, 'board.db'), CLAUDE_CODE_SESSION_ID: session, SIGNOFF_SOCK: join(t.dir, 'nothing-listens.sock') } })
    expect(await closed('imp', ['done', '--summary', 'gift cards added'])).toMatchObject({ code: 1, err: 'signoff: Signoff AI is not running, and only the app runs the gate. Open it, then run this again.' })
    expect(await closed('rev', ['pass', '--of', 'imp'])).toMatchObject({ code: 1, err: 'signoff: Signoff AI is not running, and only the app runs the gate. Open it, then run this again.' })
    expect([told('lead'), told('rev')]).toEqual([[], []])
    expect(await closed('rev', ['done', '--summary', 'review finished'])).toMatchObject({ code: 0, out: 'told: lead' })
    expect(told('lead')).toEqual([`reviewer "reviewer" (rev) finished on branch ABC-12-cards in ${t.repo}: review finished`])
  })

  it('a slow gate keeps the asking command alive until it ends', async () => {
    await gate('test', 'sleep 2.5') // longer than two of the socket's beats
    t.commit('app/gift_card.rb', 'class GiftCard\nend\n')
    const before = Date.now()
    expect(await ok('imp', ['done', '--summary', 'gift cards added'])).toMatch(/^told: lead, rev\nGate green on commit /)
    expect(Date.now() - before).toBeGreaterThan(2400)
  })
})

describe('the review loop, through the commands', () => {
  it('findings go to the implementer alone; pass waits for them and for a gate that is green on the current commit', async () => {
    await gate('test', 'true')
    t.commit('app/gift_card.rb', 'class GiftCard\n  def code; 1; end\nend\n')
    await ok('imp', ['done', '--summary', 'gift cards added'])
    for (const who of ['lead', 'rev']) told(who)

    // The reviewer records two findings. One names a file the piece did not change.
    expect(await as('rev', ['finding', 'add', '--of', 'imp', '--at', 'app/order.rb:3', '--text', 'total ignores the card'])).toMatchObject({ code: 1, err: 'signoff: app/order.rb is not a file this piece changed (app/gift_card.rb). Name one of them, or say why this file counts: --elsewhere "<why>"' })
    expect(await ok('rev', ['finding', 'add', '--of', 'imp', '--at', 'app/order.rb:3', '--text', 'total ignores the card', '--elsewhere', 'the card must lower the total']))
      .toBe('#1 recorded on app/order.rb:3; not sent yet (signoff finding send --of imp)')
    expect(await ok('rev', ['finding', 'add', '--of', 'imp', '--at', 'app/gift_card.rb:2', '--text', 'code is always 1'])).toBe('#2 recorded on app/gift_card.rb:2; not sent yet (signoff finding send --of imp)')
    // Not the implementer's commands, and not another session's.
    expect(await as('imp', ['finding', 'add', '--of', 'imp', '--at', 'app/gift_card.rb:2', '--text', 'fine'])).toMatchObject({ code: 1, err: 'signoff: signoff finding add, send, close, reopen and withdraw are for the reviewer in a team' })
    expect(await as('imp', ['finding', 'withdraw', '--id', '2', '--text', 'not a problem'])).toMatchObject({ code: 1, err: 'signoff: signoff finding add, send, close, reopen and withdraw are for the reviewer in a team' })
    expect(await as('rev', ['pass', '--of', 'imp'])).toMatchObject({ code: 1, err: expect.stringMatching(/^signoff: not passed: 2 findings not settled: #1 open, not sent, #2 open, not sent\./) })
    // Naming the reviewer with --session does not make the implementer the reviewer: inside a Claude session the
    // one who acts is that session.
    const asReviewer = { env: { CLAUDECODE: '1' } }
    expect(await as('imp', ['finding', 'withdraw', '--id', '2', '--text', 'not a problem', '--session', 'rev'], asReviewer)).toMatchObject({ code: 1, err: 'signoff: signoff finding add, send, close, reopen and withdraw are for the reviewer in a team' })
    expect(await as('imp', ['pass', '--of', 'imp', '--session', 'rev'], asReviewer)).toMatchObject({ code: 1, err: 'signoff: signoff pass is for the reviewer in a team' })
    expect(await as('imp', ['--session', 'rev', 'pass', '--of', 'imp'], asReviewer)).toMatchObject({ code: 1, err: 'signoff: signoff pass is for the reviewer in a team' })
    expect(await as('imp', ['run', 'add', '--label', 'test', '--command', 'true', '--group', 'gate', '--session', 'lead'], asReviewer)).toMatchObject({ code: 1, err: NO_SESSION_SETS_A_GATE })

    expect(await ok('rev', ['finding', 'send', '--of', 'imp'])).toBe('sent to imp alone, round 1 of 2: #1, #2')
    expect(pendingMessages(t.db, 'imp')).toHaveLength(1)
    expect(told('imp')[0]).toMatch(/^Review findings on your piece "API", round 1 of 2, from reviewer reviewer \(rev\): 2 findings\.\n#1 app\/order\.rb:3 \(not changed by you: the card must lower the total\)\n {3}total ignores the card\n#2 app\/gift_card\.rb:2\n {3}code is always 1\n/)
    expect([told('lead'), told('rev')]).toEqual([[], []])

    // The implementer lists and answers; the reviewer cannot answer for it.
    expect(await ok('imp', ['finding', 'list'])).toBe('#1 [open] round 1  app/order.rb:3\n   total ignores the card\n#2 [open] round 1  app/gift_card.rb:2\n   code is always 1')
    expect(await as('rev', ['finding', 'answer', '--id', '2', '--fixed', 'x'])).toMatchObject({ code: 1, err: 'signoff: finding #2 is not on your piece: only the session whose piece it is on answers it' })
    expect(await as('imp', ['done', '--summary', 'fixed'])).toMatchObject({ code: 1, err: expect.stringMatching(/^signoff: answer each finding before signoff done: #1, #2 /) })
    expect(await ok('imp', ['finding', 'answer', '--id', '1', '--disagree', 'the total is the next piece'])).toBe('#1 disputed')
    const head = t.commit('app/gift_card.rb', 'class GiftCard\n  def code; SecureRandom.hex(4); end\nend\n')
    expect(await ok('imp', ['finding', 'answer', '--id', '#2', '--fixed', 'code is random now'])).toBe('#2 fixed')
    expect(await ok('imp', ['done', '--summary', 'fixed'])).toBe(`told: lead, rev\nGate green on commit ${head.slice(0, 10)} (test)`)
    expect(told('rev')[0]).toMatch(/fixed\. Gate green on commit \w{10} \(test\)\. Findings answered: #1 disputed, #2 fixed \(signoff finding list --of imp\)\.$/)

    // The reviewer closes the fix and accepts the other point; only then does pass go through.
    expect(await as('rev', ['pass', '--of', 'imp'])).toMatchObject({ code: 1, err: expect.stringMatching(/^signoff: not passed: 2 findings not settled: #1 disputed, #2 fixed, not closed yet\./) })
    expect(await ok('rev', ['finding', 'close', '--id', '2'])).toBe('#2 closed')
    expect(await ok('rev', ['finding', 'withdraw', '--id', '1', '--text', 'agreed, the next piece does it'])).toBe('#1 withdrawn')
    told('lead')
    // A commit made after the green run: the gate no longer covers what the reviewer would pass.
    const later = t.commit('app/gift_card.rb', 'class GiftCard\n  def code; SecureRandom.hex(8); end\nend\n')
    expect(await as('rev', ['pass', '--of', 'imp', '--summary', 'good'])).toMatchObject({ code: 1, err: `signoff: not passed: the gate ran on commit ${head.slice(0, 10)}, and the piece is on ${later.slice(0, 10)} now: the implementer runs signoff done again` })
    expect(told('lead')).toEqual([])
    await ok('imp', ['done', '--summary', 'longer code'])
    told('lead')
    expect(await ok('rev', ['pass', '--of', 'imp', '--summary', 'good'])).toBe('told: lead')
    expect(told('lead')[0]).toContain(`reviewer passed implementer "API" (imp): good. Gate green on commit ${later.slice(0, 10)} (test); no finding is open (1 closed, 1 withdrawn). Merge branch ABC-12-cards-api into ABC-12-cards`)
    expect(findingsOf(t.db, 'imp').map((f) => f.state)).toEqual(['withdrawn', 'closed'])
  })

  it('after two rounds the disagreement is one card for the user, which no session can answer', async () => {
    t.commit('app/gift_card.rb', 'class GiftCard\nend\n')
    await ok('rev', ['finding', 'add', '--of', 'imp', '--at', 'app/gift_card.rb:1', '--text', 'no expiry'])
    await ok('rev', ['finding', 'send', '--of', 'imp'])
    await ok('imp', ['finding', 'answer', '--id', '1', '--disagree', 'cards do not expire here'])
    await ok('rev', ['finding', 'reopen', '--id', '1', '--text', 'the ticket asks for an expiry'])
    expect(await ok('rev', ['finding', 'send', '--of', 'imp'])).toBe('sent to imp alone, round 2 of 2: #1')
    await ok('imp', ['finding', 'answer', '--id', '1', '--disagree', 'the ticket says later'])
    expect(await ok('rev', ['finding', 'reopen', '--id', '1', '--text', 'it does not']))
      .toBe('not agreed after 2 rounds: put to the user as ABC-12/F1. Wait for the ruling (signoff wait --ticket ABC-12 --id F1); both of you are told what it is')
    expect(t.db.prepare('SELECT id, status FROM decisions').all()).toEqual([{ id: 'ABC-12/F1', status: 'open' }])
    // Inside a session, in Full auto and Auto mode: neither party, nor the lead, answers or settles it.
    for (const who of ['imp', 'rev', 'lead']) {
      t.db.prepare("UPDATE sessions SET mode = 'auto', autonomy = ? WHERE id = ?").run(JSON.stringify({ mode: 'full', items: ['plan.approach', 'impl.reviews', 'impl.details'], plan: false }), who)
      const inSession = { env: { CLAUDECODE: '1' } }
      expect(await as(who, ['answer', '--ticket', 'ABC-12', '--id', 'F1', '--text', 'Implementer is right'], inSession)).toMatchObject({ code: 1, err: expect.stringMatching(/^signoff: a session cannot answer its own decision ABC-12\/F1: only the user rules on a review disagreement\./) })
      expect(await as(who, ['settle', '--ticket', 'ABC-12', '--id', 'F1', '--text', 'Implementer is right'], inSession)).toMatchObject({ code: 1, err: expect.stringMatching(/^signoff: a session cannot answer its own decision ABC-12\/F1/) })
    }
    expect(app.confirm.asked).toEqual([]) // no dialog was even raised
    expect(t.db.prepare('SELECT id, status FROM decisions').all()).toEqual([{ id: 'ABC-12/F1', status: 'open' }])
    expect(await as('rev', ['pass', '--of', 'imp'])).toMatchObject({ code: 1, err: expect.stringMatching(/^signoff: not passed: 1 finding not settled: #1 open, not sent\./) })
    // A session cannot post a card under the escalation item either.
    expect(await as('imp', ['post', '--ticket', 'ABC-12', '--id', 'D9', '--question', 'Who is right?', '--item', 'review.escalation'])).toMatchObject({ code: 1, err: 'signoff: unknown autonomy item: review.escalation' })
  })
})

describe('who recorded a check', () => {
  // The verify stage and the result report trust test_cases.verified_session: a builder must not be able to name another.
  it('inside a session a test case is recorded as that session, whatever --session says', async () => {
    await ok('lead', ['test', 'add', '--title', 'the refund goes back on the card'])
    const r = await as('imp', ['test', 'set', '--idx', '1', '--status', 'pass', '--evidence', 'ran it', '--session', 'rev'], { env: { CLAUDECODE: '1' } })
    expect(r).toMatchObject({ code: 0, err: '' })
    expect(t.db.prepare('SELECT status, verified_session FROM test_cases').all()).toEqual([{ status: 'pass', verified_session: 'imp' }])
  })
})
