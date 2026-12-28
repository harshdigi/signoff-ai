// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { setRemoved } from '../shared/board'
import { getSettings, saveSettings } from './settings'
import type { Store } from './store'

// The one Customize Signoff session (SIGNOFF-59 step 3): a Claude chat in the add-ons folder that makes add-ons.
// - Its id is kept in settings (customizeSession). Open it when it is on the board; restore it when it was removed;
//   make a new one when it was deleted or never made.
// - It is not a worktree, so the done-worktrees sweep never touches it; the Sessions list pins it on top.
export const CUSTOMIZE_TITLE = 'Customize Signoff'

// create: the way normal chat sessions are made (ChatManager.create).
export type CreateChat = (cwd: string, o: { title: string; engine: 'claude' }) => string

export function openCustomizeSession(db: Store, addonsDir: string, create: CreateChat): string {
  const known = getSettings(db).customizeSession
  const row = known ? (db.prepare('SELECT archived FROM sessions WHERE id = ?').get(known) as { archived: number } | undefined) : undefined
  if (known && row) {
    if (row.archived) setRemoved(db, known, false)
    return known
  }
  const id = create(addonsDir, { title: CUSTOMIZE_TITLE, engine: 'claude' })
  saveSettings(db, { customizeSession: id })
  return id
}
