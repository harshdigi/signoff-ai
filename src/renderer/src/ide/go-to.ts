// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import * as monaco from 'monaco-editor'
import { back, forward, NO_HISTORY, visit, type Spot } from './nav-history'
import { registerServerHover, serverDefinition, serverReferences } from './lsp-monaco'

// Go to definition, find references and back / forward in file views and diffs.
// - A running language server for the file answers first (lsp-monaco.ts); with none, or no answer from it,
//   main/code-nav.ts finds them by search.
// - Monaco's own gestures are kept: ⌘-hover underlines a name that has a definition, ⌘-click and F12 go there.
// - Monaco can only open a file that already has a model, and its peek needs one per result. So each lookup answers
//   Monaco with one stand-in place (a small model listing the results, which the ⌘-hover shows), and the app's opener
//   takes over when Monaco opens it: one result opens that file, several show the app's own list.
export type CodeSpot = Spot & { text: string }
export type Peek = { title: string; hits: CodeSpot[]; truncated: boolean; top: number; left: number }
type FileOf = { root: string; path: string }
type Host = { file: FileOf; inPlace: boolean; show: (p: Peek) => void }

const SCHEME = 'signoff-goto'
const KEPT_RESULTS = 5 // stand-in models kept (the latest lookups); older ones are disposed
const KEPT_LOOKUPS = 20
const PREVIEW_ROWS = 8

const files = new Map<string, FileOf>() // model uri -> the file it shows
const hosts = new Map<monaco.editor.ICodeEditor, Host>()
const results = new Map<string, CodeSpot[]>() // stand-in uri -> what it stands for
const lookups = new Map<string, Promise<CodeSpot[]>>() // the ⌘-hover and the click ask for the same word: once
let history = NO_HISTORY
let seq = 0

function remember<K, V>(m: Map<K, V>, k: K, v: V, keep: number, drop?: (k: K) => void): void {
  m.set(k, v)
  for (const old of [...m.keys()].slice(0, Math.max(0, m.size - keep))) { m.delete(old); drop?.(old) }
}

function standIn(hits: CodeSpot[]): monaco.Uri {
  const uri = monaco.Uri.from({ scheme: SCHEME, path: `/${++seq}` })
  const rows = hits.slice(0, PREVIEW_ROWS).map((h) => `${h.path}:${h.line}  ${h.text}`)
  const text = hits.length === 1 ? `${hits[0].path}:${hits[0].line}\n${hits[0].text}` : [`${hits.length} definitions, click to pick one`, ...rows].join('\n')
  monaco.editor.createModel(text, 'plaintext', uri)
  remember(results, uri.toString(), hits, KEPT_RESULTS, (k) => monaco.editor.getModel(monaco.Uri.parse(k))?.dispose())
  return uri
}

const spotOf = (ed: monaco.editor.ICodeEditor, f: FileOf): Spot => ({ root: f.root, path: f.path, line: ed.getPosition()?.lineNumber ?? 1 })

// Opens a place: in this editor when it shows that file, else as a file tab (App listens for open-code).
function open(ed: monaco.editor.ICodeEditor | null, to: Spot): void {
  const host = ed ? hosts.get(ed) : undefined
  if (ed && host?.inPlace && host.file.root === to.root && host.file.path === to.path) {
    ed.revealLineInCenter(to.line)
    ed.setPosition({ lineNumber: to.line, column: 1 })
    ed.focus()
    return
  }
  window.dispatchEvent(new CustomEvent('open-code', { detail: to }))
}

export function goTo(ed: monaco.editor.ICodeEditor, to: Spot): void {
  const host = hosts.get(ed)
  if (host) history = visit(history, spotOf(ed, host.file))
  open(ed, to)
}

function step(ed: monaco.editor.ICodeEditor, dir: 'back' | 'forward'): void {
  const host = hosts.get(ed)
  if (!host) return
  const next = (dir === 'back' ? back : forward)(history, spotOf(ed, host.file))
  if (!next) return
  history = next.history
  open(ed, next.to)
}

// Under the word at the cursor, in window coordinates (the list is drawn fixed on top of the page).
function below(ed: monaco.editor.ICodeEditor, pos: monaco.IPosition): { top: number; left: number } {
  const box = ed.getDomNode()?.getBoundingClientRect()
  const at = ed.getScrolledVisiblePosition(pos)
  return { top: (box?.top ?? 0) + (at?.top ?? 0) + (at?.height ?? 18), left: (box?.left ?? 0) + (at?.left ?? 0) }
}

let registered = false
export function registerGoTo(): void {
  if (registered) return
  registered = true
  registerServerHover()
  monaco.languages.registerDefinitionProvider('*', {
    async provideDefinition(model, position) {
      const f = files.get(model.uri.toString())
      const word = model.getWordAtPosition(position)
      if (!f || !word) return null
      const key = `${model.uri}|${model.getVersionId()}|${position.lineNumber}|${word.word}`
      if (!lookups.has(key)) remember(lookups, key, definitions(model, position, f, word.word), KEPT_LOOKUPS)
      // A failed lookup is logged and shows Monaco's "No definition found"; it is asked again next time.
      const hits = await lookups.get(key)!.catch((e: unknown) => { console.warn('go to definition:', e); lookups.delete(key); return [] as CodeSpot[] })
      if (!hits.length) return null
      return [{ uri: standIn(hits), range: new monaco.Range(1, 1, 1, 1), originSelectionRange: new monaco.Range(position.lineNumber, word.startColumn, position.lineNumber, word.endColumn) }]
    }
  })
  monaco.editor.registerEditorOpener({
    openCodeEditor(source, resource) {
      const hits = resource.scheme === SCHEME ? results.get(resource.toString()) : undefined
      const host = hosts.get(source)
      if (!hits || !host) return false
      const pos = source.getPosition()
      if (hits.length === 1) goTo(source, hits[0])
      else if (pos) host.show({ title: `${hits.length} definitions`, hits, truncated: false, ...below(source, pos) })
      return true
    }
  })
}

// The server's definitions when it has some, else the search's.
async function definitions(model: monaco.editor.ITextModel, position: monaco.IPosition, f: FileOf, word: string): Promise<CodeSpot[]> {
  const fromServer = await serverDefinition(model, position).catch((e: unknown) => { console.warn('language server definition:', e); return null })
  return fromServer?.hits.length ? fromServer.hits : window.api.code.definition(f.root, f.path, word, position.lineNumber)
}

async function showReferences(ed: monaco.editor.ICodeEditor): Promise<void> {
  const host = hosts.get(ed)
  const pos = ed.getPosition()
  const model = ed.getModel()
  const word = pos ? model?.getWordAtPosition(pos) : null
  if (!host || !pos || !word || !model) return
  const fromServer = await serverReferences(model, pos).catch((e: unknown) => { console.warn('language server references:', e); return null })
  const { hits, truncated } = fromServer?.hits.length ? fromServer : await window.api.code.references(host.file.root, host.file.path, word.word)
  host.show({ title: `${hits.length}${truncated ? '+' : ''} references to ${word.word}`, hits, truncated, ...below(ed, pos) })
}

// Turns navigation on in one editor showing `file`. inPlace: the editor shows the working-tree file, so a jump inside
// the same file stays here (not the old side of a diff). Returns the undo for unmount.
export function attachGoTo(ed: monaco.editor.IStandaloneCodeEditor, file: FileOf, inPlace: boolean, show: (p: Peek) => void): () => void {
  const uri = ed.getModel()?.uri.toString()
  if (uri) files.set(uri, file)
  hosts.set(ed, { file, inPlace, show })
  const { KeyMod: M, KeyCode: K } = monaco
  ed.addAction({ id: 'signoff.references', label: 'Find references', keybindings: [M.Shift | K.F12], contextMenuGroupId: 'navigation', contextMenuOrder: 1.6, run: () => showReferences(ed) })
  ed.addAction({ id: 'signoff.back', label: 'Go back', keybindings: [M.CtrlCmd | K.BracketLeft, M.WinCtrl | K.Minus], run: () => step(ed, 'back') })
  ed.addAction({ id: 'signoff.forward', label: 'Go forward', keybindings: [M.CtrlCmd | K.BracketRight, M.WinCtrl | M.Shift | K.Minus], run: () => step(ed, 'forward') })
  return () => {
    if (uri) files.delete(uri)
    hosts.delete(ed)
  }
}
