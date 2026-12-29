// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2

// What Claude Code itself reports about a session's cost and the plan's limits (SIGNOFF-62/D4).
// - The source: the JSON Claude Code gives a status line command (signoff hook statusline, main/usage-facts.ts).
// - Only what that JSON held. A field that was absent is null and reads "not recorded", never 0.
// - The dollar figure is Claude Code's own estimate at list price. Nothing here knows a price.
// - Pure: no file and no store, so the window can use its words.

// ---- one reading ---------------------------------------------------------------------------------------------------
// resetsAt: Unix seconds, as Claude Code gives it. pct: 0 to 100.
export type UsageReading = {
  session: string; atMs: number; modelId: string | null
  costUsd: number | null; durationMs: number | null; apiDurationMs: number | null
  fiveHourPct: number | null; fiveHourResetsAt: number | null
  sevenDayPct: number | null; sevenDayResetsAt: number | null
}

const record = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null)
// A number Claude Code reported: finite and not negative. Anything else is absent.
const reported = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null)

// The status line JSON as a reading. null: not the JSON of a status line (no object, no session_id), or it holds none
// of the numbers kept here, so there is nothing to record.
export function readingOf(json: unknown, atMs: number): UsageReading | null {
  const j = record(json)
  if (!j || typeof j.session_id !== 'string' || !j.session_id) return null
  const cost = record(j.cost)
  const limits = record(j.rate_limits)
  const five = record(limits?.five_hour)
  const seven = record(limits?.seven_day)
  const modelId = record(j.model)?.id
  const r: UsageReading = {
    session: j.session_id, atMs, modelId: typeof modelId === 'string' && modelId ? modelId : null,
    costUsd: reported(cost?.total_cost_usd), durationMs: reported(cost?.total_duration_ms), apiDurationMs: reported(cost?.total_api_duration_ms),
    fiveHourPct: reported(five?.used_percentage), fiveHourResetsAt: reported(five?.resets_at),
    sevenDayPct: reported(seven?.used_percentage), sevenDayResetsAt: reported(seven?.resets_at)
  }
  return NUMBERS.some((k) => r[k] !== null) ? r : null
}
const NUMBERS = ['costUsd', 'durationMs', 'apiDurationMs', 'fiveHourPct', 'fiveHourResetsAt', 'sevenDayPct', 'sevenDayResetsAt'] as const

// The text of a status line's stdin as a reading; null when it is not JSON.
export function readingOfText(stdin: string, atMs: number): UsageReading | null {
  try {
    return readingOf(JSON.parse(stdin), atMs)
  } catch {
    return null
  }
}

// ---- which readings are kept ---------------------------------------------------------------------------------------
// Claude Code runs the status line after every reply, so most readings only move the same numbers on.
// A stretch: readings in a row where the same numbers are present, the dollar figure does not drop and no window's
// reset time changes. Kept: the first and the latest reading of each stretch.
// - the first of a session: where the plan's limits stood when it began;
// - the latest before a drop: that stretch's peak, which the session's estimate adds up (estimateOf);
// - the readings around a window's reset: so a reset is told from a change.
const PRESENT = ['costUsd', 'fiveHourPct', 'fiveHourResetsAt', 'sevenDayPct', 'sevenDayResetsAt'] as const
export function continues(prev: UsageReading, next: UsageReading): boolean {
  if (PRESENT.some((k) => (prev[k] === null) !== (next[k] === null))) return false
  if (prev.costUsd !== null && next.costUsd! < prev.costUsd) return false
  return prev.fiveHourResetsAt === next.fiveHourResetsAt && prev.sevenDayResetsAt === next.sevenDayResetsAt
}

// What to do with a new reading, given the two kept last: write it over the last one, or add it.
// The last one is written over only when it is not the first of its stretch.
export function keepAs(beforeLast: UsageReading | null, last: UsageReading | null, next: UsageReading): 'replaces last' | 'added' {
  return beforeLast && last && continues(beforeLast, last) && continues(last, next) ? 'replaces last' : 'added'
}

// ---- the session's estimate ----------------------------------------------------------------------------------------
// Claude Code's total_cost_usd is a running total: it goes back to 0 on /clear, and a resumed session starts from the
// total of its earlier runs. So a session's estimate is the sum of the peaks of each stretch between drops.
// - Readings missed while the app was closed lose nothing unless a drop fell in that gap: then the peak before it is
//   the last figure seen, which is too low, never too high.
// null: no reading carried a dollar figure.
export function estimateOf(readings: Pick<UsageReading, 'costUsd'>[]): number | null {
  let earlier = 0
  let peak: number | null = null
  let prev: number | null = null
  for (const r of readings) {
    if (r.costUsd === null) continue
    if (prev !== null && r.costUsd < prev) {
      earlier += peak!
      peak = r.costUsd
    } else peak = Math.max(peak ?? 0, r.costUsd)
    prev = r.costUsd
  }
  return peak === null ? null : earlier + peak
}

// ---- the plan's limits ---------------------------------------------------------------------------------------------
export type LimitPoint = { pct: number; resetsAt: number | null; atMs: number }
// Where a window stood at the first and the latest reading that had it.
export type LimitSpan = { first: LimitPoint; latest: LimitPoint }
// firstAtMs, latestAtMs: the first and latest reading of any kind. A window Claude Code never reported is null.
export type PlanLimits = { fiveHour: LimitSpan | null; sevenDay: LimitSpan | null; firstAtMs: number; latestAtMs: number }
export type SessionUsage = { estUsd: number | null; limits: PlanLimits }

function spanOf(readings: UsageReading[], pct: 'fiveHourPct' | 'sevenDayPct', resetsAt: 'fiveHourResetsAt' | 'sevenDayResetsAt'): LimitSpan | null {
  const with_ = readings.filter((r) => r[pct] !== null)
  if (!with_.length) return null
  const point = (r: UsageReading): LimitPoint => ({ pct: r[pct]!, resetsAt: r[resetsAt], atMs: r.atMs })
  return { first: point(with_[0]), latest: point(with_[with_.length - 1]) }
}

// A session's kept readings, oldest first, as what is shown. null: the status line recorded nothing for it.
export function sessionUsage(readings: UsageReading[]): SessionUsage | null {
  if (!readings.length) return null
  return {
    estUsd: estimateOf(readings),
    limits: {
      fiveHour: spanOf(readings, 'fiveHourPct', 'fiveHourResetsAt'), sevenDay: spanOf(readings, 'sevenDayPct', 'sevenDayResetsAt'),
      firstAtMs: readings[0].atMs, latestAtMs: readings[readings.length - 1].atMs
    }
  }
}

// Several sessions' limits as one: the earliest first reading and the latest reading among them. The limit belongs to
// the account, so the sessions of a ticket all read the same windows.
export function joinLimits(all: (PlanLimits | null)[]): PlanLimits | null {
  const have = all.filter((l): l is PlanLimits => l !== null)
  if (!have.length) return null
  const join = (k: 'fiveHour' | 'sevenDay'): LimitSpan | null => {
    const spans = have.map((l) => l[k]).filter((s): s is LimitSpan => s !== null)
    if (!spans.length) return null
    return { first: spans.reduce((a, s) => (s.first.atMs < a.first.atMs ? s : a)).first, latest: spans.reduce((a, s) => (s.latest.atMs > a.latest.atMs ? s : a)).latest }
  }
  return { fiveHour: join('fiveHour'), sevenDay: join('sevenDay'), firstAtMs: Math.min(...have.map((l) => l.firstAtMs)), latestAtMs: Math.max(...have.map((l) => l.latestAtMs)) }
}

// A window's reset time only moves when the window ends and a new one begins.
export const hasReset = (s: LimitSpan): boolean => s.first.resetsAt !== null && s.latest.resetsAt !== null && s.first.resetsAt !== s.latest.resetsAt
// Whether the latest reading of all still had this window (Claude Code drops a window once its reset time passes).
export const stillReported = (l: PlanLimits, s: LimitSpan): boolean => s.latest.atMs === l.latestAtMs

// ---- words ---------------------------------------------------------------------------------------------------------
export const NOT_YOUR_BILL = "Claude Code's own estimate at list price; on a subscription it is not your bill."
export const HELPERS_NOT_DOCUMENTED = 'Whether the estimate includes helper agents (subagents) is not documented by Claude Code.'
// Where the estimate comes from, and so which sessions have none.
export const ONLY_APP_SESSIONS = 'Claude Code\'s estimate is recorded only for a Claude Code session Signoff AI started or restarted with "Record cost and plan use from Claude Code" on in Settings; a session started in your own terminal has none.'
export const LIMIT_NAMES = { fiveHour: '5-hour limit', sevenDay: 'Weekly limit' } as const

export const pctWords = (pct: number): string => `${Math.round(pct)}%`

// "14:50" when it is on the day of `sameDayAs`, else "Thu 9 Oct 14:50" (always, when sameDayAs is null).
// zone: an IANA name; left out, the computer's own.
export function clockWords(ms: number, sameDayAs: number | null, zone?: string): string {
  const parts = (t: number): Record<string, string> =>
    Object.fromEntries(new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: zone }).formatToParts(t).map((p) => [p.type, p.value]))
  const p = parts(ms)
  const a = sameDayAs === null ? null : parts(sameDayAs)
  const clock = `${p.hour}:${p.minute}`
  return a && p.day === a.day && p.month === a.month && p.year === a.year ? clock : `${p.weekday} ${p.day} ${p.month} ${clock}`
}

// "5-hour limit: 34% → 41%, resets 14:50". A window that reset in between says so: the two figures are of different
// windows, so they are never shown as a change.
export function limitWords(name: string, l: PlanLimits, s: LimitSpan, zone?: string): string {
  const resets = s.latest.resetsAt === null ? '' : `, resets ${clockWords(s.latest.resetsAt * 1000, s.latest.atMs, zone)}`
  const ended = stillReported(l, s) ? '' : ` (the last reading that had this window, ${clockWords(s.latest.atMs, l.latestAtMs, zone)}; Claude Code has reported none since)`
  if (hasReset(s)) return `${name}: ${pctWords(s.first.pct)} at the first reading; the window has reset since, now ${pctWords(s.latest.pct)}${resets}${ended}`
  const stood = s.first.atMs === s.latest.atMs ? pctWords(s.latest.pct) : `${pctWords(s.first.pct)} → ${pctWords(s.latest.pct)}`
  return `${name}: ${stood}${resets}${ended}`
}

// The plan's limits as lines, then whose they are. of: whose readings ("session", "ticket").
// Nothing reported: one line that says so (an API key has no plan limits; a subscription has them after the first reply).
export function limitLines(l: PlanLimits, of: 'session' | 'ticket', zone?: string): string[] {
  const spans = (['fiveHour', 'sevenDay'] as const).flatMap((k) => (l[k] ? [limitWords(LIMIT_NAMES[k], l, l[k], zone)] : []))
  if (!spans.length) return ['Plan limits: Claude Code reported none (it reports them on a claude.ai subscription, after the first reply).']
  const when = l.firstAtMs === l.latestAtMs ? `at this ${of}'s one reading (${clockWords(l.latestAtMs, null, zone)})` : `at this ${of}'s first and latest reading (latest ${clockWords(l.latestAtMs, null, zone)})`
  return [...spans, `Plan limits are as Claude Code reported them ${when}. The limit is shared by every session of the account, so the change is not this ${of}'s alone.`]
}
