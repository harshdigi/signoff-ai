// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import type { AddonEventName, AddonEvents, DecisionSnapshot, Disposable, FileIconResult, LanguageContribution } from '../../../shared/addon-api'
import { errText } from '../ide/types'
import { parseAddonChord } from './chords'
import {
  ACTIVATE_TIMEOUT_MS, HEARTBEAT_MISSES, HEARTBEAT_MS, MAX_BAD_MESSAGES, MAX_BYTES_PER_SECOND, MAX_ICON_BATCH, MAX_REGISTRATIONS, STOP_TIMEOUT_MS,
  cardLines, decisionFor, eventFor, iconResult, parseFrameMessage, RateLimiter, type FrameMessage, type FrameMethod, type HostMessage, type LookTokens
} from './frame-protocol'
import type { AddonRegistry, CardStore } from './registry'
import { contribute, type ContributeDeps, type EventBus } from './signoff-api'

// The page's end of one add-on's frame (SIGNOFF-61). Pure: the port and the clock come in, so tests need no DOM.
// - One session per frame the page made. The add-on's id is fixed here, when the page makes the frame; nothing a
//   message says can change whose call it is.
// - Every message is rate-limited, then checked (frame-protocol.ts), then answered. What an add-on registers
//   becomes data in the registry, or a function of the page that posts back to the frame.
// - Calls that touch the Mac (files, programs, settings) go on to the main process with this session's id; main
//   checks the approved permissions itself (main/addon-broker.ts).
export type Transport = { post(msg: HostMessage): void; close(): void }
export type Timers = { now(): number; set(fn: () => void, ms: number): unknown; clear(t: unknown): void }
export type MainCall = (addonId: string, method: 'files.read' | 'process.checkLanguageServers' | 'settings.set', args: unknown[]) => Promise<unknown>
export type SessionDeps = ContributeDeps & {
  registry: AddonRegistry
  events: EventBus
  cards: CardStore
  call: MainCall
  timers: Timers
  heartbeat: boolean   // ping the frame and count missed answers (off in tests that have no clock to spare)
}
// onError: an error of the add-on's own code (counts as a crash). onAbuse: it broke the rules; switch it off now.
export type SessionHooks = { onError(message: string): void; onAbuse(reason: string): void }

export const MAX_ICON_CACHE = 5000
const iconKey = (path: string, isFolder: boolean): string => `${isFolder ? 'd' : 'f'}:${path}`

// The page's copy of one file icon provider's answers. lookup is what the lists call while drawing: null until the
// frame has answered for that path, then the answer (which may also be null: "no icon from me").
class IconCache {
  private known = new Map<string, FileIconResult>()
  private asked = new Set<string>()
  private queue: [string, boolean][] = []
  private sent = new Map<number, [string, boolean][]>()
  private timer: unknown = null
  private seq = 0

  constructor(private handle: number, private post: (m: HostMessage) => void, private timers: Timers, private onAnswer: () => void) {}

  lookup = (path: string, isFolder: boolean): FileIconResult => {
    const k = iconKey(path, isFolder)
    const have = this.known.get(k)
    if (have !== undefined || this.asked.has(k)) return have ?? null
    this.asked.add(k)
    this.queue.push([path, isFolder])
    this.timer ??= this.timers.set(() => this.flush(), 0)
    return null
  }

  answer(n: number, results: unknown[]): boolean {
    const items = this.sent.get(n)
    if (!items) return false
    this.sent.delete(n)
    items.forEach(([path, isFolder], i) => {
      const k = iconKey(path, isFolder)
      this.asked.delete(k)
      if (this.known.size >= MAX_ICON_CACHE) this.known.delete(this.known.keys().next().value as string)
      this.known.set(k, iconResult(results[i]))
    })
    this.onAnswer()
    return true
  }

  dispose(): void {
    if (this.timer !== null) this.timers.clear(this.timer)
    this.timer = null
    this.queue = []
    this.sent.clear()
  }

  private flush(): void {
    this.timer = null
    while (this.queue.length) {
      const items = this.queue.splice(0, MAX_ICON_BATCH)
      const n = ++this.seq
      this.sent.set(n, items)
      this.post({ t: 'icons', n, h: this.handle, items })
    }
  }
}

export class FrameSession {
  readonly activated: Promise<void>
  private handles = new Map<number, Disposable>()
  private icons = new Map<number, IconCache>()
  private sections = new Set<number>()
  private views = new Set<number>()
  private limiter: RateLimiter
  private bad = 0
  private bytes = 0
  private bytesSince = 0
  private ended = false
  private state: 'starting' | 'ready' | 'failed' = 'starting'
  private settle!: { resolve: () => void; reject: (e: Error) => void }
  private startTimer: unknown
  private beat: unknown = null
  private misses = 0
  private whenStopped: (() => void) | null = null
  private contributor
  private boardRead: boolean

  // granted: the permissions main says you approved for this add-on (AddonInfo.granted), fixed for the frame's life.
  constructor(readonly addon: { id: string; name: string; granted: readonly string[] }, private transport: Transport, private deps: SessionDeps, private hooks: SessionHooks) {
    this.contributor = contribute(addon.id, deps)
    this.boardRead = addon.granted.includes('board.read')
    this.limiter = new RateLimiter(deps.timers.now())
    this.activated = new Promise<void>((resolve, reject) => { this.settle = { resolve, reject } })
    this.activated.catch(() => {}) // also read by the runtime; never an unhandled rejection
    this.startTimer = deps.timers.set(() => this.failStart(`it did not start within ${ACTIVATE_TIMEOUT_MS / 1000} seconds`), ACTIVATE_TIMEOUT_MS)
    if (deps.heartbeat) this.beat = deps.timers.set(() => this.ping(), HEARTBEAT_MS)
  }

  // A message from this frame's port. Never throws.
  receive(raw: unknown): void {
    if (this.ended) return
    this.misses = 0
    try {
      const taken = this.limiter.take(this.deps.timers.now())
      if (taken === 'flood') return this.violation('it flooded the app with messages')
      if (taken === 'throttled') return this.refuse(raw, 'too many messages at once: slow down')
      const parsed = parseFrameMessage(raw)
      const now = this.deps.timers.now()
      if (now - this.bytesSince >= 1000) { this.bytesSince = now; this.bytes = 0 }
      this.bytes += parsed.size
      if (this.bytes > MAX_BYTES_PER_SECOND) return this.violation(`it sent more than ${MAX_BYTES_PER_SECOND / 1024 / 1024} MB within a second`)
      if (!parsed.ok) {
        if (parsed.fatal) return this.violation(`it sent ${parsed.reason}`)
        if (parsed.n !== null) this.transport.post({ t: 'err', n: parsed.n, e: parsed.reason })
        if (++this.bad > MAX_BAD_MESSAGES) this.violation(`it kept sending messages the app refuses (${parsed.reason})`)
        return
      }
      this.handle(parsed.msg)
    } catch (e) {
      // A message this code did not expect to fail on. It is the frame's message that did it: the add-on goes off,
      // the page carries on.
      console.error(`add-on ${this.addon.id}: a message could not be handled`, e)
      this.violation('it sent a message the app could not handle')
    }
  }

  // The page's own actions on this add-on's parts.
  runCommand(handle: number): void { this.post({ t: 'run', h: handle }) }
  showView(handle: number): void { if (this.views.has(handle)) this.post({ t: 'view', h: handle, show: true }) }
  hideView(handle: number): void { if (this.views.has(handle)) this.post({ t: 'view', h: handle, show: false }) }
  // What the card says goes to the frame only with board.read; else the card's id and status, nothing it says.
  card(section: number, key: string, decision: DecisionSnapshot): void { if (this.sections.has(section)) this.post({ t: 'card', h: section, key, d: decisionFor(decision, this.boardRead) }) }
  cardGone(section: number, key: string): void {
    this.deps.cards.drop(this.addon.id, section, key)
    if (this.sections.has(section)) this.post({ t: 'cardGone', h: section, key })
  }
  look(tokens: LookTokens): void { this.post({ t: 'look', tokens }) }

  // Asks the add-on to deactivate, waits a moment for it, then removes everything it registered.
  async stop(): Promise<void> {
    if (this.ended) return
    if (this.state === 'ready') {
      await new Promise<void>((resolve) => {
        const timer = this.deps.timers.set(resolve, STOP_TIMEOUT_MS)
        this.whenStopped = () => { this.deps.timers.clear(timer); resolve() }
        this.post({ t: 'stop' })
      })
    }
    this.end()
  }

  // Everything it registered is removed and the port is closed. Safe to call twice.
  end(): void {
    if (this.ended) return
    this.ended = true
    this.deps.timers.clear(this.startTimer)
    if (this.beat !== null) this.deps.timers.clear(this.beat)
    for (const d of [...this.handles.values()].reverse()) {
      try { d.dispose() } catch (e) { console.error(`add-on ${this.addon.id}: could not remove one of its parts`, e) }
    }
    this.handles.clear()
    this.deps.cards.drop(this.addon.id)
    this.transport.close()
    if (this.state === 'starting') this.settle.reject(new Error('it was stopped before it started'))
    this.whenStopped?.()
  }

  get size(): number {
    return this.handles.size
  }

  private post(msg: HostMessage): void {
    if (!this.ended) this.transport.post(msg)
  }

  private refuse(raw: unknown, reason: string): void {
    const n = (raw as { t?: unknown; n?: unknown } | null)?.t === 'call' ? (raw as { n?: unknown }).n : null
    if (typeof n === 'number' && Number.isInteger(n) && n > 0) this.transport.post({ t: 'err', n, e: reason })
  }

  // It broke the frame's rules (seen here, or by the page: it left its page, took the keyboard while hidden).
  // The session ends at once and the add-on is switched off.
  violation(reason: string): void {
    if (this.ended) return
    if (this.state === 'starting') { this.state = 'failed'; this.settle.reject(new Error(reason)) }
    this.end()
    this.hooks.onAbuse(reason)
  }

  private failStart(reason: string): void {
    if (this.ended || this.state !== 'starting') return
    this.state = 'failed'
    this.settle.reject(new Error(reason))
    this.end()
  }

  private ping(): void {
    if (this.ended) return
    if (this.state === 'ready' && ++this.misses > HEARTBEAT_MISSES) return this.violation(`it stopped answering for ${(HEARTBEAT_MISSES * HEARTBEAT_MS) / 1000} seconds`)
    this.post({ t: 'ping' })
    this.beat = this.deps.timers.set(() => this.ping(), HEARTBEAT_MS)
  }

  private handle(msg: FrameMessage): void {
    switch (msg.t) {
      case 'pong': return
      case 'stopped': return void this.whenStopped?.()
      case 'ready':
        if (this.state !== 'starting') return
        this.state = 'ready'
        this.deps.timers.clear(this.startTimer)
        return this.settle.resolve()
      case 'failed': return this.failStart(msg.e)
      case 'error':
        // Before "ready" the start itself reports; an error then is part of a failed start.
        if (this.state === 'ready') this.hooks.onError(msg.e)
        return
      case 'iconsDone':
        for (const cache of this.icons.values()) if (cache.answer(msg.n, msg.r)) return
        return
      case 'call': {
        const { n, m, a } = msg
        let result: unknown
        try {
          result = this.call(m, a)
        } catch (e) {
          return this.post({ t: 'err', n, e: errText(e) })
        }
        if (result instanceof Promise) result.then((v) => this.post({ t: 'ok', n, v }), (e: unknown) => this.post({ t: 'err', n, e: errText(e) }))
        else this.post({ t: 'ok', n, v: result })
      }
    }
  }

  // One checked call. Returns its answer (or a promise of it); throws the reason it is refused.
  private call(m: FrameMethod, a: unknown[]): unknown {
    const id = this.addon.id
    const { registry } = this.deps
    switch (m) {
      case 'commands.register': {
        const [h, cmd, title] = a as [number, string, string]
        return this.keep(h, registry.add('commands', { addon: id, id: cmd, title, run: () => this.runCommand(h) }))
      }
      case 'keys.bind': {
        const [h, chord, commandId] = a as [number, string, string]
        parseAddonChord(chord)
        return this.keep(h, registry.add('keys', { addon: id, chord, commandId }))
      }
      case 'views.registerSide': {
        const [h, view] = a as [number, { id: string; title: string }]
        this.free(h)
        this.views.add(h)
        const entry = registry.add('sideViews', { addon: id, view: { id: view.id, title: view.title }, handle: h })
        return this.keep(h, { dispose: () => { this.views.delete(h); entry.dispose() } })
      }
      case 'events.on': {
        const [h, event] = a as [number, AddonEventName]
        return this.keep(h, this.deps.events.on(event, (p) => this.post({ t: 'event', h, p: eventFor(event, p as AddonEvents[typeof event], this.boardRead) })))
      }
      case 'fileIcons.register': {
        const [h] = a as [number]
        this.free(h)
        const cache = new IconCache(h, (msg) => this.post(msg), this.deps.timers, () => registry.touch())
        this.icons.set(h, cache)
        const entry = registry.add('fileIcons', { addon: id, provider: cache.lookup })
        return this.keep(h, { dispose: () => { this.icons.delete(h); cache.dispose(); entry.dispose() } })
      }
      case 'fileIcons.registerTheme': {
        const [h, theme, base] = a as [number, unknown, string]
        this.free(h)
        return this.keep(h, this.contributor.iconTheme(theme, base))
      }
      case 'fileIcons.useBuiltinTheme': {
        const [h, which] = a as [number, string]
        this.free(h)
        return this.keep(h, this.contributor.builtinIconTheme(which))
      }
      case 'editor.registerTheme': {
        const [h, name, data, use] = a as [number, string, unknown, 'dark' | 'light' | null]
        this.free(h)
        return this.keep(h, this.contributor.editorTheme(name, data, use))
      }
      case 'editor.registerLanguage': {
        const [h, language] = a as [number, LanguageContribution]
        this.free(h)
        return this.keep(h, this.contributor.language(language))
      }
      case 'decisions.registerCardSection': {
        const [h] = a as [number]
        this.free(h)
        this.sections.add(h)
        const entry = registry.add('cardSections', { addon: id, name: this.addon.name.slice(0, 60), section: h })
        return this.keep(h, { dispose: () => { this.sections.delete(h); this.deps.cards.drop(id, h); entry.dispose() } })
      }
      case 'card.update': {
        const [h, key, lines] = a as [number, string, unknown]
        if (!this.sections.has(h)) throw new Error('no such card section')
        this.deps.cards.set(id, h, key, cardLines(lines))
        return undefined
      }
      case 'dispose': {
        const [h] = a as [number]
        const d = this.handles.get(h)
        this.handles.delete(h)
        d?.dispose()
        return undefined
      }
      // The Mac: the main process decides, by this session's id and what you approved for it.
      case 'settings.set': return this.deps.call(id, 'settings.set', a).then(() => undefined)
      case 'files.read': return this.deps.call(id, 'files.read', a)
      case 'process.checkLanguageServers': return this.deps.call(id, 'process.checkLanguageServers', a)
    }
  }

  // A handle the frame picked must be new, and there is a ceiling on how many it may hold.
  private free(h: number): void {
    if (this.handles.has(h)) throw new Error(`handle ${h} is already in use`)
    if (this.handles.size >= MAX_REGISTRATIONS) throw new Error(`an add-on may register at most ${MAX_REGISTRATIONS} things`)
  }

  private keep(h: number, d: Disposable): undefined {
    if (this.handles.has(h) || this.handles.size >= MAX_REGISTRATIONS) {
      d.dispose()
      this.free(h)
    }
    this.handles.set(h, d)
    return undefined
  }
}
