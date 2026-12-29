// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import Database from 'better-sqlite3'
import { mkdtempSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { beforeEach, describe, expect, it } from 'vitest'
import { deleteSession, touchSession } from '../../shared/board'
import { basisLines, chipWords, costReportLines, costTable, rowWords, statusLineWords, totalLines } from '../../shared/session-cost'
import { HELPERS_NOT_DOCUMENTED, NOT_YOUR_BILL, ONLY_APP_SESSIONS } from '../../shared/session-usage'
import { FIVE_HOUR_RESETS, SEVEN_DAY_RESETS, statusJson } from '../../shared/__tests__/statusline-json'
import { sessionCostOf, ticketCostOf, type Transcripts } from '../cost-facts'
import { getSettings, saveSettings } from '../settings'
import { ownStatusLine } from '../statusline'
import { openStore, SCHEMA_VERSION, type Store } from '../store'
import { UNDO_V44 } from '../store/__tests__/undo'
import { recordUsage, sessionUsageOf, usageReadings } from '../usage-facts'

// SIGNOFF-62/D4: Claude Code's own numbers, as its status line JSON gives them, recorded per session and shown as
// what they are: an estimate, and the account's limits.
let dir: string
let db: Store
let log: string[]
// No transcript anywhere: time comes from stored turn ends only.
const transcripts: Transcripts = { locate: () => ({ path: null, copy: false, gone: false }) }
const T0 = Date.UTC(2026, 9, 9, 12, 0)
const min = (n: number): number => T0 + n * 60_000
const take = (session: string, atMs: number, o: Parameters<typeof statusJson>[1] = {}, startedAs: string | null = session): ReturnType<typeof recordUsage> =>
  recordUsage(db, startedAs, JSON.stringify(statusJson(session, o)), atMs, (l) => log.push(l))
const rows = (session: string): Record<string, unknown>[] => db.prepare('SELECT * FROM session_usage WHERE session_id = ? ORDER BY id').all(session) as Record<string, unknown>[]
let seq = 0
const turnEnd = (session: string, ms: number): void =>
  void db.prepare('INSERT INTO chat_events (session_id, seq, event, created_at) VALUES (?, ?, ?, ?)').run(session, ++seq, JSON.stringify({ type: 'turn_end', ms }), new Date(T0).toISOString())
const result = (session: string, costUsd: number): void =>
  void db.prepare('INSERT INTO chat_events (session_id, seq, event, created_at) VALUES (?, ?, ?, ?)').run(session, ++seq, JSON.stringify({ type: 'result', duration_ms: 60_000, total_cost_usd: costUsd }), new Date(T0).toISOString())

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'usage-facts-'))
  db = openStore(join(dir, 'board.db'))
  log = []
  seq = 0
})

describe('recording a status line reading', () => {
  it('the full JSON, under the session the app started: every number, as given', () => {
    touchSession(db, 's1', { title: 'Gift cards' })
    expect(take('s1', T0)).toEqual({ session: 's1' })
    expect(rows('s1')).toEqual([{
      id: 1, session_id: 's1', at: '2026-10-09T12:00:00.000Z', model_id: 'claude-opus-5-5', cost_usd: 0.84, duration_ms: 720_000, api_duration_ms: 230_000,
      five_hour_pct: 34, five_hour_resets_at: FIVE_HOUR_RESETS, seven_day_pct: 12, seven_day_resets_at: SEVEN_DAY_RESETS
    }])
    expect(log).toEqual([])
  })

  it('an absent number is NULL in the store and null when read: never 0', () => {
    touchSession(db, 's1', {})
    take('s1', T0, { cost: null, noRateLimits: true })
    expect(rows('s1')[0]).toMatchObject({ cost_usd: null, five_hour_pct: null, five_hour_resets_at: null, seven_day_pct: null, seven_day_resets_at: null, duration_ms: 720_000 })
    expect(db.prepare('SELECT count(*) AS n FROM session_usage WHERE cost_usd IS NULL AND five_hour_pct IS NULL AND seven_day_resets_at IS NULL').get()).toEqual({ n: 1 })
    expect(usageReadings(db, 's1')[0]).toMatchObject({ costUsd: null, fiveHourPct: null, sevenDayPct: null })
    expect(sessionUsageOf(db, 's1')).toEqual({ estUsd: null, limits: { fiveHour: null, sevenDay: null, firstAtMs: T0, latestAtMs: T0 } })
    // One window absent on its own.
    touchSession(db, 's2', {})
    take('s2', T0, { fiveHour: null })
    expect(rows('s2')[0]).toMatchObject({ cost_usd: 0.84, five_hour_pct: null, five_hour_resets_at: null, seven_day_pct: 12 })
    // A reported 0 is kept as 0.
    touchSession(db, 's3', {})
    take('s3', T0, { cost: 0 })
    expect([rows('s3')[0].cost_usd, sessionUsageOf(db, 's3')!.estUsd]).toEqual([0, 0])
  })

  it('kept sparsely: the first and the latest of each stretch, and the estimate is the same as from every reading', () => {
    touchSession(db, 's1', {})
    const figures: [number, number, [number, number]][] = [
      [0, 0, [34, FIVE_HOUR_RESETS]], [1, 0.1, [35, FIVE_HOUR_RESETS]], [2, 0.3, [36, FIVE_HOUR_RESETS]], [3, 0.9, [41, FIVE_HOUR_RESETS]],
      [4, 0, [41, FIVE_HOUR_RESETS]], // the dollar figure dropped (/clear)
      [5, 0.2, [42, FIVE_HOUR_RESETS]], [6, 0.3, [43, FIVE_HOUR_RESETS]],
      [200, 0.35, [2, FIVE_HOUR_RESETS + 18_000]], // the 5-hour window reset
      [201, 0.4, [3, FIVE_HOUR_RESETS + 18_000]], [202, 0.45, [4, FIVE_HOUR_RESETS + 18_000]]
    ]
    for (const [m, cost, fiveHour] of figures) take('s1', min(m), { cost, fiveHour })
    expect(rows('s1').map((r) => [(Date.parse(r.at as string) - T0) / 60_000, r.cost_usd, r.five_hour_pct])).toEqual([[0, 0, 34], [3, 0.9, 41], [4, 0, 41], [6, 0.3, 43], [200, 0.35, 2], [202, 0.45, 4]])
    expect(sessionUsageOf(db, 's1')!.estUsd).toBeCloseTo(1.35, 10)
  })

  it('the app restarts in between: the readings are in the store, so the estimate goes on from them', () => {
    touchSession(db, 's1', {})
    take('s1', min(0), { cost: 0.2 })
    take('s1', min(5), { cost: 0.5 })
    db.close()
    db = openStore(join(dir, 'board.db'))
    take('s1', min(90), { cost: 0.95 }) // the session went on while the app was closed
    expect(sessionUsageOf(db, 's1')!.estUsd).toBe(0.95)
    // A resume restores the total: the figure does not drop, so nothing is counted twice.
    take('s1', min(120), { cost: 0.95 })
    take('s1', min(125), { cost: 1.2 })
    expect([sessionUsageOf(db, 's1')!.estUsd, rows('s1').length]).toEqual([1.2, 2])
  })

  it('the JSON names another session: recorded under it only when it is on the board, else dropped and logged', () => {
    touchSession(db, 's1', {})
    touchSession(db, 'after-clear', {})
    // /clear began a new conversation in the same terminal, and its SessionStart hook put it on the board.
    expect(take('after-clear', T0, { cost: 0.1 }, 's1')).toEqual({ session: 'after-clear' })
    expect([rows('s1').length, rows('after-clear').length]).toEqual([0, 1])
    expect(take('stranger', T0, {}, 's1')).toEqual({ not: 'not on the board' })
    expect(db.prepare('SELECT count(*) AS n FROM session_usage').get()).toEqual({ n: 1 })
    expect(log).toEqual(['status line: a reading for stranger was dropped: no such session on the board (the terminal was started as s1)'])
    // No session in the environment at all: the JSON's session, when it is on the board.
    expect(take('s1', T0, {}, null)).toEqual({ session: 's1' })
  })

  it('not the JSON of a status line: nothing is recorded', () => {
    touchSession(db, 's1', {})
    for (const stdin of ['', '{"session_id": "s1", "cost": {', '[]', '{"session_id":"s1"}', JSON.stringify({ cost: { total_cost_usd: 1 } })]) {
      expect(recordUsage(db, 's1', stdin, T0, (l) => log.push(l))).toEqual({ not: 'not a reading' })
    }
    expect(db.prepare('SELECT count(*) AS n FROM session_usage').get()).toEqual({ n: 0 })
  })

  it('a removed session takes its readings with it', () => {
    touchSession(db, 's1', {})
    take('s1', T0)
    db.prepare("UPDATE sessions SET archived = 1 WHERE id = 's1'").run()
    deleteSession(db, 's1')
    expect(db.prepare('SELECT count(*) AS n FROM session_usage').get()).toEqual({ n: 0 })
  })
})

describe('the setting', () => {
  it('is on unless you turn it off, and takes only on or off', () => {
    expect(getSettings(db).recordClaudeUsage).toBe(true)
    expect(saveSettings(db, { recordClaudeUsage: false }).recordClaudeUsage).toBe(false)
    expect(() => saveSettings(db, { recordClaudeUsage: 'no' as unknown as boolean })).toThrow('bad record cost and plan use no')
    // Off: a reading that still arrives (a session started before) is not recorded.
    touchSession(db, 's1', {})
    return ownStatusLine(db, transcripts, 's1', JSON.stringify(statusJson('s1')), T0, (l) => log.push(l)).then((line) => {
      expect([line, rows('s1').length]).toEqual(['Signoff AI: recording cost and plan use is off in Settings', 0])
    })
  })
})

describe('the store', () => {
  it('an upgrade from version 43 adds the table and keeps the board', () => {
    const path = join(dir, 'older.db')
    const first = openStore(path)
    touchSession(first, 's1', { ticket: 'ABC-12', title: 'Gift cards' })
    first.close()
    const old = new Database(path)
    old.exec(UNDO_V44)
    old.pragma('user_version = 43')
    expect(old.prepare("SELECT name FROM sqlite_master WHERE name LIKE 'session_usage%'").all()).toEqual([])
    old.close()
    const up = openStore(path)
    expect([up.pragma('user_version', { simple: true }), SCHEMA_VERSION]).toEqual([SCHEMA_VERSION, SCHEMA_VERSION])
    expect(up.prepare('SELECT id, ticket, title FROM sessions').all()).toEqual([{ id: 's1', ticket: 'ABC-12', title: 'Gift cards' }])
    expect((up.prepare("SELECT name FROM pragma_table_info('session_usage')").all() as { name: string }[]).map((r) => r.name))
      .toEqual(['id', 'session_id', 'at', 'model_id', 'cost_usd', 'duration_ms', 'api_duration_ms', 'five_hour_pct', 'five_hour_resets_at', 'seven_day_pct', 'seven_day_resets_at'])
    // A reading needs its session.
    expect(() => up.prepare("INSERT INTO session_usage (session_id, at) VALUES ('nobody', 't')").run()).toThrow(/FOREIGN KEY/)
  })
})

describe('what is shown: one session', () => {
  it('an estimate and limits: marked as an estimate everywhere, with what it is', async () => {
    touchSession(db, 's1', { title: 'Gift cards' })
    turnEnd('s1', 720_000)
    take('s1', min(0), { cost: 0, noRateLimits: true })
    take('s1', min(1), { cost: 0.1 })
    take('s1', min(30), { cost: 0.84, fiveHour: [41, FIVE_HOUR_RESETS], sevenDay: [13, SEVEN_DAY_RESETS] })
    const c = await sessionCostOf(db, 's1', transcripts)
    expect(c).toMatchObject({ costUsd: 0.84, costFrom: 'estimate', setAsideUsd: null, notRecorded: ['tokens'] })
    expect(chipWords(c)).toBe('12 min · est. $0.84 · 5-hour limit 41%')
    expect(statusLineWords(c)).toBe('12 min · est. $0.84 · 5-hour limit 41%')
    expect(rowWords(c).cost).toBe('est. $0.84')
    expect(basisLines(c, 'UTC')).toEqual([
      'Time: the sum of 1 timed turn.',
      'Tokens: not recorded.',
      "Cost: est. $0.84 (USD). Claude Code's own estimate at list price; on a subscription it is not your bill.",
      '5-hour limit: 34% → 41%, resets 14:50',
      'Weekly limit: 12% → 13%, resets Tue 13 Oct 16:00',
      "Plan limits are as Claude Code reported them at this session's first and latest reading (latest Fri 9 Oct 12:30). The limit is shared by every session of the account, so the change is not this session's alone."
    ])
    // signoff cost, for this session: the same lines, and what is not documented.
    const table = costTable('Time and cost of this session', [c], null, 'UTC')
    expect(table.slice(0, 3)).toEqual([
      'Time and cost of this session',
      'Session     Role     Time    Turns  Tokens in     Tokens out    Cost (USD)',
      'Gift cards  session  12 min  1      not recorded  not recorded  est. $0.84'
    ])
    expect(table.slice(3)).toEqual([...basisLines(c, 'UTC'), HELPERS_NOT_DOCUMENTED, 'Cost is in USD and only what Claude Code reported. Tokens in count cached reads too. Nothing is worked out from a price list.'])
  })

  it('nothing recorded: "not recorded", why, and no figure', async () => {
    touchSession(db, 's1', { title: 'In my terminal' })
    turnEnd('s1', 720_000)
    const c = await sessionCostOf(db, 's1', transcripts)
    expect(c).toMatchObject({ costUsd: null, costFrom: null, limits: null })
    expect(chipWords(c)).toBe('12 min · cost not recorded')
    expect(statusLineWords(c)).toBe('12 min')
    expect(rowWords(c).cost).toBe('not recorded')
    expect(basisLines(c)[2]).toBe(`Cost: not recorded. ${ONLY_APP_SESSIONS} Tokens are not turned into money.`)
    const words = [chipWords(c), ...basisLines(c), ...costTable('This session', [c], null)].join('\n')
    expect(words).not.toMatch(/\$|est\.|limit:/)
    // Not even a time: the terminal's line says so in words.
    touchSession(db, 'empty', {})
    expect(statusLineWords(await sessionCostOf(db, 'empty', transcripts))).toBe('Signoff AI: nothing recorded yet')
  })

  it('a reading with no dollar figure and no limits (an API key, before any reply): not recorded, never $0', async () => {
    touchSession(db, 's1', {})
    take('s1', T0, { cost: null, noRateLimits: true })
    const c = await sessionCostOf(db, 's1', transcripts)
    expect([c.costUsd, chipWords(c)]).toEqual([null, 'time and cost not recorded'])
    expect(basisLines(c, 'UTC').slice(2)).toEqual([`Cost: not recorded. ${ONLY_APP_SESSIONS} Tokens are not turned into money.`, 'Plan limits: Claude Code reported none (it reports them on a claude.ai subscription, after the first reply).'])
    expect([chipWords(c), ...basisLines(c)].join('\n')).not.toMatch(/\$|\b0\b/)
  })

  it('a window that reset in between: said to have reset, never a change', async () => {
    touchSession(db, 's1', {})
    take('s1', min(0), { cost: 0.2, fiveHour: [88, FIVE_HOUR_RESETS] })
    take('s1', min(200), { cost: 0.5, fiveHour: [3, FIVE_HOUR_RESETS + 18_000] })
    const c = await sessionCostOf(db, 's1', transcripts)
    expect(chipWords(c)).toBe('time not recorded · est. $0.50 · 5-hour limit 3%')
    expect(basisLines(c, 'UTC')[3]).toBe('5-hour limit: 88% at the first reading; the window has reset since, now 3%, resets 19:50')
    expect(costTable('This session', [c], null, 'UTC')).toContain('5-hour limit: 88% at the first reading; the window has reset since, now 3%, resets 19:50')
    expect(basisLines(c, 'UTC').join('\n')).not.toMatch(/88% → 3%/)
  })

  it('an older chat with money on its results, resumed with the status line: the estimate is shown and the older figure is not added', async () => {
    touchSession(db, 's1', {})
    result('s1', 0.3)
    take('s1', T0, { cost: 0.5, noRateLimits: true })
    const c = await sessionCostOf(db, 's1', transcripts)
    expect(c).toMatchObject({ costUsd: 0.5, costFrom: 'estimate', setAsideUsd: 0.3 })
    expect(basisLines(c)[2]).toBe("Cost: est. $0.50 (USD). Claude Code's own estimate at list price; on a subscription it is not your bill. The $0.30 recorded with this session's earlier turns is not added: the estimate of a resumed session starts from its earlier runs.")
    // Without a reading, the older figure is shown as before.
    touchSession(db, 'old', {})
    result('old', 0.3)
    const old = await sessionCostOf(db, 'old', transcripts)
    expect([chipWords(old), basisLines(old)[2]]).toEqual(['1 min · $0.30', 'Cost: $0.30 (USD), as Claude Code reported it.'])
  })
})

describe('what is shown: a ticket where only some sessions have an estimate', () => {
  const team = (): void => {
    touchSession(db, 'lead', { ticket: 'ABC-12', title: 'ABC-12 · plan' })
    db.prepare("UPDATE sessions SET workflow = 'feature', started_at = '2026-10-09T12:00:00.000Z' WHERE id = 'lead'").run()
    for (const [id, role, title, at] of [['impl', 'implementer', 'Redeem a card', '12:01'], ['rev', 'reviewer', 'Review redeem', '12:02'], ['mine', 'implementer', 'Refund to a card', '12:03']] as const) {
      touchSession(db, id, { ticket: 'ABC-12', title })
      db.prepare('UPDATE sessions SET role = ?, parent_id = ?, started_at = ? WHERE id = ?').run(role, 'lead', `2026-10-09T${at}:00.000Z`, id)
    }
    take('lead', min(0), { cost: 0.5, fiveHour: [30, FIVE_HOUR_RESETS] })
    take('lead', min(20), { cost: 0.9, fiveHour: [35, FIVE_HOUR_RESETS] })
    take('impl', min(10), { cost: 0.4, fiveHour: [33, FIVE_HOUR_RESETS] })
    take('impl', min(50), { cost: 1.0, fiveHour: [47, FIVE_HOUR_RESETS] })
    take('rev', min(30), { cost: 0.2, fiveHour: [40, FIVE_HOUR_RESETS] })
    // mine: started in your own terminal, so nothing was recorded.
  }

  it('the total adds the estimates and says how many sessions have none', async () => {
    team()
    const c = await ticketCostOf(db, 'ABC-12', transcripts)
    expect(c.sessions.map((s) => [s.session, s.costUsd, s.costFrom])).toEqual([['lead', 0.9, 'estimate'], ['impl', 1.0, 'estimate'], ['rev', 0.2, 'estimate'], ['mine', null, null]])
    expect(c.total).toMatchObject({ costUsd: 2.1, withCost: 3, withEstimate: 3, costFrom: 'estimate', sessions: 4 })
    // The ticket page's table: the Total row's cell.
    expect([rowWords(c.total).cost, rowWords(c.sessions[3]).cost]).toEqual(['est. $2.10 (3 of 4)', 'not recorded'])
    // Under the table, and in the result report.
    expect(totalLines(c.total, 'UTC')).toEqual([
      'Time: not recorded.',
      "Cost: est. $2.10 (USD), recorded for 3 of 4 sessions; not recorded for the other 1. Claude Code's own estimate at list price; on a subscription it is not your bill.",
      'Tokens: not recorded.',
      'Whether the estimate includes helper agents (subagents) is not documented by Claude Code.',
      '5-hour limit: 30% → 47%, resets 14:50',
      'Weekly limit: 12% → 12%, resets Tue 13 Oct 16:00',
      "Plan limits are as Claude Code reported them at this ticket's first and latest reading (latest Fri 9 Oct 12:50). The limit is shared by every session of the account, so the change is not this ticket's alone."
    ])
    expect(costReportLines(c, 'UTC')).toEqual([
      ...totalLines(c.total, 'UTC').map((l) => `- ${l}`),
      '- By role:',
      '  - lead: time not recorded, tokens not recorded, cost est. $0.90',
      '  - implementer (2 sessions): time not recorded, tokens not recorded, cost est. $1.00, recorded for 1 of 2 sessions',
      '  - reviewer: time not recorded, tokens not recorded, cost est. $0.20'
    ])
    // signoff cost --ticket.
    expect(costTable('Time and cost of ABC-12, 4 sessions', c.sessions, c.total, 'UTC')).toEqual([
      'Time and cost of ABC-12, 4 sessions',
      'Session           Role         Time          Turns         Tokens in     Tokens out    Cost (USD)',
      'ABC-12 · plan     lead         not recorded  not recorded  not recorded  not recorded  est. $0.90',
      'Redeem a card     implementer  not recorded  not recorded  not recorded  not recorded  est. $1.00',
      'Review redeem     reviewer     not recorded  not recorded  not recorded  not recorded  est. $0.20',
      'Refund to a card  implementer  not recorded  not recorded  not recorded  not recorded  not recorded',
      'Total                          not recorded  not recorded  not recorded  not recorded  est. $2.10 (3 of 4)',
      ...totalLines(c.total, 'UTC'),
      ONLY_APP_SESSIONS,
      'Cost is in USD and only what Claude Code reported. Tokens in count cached reads too. Nothing is worked out from a price list.'
    ])
  })

  it('an older chat\'s figure and an estimate in one total: added, and the total says how many of each', async () => {
    team()
    result('mine', 0.25)
    const c = await ticketCostOf(db, 'ABC-12', transcripts)
    expect(rowWords(c.total).cost).toBe('est. $2.35')
    expect(totalLines(c.total, 'UTC')[1]).toBe("Cost: est. $2.35 (USD) (3 from Claude Code's estimate, 1 as reported with earlier turns). Claude Code's own estimate at list price; on a subscription it is not your bill.")
  })

  it('wherever an estimate shows, so does what it is', async () => {
    team()
    touchSession(db, 'solo', { title: 'Solo' })
    take('solo', T0, { cost: 0.84 })
    const ticket = await ticketCostOf(db, 'ABC-12', transcripts)
    const solo = await sessionCostOf(db, 'solo', transcripts)
    const places = {
      'the chip\'s tooltip': basisLines(solo, 'UTC'),
      'under the ticket\'s table': totalLines(ticket.total, 'UTC'),
      'the result report': costReportLines(ticket, 'UTC'),
      'signoff cost': costTable('This session', [solo], null, 'UTC'),
      'signoff cost --ticket': costTable('The ticket', ticket.sessions, ticket.total, 'UTC')
    }
    for (const [place, lines] of Object.entries(places)) {
      expect([place, lines.join('\n').includes('est. $')]).toEqual([place, true])
      expect([place, lines.join('\n').includes(NOT_YOUR_BILL)]).toEqual([place, true])
      // Every figure is marked: no bare dollar amount beside an estimate.
      expect([place, lines.join('\n').replace(/est\. (under )?\$/g, '').includes('$')]).toEqual([place, false])
    }
    // Not documented, so said: in the report and in signoff cost.
    for (const place of ['the result report', 'signoff cost', 'signoff cost --ticket'] as const) expect([place, places[place].join('\n').includes(HELPERS_NOT_DOCUMENTED)]).toEqual([place, true])
  })
})

describe('the app\'s own line for the terminal', () => {
  it('records the reading, then says the session\'s numbers: only the parts that are there', async () => {
    touchSession(db, 's1', {})
    turnEnd('s1', 720_000)
    const line = (stdin: unknown, startedAs: string | null = 's1'): Promise<string> => ownStatusLine(db, transcripts, startedAs, typeof stdin === 'string' ? stdin : JSON.stringify(stdin), T0, (l) => log.push(l))
    expect(await line(statusJson('s1', { fiveHour: [41, FIVE_HOUR_RESETS] }))).toBe('12 min · est. $0.84 · 5-hour limit 41%')
    expect(rows('s1').length).toBe(1)
    touchSession(db, 'key', {})
    expect(await line(statusJson('key', { noRateLimits: true }), 'key')).toBe('est. $0.84')
    touchSession(db, 'one', {})
    expect(await line(statusJson('one', { fiveHour: null }), 'one')).toBe('est. $0.84')
    touchSession(db, 'free', {})
    expect(await line(statusJson('free', { cost: null }), 'free')).toBe('5-hour limit 34%')
    expect(await line('{"session_id": "s1", "cost": {')).toBe('Signoff AI: cost not recorded (the status line data could not be read)')
    expect(await line(statusJson('stranger'))).toBe('Signoff AI: cost not recorded (this session is not on the board)')
  })

  it('the numbers cannot be read: a plain line, and the reason in the log', async () => {
    touchSession(db, 's1', {})
    const broken: Transcripts = { locate: () => { throw new Error('the copies folder is gone') } }
    expect(await ownStatusLine(db, broken, 's1', JSON.stringify(statusJson('s1')), T0, (l) => log.push(l))).toBe('Signoff AI: time and cost could not be read')
    expect(log).toEqual(['status line: the copies folder is gone'])
    // The reading itself was recorded before the words were asked for.
    expect(rows('s1').length).toBe(1)
  })
})
