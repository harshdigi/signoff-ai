// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { ipcMain } from 'electron'
import { gateStatus, startGateSetup } from './gate-setup-session'
import type { ChatPort } from './pipeline'
import type { Store } from './store'
import { getWorkspace, gitAllowed } from './workspace'

// The Workflows tab's checks block (gate-setup-session.ts): the gate of each open repo, and "Set up checks".
export function registerGateIpc(db: Store, chat: ChatPort): void {
  // Not trusted yet: no git runs in the folder, so nothing is listed.
  ipcMain.handle('gate:status', () => {
    const folder = getWorkspace(db).current
    return folder && gitAllowed(db, folder) ? gateStatus(db, folder) : []
  })
  ipcMain.handle('gate:setup', (_e, repo: string) => startGateSetup(db, chat, repo))
}
