// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { useEffect, useSyncExternalStore } from 'react'
import { helpBar, languageServing, type HelpBar, type LanguagesState } from '../../../shared/language-servers'
import { setAppServerOffers } from './lsp-offers'

// The window's copy of the app's language help (main/language-servers.ts, SIGNOFF-63).
// - Read from main the first time something needs it: a file of a known language opens, or Settings → Languages
//   opens. Never at launch: until then main has looked for no program.
// - main says when it changed (you allowed a program, said never, picked another server); it is read again then.
// - notNow: the languages you answered "Not now" for. Kept for this run of the app only.
let state: LanguagesState | null = null
let error: string | null = null
let reading: Promise<void> | null = null
let listening = false
const notNow = new Set<string>()
const listeners = new Set<() => void>()
let version = 0
const changed = (): void => {
  version++
  for (const l of listeners) l()
}

// fresh: look for the programs again (Check again).
export function readLanguageHelp(fresh: boolean): Promise<void> {
  if (!listening) {
    listening = true
    window.api.languages.onChanged(() => void readLanguageHelp(false))
  }
  const run = window.api.languages.state(fresh).then((s) => {
    state = s
    error = null
    setAppServerOffers(s)
  }, (e: unknown) => {
    error = e instanceof Error ? e.message : String(e)
    console.error('language help: could not read which language servers are installed', e)
  }).finally(() => { if (reading === run) reading = null; changed() })
  reading = run
  return run
}

export const hideHelpBarForNow = (language: string): void => { notNow.add(language); changed() }

const subscribe = (fn: () => void): (() => void) => { listeners.add(fn); return () => listeners.delete(fn) }

// Every language, for Settings → Languages. Reads on first use.
export function useLanguageHelp(): { state: LanguagesState | null; error: string | null; reading: boolean } {
  useSyncExternalStore(subscribe, () => version)
  useEffect(() => { if (!state && !reading) void readLanguageHelp(false) }, [])
  return { state, error, reading: reading !== null }
}

// The bar for a file of this editor language, or null. A language the app knows no server for asks main nothing.
export function useHelpBar(editorLanguage: string | null): HelpBar | null {
  useSyncExternalStore(subscribe, () => version)
  const known = editorLanguage ? languageServing(editorLanguage) : undefined
  useEffect(() => { if (known && !state && !reading) void readLanguageHelp(false) }, [known])
  return known ? helpBar(state?.languages.find((l) => l.id === known.id), notNow) : null
}
