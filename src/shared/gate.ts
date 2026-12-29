// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { createHash } from 'crypto'
import { now } from './board'
import type { Store } from '../main/store'

// The gate (SIGNOFF-62, step 2): a repo's own checks (tests, lint, types, build), run by the app on a team member's
// commit before the piece is handed over.
// - Gate commands are the repo's run commands in the group 'gate' (main/runs.ts). Nothing is guessed: none set means
//   "not set", and every report of the hand-over says so.
// - The app runs them (main/gate-runner.ts), records a row per command and seals it with its signing key. A row
//   nobody sealed, or one changed afterwards, does not count: a session cannot write itself a green gate.
// - A run counts only for the commit it ran on. A later commit makes it stale.
// This file is the part that reads the store; it starts no program.
export const GATE_GROUP = 'gate'
export const GATE_TIMEOUT_MS = 20 * 60_000 // per command; past it the run is an error
export const GATE_OUTPUT_LINES = 40 // the last lines of a command's output that are kept
export const GATE_NOT_SET = 'No gate is set for this repo: nothing ran'

export type GateCommand = { label: string; command: string }
export type GateStatus = 'passed' | 'failed' | 'error'
export type GateRun = { id: number; session_id: string; repo: string; sha: string; label: string; command: string; status: GateStatus; output: string; started_at: string; ended_at: string }

// Where a piece's gate stands on the commit it is on now.
// - not set: the repo has no gate command (head: the commit the piece is on).
// - green: every gate command passed on this commit. red: one failed or could not run (failed: their labels).
// - stale: the gate last ran on `sha`, and the piece has moved to `head` since.
// - not run: gate commands are set and none ran for this piece.
export type GateFact =
  | { state: 'not set'; head: string }
  | { state: 'green'; sha: string; commands: string[] }
  | { state: 'red'; sha: string; failed: string[] }
  | { state: 'stale'; sha: string; head: string }
  | { state: 'not run'; head: string }

// What only the app knows when it asks: the commit the piece is on, the repo's gate commands, and which rows carry
// its own seal.
export type GateNow = { head: string; commands: GateCommand[]; sealed: (run: GateRun) => boolean }

const COLUMNS = 'id, session_id, repo, sha, label, command, status, output, started_at, ended_at'
export const gateRuns = (db: Store, session: string): GateRun[] =>
  db.prepare(`SELECT ${COLUMNS} FROM gate_runs WHERE session_id = ? ORDER BY id`).all(session) as GateRun[]

export function recordGateRun(db: Store, r: Omit<GateRun, 'id'>): GateRun {
  const { lastInsertRowid } = db.prepare('INSERT INTO gate_runs (session_id, repo, sha, label, command, status, output, started_at, ended_at) VALUES (@session_id, @repo, @sha, @label, @command, @status, @output, @started_at, @ended_at)').run(r)
  return { ...r, id: Number(lastInsertRowid) }
}

// What the app's seal covers: the whole row. Changing any of it afterwards makes the seal wrong.
export const gateRunFields = (r: GateRun): string[] =>
  [String(r.id), r.session_id, r.repo, r.sha, r.label, r.command, r.status, createHash('sha256').update(r.output).digest('hex'), r.started_at, r.ended_at]

// The newest sealed run of each gate command on one commit. A command whose label or text changed since has none.
function latestOn(runs: GateRun[], sha: string, commands: GateCommand[]): (GateRun | undefined)[] {
  return commands.map((c) => runs.filter((r) => r.sha === sha && r.label === c.label && r.command === c.command).at(-1))
}

export function gateFactOf(db: Store, session: string, at: GateNow): GateFact {
  if (!at.commands.length) return { state: 'not set', head: at.head }
  const runs = gateRuns(db, session).filter(at.sealed)
  const here = latestOn(runs, at.head, at.commands)
  const failed = here.filter((r) => r && r.status !== 'passed').map((r) => r!.label)
  if (failed.length) return { state: 'red', sha: at.head, failed }
  if (here.every((r) => r)) return { state: 'green', sha: at.head, commands: at.commands.map((c) => c.label) }
  const last = runs.filter((r) => r.sha !== at.head).at(-1)
  return last ? { state: 'stale', sha: last.sha, head: at.head } : { state: 'not run', head: at.head }
}

export const shortSha = (sha: string): string => sha.slice(0, 10)

// One line for a message or a list.
export function gateLine(f: GateFact): string {
  if (f.state === 'not set') return GATE_NOT_SET
  if (f.state === 'green') return `Gate green on commit ${shortSha(f.sha)} (${f.commands.join(', ')})`
  if (f.state === 'red') return `Gate red on commit ${shortSha(f.sha)}: ${f.failed.join(', ')}`
  if (f.state === 'stale') return `Gate ran on commit ${shortSha(f.sha)}; the piece is on ${shortSha(f.head)} now, where it has not run`
  return `Gate not run on commit ${shortSha(f.head)}`
}

// Why a piece cannot be handed over or passed with this gate; null when it can (green, or no gate set).
export function whyGateStops(f: GateFact): string | null {
  if (f.state === 'green' || f.state === 'not set') return null
  if (f.state === 'red') return `the gate is red on commit ${shortSha(f.sha)} (${f.failed.join(', ')})`
  if (f.state === 'stale') return `the gate ran on commit ${shortSha(f.sha)}, and the piece is on ${shortSha(f.head)} now: the implementer runs signoff done again`
  return `the gate has not run on commit ${shortSha(f.head)}: the implementer runs signoff done`
}

const seconds = (r: GateRun): number => Math.max(0, Math.round((Date.parse(r.ended_at) - Date.parse(r.started_at)) / 1000))
const STATUS_WORDS: Record<GateStatus, string> = { passed: 'passed', failed: 'failed', error: 'could not finish' }

// What a red gate prints to the implementer: each command that did not pass, with its last lines.
export function redGateText(f: Extract<GateFact, { state: 'red' }>, runs: GateRun[]): string {
  const bad = runs.filter((r) => r.status !== 'passed')
  return [
    `the gate is red on commit ${shortSha(f.sha)}: the piece is not handed over, and nobody was told. Fix it, commit, then run signoff done again.`,
    ...bad.flatMap((r) => [`${r.label} ${STATUS_WORDS[r.status]} (${r.command}, ${seconds(r)} s). Its last lines:`, ...(r.output.trim() ? r.output.trimEnd().split('\n').map((l) => `  ${l}`) : ['  (it printed nothing)'])])
  ].join('\n')
}

// ---- hand-overs ------------------------------------------------------------------------------------------------
export type HandOver = { session_id: string; sha: string; gate: 'green' | 'not set'; at: string }
export function recordHandOver(db: Store, session: string, f: Extract<GateFact, { state: 'green' | 'not set' }>): void {
  db.prepare('INSERT INTO hand_overs (session_id, sha, gate, at) VALUES (?, ?, ?, ?)').run(session, f.state === 'green' ? f.sha : f.head, f.state, now())
}
export const lastHandOver = (db: Store, session: string): HandOver | undefined =>
  db.prepare('SELECT session_id, sha, gate, at FROM hand_overs WHERE session_id = ? ORDER BY id DESC LIMIT 1').get(session) as HandOver | undefined

// A green claim holds in the store: on that commit every command's newest row passed, and there is at least one.
// (Whether the app sealed them is the app's check; this one catches a caller that claims green with nothing behind it.)
export function passedInStore(db: Store, session: string, sha: string): boolean {
  const on = gateRuns(db, session).filter((r) => r.sha === sha)
  const newest = [...new Set(on.map((r) => r.label))].map((l) => on.filter((r) => r.label === l).at(-1)!)
  return newest.length > 0 && newest.every((r) => r.status === 'passed')
}

// ---- for the result report (a seam: the report calls this, nothing here writes) ----------------------------------
// Per piece that edits code, from its last hand-over. No git: it works after the worktree is gone.
// - checks: goes under "Checks run". notVerified: goes under "Not verified".
export type ReportLines = { checks: string[]; notVerified: string[] }
export function gateReportLines(db: Store, pieces: { id: string; title: string }[], sealed: (run: GateRun) => boolean): ReportLines {
  const out: ReportLines = { checks: [], notVerified: [] }
  for (const p of pieces) {
    const h = lastHandOver(db, p.id)
    if (!h) { out.notVerified.push(`"${p.title}": not handed over, so its gate did not run`); continue }
    if (h.gate === 'not set') { out.notVerified.push(`"${p.title}": ${GATE_NOT_SET} (commit ${shortSha(h.sha)})`); continue }
    const on = gateRuns(db, p.id).filter((r) => r.sha === h.sha && sealed(r))
    const newest = [...new Set(on.map((r) => r.label))].map((l) => on.filter((r) => r.label === l).at(-1)!)
    if (newest.length && newest.every((r) => r.status === 'passed')) out.checks.push(`Gate, "${p.title}": green on commit ${shortSha(h.sha)}: ${newest.map((r) => `${r.label} (${r.command})`).join(', ')}`)
    else out.notVerified.push(`"${p.title}": handed over as gate green on commit ${shortSha(h.sha)}, but no run the app made says so`)
  }
  return out
}
