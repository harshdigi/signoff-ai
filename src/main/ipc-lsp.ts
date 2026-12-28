// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { ipcMain } from 'electron'
import type { AddonHost } from './addon-host'
import { commandOnPath, LspHost, serverFor } from './lsp-host'
import type { DeveloperGate } from './developer-mode'

// The window's language-server calls (shared/lsp.ts). Every open checks the add-on again against the host's list
// (ready, process.spawn) and the program against your approval (its path, arguments and file hash, read again each
// time), and the root against the open folder's repos.
// developer: the developer switch (developer-mode.ts); off, starting and checking servers is refused.
// What you allowed in the macOS dialog comes from the host, which counts only approvals the app signed (addon-approvals.ts).
export function registerLspIpc(addons: AddonHost, lsp: LspHost, roots: () => Promise<string[]>, developer: DeveloperGate): void {
  ipcMain.handle('lsp:open', async (_e, addonId: string, serverId: string, root: string) => {
    developer.require()
    if (!(await roots()).includes(root)) throw new Error(`not a repo of the open folder: ${root}`)
    return lsp.open(serverFor(await addons.list(), addonId, serverId, addons.approval(addonId), process.env.PATH ?? ''), root)
  })
  // An add-on's own servers: is each command on PATH? Read-only; nothing runs.
  ipcMain.handle('lsp:check', async (_e, addonId: string) => {
    developer.require()
    const a = (await addons.list()).addons.find((x) => x.id === addonId)
    if (!a?.manifest?.permissions.includes('process.spawn')) throw new Error(`${addonId} needs permission process.spawn`)
    return (a.manifest.languageServers ?? []).map((s) => ({ id: s.id, command: s.command, found: commandOnPath(s.command) }))
  })
  ipcMain.handle('lsp:request', (_e, key: string, method: string, params: unknown) => lsp.request(key, method, params))
  ipcMain.handle('lsp:locations', async (_e, key: string, method: string, params: unknown) => lsp.locations(key, method, params, await roots()))
  ipcMain.handle('lsp:notify', (_e, key: string, method: string, params: unknown) => lsp.notify(key, method, params))
}
