// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { execFile, spawn } from 'child_process'
import { createInterface } from 'readline'
import { shellPathKnown } from './shell-env'

// Every git process the app starts goes through here (SIGNOFF-55, SIGNOFF-60): a repo with 79 worktrees started 80 to
// 190 git processes at once and overloaded the Mac; search started 2 per repo of the open folder.
// - At most GIT_LIMIT run at a time; the rest wait their turn, first come first served.
// - A place is held only while one git process runs, never while waiting for another, so nested calls cannot deadlock.
// - GIT_OPTIONAL_LOCKS=0: a background read (status) never holds index.lock, so a session's own git add or commit
//   cannot fail on it.
// - signal: aborting it stops the process, or gives up its turn if it had not started; the call then rejects.
// - Nothing starts before the login shell's PATH is known (shell-env.ts).
export const GIT_LIMIT = 4
const MAX_OUTPUT = 64 * 1024 * 1024

const gitEnv = (): NodeJS.ProcessEnv => ({ ...process.env, GIT_OPTIONAL_LOCKS: '0' })
type Run = { input?: string; maxBuffer?: number; signal?: AbortSignal }
export type Lines = { lines: string[]; truncated: boolean }

export function runGit(cwd: string, args: string[], o: Run = {}): Promise<string> {
  return inGitSlot(() => new Promise<string>((resolve, reject) => {
    const p = execFile('git', args, { cwd, encoding: 'utf8', maxBuffer: o.maxBuffer ?? MAX_OUTPUT, env: gitEnv(), signal: o.signal }, (e, out) => (e ? reject(e) : resolve(out)))
    if (o.input !== undefined) p.stdin?.end(o.input)
  }), o.signal)
}

// The same, as bytes (a file's content at a commit may be binary).
export function runGitBytes(cwd: string, args: string[], o: Run = {}): Promise<Buffer> {
  return inGitSlot(() => new Promise<Buffer>((resolve, reject) => {
    execFile('git', args, { cwd, encoding: 'buffer', maxBuffer: o.maxBuffer ?? MAX_OUTPUT, env: gitEnv(), signal: o.signal }, (e, out) => (e ? reject(e) : resolve(out)))
  }), o.signal)
}

// The first `max` lines a git command prints; it is stopped once they are read (code navigation on large repos).
// - Exit code 1 means "nothing found" for git grep, so it is an empty answer, not an error.
export const runGitLines = (cwd: string, args: string[], max: number, signal?: AbortSignal): Promise<Lines> => runLines('git', cwd, args, max, signal)

// The same for another search program (ripgrep): it takes a place in the same line as git.
export function runLines(program: string, cwd: string, args: string[], max: number, signal?: AbortSignal): Promise<Lines> {
  return inGitSlot(() => new Promise<Lines>((resolve, reject) => {
    const p = spawn(program, args, { cwd, stdio: ['ignore', 'pipe', 'pipe'], env: gitEnv(), signal })
    const lines: string[] = []
    let truncated = false
    let err = ''
    p.stderr.on('data', (d) => (err += d))
    createInterface({ input: p.stdout }).on('line', (l) => {
      if (lines.length < max) lines.push(l)
      else if (!truncated) { truncated = true; p.kill() }
    })
    p.on('error', reject) // also an abort
    p.on('close', (code) => (truncated || code === 0 || code === 1 ? resolve({ lines, truncated }) : reject(new Error(`${program} ${args[0]} in ${cwd}: ${err.trim() || `exit ${code}`}`))))
  }), signal)
}

const stopped = (signal: AbortSignal): Error => (signal.reason instanceof Error ? signal.reason : new Error('stopped'))

// A line with `limit` places: at most that many `run` at a time, the rest in turn.
// A place freed by a finished run is handed straight to the next in line, so running never goes over the limit.
export type Line = <T>(run: () => Promise<T>, signal?: AbortSignal) => Promise<T>
export function lineOf(limit: number): Line {
  let running = 0
  const waiting: (() => void)[] = []
  // Waits in line. An abort while waiting leaves the line without ever taking a place.
  const turn = (signal?: AbortSignal): Promise<void> => new Promise<void>((go, giveUp) => {
    const start = (): void => {
      signal?.removeEventListener('abort', leave)
      go()
    }
    const leave = (): void => {
      waiting.splice(waiting.indexOf(start), 1)
      giveUp(stopped(signal!))
    }
    waiting.push(start)
    signal?.addEventListener('abort', leave, { once: true })
  })
  return async (run, signal) => {
    if (signal?.aborted) throw stopped(signal)
    if (running >= limit) await turn(signal)
    else running++
    try {
      return await run()
    } finally {
      const next = waiting.shift()
      if (next) next()
      else running--
    }
  }
}

const gitLine = lineOf(GIT_LIMIT)
async function inGitSlot<T>(run: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  await shellPathKnown()
  return gitLine(run, signal)
}
