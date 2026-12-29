// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { ID_PATTERN } from './addon-manifest'
import { commandOnPath } from './program-path'
import type { AddonHost } from './addon-host'
import type { AddonPermission, LanguageServerCheck } from '../shared/addon-api'

// What an add-on's frame may ask of the Mac, decided here in the main process (SIGNOFF-61, audit C1).
// - The app's page forwards a frame's call with the id of the add-on that frame belongs to (addons:call). Only the
//   app's own page can send it (security.ts guardIpc, and ipc-addons.ts checks it is the top frame).
// - Nothing the page says about permissions is used: the add-on must be a ready code add-on by the host's own list,
//   and the permission must be in the approval you gave in the macOS dialog (addon-approvals.ts).
// - Only the calls in ADDON_CALLS exist. An add-on has no other way to the main process.
export const ADDON_CALLS: Record<string, { permission: AddonPermission | null }> = {
  'files.read': { permission: 'files.read' },
  'process.checkLanguageServers': { permission: 'process.spawn' },
  'settings.set': { permission: null }
}

export type BrokerDeps = {
  // A text file in one of the open folder's repos (code-search.ts readCode): the same guard the app's own file view uses.
  readFile: (root: string, path: string) => Promise<string>
  path?: () => string
}

export class AddonBroker {
  // Refusals already noted in the add-on's activity: once per add-on and call, so a frame cannot fill the list.
  private noted = new Set<string>()

  constructor(private host: AddonHost, private deps: BrokerDeps) {}

  async call(id: unknown, method: unknown, args: unknown): Promise<unknown> {
    if (typeof id !== 'string' || !ID_PATTERN.test(id)) throw new Error('addons:call needs the add-on id')
    if (typeof method !== 'string' || !Object.hasOwn(ADDON_CALLS, method)) throw new Error(`add-ons have no call ${String(method).slice(0, 60)}`)
    if (!Array.isArray(args)) throw new Error(`${method}: arguments must be a list`)
    try {
      return await this.checked(id, method, args)
    } catch (e) {
      if (!this.noted.has(`${id} ${method}`)) {
        this.noted.add(`${id} ${method}`)
        this.host.noteRefused(id, `${method}: ${(e as Error).message}`)
      }
      throw e
    }
  }

  private async checked(id: string, method: string, args: unknown[]): Promise<unknown> {
    const { info, approval } = await this.host.running(id)
    const permission = ADDON_CALLS[method].permission
    // Both must hold: you approved it, and addon.json still asks for it.
    if (permission && !(approval.permissions.includes(permission) && info.manifest.permissions.includes(permission))) throw new Error(`${id} needs permission ${permission}`)
    switch (method) {
      case 'files.read': {
        const [root, path] = args
        if (typeof root !== 'string' || typeof path !== 'string') throw new Error('files.read needs a root and a path')
        return this.deps.readFile(root, path)
      }
      case 'process.checkLanguageServers': {
        const path = this.deps.path?.() ?? process.env.PATH ?? ''
        return (info.manifest.languageServers ?? []).map((s): LanguageServerCheck => ({ id: s.id, command: s.command, found: commandOnPath(s.command, path) }))
      }
      case 'settings.set': {
        const [key, value] = args
        if (typeof key !== 'string') throw new Error('settings.set needs a key')
        await this.host.setSetting(id, key, value)
        return undefined
      }
      default:
        throw new Error(`add-ons have no call ${method}`)
    }
  }
}
