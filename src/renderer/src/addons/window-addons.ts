// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import type * as monaco from 'monaco-editor'
import setiThemeUrl from '@codingame/monaco-vscode-theme-seti-default-extension/resources/vs-seti-icon-theme.json?url'
import setiFontUrl from '@codingame/monaco-vscode-theme-seti-default-extension/resources/seti.woff?url'
import { addExtensionLanguage } from '../ide/languages'
import { onEditorServices } from '../ide/editor-services'
import { languageExtension, themeExtension, type ExtensionFiles } from '../ide/vscode-contrib'
import type { AddonInfo, Disposable } from '../../../shared/addon-api'
import { FrameLayer } from './frame-dom'
import { AddonRegistry, CardStore } from './registry'
import { AddonRuntime } from './runtime'
import { contribute, EventBus, Scope, type BuiltinIconThemeSource, type EditorPort } from './signoff-api'

// The window's one add-on runtime, wired to the real ports: main through window.api, VS Code's editor services, and
// one sandboxed frame per code add-on (frame-dom.ts). notify is set by the App (the top notice line).
// No add-on code is imported into this page (SIGNOFF-61): window.api below is used by the page only.
export const addonRegistry = new AddonRegistry()
export const addonEvents = new EventBus()
export const addonCards = new CardStore()
let notifyApp: (text: string) => void = (text) => console.warn(text)
export const setAddonNotify = (fn: (text: string) => void): void => { notifyApp = fn }

let extensions = 0
const register = (ext: ExtensionFiles): monaco.IDisposable => {
  let made: monaco.IDisposable | null = null
  let off = false
  const waiting = onEditorServices(() => {
    void import('../ide/vscode-register').then(({ registerExtensionFiles }) => { if (!off) made = registerExtensionFiles(ext) })
  })
  return { dispose: () => { off = true; waiting.dispose(); made?.dispose() } }
}

const editor: EditorPort = {
  registerTheme: (name, data) => register(themeExtension(`addon-theme-${++extensions}`, name, data)),
  registerLanguage: (lang) => {
    const ext = languageExtension(`addon-language-${++extensions}`, lang) // checks the grammar now, so the add-on sees a bad one
    const parts: monaco.IDisposable[] = [
      ext ? register(ext) : onEditorServices((m) => m.languages.register({ id: lang.id, extensions: lang.extensions, filenames: lang.filenames })),
      ...(lang.monarch ? [onEditorServices((m) => m.languages.setMonarchTokensProvider(lang.id, lang.monarch as monaco.languages.IMonarchLanguage))] : []),
      ...lang.extensions.map((e) => ({ dispose: addExtensionLanguage(e, lang.id) }))
    ]
    return { dispose: () => { for (const p of parts) p.dispose() } }
  }
}

// Seti (VS Code's own icon theme, MIT), read from the app bundle when an add-on turns it on.
const builtinIconTheme: BuiltinIconThemeSource = async () => {
  const raw: unknown = await (await fetch(setiThemeUrl)).json()
  return { raw, assetUrl: (path) => (path.replace(/^\.\//, '') === 'seti.woff' ? setiFontUrl : null) }
}

const contributeDeps = { registry: addonRegistry, editor, builtinIconTheme }

export const addonFrames = new FrameLayer({
  ...contributeDeps, events: addonEvents, cards: addonCards,
  // A frame's call for files, programs or settings: main decides, by the add-on id of the frame it came from.
  call: (id, method, args) => window.api.addons.call(id, method, args)
})

// The JSON contributions in addon.json (themes, icon themes, languages), read by main and applied here as data.
async function applyData(info: AddonInfo): Promise<Disposable> {
  const data = await window.api.addons.data(info.id)
  const scope = new Scope((e) => console.error(`add-on ${info.id}: could not remove one of its parts`, e))
  const c = contribute(info.id, contributeDeps)
  try {
    for (const t of data.themes) scope.track(c.editorTheme(t.name, t.data, t.use))
    for (const t of data.iconThemes) scope.track(c.iconTheme(t.theme, t.assetBaseUrl))
    for (const l of data.languages) scope.track(c.language(l))
  } catch (e) {
    scope.dispose()
    throw e
  }
  return scope
}

export const addonRuntime = new AddonRuntime({
  openFrame: (info, hooks) => addonFrames.open(info, hooks),
  applyData,
  host: { loaded: (id, hash) => window.api.addons.loaded(id, hash), crashed: (id, message, phase) => window.api.addons.crashed(id, message, phase) },
  notify: (text) => notifyApp(text)
})
