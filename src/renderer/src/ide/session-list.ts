// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { onYou, reviewOnYou } from '../../../shared/need-notice'

import { PLAIN } from '../../../shared/plain-words'

// Which sessions the Sessions list shows for the open folder.
// start_cwd: the folder Claude starts in; null: not known, or the same as cwd.
type Listed = { id: string; cwd: string | null; start_cwd?: string | null; parent_id: string | null; archived: boolean }

export const inFolder = (cwd: string | null, folder: string | null): boolean => !!cwd && !!folder && (cwd === folder || cwd.startsWith(folder + '/'))

// Sessions started or working in this folder (or its worktrees), plus every session under one of them, wherever it runs: a team
// member's worktree can live under another checkout. Removed sessions are left out.
// pinned: the Customize Signoff session (settings customizeSession): first, whatever folder is open; null: none.
export function sessionsHere<T extends Listed>(sessions: T[], folder: string | null, pinned: string | null): T[] {
  const live = sessions.filter((s) => !s.archived)
  const here = inFolderOrUnder(live, folder).filter((s) => s.id !== pinned)
  const pin = live.find((s) => s.id === pinned)
  return pin ? [pin, ...here] : here
}

// Removed sessions, found the same way through every session here, removed or not: a removed team member's
// worktree sits outside the folder (worktree-place.ts), and Restore must still find it.
export function removedHere<T extends Listed>(sessions: T[], folder: string | null): T[] {
  return inFolderOrUnder(sessions, folder).filter((s) => s.archived)
}

function inFolderOrUnder<T extends Listed>(sessions: T[], folder: string | null): T[] {
  const ids = new Set(sessions.filter((s) => inFolder(s.cwd, folder) || inFolder(s.start_cwd ?? null, folder)).map((s) => s.id))
  for (let added = true; added; ) {
    added = false
    for (const s of sessions) if (!ids.has(s.id) && s.parent_id && ids.has(s.parent_id)) { ids.add(s.id); added = true }
  }
  return sessions.filter((s) => ids.has(s.id))
}

// A session row's status chip (Sidebar SessionRow): its look and its word.
// - Five looks. Starting shares Working's; crashed and error share Stuck's; each keeps its own word.
// - Always drawn as an icon and the word, so status never rests on colour alone.
export type ChipKind = 'needs-you' | 'working' | 'done' | 'stuck' | 'idle'
export type SessionStatus = 'starting' | 'working' | 'waiting' | 'done' | 'error' | 'idle' | 'crashed' | 'stuck'
export type StatusChip = { kind: ChipKind; word: string }
const CHIPS: Record<SessionStatus, StatusChip> = {
  waiting: { kind: 'needs-you', word: PLAIN.needsYou },
  working: { kind: 'working', word: 'Working' },
  starting: { kind: 'working', word: 'Starting' },
  done: { kind: 'done', word: 'Done' },
  stuck: { kind: 'stuck', word: 'Stuck' },
  crashed: { kind: 'stuck', word: 'Crashed' },
  error: { kind: 'stuck', word: 'Error' },
  idle: { kind: 'idle', word: 'Idle' }
}
export const statusChip = (status: SessionStatus): StatusChip => CHIPS[status]
// The icon each look carries (names from ide/icons.tsx), wherever the look is drawn: a chip, the status bar's tally.
export const CHIP_ICON = { 'needs-you': 'flag', working: 'more', done: 'check', stuck: 'alert', idle: 'pause' } as const satisfies Record<ChipKind, string>

// A connected tool's chip (Integrations): the same five looks, with the tool's own words.
// - needs-auth is quiet (Idle's look): most connectors are never signed in, and marigold is kept for what waits on you.
// - A status with no entry here is shown as it came, on Stuck's look.
// - none: what to say when the last check did not list the tool, or there was no check yet.
const TOOL_CHIPS: Record<string, StatusChip> = {
  connected: { kind: 'done', word: 'Connected' },
  pending: { kind: 'working', word: 'Starting' },
  'needs-auth': { kind: 'idle', word: 'Not signed in' },
  failed: { kind: 'stuck', word: 'Failed' }
}
export const toolChip = (status: string | undefined, none: string): StatusChip =>
  status === undefined ? { kind: 'idle', word: none } : TOOL_CHIPS[status] ?? { kind: 'stuck', word: status.charAt(0).toUpperCase() + status.slice(1) }

// Who sits under whom, indexed once per list instead of scanning the list for every row.
export type Nesting<T> = {
  roots: T[] // a session whose parent is gone or removed shows at the top level
  kids: (id: string) => T[]
  under: (id: string) => Set<string> // every session below this one
  // Where a session can move: any other session here that is not under it (that would loop).
  parentsFor: (id: string) => T[]
}
const NO_KIDS: never[] = []
export function nestingOf<T extends { id: string; parent_id: string | null }>(here: T[]): Nesting<T> {
  const ids = new Set(here.map((s) => s.id))
  const kidsOf = new Map<string, T[]>()
  const roots: T[] = []
  for (const s of here) {
    if (!s.parent_id || !ids.has(s.parent_id)) { roots.push(s); continue }
    const list = kidsOf.get(s.parent_id)
    if (list) list.push(s)
    else kidsOf.set(s.parent_id, [s])
  }
  const kids = (id: string): T[] => kidsOf.get(id) ?? NO_KIDS
  const under = (id: string): Set<string> => {
    const out = new Set<string>()
    const walk = (p: string): void => { for (const c of kids(p)) if (!out.has(c.id)) { out.add(c.id); walk(c.id) } }
    walk(id)
    return out
  }
  return { roots, kids, under, parentsFor: (id) => { const no = under(id); return here.filter((x) => x.id !== id && !no.has(x.id)) } }
}

// What each session waits on you for (board/types.ts waitingOn), counted in one pass over the board.
type Waited = {
  decisions: (Parameters<typeof onYou>[0] & { session: string | null })[]
  reviews: (Parameters<typeof reviewOnYou>[0] & { session: string | null })[]
  approvals: { session_id: string }[]
}
export function waitingBySession(b: Waited): Map<string, number> {
  const counts = new Map<string, number>()
  const add = (sid: string | null): void => { if (sid) counts.set(sid, (counts.get(sid) ?? 0) + 1) }
  for (const d of b.decisions) if (onYou(d)) add(d.session)
  for (const r of b.reviews) if (reviewOnYou(r)) add(r.session)
  for (const a of b.approvals) add(a.session_id)
  return counts
}

// Whether a session row would draw the same as last time. Every board read makes new objects, so the session and
// its plan are compared by content; everything else by identity (the row's handlers are one object for its life).
const BY_CONTENT = new Set(['s', 'plan'])
export function sameRow<P extends object>(before: P, after: P): boolean {
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]) as Set<keyof P & string>
  for (const k of keys) {
    if (Object.is(before[k], after[k])) continue
    if (!BY_CONTENT.has(k) || JSON.stringify(before[k]) !== JSON.stringify(after[k])) return false
  }
  return true
}

// Typed in the list's filter box: every word must be in the session's name, ticket, branch or description.
export const matchesName = (s: { title?: string | null; ticket?: string | null; branch?: string | null; description?: string | null }, query: string): boolean => {
  const text = [s.title, s.ticket, s.branch, s.description].filter(Boolean).join(' ').toLowerCase()
  return query.toLowerCase().split(/\s+/).filter(Boolean).every((w) => text.includes(w))
}

// Sessions "Tidy up" offers to move to removed: idle or done, and untouched for TIDY_DAYS.
// Kept: one that waits on you, one in `keep` (open on screen, pinned, planning an open ticket), and one with a session
// under it that is kept, so no group loses its parent.
export const TIDY_DAYS = 7
type Tidied = { id: string; parent_id: string | null; state: SessionStatus; updated_at: string; activity: { status: SessionStatus } | null }
export function tidyable<T extends Tidied>(here: readonly T[], waiting: ReadonlyMap<string, number>, keep: ReadonlySet<string>, now: number): T[] {
  const byId = new Map(here.map((s) => [s.id, s]))
  const old = (s: T): boolean => ['idle', 'done'].includes(s.activity?.status ?? s.state) && now - new Date(s.updated_at).getTime() > TIDY_DAYS * 86_400_000
  const kept = new Set<string>()
  for (const s of here) {
    if (old(s) && !waiting.get(s.id) && !keep.has(s.id)) continue
    // Up the chain; stops at one already kept (also ends a loop).
    for (let at: T | undefined = s; at && !kept.has(at.id); at = at.parent_id ? byId.get(at.parent_id) : undefined) kept.add(at.id)
  }
  return here.filter((s) => !kept.has(s.id))
}

// Open tickets with no row of their own in the list: the session that plans them was removed, or is in another folder.
export const ticketsWithoutSession = <T extends { plan_session?: string | null }>(open: readonly T[], here: ReadonlySet<string>): T[] =>
  open.filter((t) => !t.plan_session || !here.has(t.plan_session))
// "7 of 10 done"; empty for a ticket with no subtasks.
export const subtasksDone = (subtasks: readonly { status: string }[]): string =>
  subtasks.length ? `${subtasks.filter((x) => x.status === 'done').length} of ${subtasks.length} done` : ''
