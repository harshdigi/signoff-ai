// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { readActivity } from '../shared/activity'
import { pendingApprovals, PERMISSION_HOOK_MS } from '../shared/approvals'
import { approvalLine, decisionLine, NEED_STATUSES, onYou, reviewLine, sessionLabel, statusLine, type Notice, type NoticeStatus } from '../shared/need-notice'
import { askedForChanges } from '../shared/board'
import type { Store } from './store'
import { BoundedMap } from '../shared/bounded-map'

// Tells you when something needs you: a notice in the app while it is focused, else a macOS notification.
// - Board items (a decision on you, an open review, a permission request): told once each, when first seen.
// - Session status (hooks, or the watchdog): told on a change to waiting, crashed or stuck. done is told only while
//   you are elsewhere (it does not need you).
// - The same session and status again within NOTIFY_REPEAT_MS is not told twice (a Notification hook can repeat).
// - What is there at start is known, not new: never told.
// - Setting off (showNeedNotices): nothing is told. The Dock badge still counts open board items.
// - Memory stays bounded: closed items move to the last KEEP_CLOSED_KEYS closed (a reopened one is still not told);
//   a session no longer reported and a status tell past NOTIFY_REPEAT_MS are forgotten.
export const NOTIFY_REPEAT_MS = 60_000
const TOLD_STATUSES: readonly string[] = [...NEED_STATUSES, 'done']
export const KEEP_CLOSED_KEYS = 500

type Deps = {
  focused: () => boolean
  enabled: () => boolean
  show: (n: Notice) => void   // in the app
  notify: (n: Notice) => void // macOS notification
  badge: (count: number) => void
  now?: () => number
}

type SessionRow = { id: string; title: string | null; ticket: string | null }
type DecisionRow = { id: string; session_id: string | null; question: string; action: 'consent' | 'terminal' | null; status: string; product_at: string | null; later_at: string | null }
type ReviewRow = { id: string; session_id: string | null; title: string; version: number }

// Session id → its name, for every session.
function sessionNames(db: Store): (id: string | null) => string {
  const rows = new Map((db.prepare('SELECT id, title, ticket FROM sessions').all() as SessionRow[]).map((s) => [s.id, s]))
  return (id) => sessionLabel(id ? rows.get(id) : undefined)
}

// Open board items that need you, as notices.
export function openBoardNeeds(db: Store, now: number): Notice[] {
  const name = sessionNames(db)
  const decisions = (db.prepare("SELECT id, session_id, question, action, status, product_at, later_at FROM decisions WHERE status = 'open' ORDER BY created_at, rowid").all() as DecisionRow[])
    .filter(onYou)
    .map((d): Notice => ({ key: `decision:${d.id}`, line: decisionLine(d), session: name(d.session_id), target: { decision: d.id } }))
  const reviews = (db.prepare("SELECT id, session_id, title, version FROM reviews WHERE status = 'open' ORDER BY created_at, rowid").all() as ReviewRow[])
    .filter((r) => !askedForChanges(db, r.id)) // its session is on it
    .map((r): Notice => ({ key: `review:${r.id}${r.version > 1 ? `:${r.version}` : ''}`, line: reviewLine(r.title), session: name(r.session_id), target: { session: r.session_id, tab: 'files' } }))
  // A prompt past the hook's limit went to the terminal (expireStaleApprovals); read-only here, so it is skipped.
  const approvals = pendingApprovals(db)
    .filter((a) => now - Date.parse(a.created_at) <= PERMISSION_HOOK_MS)
    .map((a): Notice => ({ key: `approval:${a.id}`, line: approvalLine(a.tool_name), session: name(a.session_id), target: { session: a.session_id, tab: 'chat' } }))
  return [...decisions, ...reviews, ...approvals]
}

export class ActivityNotifier {
  private lastStatus = new Map<string, string>() // session → status last seen
  private toldStatus = new Map<string, { status: string; at: number }>()
  private known = new Set<string>() // open board item keys seen: told, or there at start
  private closed = new BoundedMap<string, true>(KEEP_CLOSED_KEYS) // keys of items seen, then closed
  private badgeCount: number | null = null

  constructor(private db: Store, private deps: Deps) {
    for (const a of readActivity(db)) this.lastStatus.set(a.session_id, a.status)
    const items = openBoardNeeds(db, this.now())
    for (const n of items) this.known.add(n.key)
    this.setBadge(items.length)
  }

  // Run on each store change.
  check(): void {
    const now = this.now()
    const items = openBoardNeeds(this.db, now)
    for (const n of items) {
      if (this.known.has(n.key)) continue
      this.known.add(n.key)
      if (!this.closed.delete(n.key)) this.tell(n)
    }
    const open = new Set(items.map((n) => n.key))
    for (const key of this.known) {
      if (open.has(key)) continue
      this.known.delete(key)
      this.closed.set(key, true)
    }
    this.checkStatuses(now)
    this.setBadge(items.length)
  }

  private checkStatuses(now: number): void {
    const name = sessionNames(this.db)
    const activity = readActivity(this.db)
    const reported = new Set(activity.map((a) => a.session_id))
    for (const id of this.lastStatus.keys()) if (!reported.has(id)) this.lastStatus.delete(id)
    for (const [id, told] of this.toldStatus) if (now - told.at >= NOTIFY_REPEAT_MS) this.toldStatus.delete(id)
    for (const a of activity) {
      const before = this.lastStatus.get(a.session_id)
      this.lastStatus.set(a.session_id, a.status)
      if (before === a.status || !TOLD_STATUSES.includes(a.status)) continue
      const status = a.status as NoticeStatus
      if (status === 'done' && this.deps.focused()) continue
      const prev = this.toldStatus.get(a.session_id)
      if (prev && prev.status === status && now - prev.at < NOTIFY_REPEAT_MS) continue
      this.toldStatus.set(a.session_id, { status, at: now })
      this.tell({ key: `${status}:${a.session_id}:${now}`, line: statusLine(status, a.detail), session: name(a.session_id), target: { session: a.session_id, tab: 'chat' } })
    }
  }

  private tell(n: Notice): void {
    if (!this.deps.enabled()) return
    if (this.deps.focused()) this.deps.show(n)
    else this.deps.notify(n)
  }

  private setBadge(count: number): void {
    if (count === this.badgeCount) return
    this.badgeCount = count
    this.deps.badge(count)
  }

  private now(): number {
    return this.deps.now?.() ?? Date.now()
  }
}
