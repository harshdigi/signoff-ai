// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import type { Store } from './store'
import { keepAs, readingOfText, sessionUsage, type SessionUsage, type UsageReading } from '../shared/session-usage'

// What Claude Code reports about cost and plan limits, kept in the store (SIGNOFF-62/D4, session_usage, v44).
// - Written only by the app's end of signoff hook statusline (statusline.ts), from the status line JSON.
// - Kept sparsely: shared/session-usage.ts keepAs says which readings stay.
// - NULL in a column: the JSON did not have that number. It is read back as null, never as 0.
type Row = {
  id: number; session_id: string; at: string; model_id: string | null; cost_usd: number | null; duration_ms: number | null; api_duration_ms: number | null
  five_hour_pct: number | null; five_hour_resets_at: number | null; seven_day_pct: number | null; seven_day_resets_at: number | null
}
const COLUMNS = 'id, session_id, at, model_id, cost_usd, duration_ms, api_duration_ms, five_hour_pct, five_hour_resets_at, seven_day_pct, seven_day_resets_at'
const readingOfRow = (r: Row): UsageReading => ({
  session: r.session_id, atMs: Date.parse(r.at), modelId: r.model_id, costUsd: r.cost_usd, durationMs: r.duration_ms, apiDurationMs: r.api_duration_ms,
  fiveHourPct: r.five_hour_pct, fiveHourResetsAt: r.five_hour_resets_at, sevenDayPct: r.seven_day_pct, sevenDayResetsAt: r.seven_day_resets_at
})
const values = (r: UsageReading): Record<string, string | number | null> => ({
  session: r.session, at: new Date(r.atMs).toISOString(), model: r.modelId, cost: r.costUsd, duration: r.durationMs, api: r.apiDurationMs,
  five: r.fiveHourPct, fiveResets: r.fiveHourResetsAt, seven: r.sevenDayPct, sevenResets: r.sevenDayResetsAt
})

// A session's kept readings, oldest first.
export function usageReadings(db: Store, session: string): UsageReading[] {
  return (db.prepare(`SELECT ${COLUMNS} FROM session_usage WHERE session_id = ? ORDER BY id`).all(session) as Row[]).map(readingOfRow)
}

// What the status line recorded for a session; null: nothing.
export const sessionUsageOf = (db: Store, session: string): SessionUsage | null => sessionUsage(usageReadings(db, session))

// Why a status line's input was not recorded, for the app's own line (statusline.ts).
export type NotRecorded = 'not a reading' | 'not on the board'
export type UsageRecorded = { session: string } | { not: NotRecorded }

// One run of the status line command: its JSON, as a reading of the session it names.
// - startedAs: the session the app started this Claude Code as (DECISION_IDE_SESSION); null when it has none.
// - The reading goes under the JSON's session_id. That is startedAs, except after /clear, which begins a new
//   conversation under a new id in the same terminal: then it is recorded only if that id is on the board
//   (the SessionStart hook registers it), else it is dropped and logged.
// - Not the JSON of a status line, or none of the numbers in it: nothing is recorded.
export function recordUsage(db: Store, startedAs: string | null, stdin: string, atMs: number, log: (line: string) => void): UsageRecorded {
  const reading = readingOfText(stdin, atMs)
  if (!reading) return { not: 'not a reading' }
  if (!db.prepare('SELECT 1 FROM sessions WHERE id = ?').get(reading.session)) {
    log(`status line: a reading for ${reading.session} was dropped: no such session on the board${startedAs && startedAs !== reading.session ? ` (the terminal was started as ${startedAs})` : ''}`)
    return { not: 'not on the board' }
  }
  db.transaction(() => {
    const [last, beforeLast] = db.prepare(`SELECT ${COLUMNS} FROM session_usage WHERE session_id = ? ORDER BY id DESC LIMIT 2`).all(reading.session) as Row[]
    if (keepAs(beforeLast ? readingOfRow(beforeLast) : null, last ? readingOfRow(last) : null, reading) === 'replaces last') {
      db.prepare(`UPDATE session_usage SET at = @at, model_id = @model, cost_usd = @cost, duration_ms = @duration, api_duration_ms = @api,
        five_hour_pct = @five, five_hour_resets_at = @fiveResets, seven_day_pct = @seven, seven_day_resets_at = @sevenResets WHERE id = @id AND session_id = @session`).run({ ...values(reading), id: last.id })
    } else {
      db.prepare(`INSERT INTO session_usage (session_id, at, model_id, cost_usd, duration_ms, api_duration_ms, five_hour_pct, five_hour_resets_at, seven_day_pct, seven_day_resets_at)
        VALUES (@session, @at, @model, @cost, @duration, @api, @five, @fiveResets, @seven, @sevenResets)`).run(values(reading))
    }
  }).immediate()
  return { session: reading.session }
}
