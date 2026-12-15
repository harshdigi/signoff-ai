// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { execFile } from 'child_process'

// Every git read behind Files changed, the status bar, impact and tests goes through here (SIGNOFF-55): a repo with
// 79 worktrees started 80 to 190 git processes at once and overloaded the Mac.
// - At most GIT_LIMIT run at a time; the rest wait their turn, first come first served.
// - A place is held only while one git process runs, never while waiting for another, so nested calls cannot deadlock.
export const GIT_LIMIT = 4
const MAX_OUTPUT = 64 * 1024 * 1024

let running = 0
const waiting: (() => void)[] = []

export async function runGit(cwd: string, args: string[], o: { input?: string; maxBuffer?: number } = {}): Promise<string> {
  // A place freed by a finished git is handed straight to the next in line, so running never goes over the limit.
  if (running >= GIT_LIMIT) await new Promise<void>((go) => waiting.push(go))
  else running++
  try {
    return await new Promise<string>((resolve, reject) => {
      const p = execFile('git', args, { cwd, encoding: 'utf8', maxBuffer: o.maxBuffer ?? MAX_OUTPUT }, (e, out) => (e ? reject(e) : resolve(out)))
      if (o.input !== undefined) p.stdin?.end(o.input)
    })
  } finally {
    const next = waiting.shift()
    if (next) next()
    else running--
  }
}
