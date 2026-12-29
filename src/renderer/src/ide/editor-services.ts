// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { useSyncExternalStore } from 'react'
import type * as monaco from 'monaco-editor'
import type { EditorPlatform } from './editor-platform'
import { setLanguageRegistry } from './languages'
import { DEFAULT_THEMES } from '../addons/registry'
import { lookEditorTheme, onLookChange } from '../looks/look-state'

// VS Code's editor services on Monaco (@codingame/monaco-vscode-api, SIGNOFF-59 step 4): TextMate grammars for the
// languages VS Code ships, VS Code themes, and its language registry.
// - Started once, by the first editor, diff or coloured code block (ensureEditorServices); nothing runs before that.
// - The platform itself (editor-platform.ts, several MB) is a separate chunk, loaded by that first start. Nothing here
//   may import it, monaco-editor or @codingame/* as a value: this file is in the window's entry chunk.
// - Monaco calls that need the services (themes, languages, providers) wait in onEditorServices until then.
// - Workers come from the app bundle (the window's CSP allows only 'self' and blob: workers).
// - The colour theme is VS Code's workbench.colorTheme setting (setEditorTheme); monaco.editor.setTheme is not used.
// The file view's editor: VS Code's minimap, sticky scroll and bracket pair colours.
export const EDITOR_OPTIONS: monaco.editor.IStandaloneEditorConstructionOptions = {
  automaticLayout: true, fontSize: 13, scrollBeyondLastLine: false,
  minimap: { enabled: true }, stickyScroll: { enabled: true },
  bracketPairColorization: { enabled: true }, guides: { bracketPairs: 'active', indentation: true }
}
type Monaco = typeof monaco
type Waiting = { run: (m: Monaco) => monaco.IDisposable | void; done?: monaco.IDisposable | void; cancelled: boolean }
const waiting = new Set<Waiting>()
const listeners = new Set<() => void>()
let started: Promise<void> | null = null
let ready = false
let platform: EditorPlatform | null = null // set by start
let failed: string | null = null // the services did not start; editors show this instead of their text

export function ensureEditorServices(): Promise<void> {
  started ??= start().then(() => {
    ready = true
    if (shown !== wanted) void queueTheme() // changed while the services were starting
    for (const w of [...waiting]) runWaiting(w)
    waiting.clear()
    for (const l of listeners) l()
  }, (e: unknown) => {
    failed = `The editor could not start: ${e instanceof Error ? e.message : String(e)}`
    for (const l of listeners) l()
    throw e
  })
  return started
}

async function start(): Promise<void> {
  const { startEditorPlatform } = await import('./editor-platform')
  platform = await startEditorPlatform()
  await applyTheme(wanted) // before the first editor exists, so it never shows the wrong theme
  setLanguageRegistry(platform.languages)
  platform.registerGoTo()
}

// The editor's colour theme: the name editorTheme() picked (an add-on's or VS Code's default) and the app's mode.
export type EditorThemeChoice = { name: string; dark: boolean }
// The look's pick (looks/look-state.ts) stands in for VS Code's default only: an add-on's theme stays as asked.
const withLook = (c: EditorThemeChoice): EditorThemeChoice =>
  c.name === DEFAULT_THEMES[c.dark ? 'dark' : 'light'] ? { name: lookEditorTheme(c.dark) ?? c.name, dark: c.dark } : c
// Until a view or code block sets it: the default for the OS appearance, the same flag the App starts its dark mode from.
let wanted: EditorThemeChoice = (() => {
  const dark = matchMedia('(prefers-color-scheme: dark)').matches
  return { name: DEFAULT_THEMES[dark ? 'dark' : 'light'], dark }
})()
let lastAsked: EditorThemeChoice = wanted // what the app last asked for, before the look's pick
let shown: EditorThemeChoice | null = null // the choice last applied
let applied: Promise<void> = Promise.resolve()

// Resolves once the theme shows.
async function applyTheme(c: EditorThemeChoice): Promise<void> {
  if (!platform) throw new Error('the editor services are not running')
  await platform.showColorTheme(c)
  shown = c
}

const queueTheme = (): Promise<void> => {
  applied = applied.then(() => applyTheme(wanted)).catch((e: unknown) => console.error('editor: the theme could not be set', e))
  return applied
}

// Every editor surface calls this with its theme; before the services run it only records it (start applies it).
// - Changes apply one after another, so the last call wins.
// - A failure is logged, and the editor keeps its current theme.
export function setEditorTheme(asked: EditorThemeChoice): Promise<void> {
  lastAsked = asked
  const c = withLook(asked)
  if (c.name === wanted.name && c.dark === wanted.dark) return applied
  wanted = c
  return ready ? queueTheme() : applied
}
// Another look was picked: the last theme asked for is worked out again with the new look's pick.
onLookChange(() => void setEditorTheme(lastAsked))

function runWaiting(w: Waiting): void {
  if (w.cancelled) return
  try {
    w.done = w.run(platform!.monaco)
  } catch (e) {
    console.error('editor: a registration failed', e)
  }
}

// Runs `run` with Monaco once the services are up (now, if they are). Disposing before then cancels it; after,
// disposes what it made.
export function onEditorServices(run: (m: Monaco) => monaco.IDisposable | void): monaco.IDisposable {
  const w: Waiting = { run, cancelled: false }
  if (ready) runWaiting(w)
  else waiting.add(w)
  return {
    dispose: () => {
      w.cancelled = true
      waiting.delete(w)
      w.done?.dispose()
    }
  }
}

export const editorServicesReady = (): boolean => ready

// 'ready' once the services are up, or why they did not start; starts them on first use.
export function useEditorServices(): 'starting' | 'ready' | { error: string } {
  if (!started) void ensureEditorServices().catch((e: unknown) => console.error('editor: services failed to start', e))
  const at = useSyncExternalStore((fn) => { listeners.add(fn); return () => listeners.delete(fn) }, () => (ready ? 'ready' : failed ?? 'starting'))
  return at === 'ready' || at === 'starting' ? at : { error: at }
}
