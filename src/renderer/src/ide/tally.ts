// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { matchesName, statusChip, type ChipKind, type SessionStatus } from './session-list'

// The status bar's tally: how many sessions need you, work, are done or are stuck ("2 need you · 2 working").
// - Each session counts once. Something waiting on you (a question, a change, a permission) puts it under
//   needs-you, whatever it is doing; otherwise it sits under its status chip's look (session-list.ts statusChip).
// - Idle sessions are not counted: nothing to do about them.
export type TallyKind = Exclude<ChipKind, 'idle'>
export type TallyItem = { kind: TallyKind; n: number; words: string }
export const TALLY_ORDER: readonly TallyKind[] = ['needs-you', 'working', 'done', 'stuck']
const WORDS: Record<TallyKind, (n: number) => string> = {
  'needs-you': (n) => (n === 1 ? 'needs you' : 'need you'),
  working: () => 'working',
  done: () => 'done',
  stuck: () => 'stuck'
}

type Counted = { id: string; state: SessionStatus; activity: { status: SessionStatus } | null }
export const tallyKind = (s: Counted, waiting: number): ChipKind => (waiting > 0 ? 'needs-you' : statusChip(s.activity?.status ?? s.state).kind)

// waiting: what each session waits on you for (session-list.ts waitingBySession). Kinds with no session are left out.
export function tally(sessions: readonly Counted[], waiting: ReadonlyMap<string, number>): TallyItem[] {
  const counts = new Map<ChipKind, number>()
  for (const s of sessions) {
    const k = tallyKind(s, waiting.get(s.id) ?? 0)
    counts.set(k, (counts.get(k) ?? 0) + 1)
  }
  return TALLY_ORDER.flatMap((kind) => {
    const n = counts.get(kind) ?? 0
    return n ? [{ kind, n, words: WORDS[kind](n) }] : []
  })
}

// The sessions a click on a tally item picks.
export const inTally = <T extends Counted>(sessions: readonly T[], waiting: ReadonlyMap<string, number>, kind: TallyKind): T[] =>
  sessions.filter((s) => tallyKind(s, waiting.get(s.id) ?? 0) === kind)

// What the Sessions list shows for a tally pick, a typed name, or both. The list stays grouped, so each picked session keeps its place:
// - ids: the picked sessions and every session they sit under (a parent is shown even when it was not picked);
// - picked: how many were picked, for the line above the list.
// kind null: every status. query empty: every name.
export function tallyPick<T extends Counted & Parameters<typeof matchesName>[0] & { parent_id: string | null }>(sessions: readonly T[], waiting: ReadonlyMap<string, number>, kind: TallyKind | null, query = ''): { ids: ReadonlySet<string>; picked: number } {
  const byId = new Map(sessions.map((s) => [s.id, s]))
  const picked = (kind ? inTally(sessions, waiting, kind) : sessions).filter((s) => matchesName(s, query))
  const ids = new Set<string>()
  for (const s of picked) {
    // Up the chain until the top, a parent that is not in the list, or one already added (also ends a loop).
    for (let at: T | undefined = s; at && !ids.has(at.id); at = at.parent_id ? byId.get(at.parent_id) : undefined) ids.add(at.id)
  }
  return { ids, picked: picked.length }
}
