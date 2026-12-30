// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { existsSync } from 'fs'
import { BoardError, touchSession } from '../shared/board'
import { BRANCH_ARGS, fieldsFor } from '../shared/session-folder'
import { runGit } from './git-run'
import type { Store } from './store'
import { forgetAppWorktree, isAppMadeWorktree, recordAppWorktree } from './app-worktrees'
import { ignoredFilesKept, ignoredWords, nestedWorktrees, removeWorktree, restoreWorktree, unsavedWork } from './workspace'

// Moves a session to a folder you picked: it works and starts there. (`signoff register --cwd` moves only where it works.)
// - The branch is read through the git line, so the window does not wait on git (SIGNOFF-61).
// - git failing (not a repo): the session moves and keeps the branch and ticket it had, as before.
// - No 5 s cap here: that was for the wait; a slow git now only delays this one move.
export async function moveSession(db: Store, id: string, dir: string): Promise<void> {
  if (!existsSync(dir)) throw new BoardError(`no folder ${dir}`)
  const branch = await runGit(dir, BRANCH_ARGS).then((out) => out.trim(), () => '')
  touchSession(db, id, { ...fieldsFor(dir, branch), start_cwd: dir }) // you picked it: Claude starts there too
}

// Restore for a session whose folder is gone (Sessions list, "Folder missing"): its worktree is added again from
// its parent session's folder, on the session's branch. The session keeps its recorded folder, so it resumes as before.
export async function restoreSessionFolder(db: Store, id: string): Promise<void> {
  const s = db.prepare('SELECT cwd, branch, parent_id FROM sessions WHERE id = ?').get(id) as { cwd: string | null; branch: string | null; parent_id: string | null } | undefined
  if (!s) throw new BoardError(`no session ${id}`)
  if (!s.cwd) throw new BoardError('this session has no folder; pick one')
  if (existsSync(s.cwd)) throw new BoardError(`its folder is there: ${s.cwd}`)
  if (!s.branch) throw new BoardError('this session has no branch to restore; pick a folder')
  const parent = s.parent_id ? (db.prepare('SELECT cwd FROM sessions WHERE id = ?').get(s.parent_id) as { cwd: string | null } | undefined)?.cwd : null
  if (!parent || !existsSync(parent)) throw new BoardError('its parent session has no folder to restore from; pick a folder')
  await restoreWorktree(parent, s.cwd, s.branch)
  recordAppWorktree(db, s.cwd) // the app made it again
}

// Removing a session (Sessions list): its worktree goes too, when the app made it for the session.
// - Only a worktree the app made (app-worktrees.ts: team members, subtasks), and only when no other open session runs in it.
//   The main checkout and folders you made yourself are never removed.
// - The branch stays, so Restore can add the worktree again.
// - Unsaved work (uncommitted or untracked files, commits on no remote) keeps the folder unless you ask to remove anyway.
// - Other worktrees inside it (nested) always keep it: git would delete them too.
// - Files git ignores outside the safe folders (.env, local databases) always keep it too: git would delete them.
export type SessionWorktree = { path: string; uncommitted: number; unpushed: number; nested: number }

export async function sessionWorktree(db: Store, id: string): Promise<SessionWorktree | null> {
  const s = db.prepare('SELECT cwd FROM sessions WHERE id = ?').get(id) as { cwd: string | null } | undefined
  const path = s?.cwd
  if (!path || !existsSync(path) || !(await isAppMadeWorktree(db, path))) return null
  const shared = db.prepare('SELECT 1 FROM sessions WHERE cwd = ? AND id != ? AND archived = 0').get(path, id)
  if (shared) return null
  return { path, ...(await unsavedWork(path)), nested: (await nestedWorktrees(path)).length }
}

export const hasUnsavedWork = (w: SessionWorktree): boolean => w.uncommitted > 0 || w.unpushed > 0

// What removing it would lose, in words for the confirm ("3 uncommitted files, 2 unpushed commits"); empty: nothing.
export function unsavedWords(w: SessionWorktree): string {
  const n = (k: number, one: string): string => `${k} ${one}${k === 1 ? '' : 's'}`
  return [w.uncommitted ? n(w.uncommitted, 'uncommitted file') : '', w.unpushed ? n(w.unpushed, 'unpushed commit') : ''].filter(Boolean).join(', ')
}

// Removes the session's worktree if it may. Returns the folder removed, or why it was kept.
export async function removeSessionWorktree(db: Store, id: string, anyway: boolean): Promise<{ removed: string | null; kept: string | null }> {
  const w = await sessionWorktree(db, id)
  if (!w) return { removed: null, kept: null }
  if (w.nested) return { removed: null, kept: `kept ${w.path}: holds other worktrees: ${w.nested}` }
  if (hasUnsavedWork(w) && !anyway) return { removed: null, kept: `kept ${w.path}: ${unsavedWords(w)}` }
  const ignored = await ignoredFilesKept(w.path)
  if (ignored === null || ignored.length) return { removed: null, kept: `kept ${w.path}: ${ignoredWords(ignored)}` }
  await removeWorktree(w.path, anyway)
  forgetAppWorktree(db, w.path)
  return { removed: w.path, kept: null }
}
