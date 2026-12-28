// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import type { AddonsState } from '../../../shared/addon-api'
import { LspClients, serversIn } from './lsp-client'

// The language servers add-ons offer, kept without loading the editor (lsp-monaco.ts is in the editor's chunk).
export const lspClients = new LspClients(window.api.lsp, (e) => console.warn('language server:', e))

// Until the editor loads no file is bound to a server, so there is nobody to tell.
let offersChanged: () => void = () => {}
export const onLanguageServerOffers = (fn: () => void): void => { offersChanged = fn }

// The add-ons' servers changed (use-addons.ts).
export function setLanguageServerOffers(state: AddonsState | null): void {
  lspClients.setOffers(serversIn(state))
  offersChanged()
}
