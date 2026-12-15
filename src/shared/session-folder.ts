// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { execFileSync } from 'child_process'
import { existsSync, realpathSync } from 'fs'
import { homedir } from 'os'
import { resolve } from 'path'
import type { Store } from '../main/store'
import { BoardError, touchSession } from './board'

// The folder a session works in, shared by `signoff register`, its SessionStart hook and the app.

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

const real = (dir: string): string => (existsSync(dir) ? realpathSync(dir) : resolve(dir))

// What a session records about its folder: the folder, its branch, and the issue key from the branch
// (an explicit ticket wins). Fields left undefined are not changed.
export function folderFields(dir: string, ticket?: string): { cwd: string; branch?: string; ticket?: string } {
  const branch = git(dir, ['branch', '--show-current'])
  return { cwd: dir, branch: branch || undefined, ticket: ticket?.toUpperCase() || ISSUE_KEY.exec(branch)?.[1].toUpperCase() }
}

// Moves a session to another folder, as `signoff register --cwd` does (SIGNOFF-29/D1).
export function moveSession(db: Store, id: string, dir: string): void {
  if (!existsSync(dir)) throw new BoardError(`no folder ${dir}`)
  touchSession(db, id, folderFields(dir))
}

// Whether the folder Claude Code reports at start is a stand-in for the session's own folder.
// - tmux starts a missing folder in $HOME, so Claude Code then reports $HOME.
// - A folder outside any git work tree is not where a session's work lives.
// - The recorded folder itself is never a stand-in.
// No recorded folder: nothing to keep, so nothing is a stand-in.
export function isFallbackFolder(recorded: string | null, reported: string): boolean {
  if (!recorded || real(recorded) === real(reported)) return false
  return real(reported) === real(homedir()) || git(reported, ['rev-parse', '--is-inside-work-tree']) !== 'true'
}

// Refuses to start a session whose folder is gone: tmux and agy would start it somewhere else.
export function needFolder(cwd: string | null): void {
  if (cwd && !existsSync(cwd)) throw new BoardError(`This session's folder is gone: ${cwd}. Restore it or pick a folder.`)
}
