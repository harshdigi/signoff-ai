// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import * as monaco from 'monaco-editor'
import type { LspDiagnostic, LspSpots } from '../../../shared/lsp'
import type { LspSession } from './lsp-client'
import { lspClients as clients, onLanguageServerOffers } from './lsp-offers'

// Language servers in the editor: a file view binds its model; definition and references (go-to.ts) and hover ask
// its server first. With no server for the file, these answer null and the search-based go-to-definition is used.
type Bound = { model: monaco.editor.ITextModel; root: string; session: LspSession | null; off: monaco.IDisposable | null }
const bound = new Map<string, Bound>() // model uri -> its file and server

window.api.lsp.onEvent((e) => {
  if (e.type === 'stopped') clients.stopped(e.key)
  else {
    const b = bound.get(monaco.Uri.parse(e.uri).toString())
    if (b) monaco.editor.setModelMarkers(b.model, 'lsp', e.diagnostics.map(marker))
  }
})

function marker(d: LspDiagnostic): monaco.editor.IMarkerData {
  const S = monaco.MarkerSeverity
  const severity = d.severity === 1 ? S.Error : d.severity === 2 ? S.Warning : d.severity === 3 ? S.Info : S.Hint
  return { severity, message: d.message, source: d.source, startLineNumber: d.range.start.line + 1, startColumn: d.range.start.character + 1, endLineNumber: d.range.end.line + 1, endColumn: d.range.end.character + 1 }
}

// The add-ons' servers changed (lsp-offers.ts): files bound without one look again.
onLanguageServerOffers(() => {
  for (const b of bound.values()) if (!b.session) attach(b)
})

function attach(b: Bound): void {
  const session = clients.sessionFor(b.root, b.model.getLanguageId())
  if (!session) return
  b.session = session
  const uri = b.model.uri.toString()
  session.open(uri, b.model.getLanguageId(), () => b.model.getValue())
  b.off = b.model.onDidChangeContent((e) => session.change(uri, e.changes.map((c) => ({
    range: { start: { line: c.range.startLineNumber - 1, character: c.range.startColumn - 1 }, end: { line: c.range.endLineNumber - 1, character: c.range.endColumn - 1 } },
    text: c.text
  }))))
}

// A file view's model (its uri is the file's own: file:///root/path). Returns the undo for unmount.
export function bindLanguageServer(model: monaco.editor.ITextModel, root: string): monaco.IDisposable {
  const uri = model.uri.toString()
  const b: Bound = { model, root, session: null, off: null }
  bound.set(uri, b)
  attach(b)
  return {
    dispose: () => {
      bound.delete(uri)
      b.off?.dispose()
      b.session?.close(uri)
      monaco.editor.setModelMarkers(model, 'lsp', [])
    }
  }
}

export function notifySaved(model: monaco.editor.ITextModel): void {
  bound.get(model.uri.toString())?.session?.saved(model.uri.toString())
}

const position = (model: monaco.editor.ITextModel, p: monaco.IPosition): unknown => ({ textDocument: { uri: model.uri.toString() }, position: { line: p.lineNumber - 1, character: p.column - 1 } })
const serving = (model: monaco.editor.ITextModel, cap: Parameters<LspSession['supports']>[0]): LspSession | null => {
  const s = bound.get(model.uri.toString())?.session
  return s?.running && s.supports(cap) ? s : null
}

// null: no running server can answer for this file.
export async function serverDefinition(model: monaco.editor.ITextModel, p: monaco.IPosition): Promise<LspSpots | null> {
  const s = serving(model, 'definitionProvider')
  return s ? s.locations('textDocument/definition', position(model, p)) : null
}

export async function serverReferences(model: monaco.editor.ITextModel, p: monaco.IPosition): Promise<LspSpots | null> {
  const s = serving(model, 'referencesProvider')
  return s ? s.locations('textDocument/references', { ...(position(model, p) as object), context: { includeDeclaration: true } }) : null
}

export type ServerSymbol = { name: string; kind: number; range: { start: { line: number }; end: { line: number } }; children?: ServerSymbol[] }
export async function serverSymbols(model: monaco.editor.ITextModel): Promise<ServerSymbol[] | null> {
  const s = serving(model, 'documentSymbolProvider')
  if (!s) return null
  const r = await s.request('textDocument/documentSymbol', { textDocument: { uri: model.uri.toString() } })
  // DocumentSymbol[] has range; the flat SymbolInformation[] has location.range.
  return Array.isArray(r) ? (r as (ServerSymbol & { location?: { range: ServerSymbol['range'] } })[]).map((x) => ({ ...x, range: x.range ?? x.location!.range })) : []
}

type Hover = { contents: unknown; range?: { start: { line: number; character: number }; end: { line: number; character: number } } }
const markdownOf = (c: unknown): monaco.IMarkdownString[] => {
  if (Array.isArray(c)) return c.flatMap(markdownOf)
  if (typeof c === 'string') return c ? [{ value: c }] : []
  if (c && typeof c === 'object' && 'value' in c) {
    const v = c as { value: string; language?: string; kind?: string }
    return [{ value: v.language ? `\`\`\`${v.language}\n${v.value}\n\`\`\`` : v.value }]
  }
  return []
}

let hoverOn = false
// Hover from a running server, for every language (registered once, when the editor services start).
export function registerServerHover(): void {
  if (hoverOn) return
  hoverOn = true
  monaco.languages.registerHoverProvider('*', {
    async provideHover(model, p) {
      const s = serving(model, 'hoverProvider')
      if (!s) return null
      const h = await s.request('textDocument/hover', position(model, p)).catch((e: unknown) => { console.warn('hover:', e); return null }) as Hover | null
      const contents = h ? markdownOf(h.contents) : []
      if (!contents.length) return null
      const r = h!.range
      return { contents, ...(r ? { range: new monaco.Range(r.start.line + 1, r.start.character + 1, r.end.line + 1, r.end.character + 1) } : {}) }
    }
  })
}
