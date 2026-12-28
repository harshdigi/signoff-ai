// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { app, dialog, ipcMain, type BrowserWindow } from 'electron'
import { asPaths, CHOICES, holdQuit, SaveAllRequests, UnsavedGuard } from '../shared/unsaved'
import { sendTo } from './window-send'

// Unsaved editor files on close and quit (shared/unsaved.ts), applied to Electron.
// - Call guardUnsaved before any other 'before-quit' listener is added.
// - listen: after guardIpc, so only the app's page can report. watch: once per window.
// - The question is a macOS dialog drawn by the main process.
const SAVE_ALL_WAIT_MS = 20_000 // a page that does not answer Save all this long counts as a failed save

export function guardUnsaved(window: () => BrowserWindow | null): { listen: () => void; watch: (win: BrowserWindow) => void } {
  const live = (): BrowserWindow | null => {
    const w = window()
    return w && !w.isDestroyed() ? w : null
  }
  const saves = new SaveAllRequests((id) => {
    const w = live()
    if (!w || w.webContents.isDestroyed() || w.webContents.isCrashed()) return false
    sendTo(w, 'unsaved:saveAll', id)
    return true
  }, SAVE_ALL_WAIT_MS)
  const guard = new UnsavedGuard({
    ask: async (q) => {
      const options = { type: 'warning' as const, message: q.message, detail: q.detail, buttons: q.buttons, defaultId: 0, cancelId: CHOICES.indexOf('cancel') }
      const w = live()
      if (w?.isMinimized()) w.restore()
      w?.show()
      const r = w ? await dialog.showMessageBox(w, options) : await dialog.showMessageBox(options)
      return CHOICES[r.response] ?? 'cancel'
    },
    saveAll: () => saves.ask(),
    tell: (t) => {
      const options = { type: 'error' as const, message: t.message, detail: t.detail, buttons: ['OK'] }
      const w = live()
      void (w ? dialog.showMessageBox(w, options) : dialog.showMessageBox(options))
    },
    leave: (kind) => (kind === 'quit' ? app.quit() : live()?.close())
  })
  holdQuit(app, () => guard.hold('quit'))
  return {
    listen: () => {
      ipcMain.on('unsaved:report', (_e, paths: unknown) => guard.report(asPaths(paths)))
      ipcMain.on('unsaved:saved', (_e, id: unknown, failed: unknown) => saves.reply(id, failed))
    },
    watch: (win) => {
      win.on('close', (e) => { if (guard.hold('window')) e.preventDefault() })
      win.on('closed', () => guard.pageGone())
      win.webContents.on('render-process-gone', () => guard.pageGone())
    }
  }
}
