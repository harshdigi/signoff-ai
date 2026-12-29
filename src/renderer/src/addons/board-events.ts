// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import type { AddonEvents } from '../../../shared/addon-api'

// sessionStarted and reviewPosted, from the board as it refreshes (best-effort: a board read after the app was
// closed sees old items as known, so nothing fires for what happened while it was closed).
export type Seen = { sessions: Set<string>; reviews: Set<string> } | null
type BoardLike = { sessions: { id: string; title: string | null }[]; reviews: { id: string; session: string | null }[] }
export type BoardEvent = { name: 'sessionStarted'; payload: AddonEvents['sessionStarted'] } | { name: 'reviewPosted'; payload: AddonEvents['reviewPosted'] }

// The first board only fills `seen`; later ones report what is new.
// old: reviews that arrived as history (the board loads older settled items after the first screen): never "posted".
export function boardEvents(seen: Seen, board: BoardLike, old: (review: string) => boolean = () => false): { seen: Seen; events: BoardEvent[] } {
  const next = { sessions: new Set(board.sessions.map((s) => s.id)), reviews: new Set(board.reviews.map((r) => r.id)) }
  if (!seen) return { seen: next, events: [] }
  return {
    seen: next,
    events: [
      ...board.sessions.filter((s) => !seen.sessions.has(s.id)).map((s) => ({ name: 'sessionStarted' as const, payload: { session: s.id, title: s.title } })),
      ...board.reviews.filter((r) => !seen.reviews.has(r.id) && !old(r.id)).map((r) => ({ name: 'reviewPosted' as const, payload: { review: r.id, session: r.session } }))
    ]
  }
}
