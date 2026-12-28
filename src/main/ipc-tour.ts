// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { ipcMain, Menu, MenuItem } from 'electron'
import type { Store } from './store'
import { openFolder, setTrust } from './workspace'
import { clearTour, ensureSampleProject, postTourDecision, postTourReview } from './tour'

// What the window may do for the walkthrough (tour.ts).
// tour:sample opens the sample project and trusts it: the app wrote every file in it.
export function registerTourIpc(db: Store, userData: string): void {
  ipcMain.handle('tour:sample', async () => {
    const dir = await ensureSampleProject(userData)
    openFolder(db, dir)
    return setTrust(db, dir, true)
  })
  ipcMain.handle('tour:postDecision', () => postTourDecision(db))
  ipcMain.handle('tour:postReview', () => postTourReview(db, userData))
  ipcMain.handle('tour:clear', () => clearTour(db, userData))
}

// Help → Walkthrough, added to the app's default menu so its other items (Edit: copy, paste…) stay.
// No menu at all: a menu with only Help is set, so the item is still there.
export const addWalkthroughToHelp = (open: () => void): void => addToHelp({ label: 'Walkthrough', click: open })

// An item at the end of Help. Also used for Check for Updates… where there is no app menu (update-check.ts).
export function addToHelp(options: { label: string; click: () => void }): void {
  const menu = Menu.getApplicationMenu()
  if (!menu) {
    Menu.setApplicationMenu(Menu.buildFromTemplate([{ role: 'help', submenu: [options] }]))
    return
  }
  const help = menu.items.find((i) => i.role === 'help')
  if (help?.submenu) help.submenu.append(new MenuItem(options))
  else menu.append(new MenuItem({ role: 'help', submenu: [options] }))
  Menu.setApplicationMenu(menu)
}
