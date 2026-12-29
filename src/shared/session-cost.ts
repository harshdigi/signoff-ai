// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2

// Time and cost of a session, and of a ticket with its team (SIGNOFF-62 step 4).
// - Only what was recorded: a missing number is null and reads "not recorded", never 0.
// - Money is Claude Code's own figure, in USD. Tokens are never turned into money here: prices change, and a wrong
//   number is worse than none.
// - Two sources of money: Claude Code's estimate, read by the status line of a session the app started
//   (shared/session-usage.ts), and the figure an older chat's stored results carried.
// - The facts come in as chat lines (the session's saved conversation, and the events the app stored for it), so
//   this file reads no file and no store, and the window can use its words. main/cost-facts.ts finds and reads them.
import { HELPERS_NOT_DOCUMENTED, joinLimits, LIMIT_NAMES, limitLines, NOT_YOUR_BILL, ONLY_APP_SESSIONS, pctWords, stillReported, type PlanLimits, type SessionUsage } from './session-usage'

// ---- Claude Code's usage record ------------------------------------------------------------------------------------
export type Usage = { input: number; output: number; costUsd: number | null }
// { input_tokens, cache_creation_input_tokens, cache_read_input_tokens, output_tokens }, and its total_cost_usd.
// input: all three input counts together. null: no usage record at all.
export function usageOf(usage: unknown, totalCostUsd?: unknown): Usage | null {
  if (!usage || typeof usage !== 'object') return null
  const u = usage as Record<string, unknown>
  const n = (k: string): number => (typeof u[k] === 'number' ? (u[k] as number) : 0)
  return { input: n('input_tokens') + n('cache_creation_input_tokens') + n('cache_read_input_tokens'), output: n('output_tokens'), costUsd: typeof totalCostUsd === 'number' ? totalCostUsd : null }
}

// ---- one record, counted -------------------------------------------------------------------------------------------
// A chat line as the transcript reader gives it (main/transcript.ts ChatLine), or an event stored in chat_events:
// - turn_end { ms }: a turn ended; ms is its length when Claude Code recorded it;
// - result { duration_ms, total_cost_usd, usage }: a turn's end in Claude Code's stream output (older sessions);
// - assistant { message: { id, usage } }: one reply, with the tokens of its request.
export type CostLine = { type?: string; at?: string; ms?: number | null; message?: unknown; duration_ms?: unknown; total_cost_usd?: unknown; usage?: unknown }

type Tokens = { input: number; output: number }
// requests: tokens per request, by the reply's message id. Claude Code saves one line per part of a reply, each with
// the request's usage, so a reply is counted once (its largest counts).
export type CostTally = {
  turns: number; timedTurns: number; turnMs: number
  first: number | null; last: number | null
  requests: Map<string, Tokens>; unnamed: Tokens | null
  resultTokens: Tokens | null
  // Claude Code's cost "so far" in one run of it; a lower figure than the one before means a new run began.
  cost: { earlierRuns: number; thisRun: number } | null
}
export const newTally = (): CostTally => ({ turns: 0, timedTurns: 0, turnMs: 0, first: null, last: null, requests: new Map(), unnamed: null, resultTokens: null, cost: null })

const plus = (a: Tokens | null, b: Tokens): Tokens => ({ input: (a?.input ?? 0) + b.input, output: (a?.output ?? 0) + b.output })

// One reply's usage. Also called for a helper agent's replies, which are not chat lines but were paid for too.
export function tallyReply(t: CostTally, message: unknown): void {
  const m = (message ?? {}) as { id?: unknown; usage?: unknown }
  const u = usageOf(m.usage)
  if (!u) return
  if (typeof m.id !== 'string' || !m.id) { t.unnamed = plus(t.unnamed, u); return }
  const seen = t.requests.get(m.id)
  t.requests.set(m.id, { input: Math.max(seen?.input ?? 0, u.input), output: Math.max(seen?.output ?? 0, u.output) })
}

function tallyTurn(t: CostTally, ms: unknown): void {
  t.turns++
  if (typeof ms !== 'number' || !(ms >= 0)) return
  t.timedTurns++
  t.turnMs += ms
}

export function tallyLine(t: CostTally, e: CostLine): void {
  const at = e.at ? Date.parse(e.at) : NaN
  if (!isNaN(at)) {
    t.first = t.first === null ? at : Math.min(t.first, at)
    t.last = t.last === null ? at : Math.max(t.last, at)
  }
  if (e.type === 'turn_end') tallyTurn(t, e.ms)
  else if (e.type === 'assistant') tallyReply(t, e.message)
  else if (e.type === 'result') {
    tallyTurn(t, e.duration_ms)
    const u = usageOf(e.usage ?? {}, e.total_cost_usd)!
    if (e.usage) t.resultTokens = plus(t.resultTokens, u)
    if (u.costUsd === null) return
    if (!t.cost) t.cost = { earlierRuns: 0, thisRun: u.costUsd }
    else if (u.costUsd < t.cost.thisRun) t.cost = { earlierRuns: t.cost.earlierRuns + t.cost.thisRun, thisRun: u.costUsd }
    else t.cost.thisRun = u.costUsd
  }
}

// A session's two records as one. Both may hold the same conversation (an older session), so:
// - turns and their time: the stored events' when they have any turn end, else the transcript's;
// - tokens: each request once, whichever record it is in;
// - money: only the stored events carry it.
export function joinTallies(events: CostTally, transcript: CostTally | null): CostTally {
  if (!transcript) return events
  const turnsFrom = events.turns ? events : transcript
  const times = [events.first, events.last, transcript.first, transcript.last].filter((x): x is number => x !== null)
  const anyUnnamed = events.unnamed || transcript.unnamed
  return {
    turns: turnsFrom.turns, timedTurns: turnsFrom.timedTurns, turnMs: turnsFrom.turnMs,
    first: times.length ? Math.min(...times) : null, last: times.length ? Math.max(...times) : null,
    requests: new Map([...transcript.requests, ...events.requests]),
    unnamed: anyUnnamed ? plus(plus(null, events.unnamed ?? { input: 0, output: 0 }), transcript.unnamed ?? { input: 0, output: 0 }) : null,
    resultTokens: events.resultTokens, cost: events.cost
  }
}

// ---- what was recorded ---------------------------------------------------------------------------------------------
// turns: the sum of the turns Claude Code timed. first to last: from the first line to the last, waiting included.
export type TimeFrom = 'turns' | 'first to last'
// estimate: Claude Code's running estimate, read by the status line. results: what stored turn results carried.
export type CostFrom = 'estimate' | 'results'
// costUsd: the money shown. The estimate when the status line recorded one, else the stored results' figure.
// setAsideUsd: the stored results' figure, left out because there is an estimate: a resumed session's estimate
//   starts from its earlier runs, so adding the two could count the same money twice.
// limits: the plan's limits as the status line read them; null when it recorded nothing.
export type Recorded = {
  activeMs: number | null; timeFrom: TimeFrom | null
  turns: number | null; untimedTurns: number
  tokensIn: number | null; tokensOut: number | null
  costUsd: number | null; costFrom: CostFrom | null; setAsideUsd: number | null
  limits: PlanLimits | null
}

// usage: what the status line recorded for the session (main/usage-facts.ts); null: nothing.
export function recordedOf(t: CostTally, usage: SessionUsage | null): Recorded {
  const perReply = t.requests.size || t.unnamed ? [...t.requests.values()].reduce(plus, t.unnamed ?? { input: 0, output: 0 }) : null
  const tokens = perReply ?? t.resultTokens
  const span = t.first !== null && t.last !== null && t.last > t.first ? t.last - t.first : null
  const [activeMs, timeFrom]: [number | null, TimeFrom | null] = t.timedTurns ? [t.turnMs, 'turns'] : span !== null ? [span, 'first to last'] : [null, null]
  return {
    activeMs, timeFrom, turns: t.turns || null, untimedTurns: t.turns - t.timedTurns,
    tokensIn: tokens?.input ?? null, tokensOut: tokens?.output ?? null,
    ...moneyOf(t.cost ? t.cost.earlierRuns + t.cost.thisRun : null, usage?.estUsd ?? null),
    limits: usage?.limits ?? null
  }
}

function moneyOf(results: number | null, estimate: number | null): Pick<Recorded, 'costUsd' | 'costFrom' | 'setAsideUsd'> {
  if (estimate !== null) return { costUsd: estimate, costFrom: 'estimate', setAsideUsd: results }
  return { costUsd: results, costFrom: results === null ? null : 'results', setAsideUsd: null }
}

// What is missing, in words. Empty: everything was recorded.
export function notRecorded(r: Recorded): string[] {
  return [
    ...(r.activeMs === null ? ['time'] : r.timeFrom === 'turns' && r.untimedTurns ? [`the time of ${r.untimedTurns} of ${r.turns} turns`] : []),
    ...(r.turns === null ? ['turns'] : []),
    ...(r.tokensIn === null ? ['tokens'] : []),
    ...(r.costUsd === null ? ['cost'] : [])
  ]
}

// ---- sessions and tickets ------------------------------------------------------------------------------------------
export type CostSession = { id: string; title: string | null; role: string | null; workflow: string | null; ticket: string | null; transcript: string | null }
export type SessionCost = Recorded & { session: string; title: string; role: string; notRecorded: string[] }
// with*: how many sessions had that number; a total is over those only. withEstimate: sessions whose money is
// Claude Code's estimate. A total's limits: the earliest first and the latest reading of its sessions.
export type CostTotal = Recorded & { sessions: number; withTime: number; firstToLast: number; withTurns: number; withTokens: number; withCost: number; withEstimate: number }
export type TicketCost = { ticket: string; sessions: SessionCost[]; total: CostTotal }

// The role a line is shown under: the team role, else lead for a session that leads a team, else session.
export const roleOf = (s: Pick<CostSession, 'role' | 'workflow'>): string => s.role ?? (s.workflow ? 'lead' : 'session')

export function sessionCost(s: CostSession, t: CostTally, usage: SessionUsage | null): SessionCost {
  const r = recordedOf(t, usage)
  return { ...r, session: s.id, title: s.title?.trim() || s.id.slice(0, 8), role: roleOf(s), notRecorded: notRecorded(r) }
}

const sumOf = (xs: (number | null)[]): number | null => (xs.some((x) => x !== null) ? xs.reduce<number>((n, x) => n + (x ?? 0), 0) : null)

export function totalOf(sessions: Recorded[]): CostTotal {
  const have = (k: keyof Recorded): number => sessions.filter((s) => s[k] !== null).length
  const activeMs = sumOf(sessions.map((s) => s.activeMs))
  const firstToLast = sessions.filter((s) => s.timeFrom === 'first to last').length
  const withEstimate = sessions.filter((s) => s.costFrom === 'estimate').length
  return {
    sessions: sessions.length,
    activeMs, timeFrom: activeMs === null ? null : firstToLast === have('activeMs') ? 'first to last' : 'turns', withTime: have('activeMs'), firstToLast,
    turns: sumOf(sessions.map((s) => s.turns)), untimedTurns: sessions.reduce((n, s) => n + s.untimedTurns, 0), withTurns: have('turns'),
    tokensIn: sumOf(sessions.map((s) => s.tokensIn)), tokensOut: sumOf(sessions.map((s) => s.tokensOut)), withTokens: have('tokensIn'),
    costUsd: sumOf(sessions.map((s) => s.costUsd)), withCost: have('costUsd'), withEstimate,
    costFrom: withEstimate ? 'estimate' : have('costUsd') ? 'results' : null, setAsideUsd: sumOf(sessions.map((s) => s.setAsideUsd)),
    limits: joinLimits(sessions.map((s) => s.limits))
  }
}

export const ticketCost = (ticket: string, sessions: SessionCost[]): TicketCost => ({ ticket: ticket.toUpperCase(), sessions, total: totalOf(sessions) })

// ---- words ---------------------------------------------------------------------------------------------------------
export const NOT_RECORDED = 'not recorded'

// "45 s", "12 min", "1 h 5 min". Under a second of recorded time still reads as time, not as nothing.
export function spanWords(ms: number): string {
  const s = Math.round(ms / 1000)
  if (s < 1) return 'under 1 s'
  if (s < 60) return `${s} s`
  const min = Math.round(s / 60)
  return min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${min % 60} min`
}
// "$0.84". A recorded amount under a cent is not shown as $0.00.
export const moneyWords = (usd: number): string => (usd > 0 && usd < 0.005 ? 'under $0.01' : `$${usd.toFixed(2)}`)
export const countWords = (n: number): string => n.toLocaleString('en-US')

const timeWords = (r: Recorded): string => (r.activeMs === null ? NOT_RECORDED : spanWords(r.activeMs))
// "est. $0.84": Claude Code's estimate is always marked as one. "$0.84": what an older chat's results carried.
const paidWords = (r: Recorded): string => (r.costFrom === 'estimate' ? `est. ${moneyWords(r.costUsd!)}` : moneyWords(r.costUsd!))
const costWords = (r: Recorded): string => (r.costUsd === null ? NOT_RECORDED : paidWords(r))
// "5-hour limit 41%": where the 5-hour window stands, when the latest reading still had it.
const fiveHourNow = (r: Recorded): string[] => (r.limits?.fiveHour && stillReported(r.limits, r.limits.fiveHour) ? [`${LIMIT_NAMES.fiveHour} ${pctWords(r.limits.fiveHour.latest.pct)}`] : [])

// The chip on a session: "12 min · est. $0.84 · 5-hour limit 41%", "12 min · cost not recorded",
// "time and cost not recorded". In two parts, so a narrow window can leave the limit to the tooltip.
export function chipParts(r: Recorded): { numbers: string; limit: string | null } {
  const limit = fiveHourNow(r)[0] ?? null
  if (r.activeMs === null && r.costUsd === null && !limit) return { numbers: `time and cost ${NOT_RECORDED}`, limit }
  return { numbers: `${r.activeMs === null ? `time ${NOT_RECORDED}` : spanWords(r.activeMs)} · ${r.costUsd === null ? `cost ${NOT_RECORDED}` : paidWords(r)}`, limit }
}
export function chipWords(r: Recorded): string {
  const { numbers, limit } = chipParts(r)
  return limit ? `${numbers} · ${limit}` : numbers
}

// The app's own status line in a session's terminal: the chip's words, with only the parts that were recorded.
export const NOTHING_RECORDED_YET = 'Signoff AI: nothing recorded yet'
export function statusLineWords(r: Recorded): string {
  const parts = [...(r.activeMs === null ? [] : [spanWords(r.activeMs)]), ...(r.costUsd === null ? [] : [paidWords(r)]), ...fiveHourNow(r)]
  return parts.length ? parts.join(' · ') : NOTHING_RECORDED_YET
}

// What the chip's numbers are, and what is missing: its tooltip, and the lines under a session's table.
// zone: for the times of the plan's limits (session-usage.ts clockWords).
export function basisLines(r: Recorded, zone?: string): string[] {
  const setAside = r.setAsideUsd === null ? '' : ` The ${moneyWords(r.setAsideUsd)} recorded with this session's earlier turns is not added: the estimate of a resumed session starts from its earlier runs.`
  return [
    r.timeFrom === 'turns' ? `Time: the sum of ${r.turns! - r.untimedTurns} timed ${r.turns! - r.untimedTurns === 1 ? 'turn' : 'turns'}${r.untimedTurns ? ` (${r.untimedTurns} more had no time recorded)` : ''}.`
      : r.timeFrom === 'first to last' ? 'Time: from the first message to the last, waiting included (no turn was timed).' : `Time: ${NOT_RECORDED}.`,
    r.tokensIn === null ? `Tokens: ${NOT_RECORDED}.` : `Tokens: ${countWords(r.tokensIn)} in (cached reads included), ${countWords(r.tokensOut!)} out.`,
    r.costUsd === null ? `Cost: ${NOT_RECORDED}. ${ONLY_APP_SESSIONS} Tokens are not turned into money.`
      : r.costFrom === 'estimate' ? `Cost: ${paidWords(r)} (USD). ${NOT_YOUR_BILL}${setAside}`
        : `Cost: ${moneyWords(r.costUsd)} (USD), as Claude Code reported it.`,
    ...(r.limits ? limitLines(r.limits, 'session', zone) : [])
  ]
}

const part = (n: number, of: number, what: string): string => (n === of ? '' : `, ${what} for ${n} of ${of} sessions`)

// The total's lines: each number with how many sessions it covers, then the plan's limits when Claude Code gave them.
// An estimate carries what it is, and what is not known about it.
export function totalLines(t: CostTotal, zone?: string): string[] {
  const time = t.activeMs === null ? `Time: ${NOT_RECORDED}.`
    : `Time: ${spanWords(t.activeMs)}${part(t.withTime, t.sessions, 'recorded')}${t.firstToLast ? ` (${t.firstToLast === t.withTime ? 'all' : t.firstToLast} from first to last message, waiting included)` : ''}${t.untimedTurns && t.firstToLast !== t.withTime ? `; ${t.untimedTurns} ${t.untimedTurns === 1 ? 'turn' : 'turns'} had no time recorded` : ''}.`
  const covers = `${part(t.withCost, t.sessions, 'recorded')}${t.withCost < t.sessions ? `; ${NOT_RECORDED} for the other ${t.sessions - t.withCost}` : ''}`
  // Some sessions' money is the estimate and some an older chat's figure: the total says how many of each.
  const mixed = t.withEstimate < t.withCost ? ` (${t.withEstimate} from Claude Code's estimate, ${t.withCost - t.withEstimate} as reported with earlier turns)` : ''
  const cost = t.costUsd === null ? `Cost: ${NOT_RECORDED} (Claude Code reported none, and tokens are not turned into money).`
    : t.costFrom === 'estimate' ? `Cost: ${paidWords(t)} (USD)${covers}${mixed}. ${NOT_YOUR_BILL}`
      : `Cost: ${moneyWords(t.costUsd)} (USD, as Claude Code reported it)${covers}.`
  const tokens = t.tokensIn === null ? `Tokens: ${NOT_RECORDED}.`
    : `Tokens: ${countWords(t.tokensIn)} in (cached reads included), ${countWords(t.tokensOut!)} out${part(t.withTokens, t.sessions, 'recorded')}.`
  return [time, cost, tokens, ...(t.costFrom === 'estimate' ? [HELPERS_NOT_DOCUMENTED] : []), ...(t.limits ? limitLines(t.limits, 'ticket', zone) : [])]
}

// The result report's "Time and cost" lines, in Markdown: the totals, then a line per role.
export function costReportLines(c: TicketCost, zone?: string): string[] {
  if (!c.sessions.length) return [`- Time and cost: no session is recorded for ${c.ticket}.`]
  const roles = [...new Set(c.sessions.map((s) => s.role))]
  return [
    ...totalLines(c.total, zone).map((l) => `- ${l}`),
    '- By role:',
    ...roles.map((role) => {
      const of = c.sessions.filter((s) => s.role === role)
      const t = totalOf(of)
      const tokens = t.tokensIn === null ? `tokens ${NOT_RECORDED}` : `${countWords(t.tokensIn)} tokens in, ${countWords(t.tokensOut!)} out`
      return `  - ${role}${of.length > 1 ? ` (${of.length} sessions)` : ''}: time ${timeWords(t)}${t.activeMs === null ? '' : part(t.withTime, t.sessions, 'recorded')}, ${tokens}, cost ${costWords(t)}${t.costUsd === null ? '' : part(t.withCost, t.sessions, 'recorded')}`
    })
  ]
}

// A row's cells, in words: a session's, or a total's. A total that covers only some of the sessions says how many,
// so a missing number is never read as counted in. * marks a time taken from first to last message.
export type RowWords = { time: string; turns: string; tokensIn: string; tokensOut: string; cost: string }
export function rowWords(r: Recorded | CostTotal): RowWords {
  const t = 'sessions' in r ? r : null
  const of = (n: number | undefined): string => (t && n !== undefined && n < t.sessions ? ` (${n} of ${t.sessions})` : '')
  return {
    time: r.activeMs === null ? NOT_RECORDED : spanWords(r.activeMs) + (!t && r.timeFrom === 'first to last' ? ' *' : '') + of(t?.withTime),
    turns: r.turns === null ? NOT_RECORDED : String(r.turns) + of(t?.withTurns),
    tokensIn: r.tokensIn === null ? NOT_RECORDED : countWords(r.tokensIn) + of(t?.withTokens),
    tokensOut: r.tokensOut === null ? NOT_RECORDED : countWords(r.tokensOut!) + of(t?.withTokens),
    cost: r.costUsd === null ? NOT_RECORDED : paidWords(r) + of(t?.withCost)
  }
}
export const FIRST_TO_LAST_NOTE = '* from the first message to the last, waiting included (no turn was timed).'

// signoff cost: a plain-text table, one row per session, then what the numbers are.
export function costTable(head: string, sessions: SessionCost[], total: CostTotal | null, zone?: string): string[] {
  const cells = (r: Recorded | CostTotal): string[] => Object.values(rowWords(r))
  const oneLine = (s: string): string => s.replace(/\s+/g, ' ').trim()
  const rows = [
    ['Session', 'Role', 'Time', 'Turns', 'Tokens in', 'Tokens out', 'Cost (USD)'],
    ...sessions.map((s) => [oneLine(s.title).slice(0, 40), s.role, ...cells(s)]),
    ...(total ? [['Total', '', ...cells(total)]] : [])
  ]
  const width = rows[0].map((_, i) => Math.max(...rows.map((r) => r[i].length)))
  return [
    head,
    ...rows.map((r) => r.map((c, i) => c.padEnd(width[i])).join('  ').trimEnd()),
    ...(total ? totalLines(total, zone) : sessions.flatMap((s) => [...basisLines(s, zone), ...(s.costFrom === 'estimate' ? [HELPERS_NOT_DOCUMENTED] : [])])),
    ...(total && sessions.some((s) => s.timeFrom === 'first to last') ? [FIRST_TO_LAST_NOTE] : []),
    ...(total && total.withCost < total.sessions ? [ONLY_APP_SESSIONS] : []),
    'Cost is in USD and only what Claude Code reported. Tokens in count cached reads too. Nothing is worked out from a price list.'
  ]
}
