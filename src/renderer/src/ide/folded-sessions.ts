// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2

// Which session groups are folded in the Sessions list, kept across views and restarts on this computer.
// Storage that cannot be read or written: every group shows open, and folds last until the list is left.
const KEY = 'sessions-folded'
type Store = Pick<Storage, 'getItem' | 'setItem'>

export function readFolded(store: Store): Set<string> {
  try {
    const ids: unknown = JSON.parse(store.getItem(KEY) ?? '[]')
    return new Set(Array.isArray(ids) ? ids.filter((x): x is string => typeof x === 'string') : [])
  } catch {
    return new Set()
  }
}
// known: the sessions on the board; a deleted one's fold is dropped.
export function saveFolded(store: Store, folded: ReadonlySet<string>, known: ReadonlySet<string>): void {
  try {
    store.setItem(KEY, JSON.stringify([...folded].filter((id) => known.has(id))))
  } catch { /* storage unavailable: see above */ }
}

// "Tickets without a session" under the list: folded until you open it, then as you left it. Unreadable storage: folded.
const TICKETS_KEY = 'sessions-tickets-open'
export function readTicketsOpen(store: Store): boolean {
  try { return store.getItem(TICKETS_KEY) === 'yes' } catch { return false }
}
export function saveTicketsOpen(store: Store, open: boolean): void {
  try { store.setItem(TICKETS_KEY, open ? 'yes' : 'no') } catch { /* storage unavailable: see above */ }
}
