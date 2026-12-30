// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { WINDOWS } from './any-system'
import { join } from '../../shared/path'
import { randomBytes } from 'crypto'
import { writeFileSync } from 'fs'
import { describe, expect, it, vi } from 'vitest'
import { pendingMessages } from '../../shared/board'
import type { GateReply } from '../../shared/cli-wire'
import { GATE_NOT_SET, gateReportLines, gateRuns, lastHandOver, redGateText, type GateFact, type GateRun } from '../../shared/gate'
import { finishPiece, passPiece } from '../../shared/team'
import { GateRunner, lastLines, repoRootOf, signerGateSeal } from '../gate-runner'
import { addRun, gateCommands } from '../runs'
import { Signer } from '../signer'
import { teamRepo, type TeamRepo } from './gate-fixture'

// The gate (SIGNOFF-62, step 2): the app runs a repo's gate commands on a team member's commit. Real git, real
// processes, a real signer; the commands are stand-ins (true, false, a script that sleeps).
// Real git and real processes: slow when the machine is busy with other test runs.
vi.setConfig({ testTimeout: 60_000 })
const ENV = (): NodeJS.ProcessEnv => ({ PATH: process.env.PATH, HOME: process.env.HOME })
const setUp = (timeoutMs = 20_000): TeamRepo & { runner: GateRunner; seal: ReturnType<typeof signerGateSeal> } => {
  const t = teamRepo()
  const seal = signerGateSeal(new Signer(randomBytes(32)), t.db)
  return { ...t, seal, runner: new GateRunner(t.db, seal, { timeoutMs, env: ENV }) }
}
const gate = (t: TeamRepo, label: string, command: string): void => void addRun(t.db, t.repo, { label, command, group: 'gate' })
const ran = (r: GateReply): { fact: GateFact; runs: GateRun[]; reused: boolean } => {
  if ('refused' in r) throw new Error(`refused: ${r.refused}`)
  return r
}
const told = (t: TeamRepo, session: string): string[] => pendingMessages(t.db, session).map((m) => m.text)

// sh and Windows' cmd both read it.
const SLOW = `echo started&& node -e "setTimeout(() => {}, 30000)"`
describe('the gate, run by the app', () => {
  it('a repo\'s gate commands are kept under its main checkout and found from a worktree of it', async () => {
    const t = setUp()
    expect(await repoRootOf(t.worktree)).toBe(t.repo)
    expect(await repoRootOf(t.repo)).toBe(t.repo)
    expect(gateCommands(t.db, t.repo)).toEqual([])
    gate(t, 'test', 'true')
    addRun(t.db, t.repo, { label: 'server', command: 'bin/dev', group: 'launch' })
    expect(gateCommands(t.db, t.repo)).toEqual([{ label: 'test', command: 'true' }])
  })

  it('no gate set: nothing runs, the hand-over goes on, and every message of it says that nothing ran', async () => {
    const t = setUp()
    const head = t.commit('app/gift_card.rb', 'class GiftCard\nend\n')
    const r = ran(await t.runner.handOver('imp'))
    expect(r).toEqual({ fact: { state: 'not set', head }, runs: [], reused: false })
    expect(gateRuns(t.db, 'imp')).toEqual([])
    expect(finishPiece(t.db, 'imp', 'gift cards added', r.fact)).toEqual(['lead', 'rev'])
    const text = `implementer "API" (imp) finished on branch ABC-12-cards-api in ${t.worktree}: gift cards added. ${GATE_NOT_SET}.`
    expect(told(t, 'lead')).toEqual([text])
    expect(told(t, 'rev')).toEqual([text])
    expect(lastHandOver(t.db, 'imp')).toMatchObject({ sha: head, gate: 'not set' })
    // The reviewer can pass it, and the lead reads again that nothing ran.
    passPiece(t.db, 'rev', 'imp', 'reads well', ran(await t.runner.now('imp')).fact)
    expect(told(t, 'lead')[1]).toContain(`reads well. ${GATE_NOT_SET}; no findings. Merge branch ABC-12-cards-api`)
    // And the result report lists it under Not verified.
    expect(gateReportLines(t.db, [{ id: 'imp', title: 'API' }], t.seal.sealed)).toEqual({ checks: [], notVerified: [`"API": ${GATE_NOT_SET} (commit ${head.slice(0, 10)})`] })
  })

  it('a worktree with anything not committed is refused with "commit first", new files too, and nothing runs', async () => {
    const t = setUp()
    gate(t, 'test', 'true')
    writeFileSync(join(t.worktree, 'app', 'order.rb'), 'class Order\nend\n')
    writeFileSync(join(t.worktree, 'app', 'new.rb'), '# new\n')
    const r = await t.runner.handOver('imp')
    expect(r).toEqual({ refused: `commit first: 2 files are not committed in ${t.worktree}. The gate runs on a commit, and the reviewer reads that commit.\n   M app/order.rb\n  ?? app/new.rb` })
    expect(gateRuns(t.db, 'imp')).toEqual([])
  })

  it('red: every command runs, the failing one is recorded with its last lines, and the piece is not handed over', async () => {
    const t = setUp()
    gate(t, 'lint', 'echo app/order.rb:3 trailing space&& echo 1 offence>&2&& exit 3')
    gate(t, 'test', 'echo 12 examples, 0 failures')
    const head = t.commit('app/gift_card.rb', 'class GiftCard\nend\n')
    const r = ran(await t.runner.handOver('imp'))
    expect(r.fact).toEqual({ state: 'red', sha: head, failed: ['lint'] })
    expect(r.runs.map((x) => [x.label, x.status, x.sha, x.repo, x.output])).toEqual([
      ['lint', 'failed', head, t.repo, 'app/order.rb:3 trailing space\n1 offence\nExit 3.'],
      ['test', 'passed', head, t.repo, '12 examples, 0 failures']
    ])
    expect(gateRuns(t.db, 'imp')).toEqual(r.runs)
    // What the implementer reads.
    expect(redGateText(r.fact as Extract<GateFact, { state: 'red' }>, r.runs).split('\n')).toEqual([
      `the gate is red on commit ${head.slice(0, 10)}: the piece is not handed over, and nobody was told. Fix it, commit, then run signoff done again.`,
      expect.stringMatching(/^lint failed \(echo app\/order\.rb:3 trailing space&& echo 1 offence>&2&& exit 3, \d+ s\)\. Its last lines:$/),
      '  app/order.rb:3 trailing space', '  1 offence', '  Exit 3.'
    ])
    // The shared function refuses it too, and nobody hears of it.
    expect(() => finishPiece(t.db, 'imp', 'done', r.fact)).toThrow(`the gate is red on commit ${head.slice(0, 10)} (lint): the piece is not handed over`)
    expect([told(t, 'lead'), told(t, 'rev'), lastHandOver(t.db, 'imp')]).toEqual([[], [], undefined])
    expect(t.db.prepare("SELECT state FROM sessions WHERE id = 'imp'").get()).toEqual({ state: 'working' })
    // A red commit is run again when asked again (a flaky check), not answered from the record.
    expect(ran(await t.runner.handOver('imp')).runs).toHaveLength(2)
  })

  it('green: handed over with the commit named; the same commit is not run twice', async () => {
    const t = setUp()
    gate(t, 'test', 'true')
    gate(t, 'types', 'true')
    const head = t.commit('app/gift_card.rb', 'class GiftCard\nend\n')
    const r = ran(await t.runner.handOver('imp'))
    expect(r.fact).toEqual({ state: 'green', sha: head, commands: ['test', 'types'] })
    expect(finishPiece(t.db, 'imp', 'gift cards added.', r.fact)).toEqual(['lead', 'rev'])
    const text = `implementer "API" (imp) finished on branch ABC-12-cards-api in ${t.worktree}: gift cards added. Gate green on commit ${head.slice(0, 10)} (test, types).`
    expect([told(t, 'lead'), told(t, 'rev')]).toEqual([[text], [text]])
    expect(lastHandOver(t.db, 'imp')).toMatchObject({ sha: head, gate: 'green' })
    const again = ran(await t.runner.handOver('imp'))
    expect([again.fact, again.runs, again.reused, gateRuns(t.db, 'imp').length]).toEqual([r.fact, [], true, 2])
    expect(gateReportLines(t.db, [{ id: 'imp', title: 'API' }], t.seal.sealed)).toEqual({ checks: [`Gate, "API": green on commit ${head.slice(0, 10)}: test (true), types (true)`], notVerified: [] })
  })

  it('a later commit makes the run stale: pass is refused until the gate ran on the new commit', async () => {
    const t = setUp()
    gate(t, 'test', 'true')
    const first = t.commit('app/gift_card.rb', 'class GiftCard\nend\n')
    finishPiece(t.db, 'imp', 'done', ran(await t.runner.handOver('imp')).fact)
    expect(await t.runner.factOf('imp')).toEqual({ state: 'green', sha: first, commands: ['test'] })
    const second = t.commit('app/gift_card.rb', 'class GiftCard\n  def code; end\nend\n')
    const stale = await t.runner.factOf('imp')
    expect(stale).toEqual({ state: 'stale', sha: first, head: second })
    expect(() => passPiece(t.db, 'rev', 'imp', 'ok', stale)).toThrow(`not passed: the gate ran on commit ${first.slice(0, 10)}, and the piece is on ${second.slice(0, 10)} now: the implementer runs signoff done again`)
    expect(told(t, 'lead')).toHaveLength(1) // the hand-over only: no pass reached the lead
    finishPiece(t.db, 'imp', 'done again', ran(await t.runner.handOver('imp')).fact)
    expect(passPiece(t.db, 'rev', 'imp', 'ok', await t.runner.factOf('imp'))).toBe('lead')
  })

  it('gate commands set and never run: not run, and pass is refused', async () => {
    const t = setUp()
    gate(t, 'test', 'true')
    const head = t.git(t.worktree, 'rev-parse', 'HEAD')
    expect(await t.runner.factOf('imp')).toEqual({ state: 'not run', head })
    expect(() => passPiece(t.db, 'rev', 'imp', 'ok', { state: 'not run', head })).toThrow(`not passed: the gate has not run on commit ${head.slice(0, 10)}: the implementer runs signoff done`)
    // A piece that edits code is never passed or handed over on a caller's word that it has no gate.
    expect(() => passPiece(t.db, 'rev', 'imp', 'ok', null)).toThrow('this piece edits code, and only Signoff AI knows where its gate stands')
    expect(() => finishPiece(t.db, 'imp', 'done', null)).toThrow('this piece edits code, and only Signoff AI runs its gate')
  })

  it('a command past the limit is stopped and counts as an error, said as such; one that cannot start too', async () => {
    const t = setUp(400)
    gate(t, 'slow', SLOW)
    gate(t, 'missing', 'no-such-gate-command-anywhere --check')
    const head = t.commit('app/gift_card.rb', 'class GiftCard\nend\n')
    const before = Date.now()
    const r = ran(await t.runner.handOver('imp'))
    expect(Date.now() - before).toBeLessThan(10_000)
    expect(r.fact).toEqual({ state: 'red', sha: head, failed: ['slow', 'missing'] })
    expect(r.runs.map((x) => x.status)).toEqual(['error', 'error'])
    expect(r.runs[0].output).toBe('started\nStopped: no result after 0.4 s, the limit for one gate command.')
    expect(r.runs[1].output).toMatch(WINDOWS ? /not recognized[\s\S]*\nThe command could not be started \(exit (1|9009)\)\.$/ : /not found\nThe command could not be started \(exit 127\)\.$/)
    expect(redGateText(r.fact as Extract<GateFact, { state: 'red' }>, r.runs)).toContain(`slow could not finish (${SLOW}, `)
  })

  it('a row the app did not seal, or one changed after it was sealed, does not count', async () => {
    const t = setUp()
    gate(t, 'test', 'false')
    const head = t.commit('app/gift_card.rb', 'class GiftCard\nend\n')
    expect(ran(await t.runner.handOver('imp')).fact).toEqual({ state: 'red', sha: head, failed: ['test'] })
    // The session turns its failed row into a passed one: the seal no longer fits, so the row is nobody's.
    t.db.prepare("UPDATE gate_runs SET status = 'passed' WHERE session_id = 'imp'").run()
    expect(await t.runner.factOf('imp')).toEqual({ state: 'not run', head })
    // It writes itself a passed row: no seal at all.
    t.db.prepare("INSERT INTO gate_runs (session_id, repo, sha, label, command, status, output, started_at, ended_at) VALUES ('imp', ?, ?, 'test', 'false', 'passed', '', 't', 't')").run(t.repo, head)
    expect(await t.runner.factOf('imp')).toEqual({ state: 'not run', head })
    // It copies a real seal onto its own row: the seal covers the row's id and text, so it does not fit.
    t.db.prepare("INSERT INTO signatures (kind, ref, mac, origin, signed_at) SELECT 'gate', '2', mac, origin, signed_at FROM signatures WHERE kind = 'gate' AND ref = '1'").run()
    expect(await t.runner.factOf('imp')).toEqual({ state: 'not run', head })
    const forged = await t.runner.factOf('imp')
    expect(() => passPiece(t.db, 'rev', 'imp', 'ok', forged)).toThrow('not passed: the gate has not run')
    // A caller that claims green with no passed row behind it is refused by the shared function as well.
    t.db.prepare('DELETE FROM gate_runs').run()
    expect(() => finishPiece(t.db, 'imp', 'done', { state: 'green', sha: head, commands: ['test'] })).toThrow(`the store has no passed gate run on commit ${head}`)
    expect(gateReportLines(t.db, [{ id: 'imp', title: 'API' }], t.seal.sealed).notVerified).toEqual(['"API": not handed over, so its gate did not run'])
  })

  it('a gate command changed after a green run: the old run does not cover it', async () => {
    const t = setUp()
    gate(t, 'test', 'true')
    const head = t.commit('app/gift_card.rb', 'class GiftCard\nend\n')
    expect(ran(await t.runner.handOver('imp')).fact.state).toBe('green')
    gate(t, 'test', 'true && true') // the same label, another command
    expect(await t.runner.factOf('imp')).toEqual({ state: 'not run', head })
    gate(t, 'lint', 'true') // one more command
    const r = ran(await t.runner.handOver('imp'))
    expect([r.fact.state, r.runs.map((x) => x.label)]).toEqual(['green', ['test', 'lint']])
  })

  it('asking again while the gate runs joins that run; a run goes on when nobody waits for it', async () => {
    const t = setUp()
    gate(t, 'test', 'sleep 0.3')
    t.commit('app/gift_card.rb', 'class GiftCard\nend\n')
    const [a, b] = await Promise.all([t.runner.handOver('imp'), t.runner.handOver('imp')])
    expect(a).toBe(b)
    expect(gateRuns(t.db, 'imp')).toHaveLength(1)
  })

  it('only a team member that edits code has a gate; a missing folder is said', async () => {
    const t = setUp()
    expect(await t.runner.handOver('rev')).toEqual({ refused: 'rev is not a team member that edits code: it has no gate' })
    expect(await t.runner.handOver('lead')).toEqual({ refused: 'lead is not a team member that edits code: it has no gate' })
    t.db.prepare("UPDATE sessions SET cwd = ? WHERE id = 'imp'").run(join(t.dir, 'gone'))
    expect(await t.runner.now('imp')).toEqual({ refused: `the folder of session imp is not there (${join(t.dir, 'gone')}): the gate has nowhere to run` })
  })

  it('the lead\'s Review loop list: each piece with its gate on its commit and its findings', async () => {
    const t = setUp()
    gate(t, 'test', 'true')
    const head = t.commit('app/gift_card.rb', 'class GiftCard\nend\n')
    await t.runner.handOver('imp')
    expect(await t.runner.reviewLoop('lead')).toEqual([{
      session: 'imp', title: 'API', role: 'implementer', state: 'working', gate: { state: 'green', sha: head, commands: ['test'] }, gateProblem: null,
      findings: { open: 0, fixed: 0, disputed: 0, closed: 0, withdrawn: 0, round: 0, escalation: null }
    }])
  })

  it('keeps the last lines of long output, without colour codes', () => {
    const out = lastLines(Array.from({ length: 100 }, (_, i) => `\u001b[31mline ${i + 1}\u001b[0m`).join('\r\n') + '\n')
    expect(out.split('\n')).toHaveLength(40)
    expect([out.split('\n')[0], out.split('\n').at(-1)]).toEqual(['line 61', 'line 100'])
    expect(lastLines('x'.repeat(500))).toBe('x'.repeat(400) + '…')
  })
})
