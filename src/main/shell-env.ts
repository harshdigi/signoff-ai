// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { namePathPlainly } from '../shared/system-paths'
import { userShell } from './user-shell'
import type { ShellPathState } from '../shared/setting-up'
import { spawn } from 'child_process'

// Apps started from the Dock get a bare PATH, so `claude`, git and project tools would not be found.
// Read PATH from the user's login shell once at startup, as VS Code does.
// - Read without blocking (SIGNOFF-60): the window opens meanwhile; whatever starts a program waits on shellPathKnown.
// - It waits SHELL_PATH_WAIT_MS at most (SIGNOFF-81). Then the app goes on with the PATH it has, the reason is logged, and
//   `claude` may not be found yet. The shell is still listened to: its PATH is used as soon as it comes.
// - A shell that says nothing for SHELL_PATH_GIVE_UP_MS is ended. SIGKILL: an interactive shell ignores a plain end.
// - It gets no input, so a profile that asks something goes on at once.
export const SHELL_PATH_WAIT_MS = 5000
export const SHELL_PATH_GIVE_UP_MS = 60_000
type ReadPath = (shell: string, done: (error: Error | null, stdout: string) => void) => void

// The PATH printed between the two marks; null while the second one is not there.
const printedPath = (out: string): string | null => /__PATH__([^\n]*?)__END__/.exec(out)?.[1] ?? null

// Answers when the PATH is printed, not when the shell ends: something its profile left running can hold it open.
export function readFromLoginShell(shell: string, done: (error: Error | null, stdout: string) => void, giveUpMs = SHELL_PATH_GIVE_UP_MS, env: NodeJS.ProcessEnv = process.env): void {
  const child = spawn(shell, ['-ilc', 'printf "__PATH__%s__END__" "$PATH"'], { env, stdio: ['ignore', 'pipe', 'ignore'] })
  let out = ''
  let answered = false
  const answer = (error: Error | null): void => {
    if (answered) return
    answered = true
    clearTimeout(giveUp)
    child.kill('SIGKILL')
    child.stdout.destroy()
    done(error, out)
  }
  const giveUp = setTimeout(() => answer(new Error(`${shell} did not answer in ${giveUpMs / 1000} seconds`)), giveUpMs)
  child.stdout.setEncoding('utf8').on('data', (text: string) => {
    out += text
    if (printedPath(out) !== null) answer(null)
  })
  child.on('error', answer)
  child.on('close', (code, signal) => answer(new Error(`${shell} ended (${signal ?? code}) without giving its PATH`)))
}

// Never read (tests, the CLI): nothing waits.
let known: Promise<void> = Promise.resolve()
export const shellPathKnown = (): Promise<void> => known

let copies: NodeJS.ProcessEnv[] = []

let state: ShellPathState = 'known'
let told: (state: ShellPathState) => void = () => {}
export const shellPathState = (): ShellPathState => state
export const onShellPathState = (cb: (state: ShellPathState) => void): void => { told = cb }
const nowIs = (next: ShellPathState): void => { state = next; told(next) }

// then: runs each time PATH is set (or kept), before anything waiting on it.
export function loadShellPath(then: () => void = () => {}, env: NodeJS.ProcessEnv = process.env, read: ReadPath = readFromLoginShell, waitMs = SHELL_PATH_WAIT_MS): Promise<void> {
  nowIs('reading')
  copies = []
  const mine = copies
  const settle = (next: ShellPathState): void => {
    then()
    for (const copy of mine) copy.PATH = process.env.PATH
    nowIs(next)
  }
  known = new Promise<void>((resolve) => {
    // Windows gives every program your PATH already.
    if (process.platform === 'win32') { namePathPlainly(env); settle('known'); return resolve() }
    const wait = setTimeout(() => {
      console.error(`the login shell has not given its PATH after ${waitMs / 1000} seconds; going on without it until it does`)
      settle('slow')
      resolve()
    }, waitMs)
    read(userShell(env), (e, out) => {
      clearTimeout(wait)
      const path = e ? null : printedPath(out)
      if (e) console.error('could not read PATH from the login shell:', e.message)
      if (path) env.PATH = path
      settle('known')
      resolve()
    })
  })
  return known
}

// An environment copied before PATH was known gets the PATH once it is (the copy is handed to programs started later).
export function withShellPath(copy: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  copies.push(copy)
  void known.then(() => { copy.PATH = process.env.PATH })
  return copy
}

// Apps started from the Dock or Finder get no locale. Ruby, Python and others then read text as US-ASCII and crash on
// any non-ASCII byte: a git hook reading a config file with an emoji fails, and `git worktree add` reports failure.
// - Only when none of LC_ALL, LC_CTYPE or LANG is set: LANG becomes en_US.UTF-8 for the app and all it starts.
// - A locale you set yourself is never changed.
export function ensureUtf8Locale(env: NodeJS.ProcessEnv = process.env): void {
  if (!env.LC_ALL && !env.LC_CTYPE && !env.LANG) env.LANG = 'en_US.UTF-8'
}
