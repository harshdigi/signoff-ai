// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import type { AddonsState, LanguageServerSpec } from '../../../shared/addon-api'
import type { LspLocationRequest, LspNotification, LspOpened, LspRequest, LspSpots } from '../../../shared/lsp'
import { APP_SERVERS, type LanguagesState } from '../../../shared/language-servers'

// The window's side of a language server (main/lsp-host.ts runs it). Pure: the IPC comes in as a transport.
// - A session is one server for one repo root. It starts when its first document opens, and keeps the documents
//   open in the editor, so when main stops the server (idle, crash) the next call starts it again and re-opens them.
// - Edits are sent as the server asks: none, the whole text, or just the changes.
export type LspTransport = {
  // addonId: the add-on that declares the server, or APP_SERVERS for one of the app's own.
  open(addonId: string, serverId: string, root: string): Promise<LspOpened>
  request(key: string, method: LspRequest, params: unknown): Promise<unknown>
  locations(key: string, method: LspLocationRequest, params: unknown): Promise<LspSpots>
  notify(key: string, method: LspNotification, params: unknown): Promise<void>
}
export type ServerOffer = { addonId: string; spec: LanguageServerSpec }
export type TextChange = { range: { start: { line: number; character: number }; end: { line: number; character: number } }; text: string }
type Doc = { uri: string; languageId: string; version: number; text: () => string }
type Capability = 'definitionProvider' | 'referencesProvider' | 'hoverProvider' | 'documentSymbolProvider'

// The servers ready add-ons declare (none in safe mode), in add-on order.
export function serversIn(state: AddonsState | null): ServerOffer[] {
  if (!state || state.safeMode) return []
  return state.addons.filter((a) => a.status === 'ready').flatMap((a) => (a.manifest?.languageServers ?? []).map((spec) => ({ addonId: a.id, spec })))
}

// The app's own servers that are on (you allowed the program; main/language-servers.ts), as offers owned by the app.
export function appServers(state: LanguagesState | null): ServerOffer[] {
  return (state?.languages ?? []).flatMap((l) => (l.status === 'on' && l.server
    ? [{ addonId: APP_SERVERS, spec: { id: l.server.id, languages: l.languages, command: l.server.command, args: l.server.args } }] : []))
}

const NOT_RUNNING = /is not running/

export class LspSession {
  private key: string | null = null
  private caps: Record<string, unknown> = {}
  private opening: Promise<string> | null = null
  private docs = new Map<string, Doc>()

  constructor(private t: LspTransport, readonly offer: ServerOffer, readonly root: string, private onError: (e: unknown) => void) {}

  get running(): string | null {
    return this.key
  }

  get empty(): boolean {
    return this.docs.size === 0
  }

  supports(cap: Capability): boolean {
    return !!this.key && !!this.caps[cap]
  }

  open(uri: string, languageId: string, text: () => string): void {
    const doc = { uri, languageId, version: 1, text }
    this.docs.set(uri, doc)
    if (this.key) this.send('textDocument/didOpen', { textDocument: { uri, languageId, version: doc.version, text: text() } })
    else this.ensure().catch(this.onError) // re-opens every document, this one included
  }

  change(uri: string, changes: TextChange[]): void {
    const doc = this.docs.get(uri)
    if (!doc) return
    doc.version++
    if (!this.key) return // the next start opens it with its text as it is then
    const kind = syncKind(this.caps.textDocumentSync)
    if (kind === 0) return
    const contentChanges = kind === 2 ? changes : [{ text: doc.text() }]
    this.send('textDocument/didChange', { textDocument: { uri, version: doc.version }, contentChanges })
  }

  saved(uri: string): void {
    const doc = this.docs.get(uri)
    const sync = this.caps.textDocumentSync
    const save = typeof sync === 'object' && sync ? (sync as { save?: boolean | { includeText?: boolean } }).save : undefined
    if (!doc || !this.key || !save) return
    const withText = typeof save === 'object' && save.includeText
    this.send('textDocument/didSave', { textDocument: { uri }, ...(withText ? { text: doc.text() } : {}) })
  }

  close(uri: string): void {
    if (!this.docs.delete(uri) || !this.key) return
    this.send('textDocument/didClose', { textDocument: { uri } })
  }

  // Main stopped the server: the next call starts it again.
  stopped(): void {
    this.key = null
  }

  request(method: LspRequest, params: unknown): Promise<unknown> {
    return this.call((key) => this.t.request(key, method, params))
  }

  locations(method: LspLocationRequest, params: unknown): Promise<LspSpots> {
    return this.call((key) => this.t.locations(key, method, params))
  }

  ensure(): Promise<string> {
    if (this.key) return Promise.resolve(this.key)
    this.opening ??= this.t.open(this.offer.addonId, this.offer.spec.id, this.root).then((o) => {
      this.key = o.key
      this.caps = o.capabilities
      for (const d of this.docs.values()) this.send('textDocument/didOpen', { textDocument: { uri: d.uri, languageId: d.languageId, version: d.version, text: d.text() } })
      return o.key
    }).finally(() => { this.opening = null })
    return this.opening
  }

  // A call that finds the server gone (stopped between two calls) starts it once more and tries again.
  private async call<T>(fn: (key: string) => Promise<T>): Promise<T> {
    const key = await this.ensure()
    try {
      return await fn(key)
    } catch (e) {
      if (!NOT_RUNNING.test(String(e))) throw e
      this.stopped()
      return fn(await this.ensure())
    }
  }

  private send(method: LspNotification, params: unknown): void {
    const key = this.key!
    this.t.notify(key, method, params).catch((e: unknown) => {
      if (NOT_RUNNING.test(String(e))) { if (this.key === key) this.stopped() } else this.onError(e)
    })
  }
}

// textDocumentSync: a number, or { change }. 0 none, 1 whole text, 2 changes; missing means none.
function syncKind(sync: unknown): 0 | 1 | 2 {
  const n = typeof sync === 'number' ? sync : typeof sync === 'object' && sync ? (sync as { change?: number }).change : 0
  return n === 1 || n === 2 ? n : 0
}

// Sessions by (owner, server, root): the first offer that serves the language. An add-on's server comes before the
// app's own for the same language (lsp-offers.ts orders them).
export class LspClients {
  private sessions = new Map<string, LspSession>()
  private offers: ServerOffer[] = []

  constructor(private t: LspTransport, private onError: (e: unknown) => void) {}

  setOffers(offers: ServerOffer[]): void {
    this.offers = offers
    const live = new Set(offers.map((o) => `${o.addonId}/${o.spec.id}/${o.spec.command} ${o.spec.args.join(' ')}`))
    for (const [k, s] of this.sessions) if (!live.has(`${s.offer.addonId}/${s.offer.spec.id}/${s.offer.spec.command} ${s.offer.spec.args.join(' ')}`)) this.sessions.delete(k)
  }

  sessionFor(root: string, languageId: string): LspSession | null {
    const offer = this.offers.find((o) => o.spec.languages.includes(languageId))
    if (!offer) return null
    const k = `${offer.addonId}/${offer.spec.id}@${root}`
    let s = this.sessions.get(k)
    if (!s) this.sessions.set(k, (s = new LspSession(this.t, offer, root, this.onError)))
    return s
  }

  stopped(key: string): void {
    for (const s of this.sessions.values()) if (s.running === key) s.stopped()
  }
}
