// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { namePathPlainly } from '../shared/system-paths'
import { userShell } from './user-shell'
import { execFile } from 'child_process'

// Apps started from the Dock get a bare PATH, so `claude`, git and project tools would not be found.
// Read PATH from the user's login shell once at startup, as VS Code does.
// - Read without blocking (SIGNOFF-60): the window opens meanwhile; whatever starts a program waits on shellPathKnown.
// - On failure or after SHELL_PATH_TIMEOUT_MS, PATH stays as it is and the reason is logged; `claude` may then fail to
//   start, and the chat shows that error.
export const SHELL_PATH_TIMEOUT_MS = 5000
type ReadPath = (shell: string, done: (error: Error | null, stdout: string) => void) => void
const fromLoginShell: ReadPath = (shell, done) => void execFile(shell, ['-ilc', 'printf "__PATH__%s" "$PATH"'], { encoding: 'utf8', timeout: SHELL_PATH_TIMEOUT_MS }, done)

// Never read (tests, the CLI): nothing waits.
let known: Promise<void> = Promise.resolve()
export const shellPathKnown = (): Promise<void> => known

// then: runs once PATH is set (or kept), before anything waiting on it.
export function loadShellPath(then: () => void = () => {}, env: NodeJS.ProcessEnv = process.env, read: ReadPath = fromLoginShell): Promise<void> {
  known = new Promise<void>((resolve) => {
    // Windows gives every program your PATH already.
    if (process.platform === 'win32') { namePathPlainly(env); return resolve() }
    read(userShell(env), (e, out) => {
      const path = e ? null : out.split('__PATH__').pop()
      if (e) console.error('could not read PATH from the login shell:', e.message)
      if (path) env.PATH = path
      resolve()
    })
  }).then(then)
  return known
}

// An environment copied before PATH was known gets the PATH once it is (the copy is handed to programs started later).
export function withShellPath(copy: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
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
