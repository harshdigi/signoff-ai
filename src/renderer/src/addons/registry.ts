// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import type { CardLine, Disposable, FileIconProvider } from '../../../shared/addon-api'
import { iconFor, type IconTheme, type IconView } from './icon-theme'

// What add-ons have added to the window, by kind. Pure: React reads it through subscribe/version.
// Nothing here is add-on code (SIGNOFF-61): it runs in its own frame. What is stored is data, and functions of the
// page that send a message to that frame:
// - commands: run posts "run this command" to the frame;
// - sideViews: a title; the frame itself is laid over the view's area (frame-dom.ts). handle names it to the frame;
// - fileIcons: provider is the page's own cache of the frame's answers (null until one arrives);
// - cardSections: section names it to the frame; the text it sends back is in CardStore.
export type SideViewEntry = { id: string; title: string }
export type Contributions = {
  commands: { addon: string; id: string; title: string; run: () => void }[]
  keys: { addon: string; chord: string; commandId: string }[]
  sideViews: { addon: string; view: SideViewEntry; handle: number }[]
  fileIcons: { addon: string; provider: FileIconProvider }[]
  cardSections: { addon: string; name: string; section: number }[]
  themes: { addon: string; name: string; use: 'dark' | 'light' }[]
  iconThemes: { addon: string; theme: IconTheme }[]
}
export type ContributionKind = keyof Contributions

const empty = (): Contributions => ({ commands: [], keys: [], sideViews: [], fileIcons: [], cardSections: [], themes: [], iconThemes: [] })

export class AddonRegistry {
  private items = empty()
  private listeners = new Set<() => void>()
  // The app's own icon theme (ide/builtin-icons.ts): not an add-on's, so not in `items`. null: off, or not read yet.
  private appIcons: IconTheme | null = null
  version = 0

  setAppIconTheme(theme: IconTheme | null): void {
    if (this.appIcons === theme) return
    this.appIcons = theme
    this.changed()
  }

  appIconTheme(): IconTheme | null {
    return this.appIcons
  }

  add<K extends ContributionKind>(kind: K, entry: Contributions[K][number]): Disposable {
    this.items[kind] = [...this.items[kind], entry] as Contributions[K]
    this.changed()
    let gone = false
    return {
      dispose: () => {
        if (gone) return
        gone = true
        this.items[kind] = this.items[kind].filter((e) => e !== entry) as Contributions[K]
        this.changed()
      }
    }
  }

  list<K extends ContributionKind>(kind: K): Contributions[K] {
    return this.items[kind]
  }

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  getVersion = (): number => this.version

  // Something a list draws from changed without a new entry (a file icon arrived): readers draw again.
  touch(): void {
    this.changed()
  }

  private changed(): void {
    this.version++
    for (const fn of this.listeners) fn()
  }
}

// The text add-ons sent for decision cards, by add-on, section and card. The page draws it as text, never as markup.
export class CardStore {
  private lines = new Map<string, CardLine[]>()
  private listeners = new Set<() => void>()
  version = 0
  static key = (addon: string, section: number, card: string): string => `${addon}\0${section}\0${card}`

  set(addon: string, section: number, card: string, lines: CardLine[]): void {
    this.lines.set(CardStore.key(addon, section, card), lines)
    this.changed()
  }
  get(addon: string, section: number, card: string): CardLine[] {
    return this.lines.get(CardStore.key(addon, section, card)) ?? NO_LINES
  }
  // One card went away, or (card undefined) the whole add-on did.
  drop(addon: string, section?: number, card?: string): void {
    const prefix = section === undefined ? `${addon}\0` : card === undefined ? `${addon}\0${section}\0` : CardStore.key(addon, section, card)
    let any = false
    for (const k of [...this.lines.keys()]) if (card === undefined ? k.startsWith(prefix) : k === prefix) any = this.lines.delete(k) || any
    if (any) this.changed()
  }
  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }
  getVersion = (): number => this.version
  private changed(): void {
    this.version++
    for (const fn of this.listeners) fn()
  }
}
const NO_LINES: CardLine[] = []

// The icon for a file: the first provider with an answer. An SVG becomes a data: URL, shown as an <img>, so its
// markup never runs in the page; a URL must be the add-on's own (signoff-addon://<id>/) or a data: image.
export function fileIconFor(registry: AddonRegistry, path: string, isFolder: boolean): string | null {
  for (const { addon, provider } of registry.list('fileIcons')) {
    const r = provider(path, isFolder)
    if (!r) continue
    if (r.svg) return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(r.svg)}`
    if (r.url && (r.url.startsWith(`signoff-addon://${addon}/`) || r.url.startsWith('data:image/'))) return r.url
  }
  return null
}

// VS Code's own themes, used when no add-on picked one (editor-services.ts loads them).
// - Named by the id theme-defaults registers (its settingsId): 'Dark Modern', not the old 'Default Dark Modern'.
export const DEFAULT_THEMES = { dark: 'Dark Modern', light: 'Light Modern' } as const

// What the app's lists draw for a file: an add-on's own icon first, then the last icon theme an add-on registered,
// then the app's own theme (Seti, unless Settings → Look turned file icons off).
export function fileIconView(registry: AddonRegistry, path: string, isFolder: boolean, opts: { dark: boolean; languageOf: (path: string) => string }): IconView | null {
  const url = fileIconFor(registry, path, isFolder)
  if (url) return { kind: 'img', url }
  const theme = registry.list('iconThemes').at(-1)?.theme ?? registry.appIconTheme()
  return theme ? iconFor(theme, path, isFolder, opts) : null
}

// The editor theme for dark or light: the last one an add-on asked to use, else VS Code's Modern theme.
export function editorTheme(registry: AddonRegistry, dark: boolean): string {
  const mine = registry.list('themes').filter((t) => t.use === (dark ? 'dark' : 'light')).pop()
  return mine?.name ?? DEFAULT_THEMES[dark ? 'dark' : 'light']
}

// The theme to show now, and the one to name in workbench.colorTheme, from the themes VS Code has registered.
// - Wanted theme registered: both are it.
// - Not yet (an add-on's theme registers a moment later): show this mode's default now; the setting still names the
//   wanted one, so VS Code switches to it once it registers.
// - The default itself missing is a build fault: throws.
export function planColorTheme(registered: readonly string[], wanted: string, dark: boolean): { now: string; setting: string } {
  if (registered.includes(wanted)) return { now: wanted, setting: wanted }
  const fallback = DEFAULT_THEMES[dark ? 'dark' : 'light']
  if (!registered.includes(fallback)) throw new Error(`the editor theme ${fallback} is not registered`)
  return { now: fallback, setting: wanted }
}
