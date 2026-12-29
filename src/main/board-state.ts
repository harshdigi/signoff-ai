// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { existsSync } from 'fs'
import { expireStaleApprovals, type Approval } from '../shared/approvals'
import { isOutward, serviceOf } from '../shared/outward'
import type { Subtask, Ticket } from '../shared/tickets'
import type { Store } from './store'
import type { TestCase } from '../shared/testplan'
import type { Comment } from '../shared/comments'
import type { Check, Hit } from '../shared/sensitive'
import type { Impact } from '../shared/graph'
import { readActivity, type ActivityStatus } from '../shared/activity'
import { KINDS, LISTS, type BoardDelta, type HistoryPage, type Kind, type OlderCounts, type Rows } from '../shared/board-delta'

// The board as the window sees it: one snapshot read in a single transaction, so it is never half-updated.
export interface ThreadEntry { who: string; text: string; at: string; verdict?: string | null }
export interface Decision {
  id: string; ticket: string; number: string; session: string | null; question: string; options: string[]; recommend: string | null
  evidence: string[]; refs: string[]; action: 'consent' | 'terminal' | null; command: string | null; kind: string | null; item: string | null
  context: string[]; if_wrong: string | null; draft: string | null
  product_note: string | null; product_at: string | null  // open for product (shared/board.ts openForProduct)
  later_at: string | null                                 // set aside for later (shared/board.ts setAside)
  status: 'open' | 'answered' | 'applied' | 'withdrawn'; answer: string | null; answered_by: string | null; answered_at: string | null
  withdrawn_reason: string | null; withdrawn_by: string | null; withdrawn_at: string | null; created_at: string; updated_at: string
  // Only how many: the messages are fetched when the thread is opened (board:thread), so the board stays small.
  thread_count: number
  seq: number // rowid: its place among decisions made at the same time (shared/board-delta.ts)
}
// diff: null for closed reviews (fetched when opened: board:reviewDiff), so the board stays small; lines: its size.
export interface Change { id: string; file: string; diff: string | null; lines: number; verdict: 'pending' | 'accept' | 'reject' | 'question'; comment: string | null; version: number; thread: ThreadEntry[] }export interface Review {
  version: number; removed: string[] // SIGNOFF-67: updated in place; removed: files this version no longer has
  id: string; ticket: string; session: string | null; title: string; summary: string | null
  status: 'open' | 'accepted' | 'changes_requested' | 'replaced' | 'dismissed'; note: string | null; created_at: string; submitted_at: string | null; updated_at: string
  changes: Change[]
  sensitive: Hit[]; checks: Check[]  // SIGNOFF-44-REVIEW: areas it touches (empty: not sensitive), and what must be ticked
  impact: Impact | null              // SIGNOFF-46-GRAPH: files outside the diff that use what changed; null: no code graph
  seq: number
}
export interface Session {
  id: string; title: string | null; description: string | null; note: string | null; ticket: string | null
  state: 'starting' | 'working' | 'waiting' | 'done'; cwd: string | null; branch: string | null; tty: string | null
  pid: number | null; archived: boolean; started_at: string; updated_at: string
  via: string | null; mode: string | null; model: string | null   // via 'chat' = an IDE chat
  effort: string | null                                            // last /effort set from the composer
  parent_id: string | null; context_used: number | null; context_window: number | null; workflow: string | null; role: string | null; tmux: string | null
  pending: number                    // undelivered board messages
  folderMissing: boolean             // its recorded folder is gone: it cannot start until restored or moved
  activity: { status: ActivityStatus; detail: string | null; since: string } | null // live status from the hooks; null: none reported yet
}
export interface Message { seq: number; id: string; session: string; text: string; by: string; created_at: string; delivered_at: string | null; via: string | null; decision_id: string | null; submitted_at: string | null; failed: string | null }
export interface BoardState { comments: Comment[]; tests: TestCase[]; sessions: Session[]; decisions: Decision[]; reviews: Review[]; approvals: (Approval & { outward: boolean; service: string })[]; messages: Message[]; tickets: (Ticket & { subtasks: Subtask[] })[] }

type Row = Record<string, unknown>
const parse = (v: unknown): string[] => (typeof v === 'string' ? (JSON.parse(v) as string[]) : [])
const group = <T extends Row>(rows: T[], key: string): Map<string, T[]> => {
  const m = new Map<string, T[]>()
  for (const r of rows) m.set(String(r[key]), [...(m.get(String(r[key])) || []), r])
  return m
}

// Changes when the store changed: data_version for other connections' commits, total_changes for this connection's writes.
export const changeStamp = (db: Store): string =>
  `${db.pragma('data_version', { simple: true })}:${(db.prepare('SELECT total_changes() AS n').get() as { n: number }).n}`

// A decision's messages (questions you asked under it and the session's answers), for its opened thread.
export const decisionThread = (db: Store, id: string): ThreadEntry[] =>
  db.prepare('SELECT who, text, at FROM decision_thread WHERE decision_id = ? ORDER BY id').all(id) as ThreadEntry[]

// Rows of one kind, all of them or only `ids`, in board order. seq: the row's place among rows made at the same time.
const only = (ids: string[] | undefined, column: string): string => (ids ? `WHERE ${column} IN (SELECT value FROM json_each(@ids))` : '')
const given = (ids: string[] | undefined): { ids?: string } => (ids ? { ids: JSON.stringify(ids) } : {})

function decisionRows(db: Store, ids?: string[]): Decision[] {
  const threads = new Map((db.prepare(`SELECT decision_id, count(*) AS n FROM decision_thread ${only(ids, 'decision_id')} GROUP BY decision_id`).all(given(ids)) as { decision_id: string; n: number }[]).map((r) => [r.decision_id, r.n]))
  return (db.prepare(`SELECT rowid AS seq, * FROM decisions ${only(ids, 'id')} ORDER BY created_at, rowid`).all(given(ids)) as Row[]).map((d) => ({
    ...(d as unknown as Decision), session: (d.session_id as string) ?? null,
    options: parse(d.options), evidence: parse(d.evidence), refs: parse(d.refs), context: parse(d.context),
    thread_count: threads.get(String(d.id)) ?? 0
  }))
}

// A change's size is counted by the database, and a closed review's diffs are never read into the app
// (SIGNOFF-60: 7.5 MB of diffs were loaded on every board read to count their lines).
function reviewRows(db: Store, ids?: string[]): Review[] {
  const threads = group(db.prepare(`SELECT review_id || '/' || change_id AS k, who, text, verdict, at FROM review_thread ${only(ids, 'review_id')} ORDER BY id`).all(given(ids)) as Row[], 'k')
  const changes = group(db.prepare(`SELECT c.review_id, c.change_id, c.file, c.verdict, c.comment, c.version,
      length(c.diff) - length(replace(c.diff, char(10), '')) + 1 AS lines, CASE WHEN r.status = 'open' THEN c.diff END AS diff
    FROM review_changes c JOIN reviews r ON r.id = c.review_id ${only(ids, 'c.review_id')} ORDER BY c.rowid`).all(given(ids)) as Row[], 'review_id')
  return (db.prepare(`SELECT rowid AS seq, * FROM reviews ${only(ids, 'id')} ORDER BY created_at, rowid`).all(given(ids)) as Row[]).map((r) => ({
    ...(r as unknown as Review), session: (r.session_id as string) ?? null,
    removed: r.removed ? (JSON.parse(String(r.removed)) as string[]) : [],
    sensitive: r.sensitive ? (JSON.parse(String(r.sensitive)) as Hit[]) : [], checks: r.checks ? (JSON.parse(String(r.checks)) as Check[]) : [], impact: r.impact ? (JSON.parse(String(r.impact)) as Impact) : null,
    changes: (changes.get(String(r.id)) || []).map((c) => ({
      id: String(c.change_id), file: String(c.file), diff: (c.diff as string | null) ?? null, lines: Number(c.lines), verdict: c.verdict as Change['verdict'], comment: (c.comment as string) ?? null, version: Number(c.version),
      thread: (threads.get(`${r.id}/${c.change_id}`) || []).map(({ who, text, verdict, at }) => ({ who, text, verdict, at }) as ThreadEntry)
    }))
  }))
}

const messageRows = (db: Store, ids?: string[]): Message[] =>
  db.prepare(`SELECT rowid AS seq, id, session_id AS session, text, by, created_at, delivered_at, via, decision_id, submitted_at, failed FROM messages ${only(ids, 'id')} ORDER BY created_at, rowid`).all(given(ids)) as Message[]

// activity: false leaves it out (null on every session), for comparing the list without what changes on each tool call.
function sessionRows(db: Store, activity: boolean): Session[] {
  const pending = new Map((db.prepare('SELECT session_id, count(*) AS n FROM messages WHERE delivered_at IS NULL GROUP BY session_id').all() as { session_id: string; n: number }[]).map((r) => [r.session_id, r.n]))
  const live = activity ? liveStatus(db) : new Map<string, Session['activity']>()
  return (db.prepare('SELECT * FROM sessions ORDER BY updated_at DESC').all() as Row[]).map((s) => ({
    ...(s as unknown as Session), archived: Boolean(s.archived), pending: pending.get(String(s.id)) || 0, activity: live.get(String(s.id)) ?? null,
    folderMissing: !!s.cwd && !existsSync(String(s.cwd))
  }))
}
const liveStatus = (db: Store): Map<string, Session['activity']> => new Map(readActivity(db).map((a) => [a.session_id, { status: a.status, detail: a.detail, since: a.since }]))

function approvalRows(db: Store): BoardState['approvals'] {
  expireStaleApprovals(db)
  return (db.prepare("SELECT * FROM approvals WHERE status = 'pending' ORDER BY created_at, rowid").all() as Approval[])
    .map((a) => ({ ...a, outward: isOutward(a.tool_name, JSON.parse(a.input)), service: serviceOf(a.tool_name) }))
}
function ticketRows(db: Store): BoardState['tickets'] {
  const subs = group(db.prepare('SELECT * FROM subtasks ORDER BY idx').all() as Row[], 'ticket')
  return (db.prepare('SELECT * FROM tickets ORDER BY updated_at DESC').all() as Ticket[]).map((t) => ({
    ...t, subtasks: (subs.get(t.key) || []).map((s) => ({ ...(s as unknown as Subtask), decisions: parse(s.decisions) }))
  }))
}
const testRows = (db: Store): TestCase[] => db.prepare('SELECT * FROM test_cases ORDER BY plan, idx').all() as TestCase[]
const commentRows = (db: Store): Comment[] => db.prepare('SELECT * FROM comments ORDER BY id').all() as Comment[]

// The whole board in one read (tests, the walkthrough). The window asks for what changed instead: BoardSync.
export function readBoard(db: Store): BoardState {
  return db.transaction((): BoardState => ({
    comments: commentRows(db), tests: testRows(db), sessions: sessionRows(db, true), decisions: decisionRows(db), reviews: reviewRows(db),
    approvals: approvalRows(db), messages: messageRows(db), tickets: ticketRows(db)
  }))()
}

// ---- what changed since the window last asked (shared/board-delta.ts) ----------------------------------------------
// Each row has a mark that changes whenever the row does:
// - an open one (few, and edited often) is read whole each time; its mark is its content;
// - a settled one is not read: its mark is built by the database from what can still change on it (status, answer,
//   the times each step sets, how many thread messages it has). Timestamps are to the second, so the mark does not
//   rely on updated_at alone.
// held: settled rows a new window was not sent; board:history sends them in pages, newest first.
export const RECENT_SETTLED: OlderCounts = { decisions: 30, reviews: 20, messages: 100 }
export const HISTORY_PAGE = 200
type Mark = { id: string; open: number; mark: string }
type Loaded = { decisions: Decision; reviews: Review; messages: Message }
const MARKS: Record<Kind, string> = {
  decisions: `SELECT d.id, d.status = 'open' AS open, d.updated_at || '|' || d.status || '|' || d.level || '|' || coalesce(d.answered_at, '') || '|' || coalesce(d.applied_at, '') || '|' ||
      coalesce(d.withdrawn_at, '') || '|' || coalesce(d.later_at, '') || '|' || coalesce(d.product_at, '') || '|' || length(coalesce(d.answer, '')) || '|' || coalesce(t.n, 0) AS mark
    FROM decisions d LEFT JOIN (SELECT decision_id, count(*) AS n FROM decision_thread GROUP BY decision_id) t ON t.decision_id = d.id ORDER BY d.created_at, d.rowid`,
  reviews: `SELECT r.id, r.status = 'open' AS open, r.updated_at || '|' || r.version || '|' || r.status || '|' || coalesce(r.submitted_at, '') || '|' || length(coalesce(r.note, '')) || '|' || length(coalesce(r.checks, '')) || '|' || coalesce(t.n, 0) AS mark
    FROM reviews r LEFT JOIN (SELECT review_id, count(*) AS n FROM review_thread GROUP BY review_id) t ON t.review_id = r.id ORDER BY r.created_at, r.rowid`,
  // A message's text never changes; the mark is everything that does. Open: not delivered yet.
  messages: `SELECT id, delivered_at IS NULL AS open, coalesce(delivered_at, '') || '|' || coalesce(submitted_at, '') || '|' || coalesce(via, '') || '|' || coalesce(failed, '') AS mark
    FROM messages ORDER BY created_at, rowid`
}
const LOAD: { [K in Kind]: (db: Store, ids: string[]) => Loaded[K][] } = { decisions: decisionRows, reviews: reviewRows, messages: messageRows }

export class BoardSync {
  private known: Record<Kind, Map<string, string>> = { decisions: new Map(), reviews: new Map(), messages: new Map() }
  private held: Record<Kind, Set<string>> = { decisions: new Set(), reviews: new Set(), messages: new Set() }
  private sent: Partial<Record<(typeof LISTS)[number], string>> = {}

  constructor(private db: Store) {}

  private older = (): OlderCounts => ({ decisions: this.held.decisions.size, reviews: this.held.reviews.size, messages: this.held.messages.size })

  // fresh: a new window, which has nothing yet.
  sync(fresh: boolean): BoardDelta<BoardState> {
    return this.db.transaction((): BoardDelta<BoardState> => {
      const known = fresh ? { decisions: new Map<string, string>(), reviews: new Map<string, string>(), messages: new Map<string, string>() } : this.known
      const rows = Object.fromEntries(KINDS.map((k) => [k, this.changedRows(k, known[k], fresh)])) as { [K in Kind]: { rows: Rows<Loaded[K]>; known: Map<string, string>; held: Set<string> } }
      const lists = { sessions: sessionRows(this.db, false), approvals: approvalRows(this.db), tickets: ticketRows(this.db), tests: testRows(this.db), comments: commentRows(this.db) }
      const json = Object.fromEntries(LISTS.map((l) => [l, JSON.stringify(lists[l])])) as Record<(typeof LISTS)[number], string>
      const changed = Object.fromEntries(LISTS.filter((l) => fresh || json[l] !== this.sent[l]).map((l) => [l, lists[l]]))
      // Nothing above threw: what the window knows is replaced in one go.
      for (const k of KINDS) { this.known[k] = rows[k].known; this.held[k] = rows[k].held }
      this.sent = json
      return { ...changed, activity: [...liveStatus(this.db)], decisions: rows.decisions.rows, reviews: rows.reviews.rows, messages: rows.messages.rows, older: this.older() }
    })()
  }

  private changedRows<K extends Kind>(kind: K, before: Map<string, string>, fresh: boolean): { rows: Rows<Loaded[K]>; known: Map<string, string>; held: Set<string> } {
    const marks = this.db.prepare(MARKS[kind]).all() as Mark[]
    const settled = marks.filter((m) => !m.open).map((m) => m.id)
    // A new window: all settled rows but the newest wait for board:history. Later: those still waiting, if still there and settled.
    const held = fresh ? new Set(settled.slice(0, Math.max(0, settled.length - RECENT_SETTLED[kind]))) : new Set(settled.filter((id) => this.held[kind].has(id)))
    const toRead = marks.filter((m) => m.open || (!held.has(m.id) && before.get(m.id) !== m.mark)).map((m) => m.id)
    const open = new Set(marks.filter((m) => m.open).map((m) => m.id))
    const light = new Map(marks.map((m) => [m.id, m.mark]))
    const known = new Map([...before].filter(([id]) => light.has(id)))
    const upsert: Loaded[K][] = []
    for (const row of LOAD[kind](this.db, toRead)) {
      const mark = open.has(row.id) ? JSON.stringify(row) : light.get(row.id)!
      if (before.get(row.id) !== mark) upsert.push(row)
      known.set(row.id, mark)
    }
    return { rows: { upsert, remove: [...before.keys()].filter((id) => !light.has(id)) }, known, held }
  }

  // The next page of settled rows the window does not have yet, newest first.
  history(): HistoryPage<BoardState> {
    return this.db.transaction((): HistoryPage<BoardState> => {
      const page = <K extends Kind>(kind: K): Rows<Loaded[K]> => {
        const ids = [...this.held[kind]].slice(-HISTORY_PAGE)
        if (!ids.length) return { upsert: [], remove: [] }
        const light = new Map((this.db.prepare(MARKS[kind]).all() as Mark[]).map((m) => [m.id, m.mark]))
        const upsert = LOAD[kind](this.db, ids)
        for (const id of ids) this.held[kind].delete(id)
        for (const row of upsert) this.known[kind].set(row.id, light.get(row.id)!)
        return { upsert, remove: [] }
      }
      const pages = { decisions: page('decisions'), reviews: page('reviews'), messages: page('messages') }
      return { ...pages, older: this.older() }
    })()
  }
}
