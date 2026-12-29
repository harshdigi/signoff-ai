// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import type { AddonsState } from '../../../shared/addon-api'
import { APP_SERVERS, type LanguagesState } from '../../../shared/language-servers'
import { appServers, LspClients, serversIn, type ServerOffer } from './lsp-client'

// The language servers on offer, kept without loading the editor (lsp-monaco.ts is in the editor's chunk):
// - an add-on's (developer tools), then
// - the app's own that you turned on (SIGNOFF-63, for everyone). An add-on's server for the same language wins.
export const lspClients = new LspClients({
  ...window.api.lsp,
  open: (owner, serverId, root) => (owner === APP_SERVERS ? window.api.languages.open(serverId, root) : window.api.lsp.open(owner, serverId, root))
}, (e) => console.warn('language server:', e))

// Until the editor loads no file is bound to a server, so there is nobody to tell.
let offersChanged: () => void = () => {}
export const onLanguageServerOffers = (fn: () => void): void => { offersChanged = fn }

let fromAddons: ServerOffer[] = []
let fromApp: ServerOffer[] = []
const offer = (): void => {
  lspClients.setOffers([...fromAddons, ...fromApp])
  offersChanged()
}

// The add-ons' servers changed (use-addons.ts).
export function setLanguageServerOffers(state: AddonsState | null): void {
  fromAddons = serversIn(state)
  offer()
}

// The app's own servers changed (language-help.ts).
export function setAppServerOffers(state: LanguagesState | null): void {
  fromApp = appServers(state)
  offer()
}
