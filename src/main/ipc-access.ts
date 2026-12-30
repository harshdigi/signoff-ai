// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { join } from '../shared/path'
import { app, ipcMain } from 'electron'
import type { AccessPage, DayCounts } from '../shared/access-view'
import type { Feedback, Usage } from '../shared/feedback'
import { accessDesk, NO_ACCESS_SERVICE, type AccessDesk } from './access-desk'
import { ACCESS_FILE, AccessKeeper } from './access-keeper'
import { checkInWith, failureSender, requestAccess, sendFeedback, signInOrigins, whoSignedIn, type ServiceConfig } from './access-service'
import { waitForBrowserSignIn } from './browser-sign-in'
import type { Failures } from './failures'
import { openExternalSafely } from './security'
import type { Vault } from './signer'
import { addToHelp } from './ipc-tour'
import { openReleasesPage } from './update-check'

// Set when the app is built (electron.vite.config.ts, from release-access.json); null in every other build.
declare const __ACCESS_SERVICE__: ServiceConfig | null

// A copy without it records and sends nothing, failures included.
export const hasAccountService = (): boolean => __ACCESS_SERVICE__ !== null

export function openAccessDesk(dataDir: string, vault: Vault, counts: () => DayCounts[], usage: () => Usage, failures: Failures, changed: () => void): AccessDesk {
  const c = __ACCESS_SERVICE__
  if (!c) return NO_ACCESS_SERVICE
  const version = app.getVersion()
  // Help → Buy me a coffee, once the owner has set its page. A menu item cannot be taken away again, so it does
  // nothing if the page is removed later in the same run.
  let inHelp = false
  const told = (): void => {
    const v = desk.view()
    if (!inHelp && v.on && v.canContribute) {
      inHelp = true
      addToHelp({ label: 'Buy me a coffee', click: () => { const now = desk.view(); if (now.on && now.canContribute) desk.open('contribute') } })
    }
    changed()
  }
  const desk = accessDesk({
    keeper: new AccessKeeper({ file: join(dataDir, ACCESS_FILE), vault, version, checkIn: checkInWith(c, version, counts), changed: told }),
    waitForBrowser: () => waitForBrowserSignIn(signInOrigins(c)), whoSignedIn: (token) => whoSignedIn(c, token),
    failures: () => failures.view(), sendFailures: (who) => failures.send(failureSender(c, who)),
    requestAccess: (who) => requestAccess(c, who), sendFeedback: (who, f) => sendFeedback(c, who, version, f), openUrl: openExternalSafely, openUpdate: openReleasesPage, counts, usage, changed: told
  })
  return desk
}

export function registerAccessIpc(desk: AccessDesk): void {
  ipcMain.handle('access:view', () => desk.view())
  ipcMain.handle('access:signIn', () => void desk.signIn())
  ipcMain.handle('access:cancel', () => desk.cancel())
  ipcMain.handle('access:signOut', () => desk.signOut())
  ipcMain.handle('access:check', () => desk.check())
  ipcMain.handle('access:request', () => desk.request())
  ipcMain.handle('access:open', (_e, page: AccessPage) => desk.open(page))
  ipcMain.handle('feedback:send', (_e, f: Feedback) => desk.feedback(f))
}
