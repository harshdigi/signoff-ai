// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
// The add-on interface, version 1 (SIGNOFF-59 step 2). This file is the contract: an add-on's `activate` gets a
// `SignoffApi`. Change it only in ways that keep v1 add-ons working; a breaking change is api: 2.
// - Every register / bind / on returns a Disposable; the host also disposes everything when the add-on reloads.
// - Callbacks an add-on registers are wrapped: an error in one counts as a crash of that add-on.
// Where add-on code runs (SIGNOFF-61): in its own closed frame, not in the app's window.
// - `signoff` is the only way out of the frame. The app's page, its files, the network, cookies and storage are out of reach.
// - Every call is a message to the app. A register / bind call returns its Disposable at once; when the app refuses
//   it (a bad key chord, a broken theme), activate fails, or after start it counts as an error of the add-on.
// - What crosses must be plain data (JSON values, and RegExp in a Monarch grammar): no functions, no DOM nodes.
// - The main process checks files.read and process.spawn against what you approved; the add-on's word is not taken.

export const ADDON_API_VERSION = 1
export const SUPPORTED_API_VERSIONS: readonly number[] = [1]

// What an add-on may ask for in addon.json. Using a gated call without it throws "needs permission X".
// - files.read: read text files in the open folder's repos (files.read).
// - process.spawn: declare language servers the app starts (languageServers).
// - board.read: see what is on the board and in the editor. Without it an add-on still gets every event and card,
//   emptied: sessionStarted has title null, fileOpened has root and path '', and a card section's decision has
//   question '', options [] and answer null. Ids, statuses and the timing stay.
export const ADDON_PERMISSIONS = ['files.read', 'process.spawn', 'board.read'] as const
export type AddonPermission = (typeof ADDON_PERMISSIONS)[number]

// addon.json, in the add-on's own folder (<addons>/<id>/addon.json).
export type AddonManifest = {
  id: string            // slug: lowercase letters, digits and dashes; the same as the folder name
  name: string
  version: string
  api: number           // the interface version it was written for
  entry?: string        // a .js or .mjs file inside the add-on's folder. Absent: a data-only add-on (no code runs)
  permissions: AddonPermission[]
  description: string
  languageServers?: LanguageServerSpec[]   // needs process.spawn; each program waits for the user's approval
  contributes?: DataContributions          // JSON files the app applies itself; a data-only add-on has only these
}

// Data an add-on ships as JSON files in its own folder (paths are relative to the folder, .json, at most 2 MB each).
// - A data-only add-on (no `entry`): no frame, no permissions, no question to the user, and it loads with developer tools off.
// - A code add-on may list them too; they apply once the add-on is approved.
export type ThemeFile = { name: string; path: string; use?: 'dark' | 'light' }   // a Monaco or VS Code color theme
export type IconThemeFile = { path: string }                                     // a VS Code file icon theme; its fonts and icons sit beside it
export type LanguageFile = {
  id: string
  extensions: string[]                             // with the dot: ['.toml']
  filenames?: string[]
  grammar?: { scopeName: string; path: string }    // a TextMate grammar
  configuration?: string                           // a language-configuration.json
}
export type DataContributions = { themes?: ThemeFile[]; iconThemes?: IconThemeFile[]; languages?: LanguageFile[] }
// The same, read and parsed by the main process for the window (main/addon-host.ts data()).
export type LoadedContributions = {
  themes: { name: string; data: unknown; use?: 'dark' | 'light' }[]
  iconThemes: { theme: unknown; assetBaseUrl: string }[]
  languages: LanguageContribution[]
}

// A language server the app starts for you (main/lsp-host.ts): on the first open of a file in one of `languages`,
// one per repo, stopped after 10 idle minutes and on quit. It speaks LSP over stdin/stdout. The app ships no servers:
// the command must be installed on the Mac. The app runs the usual servers itself (Settings → General → Languages);
// declare one here only for a language it does not serve.
export type LanguageServerCheck = { id: string; command: string; found: string | null } // found: the program's path

export type LanguageServerSpec = {
  id: string            // slug, unique in this add-on
  languages: string[]   // editor language ids: ['typescript', 'typescriptreact']
  command: string       // a program name found on your login shell's PATH, or an absolute path. No ./relative paths, no shells
  args: string[]
}

export type Disposable = { dispose(): void }

// The events add-ons can listen to. Which are exact and which are best-effort: see the comments.
export type AddonEvents = {
  sessionStarted: { session: string; title: string | null }        // best-effort: a new session seen on the board. title needs board.read (else null)
  turnEnded: { session: string }                                   // best-effort: the chat went from busy to idle
  reviewPosted: { review: string; session: string | null }         // best-effort: a new review seen on the board
  fileOpened: { root: string; path: string }                       // exact: a file opened in the editor. root and path need board.read (else '')
}
export type AddonEventName = keyof AddonEvents

// A file icon: inline SVG markup, or a URL (signoff-addon://<own id>/... or data:). null: ask the next provider.
// A provider runs inside your frame, for a batch of paths at a time; the app keeps each answer, so it must be a pure
// function of (path, isFolder). An icon shows a moment after its row, not with it.
export type FileIconResult = { svg?: string; url?: string } | null
export type FileIconProvider = (path: string, isFolder: boolean) => FileIconResult

export type SideView = {
  id: string
  title: string
  icon?: string                                  // inline SVG markup for the rail; a puzzle piece when missing
  // Plain DOM: add-ons need no React. `el` is an element of your own frame's document; the app lays the frame over
  // the side view's area while the view is open. Called on each open; the Disposable is called when it closes.
  render(el: HTMLElement): Disposable
}

// What a decision card section gets: a plain copy, never the app's own objects.
// question, options and answer need board.read; without it they are '', [] and null.
export type DecisionSnapshot = { id: string; question: string; options: string[]; status: string; session: string | null; answer: string | null }
// What the app draws on the card for a section: text only, under the add-on's name. Read from the element your
// render filled (in your own frame): each child element is one line; h1-h6 a heading, pre / code a code line, li an
// item; markup, links, images and styles are dropped. At most 12 lines of 300 characters.
export type CardLine = { kind: 'text' | 'heading' | 'code' | 'item'; text: string }

export type LanguageContribution = {
  id: string
  extensions: string[]                           // with the dot: ['.rb']
  monarch?: unknown                              // a Monaco Monarch grammar
  textmate?: { scopeName: string; grammar: unknown } // a TextMate grammar (the JSON form, as VS Code extensions ship it)
  filenames?: string[]                           // whole file names: ['Brewfile']
  configuration?: unknown                        // a VS Code language-configuration.json object (comments, brackets)
}

// Icon themes the app ships, for fileIcons.useBuiltinTheme. Seti is on for everyone already (Settings → Look →
// File icons), so an add-on has no need to call it; the call stays for add-ons written for version 1.
export const BUILTIN_ICON_THEMES = ['seti'] as const
export type BuiltinIconTheme = (typeof BUILTIN_ICON_THEMES)[number]

export type SignoffApi = {
  apiVersion: number
  addon: { id: string; version: string }
  commands: { register(id: string, title: string, run: () => void | Promise<void>): Disposable }
  keys: { bind(chord: string, commandId: string): Disposable }   // chord like "cmd+shift+h" (needs cmd, ctrl or alt); commandId is the add-on's own
  views: { registerSide(view: SideView): Disposable }
  settings: {
    get<T = unknown>(key: string): T | undefined
    set(key: string, value: unknown): Promise<void>
  }
  events: { on<E extends AddonEventName>(event: E, cb: (payload: AddonEvents[E]) => void): Disposable }
  fileIcons: {
    register(provider: FileIconProvider): Disposable              // asked first, before any icon theme
    // A VS Code file icon theme (the JSON of an iconThemes contribution). Its font and icon paths are read relative to
    // assetBaseUrl, which must be your own folder: signoff-addon://<own id>/<subfolder>/. The last theme registered wins.
    registerTheme(theme: unknown, assetBaseUrl: string): Disposable
    useBuiltinTheme(id: BuiltinIconTheme): Disposable              // an icon theme that ships with the app
  }
  editor: {
    // data: a Monaco theme ({ base, inherit, rules, colors }) or a VS Code color theme JSON ({ type, colors, tokenColors }).
    // use: show it as the editor's theme in dark or light mode while the add-on is on.
    registerTheme(name: string, data: unknown, options?: { use?: 'dark' | 'light' }): Disposable
    registerLanguage(language: LanguageContribution): Disposable
  }
  // `el` is an element of your own frame; the app shows its text on the card (CardLine), and again when you change it.
  decisions: { registerCardSection(render: (el: HTMLElement, decision: DecisionSnapshot) => Disposable | void): Disposable }
  // Permission-gated: checked by the main process against what the user approved.
  files: { read(root: string, path: string): Promise<string> }    // files.read: a file in the open folder's repos
  // process.spawn is used only for languageServers in addon.json; starting other programs is not offered, so spawn throws.
  process: {
    spawn(command: string, args: string[]): never
    // Whether each of your languageServers' commands is on the login shell's PATH. Never starts or installs anything.
    checkLanguageServers(): Promise<LanguageServerCheck[]>
  }
}

// What an add-on module exports.
export type AddonModule = {
  activate(signoff: SignoffApi): void | Promise<void>
  deactivate?(): void | Promise<void>
}

// The host's view of one add-on, sent to the window (main/addon-host.ts list()).
// built-in: one of the add-ons whose work moved into the app (main/first-party-addons.ts): listed, never loaded.
export type AddonStatus = 'ready' | 'disabled' | 'invalid' | 'needs-approval' | 'built-in'
export type AddonInfo = {
  id: string                       // the folder name
  status: AddonStatus
  reason: string | null            // why invalid, or why it waits for you
  manifest: AddonManifest | null
  hash: string | null              // the folder's content hash: part of its URLs, so a change loads fresh code
  entryUrl: string | null          // the entry module, as the add-on's own frame imports it; null for a data-only add-on
  frameUrl?: string | null         // the add-on's frame document (main/addon-scheme.ts); null for a data-only add-on
  dataOnly?: boolean               // no entry: only JSON contributions, applied by the app (shared/addon-kind.ts)
  trustChanges?: boolean           // you let changes to its code load without asking again
  granted?: AddonPermission[]      // the permissions it asks for AND you approved (by an approval the app signed); [] until it is ready
  adds: AddonPermission[]          // permissions waiting for approval
  addsPrograms?: string[]          // language server programs that will not start until you review ("ruby-lsp --stdio")
  settings: Record<string, unknown>
  crashes: number
  lastError: string | null
  canUndo: boolean
}
export type AddonActivity = { at: number; id: string; what: 'loaded' | 'disabled' | 'enabled' | 'rolled back' | 'undo' | 'approved' | 'declined' | 'crashed' | 'refused' | 'removed'; detail: string }
// A version that went live: one snapshot or undo commit in the add-ons folder's history (main/addon-host.ts changes()).
export type AddonChange = { at: number; id: string; what: 'snapshot' | 'undo'; detail: string }
// off: why code add-ons are not listed (developer tools are off, main/developer-mode.ts); absent when they may load.
// Data-only add-ons are listed either way.
export type AddonsState = { safeMode: boolean; dir: string; addons: AddonInfo[]; activity: AddonActivity[]; changes: AddonChange[]; off?: string }
