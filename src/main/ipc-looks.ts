// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { basename } from '../shared/path'
import { dialog, ipcMain, type BrowserWindow } from 'electron'
import { readFileSync, statSync, writeFileSync } from 'fs'
import { DEFAULT_LOOK_ID, LOOK_FILE_END, LOOK_MAX_BYTES, PLAIN_APPLIED } from '../shared/look'
import type { AddedLook, CurrentLook, ImportedLook, LookList, UsedLook } from '../shared/look-api'
import type { House } from '../shared/look-gate'
import type { LookStore } from './looks'

// The window's side of looks (looks.ts). Looks are data, so none of this needs developer tools.
// - The window never hands over a look to apply: it names one, and gets back the values the main process checked.
// - The chosen look is the `look` setting, written only here (settings:save drops it), after the look passed.
// - Safe mode shows the house look for the run and changes no setting.
// - No network anywhere: Import and Export are files you pick in a macOS dialog; Copy and Paste are text.
type Deps = { looks: LookStore; house: () => House; chosen: () => string; choose: (id: string) => void; window: () => BrowserWindow | null; safeMode: () => Promise<boolean> }

export const SAFE_MODE_LOOK = 'Safe mode: the house look is shown for this run. Restart normally to use another look.'
const FILTERS = [{ name: 'Signoff look', extensions: ['json'] }]

// The look to show now. When the chosen one cannot be used (its file is gone, or it no longer passes the check), the
// house look is shown instead and `problem` says why: the setting is left as it is.
export async function currentLook(d: Pick<Deps, 'looks' | 'chosen' | 'safeMode'>): Promise<CurrentLook> {
  const plain = (problem: string | null): CurrentLook => ({ id: DEFAULT_LOOK_ID, applied: PLAIN_APPLIED, problem })
  if (await d.safeMode()) return plain(SAFE_MODE_LOOK)
  const id = d.chosen()
  try {
    const e = d.looks.get(id)
    if (e.ok && e.applied) return { id, applied: e.applied, problem: null }
    return plain(`The look “${e.name}” is not shown: ${e.problems.join('; ')}`)
  } catch (e) {
    return plain(`Your look is not shown: ${(e as Error).message}`)
  }
}

export function registerLooksIpc(d: Deps): void {
  const current = async (): Promise<CurrentLook> => {
    const c = await currentLook(d)
    if (c.problem && c.problem !== SAFE_MODE_LOOK) console.error(`looks: ${c.problem} The house look is shown instead.`)
    return c
  }
  ipcMain.handle('looks:current', current)
  ipcMain.handle('looks:house', () => d.house())
  ipcMain.handle('looks:list', async (): Promise<LookList & CurrentLook> => ({ ...d.looks.list(), ...(await current()) }))
  ipcMain.handle('looks:check', (_e, text: string) => d.looks.check(text))
  ipcMain.handle('looks:text', (_e, id: string) => d.looks.text(id))
  ipcMain.handle('looks:use', async (_e, id: string): Promise<UsedLook> => {
    if (await d.safeMode()) return { ok: false, problems: [SAFE_MODE_LOOK] }
    const e = d.looks.get(id)
    if (!e.ok || !e.applied) return { ok: false, problems: e.problems }
    d.choose(e.id)
    return { ok: true, id: e.id, applied: e.applied }
  })
  ipcMain.handle('looks:add', (_e, text: string): AddedLook => {
    const r = d.looks.add(text)
    return 'id' in r ? { ok: true, entry: r } : { ok: false, check: r }
  })
  // Removing the look in use goes back to the house look.
  ipcMain.handle('looks:remove', async (_e, id: string): Promise<CurrentLook> => {
    d.looks.remove(id)
    if (d.chosen() === id) d.choose(DEFAULT_LOOK_ID)
    return current()
  })
  // Export…: the look's text into a file you pick. Returns the file, or null when you cancelled.
  ipcMain.handle('looks:export', async (_e, id: string): Promise<string | null> => {
    const text = d.looks.text(id)
    const options = { title: 'Export look', defaultPath: id.slice(id.indexOf(':') + 1) + LOOK_FILE_END, filters: FILTERS }
    const w = d.window()
    const r = w ? await dialog.showSaveDialog(w, options) : await dialog.showSaveDialog(options)
    if (r.canceled || !r.filePath) return null
    writeFileSync(r.filePath, text, { mode: 0o644 })
    return r.filePath
  })
  // Import…: a file you pick, read as text and checked. Nothing is saved until the window calls looks:add.
  ipcMain.handle('looks:import', async (): Promise<ImportedLook | null> => {
    const options = { title: 'Import look', properties: ['openFile' as const], filters: FILTERS }
    const w = d.window()
    const r = w ? await dialog.showOpenDialog(w, options) : await dialog.showOpenDialog(options)
    const path = r.canceled ? undefined : r.filePaths[0]
    if (!path) return null
    const size = statSync(path).size
    // Too big: refused before it is read.
    if (size > LOOK_MAX_BYTES) return { file: basename(path), text: '', check: { ok: false, look: null, applied: null, problems: [`This file is ${Math.ceil(size / 1024)} KB. A look can be at most ${LOOK_MAX_BYTES / 1024} KB`], tightest: null } }
    const text = readFileSync(path, 'utf8')
    return { file: basename(path), text, check: d.looks.check(text) }
  })
}
