// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2

// What changed on the board since the window last asked (SIGNOFF-60). The whole board was sent on every change:
// 4.5 MB every 2 s while any session worked, growing with history.
// - Decisions, reviews and messages: only the ones that changed (upsert) or are gone (remove).
// - Sessions, approvals, tickets, tests, comments: the whole list, only when something in it changed.
// - activity: every session's live status; it changes on each tool call, so it travels by itself.
// - older: settled items not sent yet. A new window gets the open and the newest settled ones; the rest comes in
//   pages (board:history).
// The window keeps the board and applies each answer in the order it arrives (applyBoardDelta).
export type Keyed = { id: string; created_at: string; seq?: number } // seq: its place among items made at the same time
export type Rows<T> = { upsert: T[]; remove: string[] }
export type OlderCounts = { decisions: number; reviews: number; messages: number }
type Shape = {
  sessions: { id: string; activity: unknown }[]; decisions: Keyed[]; reviews: Keyed[]; messages: Keyed[]
  approvals: unknown[]; tickets: unknown[]; tests: unknown[]; comments: unknown[]
}
export const LISTS = ['sessions', 'approvals', 'tickets', 'tests', 'comments'] as const
export const KINDS = ['decisions', 'reviews', 'messages'] as const
export type Kind = (typeof KINDS)[number]

export type HistoryPage<B extends Shape> = { [K in Kind]: Rows<B[K][number]> } & { older: OlderCounts }
export type BoardDelta<B extends Shape> = HistoryPage<B> & { [L in (typeof LISTS)[number]]?: B[L] } & { activity: [string, B['sessions'][number]['activity']][] }

const inBoardOrder = (a: Keyed, b: Keyed): number => (a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : (a.seq ?? 0) - (b.seq ?? 0))

// A list nothing changed in is the same array as before, so views that depend on it alone do not draw again.
function mergeRows<T extends Keyed>(before: T[], rows: Rows<T>): T[] {
  if (!rows.upsert.length && !rows.remove.length) return before
  const byId = new Map(before.map((x) => [x.id, x]))
  for (const id of rows.remove) byId.delete(id)
  for (const x of rows.upsert) byId.set(x.id, x)
  return [...byId.values()].sort(inBoardOrder)
}

// before: null for the first answer to a new window, which must carry every list.
export function applyBoardDelta<B extends Shape>(before: B | null, d: BoardDelta<B> | HistoryPage<B>): B {
  const lists = Object.fromEntries(LISTS.map((l) => [l, (d as BoardDelta<B>)[l] ?? before?.[l]]))
  if (LISTS.some((l) => !lists[l])) throw new Error('board change without the board it changes')
  const sessions = lists.sessions as B['sessions']
  const live = 'activity' in d ? new Map(d.activity) : null
  // A session nothing changed on stays the same object, so its row does not draw again.
  const same = (a: unknown, b: unknown): boolean => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)
  const was = new Map(before?.sessions.map((s) => [s.id, s]))
  const current = sessions.map((s) => {
    const now = live && !same(s.activity, live.get(s.id)) ? { ...s, activity: live.get(s.id) ?? null } : s
    const old = was.get(s.id)
    return old && (old === now || same(old, now)) ? old : now
  })
  const sessionsNow = before && current.length === before.sessions.length && current.every((s, i) => s === before.sessions[i]) ? before.sessions : current
  const now = {
    ...(before ?? {}), ...lists, sessions: sessionsNow,
    decisions: mergeRows(before?.decisions ?? [], d.decisions), reviews: mergeRows(before?.reviews ?? [], d.reviews), messages: mergeRows(before?.messages ?? [], d.messages)
  } as B
  // Nothing changed: the same board, so the window does not draw again.
  return before && [...LISTS, ...KINDS].every((k) => now[k] === before[k]) ? before : now
}

export const moreHistory = (older: OlderCounts): boolean => older.decisions + older.reviews + older.messages > 0
