// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { basename, dirname, resolve } from '../shared/path'
import { spawn, type ChildProcess } from 'child_process'
import { existsSync, statSync } from 'fs'
import { now } from '../shared/board'
import type { GateReply } from '../shared/cli-wire'
import { GATE_OUTPUT_LINES, GATE_TIMEOUT_MS, gateFactOf, gateRunFields, gateRuns, recordGateRun, type GateCommand, type GateFact, type GateRun, type GateStatus } from '../shared/gate'
import { findingsFactOf, type FindingsFact } from '../shared/review-findings'
import { gateApplies, piecesOf } from '../shared/team'
import { cliEnv } from './cli-server'
import { runGit } from './git-run'
import { gateCommands } from './runs'
import { shellPathKnown } from './shell-env'
import type { Signer } from './signer'
import type { Store } from './store'
import { gitAllowed } from './workspace'

// The app's side of the gate (shared/gate.ts): it runs a repo's gate commands in a team member's worktree.
// - Only the app runs them. A session asks through the signoff socket (cli-server.ts, op 'gate') and gets the result.
// - Each command runs with /bin/sh -c (Windows: cmd) in the worktree, with the app's environment (the login shell's PATH), one
//   after the other. All of them run, so the implementer sees every failure at once.
// - Each run is recorded and sealed with the app's signing key. Only sealed rows count afterwards.
// - A run goes on when the asking command went away (Claude Code stops a command after a few minutes): asking
//   again joins the run in progress, and a commit that is already green is not run twice.

// The main checkout of the repo a folder belongs to: where its gate commands are kept, also for a worktree.
export async function repoRootOf(cwd: string): Promise<string> {
  const common = resolve(cwd, (await runGit(cwd, ['rev-parse', '--git-common-dir'])).trim())
  return basename(common) === '.git' ? dirname(common) : (await runGit(cwd, ['rev-parse', '--show-toplevel'])).trim()
}

// The app's seal on a gate run (signer.ts seal): made when the run is recorded, checked whenever it is read.
export type GateSeal = { seal(run: GateRun): void; sealed(run: GateRun): boolean }
export const signerGateSeal = (signer: Signer, db: Store): GateSeal => ({
  seal: (r) => signer.seal(db, 'gate', String(r.id), 'app', gateRunFields(r)),
  sealed: (r) => signer.sealed(db, 'gate', String(r.id), gateRunFields(r))
})

// Said to the session as it is; nothing was run or recorded.
class Refused extends Error {}

// eslint-disable-next-line no-control-regex -- ESC is what a colour code starts with
const ANSI = /\u001b\[[0-9;?]*[ -/]*[@-~]/g
const KEPT_BYTES = 256 * 1024 // of a command's output, while it runs
const LINE_MAX = 400
const windows = process.platform === 'win32'
export function lastLines(output: string): string {
  const lines = output.replace(ANSI, '').replace(/\r\n?/g, '\n').trimEnd().split('\n')
  return lines.slice(-GATE_OUTPUT_LINES).map((l) => (l.length > LINE_MAX ? `${l.slice(0, LINE_MAX)}…` : l)).join('\n')
}

type Place = { cwd: string; head: string; repo: string; commands: GateCommand[] }
export type ReviewLoopRow = { session: string; title: string; role: string; state: string; gate: GateFact | null; gateProblem: string | null; findings: FindingsFact }

// Windows' cmd has no code of its own for a command that is not there: it ends with 1 and says this. In another language
// than English it is not recognised, and the command counts as failed instead, with cmd's words shown.
const NOT_A_COMMAND = /is not recognized as an internal or external command/

export class GateRunner {
  private running = new Map<string, Promise<GateReply>>()
  private children = new Set<ChildProcess>()

  // timeoutMs: per command (tests pass a short one). env: what the commands run with.
  constructor(private db: Store, private seal: GateSeal, private o: { timeoutMs: number; env: () => NodeJS.ProcessEnv } = { timeoutMs: GATE_TIMEOUT_MS, env: () => cliEnv(process.env, {}, {}) }) {}

  // signoff done: runs the gate on the commit the piece is on and says where it stands. One run per session at a time.
  handOver(session: string): Promise<GateReply> {
    const going = this.running.get(session)
    if (going) return going
    const run = this.refusals(() => this.runGate(session)).finally(() => this.running.delete(session))
    this.running.set(session, run)
    return run
  }

  // Where the piece's gate stands now, without running anything (signoff pass, the Review loop list).
  now(session: string): Promise<GateReply> {
    return this.refusals(async () => ({ fact: await this.factOf(session), runs: [], reused: false }))
  }

  async factOf(session: string): Promise<GateFact> {
    const p = await this.placeOf(session)
    return gateFactOf(this.db, session, { head: p.head, commands: p.commands, sealed: this.seal.sealed })
  }

  // The piece's gate runs that carry this app's seal (the job's stage counts no other run).
  sealedRuns(session: string): number[] {
    return gateRuns(this.db, session).filter(this.seal.sealed).map((r) => r.id)
  }

  // The lead's Review loop list: each piece of its team with its gate and its findings.
  async reviewLoop(lead: string): Promise<ReviewLoopRow[]> {
    const rows: ReviewLoopRow[] = []
    for (const p of piecesOf(this.db, lead).filter((x) => x.role !== 'reviewer')) {
      let gate: GateFact | null = null
      let gateProblem: string | null = null
      if (p.editsCode) {
        try {
          gate = await this.factOf(p.id)
        } catch (e) {
          gateProblem = (e as Error).message // shown in the list in place of the gate
        }
      }
      rows.push({ session: p.id, title: p.title, role: p.role, state: p.state, gate, gateProblem, findings: findingsFactOf(this.db, p.id) })
    }
    return rows
  }

  // At quit: gate commands still running are stopped (their rows are never written).
  stop(): void {
    for (const c of this.children) this.kill(c)
  }

  private async refusals(work: () => Promise<GateReply>): Promise<GateReply> {
    try {
      return await work()
    } catch (e) {
      if (e instanceof Refused) return { refused: e.message }
      throw e
    }
  }

  private async placeOf(session: string): Promise<Place> {
    if (!gateApplies(this.db, session)) throw new Refused(`${session} is not a team member that edits code: it has no gate`)
    const cwd = (this.db.prepare('SELECT cwd FROM sessions WHERE id = ?').get(session) as { cwd: string | null }).cwd
    if (!cwd || !existsSync(cwd) || !statSync(cwd).isDirectory()) throw new Refused(`the folder of session ${session} is not there (${cwd ?? 'none recorded'}): the gate has nowhere to run`)
    if (!gitAllowed(this.db, cwd)) throw new Refused(`${cwd} is inside a folder you have not trusted yet: trust it in Signoff AI first`)
    const head = await runGit(cwd, ['rev-parse', 'HEAD']).then((s) => s.trim(), () => { throw new Refused(`${cwd} has no commit to run the gate on (git rev-parse HEAD failed)`) })
    const repo = await repoRootOf(cwd)
    return { cwd, head, repo, commands: gateCommands(this.db, repo) }
  }

  private async runGate(session: string): Promise<GateReply> {
    const p = await this.placeOf(session)
    // Everything committed, new files too: the gate vouches for a commit, so the tree must be that commit.
    const dirty = (await runGit(p.cwd, ['status', '--porcelain'])).split('\n').filter(Boolean)
    if (dirty.length) throw new Refused([`commit first: ${dirty.length} ${dirty.length === 1 ? 'file is' : 'files are'} not committed in ${p.cwd}. The gate runs on a commit, and the reviewer reads that commit.`, ...dirty.slice(0, 10).map((l) => `  ${l}`), ...(dirty.length > 10 ? [`  and ${dirty.length - 10} more`] : [])].join('\n'))
    const at = { head: p.head, commands: p.commands, sealed: this.seal.sealed }
    const before = gateFactOf(this.db, session, at)
    if (before.state === 'not set') return { fact: before, runs: [], reused: false }
    if (before.state === 'green') return { fact: before, runs: [], reused: true }
    await shellPathKnown()
    const runs: GateRun[] = []
    for (const c of p.commands) {
      const started_at = now()
      const r = await this.runOne(p.cwd, c.command)
      const run = this.db.transaction(() => {
        const row = recordGateRun(this.db, { session_id: session, repo: p.repo, sha: p.head, label: c.label, command: c.command, status: r.status, output: r.output, started_at, ended_at: now() })
        this.seal.seal(row)
        return row
      })()
      runs.push(run)
    }
    return { fact: gateFactOf(this.db, session, at), runs, reused: false }
  }

  // One command to its end. passed: exit 0. failed: any other exit. error: it could not start, was stopped by a
  // signal, or ran past the limit.
  private runOne(cwd: string, command: string): Promise<{ status: GateStatus; output: string }> {
    return new Promise((done) => {
      // Its own process group, so a stop reaches what it started (npm starts node, make starts the compiler).
      // Windows has no groups; there the whole tree is ended by taskkill.
      const child = spawn(command, { cwd, env: this.o.env(), stdio: ['ignore', 'pipe', 'pipe'], shell: true, detached: !windows, windowsHide: true })
      this.children.add(child)
      let kept: Buffer = Buffer.alloc(0)
      const keep = (d: Buffer): void => {
        kept = Buffer.concat([kept, d])
        if (kept.length > KEPT_BYTES) kept = kept.subarray(kept.length - KEPT_BYTES)
      }
      child.stdout!.on('data', keep)
      child.stderr!.on('data', keep)
      let late = false
      const limit = setTimeout(() => { late = true; this.kill(child) }, this.o.timeoutMs)
      const end = (status: GateStatus, note: string): void => {
        clearTimeout(limit)
        this.children.delete(child)
        const text = lastLines(kept.toString('utf8'))
        done({ status, output: note ? (text ? `${text}\n${note}` : note) : text })
      }
      child.once('error', (e) => end('error', `The command could not be started: ${e.message}`))
      child.once('close', (code, signal) => {
        if (late) return end('error', `Stopped: no result after ${this.limitWords()}, the limit for one gate command.`)
        if (signal) return end('error', `Stopped by ${signal}.`)
        if (code === 126 || code === 127 || (windows && (code === 9009 || (code === 1 && NOT_A_COMMAND.test(kept.toString('utf8'))))))
          return end('error', `The command could not be started (exit ${code}).`)
        end(code === 0 ? 'passed' : 'failed', code === 0 ? '' : `Exit ${code}.`)
      })
    })
  }

  private limitWords(): string {
    const s = this.o.timeoutMs / 1000
    return s >= 60 ? `${Math.round(s / 60)} min` : `${s} s`
  }

  private kill(child: ChildProcess): void {
    if (windows) {
      spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }).once('error', () => child.kill())
      return
    }
    try {
      process.kill(-child.pid!, 'SIGKILL')
    } catch {
      child.kill('SIGKILL') // the group is gone already, or was never made: the child itself
    }
  }
}
