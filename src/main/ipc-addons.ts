// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { app, dialog, ipcMain, protocol, type BrowserWindow, type IpcMainInvokeEvent } from 'electron'
import bootstrap from './addon-frame/bootstrap.js?raw'
import { ADDON_SCHEME, serveAddonFile } from './addon-scheme'
import { liveFrames } from './visual-live'
import type { AddonHost, ConfirmApproval, CrashPhase } from './addon-host'
import type { AddonBroker } from './addon-broker'
import { relaunchArgs } from './safe-mode'
import { openCustomizeSession, type CreateChat } from './customize-session'
import type { Store } from './store'
import type { AddonUpkeep } from './addon-upkeep'
import type { CoreManager } from './core-manager'
import type { DeveloperGate } from './developer-mode'
import { askWithDetails } from './ask-dialog'

// Chromium switches an add-on's frame relies on (SIGNOFF-61). They hold for the whole app, which is the point:
// nothing in the app's window uses Chromium's network (the page's CSP is 'self'; the main process has no net calls).
// A frame's CSP stops fetch, images and navigation, but not these, which were seen to leave the Mac from a sandboxed
// frame: <link rel=dns-prefetch> (a DNS lookup) and WebRTC (STUN lookups, and TURN over TCP carrying any text).
// - host-resolver-rules: Chromium resolves no host name but localhost (the dev server). No DNS lookup leaves.
// - proxy-server + bypass list: every connection but loopback goes to a port nothing listens on.
// - BlockingFocusWithoutUserActivation: a frame cannot take the keyboard unless you clicked in it.
// - WEBRTC_POLICY, set on every window as it is made: WebRTC may not send UDP except through a proxy, and the only
//   proxy is the dead one above, so it has no way out either (the command-line form of this policy was seen not to hold).
// Programs the app starts (terminals, Claude, git, language servers) are other processes: they keep their network.
export const ADDON_FRAME_SWITCHES: readonly (readonly [string, string])[] = [
  ['host-resolver-rules', 'MAP * ~NOTFOUND, EXCLUDE localhost'],
  ['proxy-server', 'http://127.0.0.1:9'],
  ['proxy-bypass-list', 'localhost;127.0.0.1;[::1]'],
  ['enable-blink-features', 'BlockingFocusWithoutUserActivation']
]
export const WEBRTC_POLICY = 'disable_non_proxied_udp'

// Before app ready: the add-on scheme behaves like https for module loading (standard, secure, fetch, CORS), and
// the switches and the WebRTC policy above are set.
export function registerAddonSchemePrivileges(): void {
  protocol.registerSchemesAsPrivileged([{ scheme: ADDON_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } }])
  for (const [name, value] of ADDON_FRAME_SWITCHES) app.commandLine.appendSwitch(name, value)
  app.on('web-contents-created', (_e, contents) => contents.setWebRTCIPHandlingPolicy(WEBRTC_POLICY))
}

// The macOS dialog that allows a code add-on, or one of the app's own language servers (ipc-languages.ts).
// Drawn by the main process: script in the page cannot answer it. Its words, and the "Details…" step: ask-dialog.ts.
export const approvalDialog = (window: () => BrowserWindow | null): ConfirmApproval => (q) =>
  askWithDetails((options) => {
    const w = window()
    return w ? dialog.showMessageBox(w, options) : dialog.showMessageBox(options)
  }, q)

// After ready: serve add-on files, and the window's add-on calls. changed() tells the window to list again.
// upkeep: add-ons held off after an update, and notices; core: your private copy of the app (SIGNOFF-59 steps 6, 7).
// developer: the developer switch (developer-mode.ts). Off: only data-only add-ons are listed and served, core state
// is null, and every other call here is refused (the host itself lets through what is about a data-only add-on).
// broker: what a frame's call may do (addon-broker.ts). confirm: the macOS dialog that allows a code add-on.
// There is no call that approves: addons:review only opens that dialog, and only the Review button calls it: the
// app never opens it by itself (SIGNOFF-63).
export function registerAddonIpc(host: AddonHost, changed: () => void, db: Store, createChat: CreateChat, upkeep: AddonUpkeep, core: CoreManager, developer: DeveloperGate, broker: AddonBroker, confirm: ConfirmApproval): void {
  // A live visual's page (visual-live.ts) shares the scheme under a host no add-on can have; it is answered first
  // and never reaches the add-on files, their manifests or the developer switch.
  protocol.handle(ADDON_SCHEME, (req) => liveFrames.serve(req.url) ?? serveAddonFile(host.dir, req.url, { developerOn: developer.on(), bootstrap }))
  const then = async (p: Promise<unknown>): Promise<void> => { await p; changed() }
  // A handler that needs developer tools: refused before it does anything while they are off.
  const handle = <A extends unknown[]>(channel: string, fn: (...a: A) => unknown): void =>
    ipcMain.handle(channel, (_e, ...a) => {
      developer.require()
      return fn(...(a as A))
    })
  ipcMain.handle('addons:list', () => host.list())
  // A data-only add-on's JSON, or a code add-on's contributes: the host refuses one that is not loaded.
  ipcMain.handle('addons:data', (_e, id: string) => host.data(String(id)))
  // A call from an add-on's frame, forwarded by the page with that frame's add-on id. Only the window's top frame
  // may send it: a frame inside the page has no bridge, and this refuses one that somehow had.
  ipcMain.handle('addons:call', async (e: IpcMainInvokeEvent, id: unknown, method: unknown, args: unknown) => {
    developer.require()
    if (e.senderFrame !== e.sender.mainFrame) throw new Error('refused addons:call: not from the app\'s own page')
    return broker.call(id, method, args)
  })
  // Opens the macOS dialog for one add-on: your click on Review.
  handle('addons:review', async (id: string) => {
    const r = await host.review(String(id), confirm)
    changed()
    return r
  })
  // Removes an add-on that is now built into the app (the host refuses any other).
  handle('addons:removeBuiltIn', (id: string) => then(host.removeBuiltIn(String(id))))
  // An add-on held off after an update goes on only once it passes the check.
  // Not behind developer.require(): you can switch a data-only add-on off without developer tools; the host refuses the rest.
  ipcMain.handle('addons:setEnabled', (_e, id: string, on: boolean) => {
    if (on && upkeep.needsFix()[id] && !upkeep.recheck(id)) throw new Error(`${id} still needs a fix after the update: ${upkeep.needsFix()[id]}`)
    return then(host.setEnabled(id, on))
  })
  handle('addons:undo', (id: string) => then(host.undo(id)))
  // Not behind developer.require(): a data-only add-on loads with developer tools off; the host refuses the rest.
  ipcMain.handle('addons:loaded', (_e, id: string, hash: string) => host.loaded(String(id), String(hash)))
  ipcMain.handle('addons:crashed', async (_e, id: string, message: string, phase: CrashPhase) => {
    const how: CrashPhase = phase === 'activate' || phase === 'abuse' ? phase : 'runtime'
    const outcome = await host.crashed(String(id), String(message), how)
    if (outcome.disabled) {
      const info = (await host.list()).addons.find((a) => a.id === id)
      upkeep.crashDisabled(id, info?.manifest?.version ?? 'unknown version', how === 'activate' ? 'it failed to start' : how === 'abuse' ? String(message).slice(0, 200) : `${outcome.crashes} crashes`)
      changed()
    }
    return outcome
  })
  handle('addons:noticeSeen', (key: string) => upkeep.seen(String(key)))
  ipcMain.handle('core:state', async () => (developer.on() ? core.view(await host.changes()) : null))
  handle('core:cancel', () => { core.cancel(); changed() })
  // "Restart to use your build": the click is the user's go-ahead (the session asked for it on the board).
  handle('core:restart', () => {
    core.restart()
    app.quit()
  })
  // ⌘K / Settings / Add-ons: the Customize Signoff session, made on first use.
  // Your private copy is made then too, in the background; a failure is logged and the next open tries again.
  handle('addons:customize', () => {
    core.ensureCopy().then(changed, (e: unknown) => console.error('private copy of the app could not be made:', e))
    return openCustomizeSession(db, host.dir, createChat)
  })
  handle('addons:restart', (safe: boolean) => {
    app.relaunch({ args: relaunchArgs(process.argv, !!safe) })
    app.quit()
  })
}
