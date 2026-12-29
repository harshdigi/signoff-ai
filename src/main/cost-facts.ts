// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import type { Store } from './store'
import { loadCostTally } from './transcript'
import type { TranscriptCopies } from './transcript-copies'
import { sessionUsageOf } from './usage-facts'
import { BoardError } from '../shared/board'
import { BoundedMap } from '../shared/bounded-map'
import { joinTallies, newTally, sessionCost, tallyLine, ticketCost, type CostLine, type CostSession, type CostTally, type SessionCost, type TicketCost } from '../shared/session-cost'

// Time and cost, gathered (SIGNOFF-62 step 4): finds each session's records and counts them.
// - The saved conversation: Claude Code's transcript, else Signoff's copy of it (transcript-copies.ts).
// - The events the app stored for the session (chat_events).
// - What Claude Code's status line reported for it: the estimate and the plan's limits (usage-facts.ts).
// - None holds a number: it stays "not recorded" (shared/session-cost.ts).
// The app (the chip, the ticket page) and signoff cost call the same two functions.
export type Transcripts = Pick<TranscriptCopies, 'locate'>

const COLUMNS = 'id, title, role, workflow, ticket, transcript'

export function costSession(db: Store, session: string): CostSession {
  const s = db.prepare(`SELECT ${COLUMNS} FROM sessions WHERE id = ?`).get(session) as CostSession | undefined
  if (!s) throw new BoardError(`no session ${session}`)
  return s
}

// The ticket's sessions and every session under them (a team's members hang under their lead, a subtask under the
// plan), oldest first. A session under them that is on another ticket is that ticket's, not this one's.
export function ticketSessions(db: Store, ticket: string): CostSession[] {
  const key = ticket.toUpperCase()
  return db.prepare(`WITH RECURSIVE mine(id) AS (
      SELECT id FROM sessions WHERE ticket = @key
      UNION SELECT s.id FROM sessions s JOIN mine ON s.parent_id = mine.id WHERE s.ticket IS NULL OR s.ticket = @key)
    SELECT ${COLUMNS} FROM sessions WHERE id IN (SELECT id FROM mine) ORDER BY started_at, rowid`).all({ key }) as CostSession[]
}

// The events the app stored for a session (chat_events), counted. Kept per store and session and read on from the
// last event counted: an older chat or an Antigravity one holds its whole conversation there, and the chip asks again
// every minute. Events are only ever added; fewer than were counted means the session was deleted: counted afresh.
export const KEEP_EVENT_TALLIES = 50
const eventTallies = new WeakMap<Store, BoundedMap<string, { seq: number; tally: CostTally }>>()
export function eventTally(db: Store, session: string): CostTally {
  const kept = eventTallies.get(db) ?? new BoundedMap<string, { seq: number; tally: CostTally }>(KEEP_EVENT_TALLIES)
  eventTallies.set(db, kept)
  const last = (db.prepare('SELECT MAX(seq) AS seq FROM chat_events WHERE session_id = ?').get(session) as { seq: number | null }).seq ?? 0
  let k = kept.get(session)
  if (!k || last < k.seq) k = { seq: 0, tally: newTally() }
  kept.set(session, k)
  for (const r of db.prepare('SELECT seq, event, created_at FROM chat_events WHERE session_id = ? AND seq > ? ORDER BY seq').iterate(session, k.seq) as Iterable<{ seq: number; event: string; created_at: string }>) {
    tallyLine(k.tally, { ...(JSON.parse(r.event) as CostLine), at: r.created_at })
    k.seq = r.seq
  }
  return k.tally
}

async function costOf(db: Store, s: CostSession, transcripts: Transcripts): Promise<SessionCost> {
  const path = transcripts.locate(s.id, s.transcript).path
  return sessionCost(s, joinTallies(eventTally(db, s.id), path ? await loadCostTally(path) : null), sessionUsageOf(db, s.id))
}

export async function sessionCostOf(db: Store, session: string, transcripts: Transcripts): Promise<SessionCost> {
  return costOf(db, costSession(db, session), transcripts)
}

// The ticket's sessions, its team included, one after another (a long transcript is read in turns).
export async function ticketCostOf(db: Store, ticket: string, transcripts: Transcripts): Promise<TicketCost> {
  const sessions: SessionCost[] = []
  for (const s of ticketSessions(db, ticket)) sessions.push(await costOf(db, s, transcripts))
  return ticketCost(ticket, sessions)
}
