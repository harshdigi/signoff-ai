// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { ipcMain, Menu, MenuItem } from 'electron'
import { PUBLIC_REPO } from '../shared/core-copy'
import { releasesPage } from '../shared/releases'
import { addToHelp } from './ipc-tour'
import { openExternalSafely } from './security'

// Check for updates (docs/security-audit.md, M9). The app has no updater: it fetches and installs nothing.
// - The releases page of the public repository opens in your browser; you compare versions and download there.
// - The address is fixed here. The window asks with no arguments, so it cannot pass another one.
export const CHECK_FOR_UPDATES = 'Check for Updates…'

export function openReleasesPage(): void {
  const url = releasesPage(PUBLIC_REPO)
  if (!url) throw new Error(`no releases page to open: ${PUBLIC_REPO} is not a GitHub repository address`)
  openExternalSafely(url)
}

// macOS: in the app menu, under About. No app menu (other systems): at the end of Help.
export function addCheckForUpdates(open: () => void): void {
  const options = { label: CHECK_FOR_UPDATES, click: open }
  const menu = Menu.getApplicationMenu()
  const appMenu = menu?.items.find((i) => i.role?.toLowerCase() === 'appmenu')
  if (!menu || !appMenu?.submenu) return addToHelp(options)
  appMenu.submenu.insert(1, new MenuItem(options))
  Menu.setApplicationMenu(menu)
}

export function registerUpdateCheck(): void {
  ipcMain.handle('updates:open', () => openReleasesPage())
  addCheckForUpdates(openReleasesPage)
}
