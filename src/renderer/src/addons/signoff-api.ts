// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { BUILTIN_ICON_THEMES, type AddonEventName, type AddonEvents, type BuiltinIconTheme, type Disposable, type LanguageContribution } from '../../../shared/addon-api'
import { addonAssetUrl, parseIconTheme } from './icon-theme'
import type { AddonRegistry } from './registry'

// The page's side of what add-ons contribute (SIGNOFF-61). Pure: the window's parts come in as ports, so tests
// need no DOM. Add-on code does not run here: it runs in its own frame, and what arrives is data.
// - contribute(): the kinds that are data only (editor themes and languages, icon themes). Used for a frame's
//   register calls (frame-broker.ts) and for the JSON contributions in addon.json (runtime.ts).
// - EventBus: the app's events, which frames subscribe to through the broker.
// - Scope: everything one add-on registered, removed together.

// The editor's side: VS Code's services on Monaco in the window (window-addons.ts). Both check their input at once
// (an error reaches the add-on) and register when the editor services start.
export type EditorPort = {
  registerTheme(name: string, data: unknown): Disposable
  registerLanguage(language: LanguageContribution): Disposable
}
// A theme shipped with the app: its JSON, and where its paths point.
export type BuiltinIconThemeSource = (id: BuiltinIconTheme) => Promise<{ raw: unknown; assetUrl: (path: string) => string | null }>

export class EventBus {
  private handlers = new Map<AddonEventName, Set<(p: unknown) => void>>()
  on<E extends AddonEventName>(event: E, cb: (p: AddonEvents[E]) => void): Disposable {
    const set = this.handlers.get(event) ?? new Set()
    this.handlers.set(event, set)
    const h = cb as (p: unknown) => void
    set.add(h)
    return { dispose: () => set.delete(h) }
  }
  emit<E extends AddonEventName>(event: E, payload: AddonEvents[E]): void {
    for (const h of [...(this.handlers.get(event) ?? [])]) h(payload)
  }
}

// Everything one add-on registered; disposed in reverse order. An error in a dispose is reported, not thrown.
export class Scope {
  private items: Disposable[] = []
  constructor(private onError: (e: unknown) => void) {}
  track(d: Disposable): Disposable {
    this.items.push(d)
    return {
      dispose: () => {
        this.items = this.items.filter((x) => x !== d)
        this.safe(d)
      }
    }
  }
  dispose(): void {
    const all = this.items.reverse()
    this.items = []
    for (const d of all) this.safe(d)
  }
  get size(): number {
    return this.items.length
  }
  private safe(d: Disposable): void {
    try { d.dispose() } catch (e) { this.onError(e) }
  }
}

export type ContributeDeps = { registry: AddonRegistry; editor: EditorPort; builtinIconTheme: BuiltinIconThemeSource }

export type Contributor = {
  editorTheme(name: string, data: unknown, use: 'dark' | 'light' | null | undefined): Disposable
  language(language: LanguageContribution): Disposable
  // assetBaseUrl must be inside the add-on's own folder: signoff-addon://<own id>/...
  iconTheme(theme: unknown, assetBaseUrl: string): Disposable
  builtinIconTheme(which: string): Disposable
}

// What one add-on contributes as data. Each call throws when the data is bad; nothing is registered then.
export function contribute(addonId: string, deps: ContributeDeps): Contributor {
  let themes = 0
  const fontFamily = (n: number) => (fontId: string): string => `signoff-icons-${addonId}-${n}-${fontId.replace(/[^\w-]/g, '')}`
  return {
    editorTheme: (name, data, use) => {
      const theme = deps.editor.registerTheme(name, data)
      if (!use) return theme
      const used = deps.registry.add('themes', { addon: addonId, name, use })
      return { dispose: () => { used.dispose(); theme.dispose() } }
    },
    language: (language) => deps.editor.registerLanguage(language),
    iconTheme: (theme, assetBaseUrl) => deps.registry.add('iconThemes', { addon: addonId, theme: parseIconTheme(theme, addonAssetUrl(addonId, assetBaseUrl), fontFamily(++themes)) }),
    // Read when asked (not at start); the theme shows once its JSON is in.
    builtinIconTheme: (which) => {
      if (!(BUILTIN_ICON_THEMES as readonly string[]).includes(which)) throw new Error(`no built-in icon theme ${String(which)}; there are ${BUILTIN_ICON_THEMES.join(', ')}`)
      let done: Disposable | null = null
      let off = false
      const family = fontFamily(++themes)
      void deps.builtinIconTheme(which as BuiltinIconTheme).then(({ raw, assetUrl }) => {
        if (!off) done = deps.registry.add('iconThemes', { addon: addonId, theme: parseIconTheme(raw, assetUrl, family) })
      }, (e: unknown) => console.error(`add-on ${addonId}: the built-in icon theme ${which} did not load`, e)) // the app's fault, not a crash of the add-on
      return { dispose: () => { off = true; done?.dispose() } }
    }
  }
}
