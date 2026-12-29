// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { ipcMain } from 'electron'
import type { ConfirmServer, LanguageServers } from './language-servers'
import type { LspHost } from './lsp-host'
import { APP_SERVERS } from '../shared/language-servers'

// The window's calls for the app's own language help (language-servers.ts). For everyone: developer tools are not
// asked. Nothing here runs at launch: the window calls languages:state when a file of a known language first opens.
// - languages:turnOn only opens the macOS dialog (confirm). No call from the page allows a program.
// - languages:open starts a server only as you allowed it, and only in a repo of the open, trusted folder (roots).
export function registerLanguagesIpc(servers: LanguageServers, lsp: LspHost, roots: () => Promise<string[]>, confirm: ConfirmServer): void {
  const stop = (ids: string[], reason: string): void => void lsp.stopThose((ref) => ref.addonId === APP_SERVERS && ids.includes(ref.spec.id), reason)
  ipcMain.handle('languages:state', (_e, fresh: boolean) => servers.state(fresh === true))
  ipcMain.handle('languages:turnOn', (_e, language: string) => servers.turnOn(String(language), confirm))
  ipcMain.handle('languages:setNever', (_e, language: string, never: boolean) => {
    servers.setNever(String(language), never === true)
    if (never === true) stop(servers.serversOf(String(language)), 'switched off')
  })
  ipcMain.handle('languages:pick', (_e, language: string, server: string) => {
    servers.pick(String(language), String(server))
    stop(servers.serversOf(String(language)).filter((id) => id !== server), 'another server was picked')
  })
  ipcMain.handle('languages:open', async (_e, server: string, root: string) => {
    if (!(await roots()).includes(root)) throw new Error(`not a repo of the open folder: ${root}`)
    return lsp.open(await servers.toStart(String(server)), root)
  })
}
