// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { join } from '../../shared/path'
import { spawn } from 'child_process'
import { randomBytes } from 'crypto'
import { answer } from '../../shared/board'
import { runActivityHook } from '../../shared/activity'
import { SOCKET_NAME } from '../../shared/cli-wire'
import { ApprovalDesk } from '../approval-desk'
import { cliEnv, CliServer, type CliJob, type CliProcess } from '../cli-server'
import { Signer, whoOrOpenAgain } from '../signer'
import { AddonHost } from '../addon-host'
import { approvalsFile, fileApprovals, signerSeal } from '../addon-approvals'
import { settingsTableState } from '../addon-state'
import { developerOn } from '../developer-mode'
import { gatherDelivery, type SpecChecks } from '../delivery-facts'
import { GateRunner, signerGateSeal } from '../gate-runner'
import { applySignedAnswer } from '../signed-answers'
import { GATE_TIMEOUT_MS } from '../../shared/gate'
import { ownStatusLine } from '../statusline'
import type { Store } from '../store'

// The running app, as far as the signoff command can tell (index.ts wires the same parts): its socket beside the
// store, a signer with a key of its own, the approval desk. Commands run with plain node here; the app uses its own
// utility process.
export const CLI = join(__dirname, '../../../out/cli/decide.cjs')
export const CLIENT = join(__dirname, '../../../resources/decision-protocol/bin/signoff-cli')
const RESOURCES = join(__dirname, '../../../resources')

// The commands running now (the app's children), so a test can see that one stopped.
export const liveCommands = new Set<number>()
export const startWithNode = (job: CliJob): CliProcess => {
  const child = spawn(process.execPath, [CLI, ...job.argv], { cwd: job.cwd, env: job.env, stdio: ['ignore', 'pipe', 'pipe'] })
  liveCommands.add(child.pid!)
  child.once('exit', () => liveCommands.delete(child.pid!))
  return { stdout: child.stdout, stderr: child.stderr, exited: new Promise((res) => child.once('exit', (code) => res(code ?? 1))), kill: () => void child.kill() }
}

export type TestApp = {
  socket: string; signer: Signer; desk: ApprovalDesk; server: CliServer; addons: AddonHost; gate: GateRunner
  log: string[] // what the app logged
  jobs: CliJob[] // every command it ran as a child
  confirm: { say: boolean; asked: { id: string; text: string }[] } // the "Answer from the terminal?" dialog: what you click
  // What a result report reads outside the store: the spec files and runs the app holds (null: not listed), and git's files changed.
  checks: { spec: SpecChecks | null; diffStat: string }
  stop(): void
}

// dir: the data folder (the store is dir/board.db). gateTimeoutMs: the limit for one gate command (the app's own unless given).
export async function startTestApp(dir: string, db: Store, o: { gateTimeoutMs: number } = { gateTimeoutMs: GATE_TIMEOUT_MS }): Promise<TestApp> {
  const socket = join(dir, SOCKET_NAME)
  const signer = new Signer(randomBytes(32))
  const log: string[] = []
  const jobs: CliJob[] = []
  const desk = new ApprovalDesk(db, signer, (line) => log.push(line))
  const confirm: TestApp['confirm'] = { say: true, asked: [] }
  const checks: TestApp['checks'] = { spec: { specs: [], runs: [] }, diffStat: '' }
  // The add-on host as index.ts makes it: approvals in their file beside the add-ons folder, signed with this app's key.
  const addonsDir = join(dir, 'addons')
  const addons = new AddonHost(addonsDir, { state: settingsTableState(db), approvals: fileApprovals(approvalsFile(addonsDir)), seal: signerSeal(signer, db), safeMode: async () => false, onChanged: () => {}, allowed: () => developerOn(dir) })
  // The gate runner as index.ts makes it: sealed with this app's key; commands get a plain environment.
  const gate = new GateRunner(db, signerGateSeal(signer, db), { timeoutMs: o.gateTimeoutMs, env: () => ({ PATH: process.env.PATH, HOME: process.env.HOME }) })
  const server = new CliServer(socket, {
    start: (job) => { jobs.push(job); return startWithNode(job) },
    env: (client, pid) => cliEnv({ PATH: process.env.PATH, HOME: process.env.HOME }, client, { DECISION_IDE_DB: join(dir, 'board.db'), DECISION_IDE_RESOURCES: RESOURCES, SIGNOFF_SOCK: socket, ...(pid > 0 ? { SIGNOFF_CLIENT_PID: String(pid) } : {}) }),
    stdinDir: join(dir, 'cli-input'), log: (line) => log.push(line),
    activity: (event, stdin, atMs) => void runActivityHook(db, event, stdin, atMs),
    statusline: (startedAs, stdin, atMs) => ownStatusLine(db, { locate: () => ({ path: null, copy: false, gone: false }) }, startedAs, stdin, atMs, (line) => log.push(line)),
    permission: async (ask, until, alive) => {
      const a = await desk.wait(desk.request(ask.session, ask.tool, ask.input, ask.toolUseId), until, alive)
      return a.status === 'terminal' ? null : (JSON.parse(a.result!) as Record<string, unknown>)
    },
    who: (kind, ref) => whoOrOpenAgain(db, signer, kind, ref, (k, r) => log.push(`not counted: ${k} ${r}`)),
    addons: () => addons.lines(),
    gate: (session, run) => (run ? gate.handOver(session) : gate.now(session)),
    gateSeals: (session) => gate.sealedRuns(session),
    delivery: (plan, session, built) => gatherDelivery(db, plan, session, { who: (d) => signer.who(db, 'decision', d), specChecks: async () => checks.spec, diffStat: async () => checks.diffStat }, built),
    confirmAnswer: async (id, text) => {
      confirm.asked.push({ id, text })
      if (!confirm.say) return false
      // As index.ts does it: saved, signed and applied in one transaction.
      db.transaction(() => {
        answer(db, id, text, 'terminal')
        signer.sign(db, 'decision', id, 'dialog')
        return applySignedAnswer(db, signer, id)
      })()
      return true
    }
  })
  if (!(await server.start())) throw new Error('the test app could not take its socket')
  return { socket, signer, desk, server, addons, gate, log, jobs, confirm, checks, stop: () => { gate.stop(); server.stop() } }
}

// Runs a program without blocking this process (the test app answers from here), and collects what it printed.
export function runAsync(command: string, args: string[], o: { cwd: string; env: Record<string, string>; input?: string }): Promise<{ code: number; out: string; err: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd: o.cwd, env: o.env, stdio: ['pipe', 'pipe', 'pipe'] })
    // Kept as bytes until the end: a chunk can end in the middle of a character.
    const out: Buffer[] = []
    const err: Buffer[] = []
    child.stdout.on('data', (d: Buffer) => out.push(d))
    child.stderr.on('data', (d: Buffer) => err.push(d))
    child.on('error', reject)
    child.on('close', (code) => resolve({ code: code ?? -1, out: Buffer.concat(out).toString('utf8').trim(), err: Buffer.concat(err).toString('utf8').trim() }))
    // A command that never reads its input may be gone before it is written; its exit code still counts.
    child.stdin.on('error', (e: NodeJS.ErrnoException) => { if (e.code !== 'EPIPE') reject(e) })
    child.stdin.end(o.input ?? '')
  })
}
