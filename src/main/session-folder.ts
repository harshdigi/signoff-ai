// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { existsSync } from 'fs'
import { BoardError } from '../shared/board'
import type { Store } from './store'
import { restoreWorktree } from './workspace'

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
}
