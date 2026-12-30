// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { execFileSync } from 'child_process'
import { existsSync, realpathSync } from 'fs'
import { homedir } from 'os'
import { resolve } from 'path'
import { BoardError } from './board'
import { slashed } from './system-paths'

// The folder a session works in, shared by `signoff register`, its SessionStart hook and the app.
// - git here is run and waited for (5 s at most): only the signoff CLI calls it, a short process of its own.
// - The app reads the branch through its git line and passes it to fieldsFor (main/session-folder.ts moveSession).

// Issue keys like ABC-123 or abc-12, at the start of the branch or after a slash.
const ISSUE_KEY = /(?:^|\/)([a-z][a-z0-9]{1,9}-\d+)/i

// git output, or '' when git fails (not a repo, folder gone).
const git = (dir: string, args: string[]): string => {
  try {
    return execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  } catch {
    return ''
  }
}

// A folder's real path (symlinks followed); one that is gone is only made absolute.
export const realFolder = (dir: string): string => slashed(existsSync(dir) ? realpathSync(dir) : resolve(dir))

// What a session records about its folder: the folder, its branch, and the issue key from the branch
// (an explicit ticket wins). Fields left undefined are not changed.
export type FolderFields = { cwd: string; branch?: string; ticket?: string }
export const BRANCH_ARGS = ['branch', '--show-current']
// branch: what git printed for BRANCH_ARGS in dir, '' when it failed or HEAD is detached.
export const fieldsFor = (dir: string, branch: string, ticket?: string): FolderFields =>
  ({ cwd: dir, branch: branch || undefined, ticket: ticket?.toUpperCase() || ISSUE_KEY.exec(branch)?.[1].toUpperCase() })
export const folderFields = (dir: string, ticket?: string): FolderFields => fieldsFor(dir, git(dir, BRANCH_ARGS), ticket)

// Whether the folder Claude Code reports at start is a stand-in for the session's own folder.
// - tmux starts a missing folder in $HOME, so Claude Code then reports $HOME.
// - A folder outside any git work tree is not where a session's work lives.
// - The recorded folder itself is never a stand-in.
// No recorded folder: nothing to keep, so nothing is a stand-in.
export function isFallbackFolder(recorded: string | null, reported: string): boolean {
  if (!recorded || realFolder(recorded) === realFolder(reported)) return false
  return realFolder(reported) === realFolder(homedir()) || git(reported, ['rev-parse', '--is-inside-work-tree']) !== 'true'
}

// Refuses to start a session whose folder is gone: tmux and agy would start it somewhere else.
export function needFolder(cwd: string | null): void {
  if (cwd && !existsSync(cwd)) throw new BoardError(`This session's folder is gone: ${cwd}. Restore it or pick a folder.`)
}
