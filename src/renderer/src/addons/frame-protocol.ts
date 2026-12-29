// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import type { AddonEventName, AddonEvents, CardLine, DecisionSnapshot, FileIconResult } from '../../../shared/addon-api'

// The messages between the app's page and an add-on's frame (SIGNOFF-61). Pure: no DOM.
// - The frame is not trusted. Everything it sends is checked here before the page acts on it: the shape, the
//   method name, each argument, and the size.
// - Who is speaking is never read from a message: the page knows it from the port it made for that frame.
// - Limits below are the whole budget of one add-on; passing them switches the add-on off.
export const MAX_MESSAGE_BYTES = 4 * 1024 * 1024   // one message, measured as it arrives (a VS Code grammar is well under 1 MB)
export const MAX_DEPTH = 64
export const MAX_REGISTRATIONS = 2000             // things one add-on may have registered at a time
export const MAX_BAD_MESSAGES = 20                // malformed or refused-as-unknown messages before it is switched off
export const MAX_TITLE_CHARS = 120
export const MAX_ID_CHARS = 100
export const MAX_CARD_LINES = 12
export const MAX_CARD_LINE_CHARS = 300
export const MAX_ICON_BATCH = 200                 // paths asked of a file icon provider in one message
export const MAX_SVG_CHARS = 16 * 1024
export const ACTIVATE_TIMEOUT_MS = 15_000         // a frame that has not said "ready" by then failed to start
export const STOP_TIMEOUT_MS = 2_000              // how long deactivate may take before the frame is removed anyway
export const HEARTBEAT_MS = 5_000                 // a ping this often; HEARTBEAT_MISSES unanswered in a row: it hangs
export const HEARTBEAT_MISSES = 3
// Messages from one frame: `burst` at once, then `perSecond`. More are dropped (throttled); `floodDrops` dropped
// without a quiet moment in between switches the add-on off.
export const RATE_LIMIT = { burst: 600, perSecond: 200, floodDrops: 2000 } as const
// And by size: more than this from one frame within a second switches the add-on off (large messages are copied
// into the page before anything can refuse them).
export const MAX_BYTES_PER_SECOND = 16 * 1024 * 1024

// Where add-on frames sit in the window: one layer, below everything the app floats over its content (menus,
// dialogs, notices, the decision and permission cards in them all have a z-index above this; css test). An add-on
// cannot move, resize or raise its frame: the page lays it over its side view's area and nowhere else.
export const FRAME_LAYER_Z_INDEX = 0

export const FRAME_METHODS = [
  'commands.register', 'keys.bind', 'views.registerSide', 'settings.set', 'events.on',
  'fileIcons.register', 'fileIcons.registerTheme', 'fileIcons.useBuiltinTheme',
  'editor.registerTheme', 'editor.registerLanguage', 'decisions.registerCardSection', 'card.update',
  'files.read', 'process.checkLanguageServers', 'dispose'
] as const
export type FrameMethod = (typeof FRAME_METHODS)[number]
export const ADDON_EVENT_NAMES: readonly AddonEventName[] = ['sessionStarted', 'turnEnded', 'reviewPosted', 'fileOpened']

export type FrameMessage =
  | { t: 'call'; n: number; m: FrameMethod; a: unknown[] }
  | { t: 'ready' } | { t: 'pong' } | { t: 'stopped' }
  | { t: 'failed'; e: string } | { t: 'error'; e: string }
  | { t: 'iconsDone'; n: number; r: unknown[] }

export type LookTokens = { dark: boolean; vars: Record<string, string> }
// frameUrl: the frame the page made. The bootstrap starts only when that is the page it runs in.
export type FrameInit = { id: string; version: string; apiVersion: number; entry: string; frameUrl: string; permissions: string[]; settings: Record<string, unknown> }
export type HostMessage =
  | { t: 'ok'; n: number; v: unknown } | { t: 'err'; n: number; e: string }
  | { t: 'run'; h: number } | { t: 'event'; h: number; p: unknown }
  | { t: 'icons'; n: number; h: number; items: [string, boolean][] }
  | { t: 'view'; h: number; show: boolean }
  | { t: 'card'; h: number; key: string; d: unknown } | { t: 'cardGone'; h: number; key: string }
  | { t: 'look'; tokens: LookTokens } | { t: 'ping' } | { t: 'stop' }

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v > 0 && v <= Number.MAX_SAFE_INTEGER
const isText = (v: unknown, max: number): v is string => typeof v === 'string' && v.length > 0 && v.length <= max

// The size of a value as it arrived. Infinity: over `limit` or too deep. NOT_PLAIN: it holds something that is not
// plain data (the page takes null, booleans, numbers, strings, arrays, plain objects and RegExp, nothing else).
export const NOT_PLAIN = -1
export function measure(value: unknown, limit = MAX_MESSAGE_BYTES): number {
  let size = 0
  let plain = true
  const walk = (v: unknown, depth: number): boolean => {
    if (depth > MAX_DEPTH) return false
    if (v === null || v === undefined || typeof v === 'boolean') size += 4
    else if (typeof v === 'number') size += 8
    else if (typeof v === 'string') size += v.length * 2
    else if (v instanceof RegExp) size += v.source.length * 2 + 8
    else if (Array.isArray(v)) {
      size += 8
      for (const x of v) if (size > limit || !walk(x, depth + 1)) return false
    } else if (typeof v === 'object' && (Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null)) {
      size += 8
      for (const k of Object.keys(v)) {
        size += k.length * 2
        if (size > limit || !walk((v as Record<string, unknown>)[k], depth + 1)) return false
      }
    } else {
      plain = false
      return false
    }
    return size <= limit
  }
  const fits = walk(value, 0)
  return !plain ? NOT_PLAIN : fits ? size : Infinity
}

// Each method's arguments, checked one by one. A string is why they are refused.
const ARGS: Record<FrameMethod, (a: unknown[]) => string | null> = {
  'commands.register': (a) => (a.length === 3 && isCount(a[0]) && isText(a[1], MAX_ID_CHARS) && isText(a[2], MAX_TITLE_CHARS) ? null : 'needs an id and a title (text, not too long)'),
  'keys.bind': (a) => (a.length === 3 && isCount(a[0]) && isText(a[1], 60) && isText(a[2], MAX_ID_CHARS) ? null : 'needs a chord and a command id'),
  'views.registerSide': (a) => (a.length === 2 && isCount(a[0]) && isObject(a[1]) && isText(a[1].id, MAX_ID_CHARS) && isText(a[1].title, MAX_TITLE_CHARS) ? null : 'needs an id and a title'),
  'settings.set': (a) => (a.length === 2 && isText(a[0], MAX_ID_CHARS) ? null : 'needs a key'),
  'events.on': (a) => (a.length === 2 && isCount(a[0]) && (ADDON_EVENT_NAMES as readonly unknown[]).includes(a[1]) ? null : `needs one of the events ${ADDON_EVENT_NAMES.join(', ')}`),
  'fileIcons.register': (a) => (a.length === 1 && isCount(a[0]) ? null : 'needs nothing more'),
  'fileIcons.registerTheme': (a) => (a.length === 3 && isCount(a[0]) && isObject(a[1]) && isText(a[2], 400) ? null : 'needs a theme object and your asset folder URL'),
  'fileIcons.useBuiltinTheme': (a) => (a.length === 2 && isCount(a[0]) && isText(a[1], 40) ? null : 'needs a theme id'),
  'editor.registerTheme': (a) => (a.length === 4 && isCount(a[0]) && isText(a[1], MAX_TITLE_CHARS) && isObject(a[2]) && (a[3] === null || a[3] === 'dark' || a[3] === 'light') ? null : 'needs a name, a theme object and use: "dark" or "light"'),
  'editor.registerLanguage': (a) => (a.length === 2 && isCount(a[0]) && languageProblem(a[1]) === null ? null : `needs a language: ${languageProblem(a[1]) ?? ''}`),
  'decisions.registerCardSection': (a) => (a.length === 1 && isCount(a[0]) ? null : 'needs nothing more'),
  'card.update': (a) => (a.length === 3 && isCount(a[0]) && isText(a[1], 200) && Array.isArray(a[2]) ? null : 'needs a section, a card and lines'),
  'files.read': (a) => (a.length === 2 && isText(a[0], 4096) && isText(a[1], 4096) ? null : 'needs a root and a path'),
  'process.checkLanguageServers': (a) => (a.length === 0 ? null : 'takes nothing'),
  dispose: (a) => (a.length === 1 && isCount(a[0]) ? null : 'needs what to dispose')
}

function languageProblem(v: unknown): string | null {
  if (!isObject(v)) return 'an object'
  if (!isText(v.id, MAX_ID_CHARS)) return 'id is missing'
  const texts = (x: unknown): boolean => Array.isArray(x) && x.length <= 200 && x.every((e) => isText(e, 200))
  if (!texts(v.extensions)) return 'extensions must be a list of file endings'
  if (v.filenames !== undefined && !texts(v.filenames)) return 'filenames must be a list of file names'
  if (v.textmate !== undefined && !(isObject(v.textmate) && isText(v.textmate.scopeName, 200) && isObject(v.textmate.grammar))) return 'textmate needs a scopeName and a grammar object'
  if (v.monarch !== undefined && !isObject(v.monarch)) return 'monarch must be an object'
  if (v.configuration !== undefined && !isObject(v.configuration)) return 'configuration must be an object'
  return null
}

// fatal: the message alone is reason to switch the add-on off (too large). size: as measure() counted it.
export type Parsed = ({ ok: true; msg: FrameMessage } | { ok: false; reason: string; fatal: boolean; n: number | null }) & { size: number }

export function parseFrameMessage(raw: unknown): Parsed {
  const size = measure(raw)
  const checked = check(raw, size)
  return { ...checked, size: size === Infinity ? MAX_MESSAGE_BYTES : Math.max(size, 0) }
}

function check(raw: unknown, size: number): { ok: true; msg: FrameMessage } | { ok: false; reason: string; fatal: boolean; n: number | null } {
  if (size === Infinity) return { ok: false, reason: `a message larger than ${MAX_MESSAGE_BYTES / 1024 / 1024} MB`, fatal: true, n: null }
  if (!isObject(raw) || typeof raw.t !== 'string') return { ok: false, reason: 'a message without a type', fatal: false, n: null }
  const n = isCount(raw.n) ? raw.n : null
  if (size === NOT_PLAIN) return { ok: false, reason: 'only plain data can be sent to the app (no Map, Set, Date, binary data)', fatal: false, n }
  switch (raw.t) {
    case 'ready': case 'pong': case 'stopped':
      return { ok: true, msg: { t: raw.t } }
    case 'failed': case 'error':
      return { ok: true, msg: { t: raw.t, e: typeof raw.e === 'string' ? raw.e.slice(0, 500) : 'an error it did not describe' } }
    case 'iconsDone':
      return n !== null && Array.isArray(raw.r) && raw.r.length <= MAX_ICON_BATCH ? { ok: true, msg: { t: 'iconsDone', n, r: raw.r } } : { ok: false, reason: 'a malformed icon answer', fatal: false, n: null }
    case 'call': {
      if (n === null) return { ok: false, reason: 'a call without a number', fatal: false, n: null }
      if (typeof raw.m !== 'string' || !(FRAME_METHODS as readonly string[]).includes(raw.m)) return { ok: false, reason: `unknown method ${typeof raw.m === 'string' ? raw.m.slice(0, 60) : `(${typeof raw.m})`}`, fatal: false, n }
      if (!Array.isArray(raw.a)) return { ok: false, reason: `${raw.m}: arguments must be a list`, fatal: false, n }
      const m = raw.m as FrameMethod
      const bad = ARGS[m](raw.a)
      return bad ? { ok: false, reason: `${m} ${bad}`, fatal: false, n } : { ok: true, msg: { t: 'call', n, m, a: raw.a } }
    }
    default:
      return { ok: false, reason: `unknown message type ${raw.t.slice(0, 40)}`, fatal: false, n }
  }
}

// What an add-on is told of the board and the editor (SIGNOFF-61): everything with the board.read permission; without
// it the same events and cards, emptied of what they say. Ids, statuses and the timing stay.
export function eventFor<E extends AddonEventName>(name: E, payload: AddonEvents[E], boardRead: boolean): AddonEvents[E] {
  if (boardRead) return payload
  if (name === 'sessionStarted') return { ...(payload as AddonEvents['sessionStarted']), title: null } as AddonEvents[E]
  if (name === 'fileOpened') return { root: '', path: '' } as AddonEvents[E]
  return payload
}
export const decisionFor = (d: DecisionSnapshot, boardRead: boolean): DecisionSnapshot =>
  boardRead ? d : { id: d.id, question: '', options: [], status: d.status, session: d.session, answer: null }

// What the page shows on a card for an add-on: plain text lines, cut to size. Anything else is dropped.
export function cardLines(raw: unknown): CardLine[] {
  if (!Array.isArray(raw)) return []
  const kinds = ['text', 'heading', 'code', 'item']
  const out: CardLine[] = []
  for (const l of raw) {
    if (out.length >= MAX_CARD_LINES) break
    if (!isObject(l) || typeof l.text !== 'string' || !l.text.trim()) continue
    out.push({ kind: kinds.includes(l.kind as string) ? (l.kind as CardLine['kind']) : 'text', text: l.text.slice(0, MAX_CARD_LINE_CHARS) })
  }
  return out
}

// One answer of a file icon provider, as the app's lists may use it: inline SVG (shown as an <img>, so nothing in it
// runs) or a URL, which registry.ts accepts only when it is the add-on's own or a data: image.
export function iconResult(raw: unknown): FileIconResult {
  if (!isObject(raw)) return null
  if (typeof raw.svg === 'string' && raw.svg.length <= MAX_SVG_CHARS) return { svg: raw.svg }
  if (typeof raw.url === 'string' && raw.url.length <= MAX_SVG_CHARS * 2) return { url: raw.url }
  return null
}

export type Taken = 'ok' | 'throttled' | 'flood'

// A token bucket per frame. Pure: the clock comes in.
export class RateLimiter {
  private tokens: number
  private last: number
  private dropped = 0

  constructor(now: number, private cfg: { burst: number; perSecond: number; floodDrops: number } = RATE_LIMIT) {
    this.tokens = cfg.burst
    this.last = now
  }

  take(now: number): Taken {
    this.tokens = Math.min(this.cfg.burst, this.tokens + ((now - this.last) / 1000) * this.cfg.perSecond)
    this.last = now
    // A full bucket again means it went quiet: earlier drops are forgiven.
    if (this.tokens >= this.cfg.burst) this.dropped = 0
    if (this.tokens >= 1) {
      this.tokens -= 1
      return 'ok'
    }
    this.dropped++
    return this.dropped > this.cfg.floodDrops ? 'flood' : 'throttled'
  }
}
