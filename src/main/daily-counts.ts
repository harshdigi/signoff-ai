// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import type { DayCounts } from '../shared/access-view'
import type { Usage } from '../shared/feedback'
import type { Store } from './store'
import { TOUR_SESSION } from './tour'

// The daily totals a check-in sends (SIGNOFF-68/D-e): three numbers a day, added up from what the board already
// keeps. Nothing is recorded for it. A signature made in the window is an answer you gave yourself.
// Yesterday goes along with today, so a day is complete even when the last check was in its afternoon.
const day = (at: number): string => {
  const d = new Date(at)
  const p = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}
export function dailyCounts(db: Store, now = Date.now()): DayCounts[] {
  // Times are kept in local time, so the day is their first ten letters.
  const count = (sql: string, ...args: string[]): number => (db.prepare(sql).get(...args) as { n: number }).n
  const signed = "SELECT count(*) AS n FROM signatures WHERE kind = ? AND origin = 'window' AND substr(signed_at, 1, 10) = ?"
  return [day(now - 24 * 3600_000), day(now)].map((d) => ({
    day: d,
    sessions: count('SELECT count(*) AS n FROM sessions WHERE substr(started_at, 1, 10) = ? AND id <> ?', d, TOUR_SESSION),
    cards: count(signed, 'decision', d),
    reviews: count(signed, 'review', d)
  }))
}

// How much someone has used the app, to know when to ask for feedback (shared/feedback.ts). Stays on this Mac.
export const usageSoFar = (db: Store): Usage =>
  db.prepare("SELECT count(*) AS answers, count(DISTINCT substr(signed_at, 1, 10)) AS days FROM signatures WHERE kind IN ('decision', 'review') AND origin = 'window'").get() as Usage
