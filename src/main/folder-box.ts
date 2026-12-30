// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { app, dialog, type BrowserWindow, type OpenDialogOptions } from 'electron'
import { slashed } from '../shared/path'

// The box that asks for a folder (SIGNOFF-76).
// - macOS: a window of its own, with the app brought to the front. Attached to the app's window, a box that opened out
//   of sight left every button dead.
// - Windows and Linux: attached to the app's window, as those systems do it.
// - One box at a time: asked again while it is open, the app comes to the front and both get the same answer.
// null: you closed it without choosing.
let open: Promise<string | null> | null = null

export function askForFolder(window: BrowserWindow | null, properties: OpenDialogOptions['properties'] = ['openDirectory']): Promise<string | null> {
  const mac = process.platform === 'darwin'
  if (mac) app.focus({ steal: true })
  open ??= (mac || !window ? dialog.showOpenDialog({ properties }) : dialog.showOpenDialog(window, { properties }))
    .then((r) => (r.canceled || !r.filePaths[0] ? null : slashed(r.filePaths[0])))
    .finally(() => { open = null })
  return open
}
