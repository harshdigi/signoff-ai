// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { dialog, ipcMain, type BrowserWindow } from 'electron'
import { askToSetDeveloper, developerQuestion, type DeveloperSwitch } from './developer-mode'

// The window's side of the developer switch (developer-mode.ts): read it, and ask to change it.
// - The question is a macOS dialog drawn by the main process, so script in the page cannot answer it.
// - changed(on): the main process starts or stops add-ons, language servers and the private copy.
export function registerDeveloperIpc(developer: DeveloperSwitch, window: () => BrowserWindow | null, changed: (on: boolean) => void): void {
  const confirm = async (on: boolean): Promise<boolean> => {
    const q = developerQuestion(on)
    const options = { type: 'warning' as const, message: q.message, detail: q.detail, buttons: [q.yes, 'Cancel'], defaultId: 1, cancelId: 1 }
    const w = window()
    const r = w ? await dialog.showMessageBox(w, options) : await dialog.showMessageBox(options)
    return r.response === 0
  }
  ipcMain.handle('developer:state', () => developer.state())
  ipcMain.handle('developer:ask', async (_e, on: boolean) => {
    const r = await askToSetDeveloper(developer, on === true, confirm)
    if (r.changed) changed(r.state.on)
    return r.state
  })
}
