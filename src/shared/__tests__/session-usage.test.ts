// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { describe, expect, it } from 'vitest'
import { clockWords, continues, estimateOf, joinLimits, keepAs, limitLines, readingOf, readingOfText, sessionUsage, type UsageReading } from '../session-usage'
import { FIVE_HOUR_RESETS, SEVEN_DAY_RESETS, statusJson } from './statusline-json'

// SIGNOFF-62/D4: what Claude Code reports to a status line command, as readings. Only what the JSON held.
const T0 = Date.UTC(2026, 9, 9, 12, 0) // 9 Oct 2026 12:00 UTC
const min = (n: number): number => T0 + n * 60_000
const reading = (atMs: number, o: Parameters<typeof statusJson>[1] = {}): UsageReading => readingOf(statusJson('s1', o), atMs)!
const costs = (xs: (number | null)[]): { costUsd: number | null }[] => xs.map((costUsd) => ({ costUsd }))

describe('a reading from the status line JSON', () => {
  it('the full JSON: every number kept, as given', () => {
    expect(readingOf(statusJson('s1'), T0)).toEqual({
      session: 's1', atMs: T0, modelId: 'claude-opus-5-5', costUsd: 0.84, durationMs: 720_000, apiDurationMs: 230_000,
      fiveHourPct: 34, fiveHourResetsAt: FIVE_HOUR_RESETS, sevenDayPct: 12, sevenDayResetsAt: SEVEN_DAY_RESETS
    })
  })

  it('no rate_limits (an API key), one window absent, cost absent: null, never 0', () => {
    expect(readingOf(statusJson('s1', { noRateLimits: true }), T0)).toMatchObject({ costUsd: 0.84, fiveHourPct: null, fiveHourResetsAt: null, sevenDayPct: null, sevenDayResetsAt: null })
    expect(readingOf(statusJson('s1', { sevenDay: null }), T0)).toMatchObject({ fiveHourPct: 34, sevenDayPct: null, sevenDayResetsAt: null })
    expect(readingOf(statusJson('s1', { cost: null }), T0)).toMatchObject({ costUsd: null, durationMs: 720_000, fiveHourPct: 34 })
  })

  it('a reported 0 is a number, not an absence', () => {
    expect(readingOf(statusJson('s1', { cost: 0, fiveHour: [0, FIVE_HOUR_RESETS] }), T0)).toMatchObject({ costUsd: 0, fiveHourPct: 0 })
  })

  it('not the expected JSON: nothing to record', () => {
    expect(readingOfText('{"session_id": "s1", "cost": {', T0)).toBeNull()
    expect(readingOfText('', T0)).toBeNull()
    for (const json of [null, 'text', 7, [], {}, { session_id: 9 }, { cost: { total_cost_usd: 1 } }]) expect(readingOf(json, T0)).toBeNull()
    // A session id and none of the numbers.
    expect(readingOf({ session_id: 's1', model: { id: 'm' } }, T0)).toBeNull()
  })

  it('a number of the wrong kind is absent, and the rest is kept', () => {
    const json = { session_id: 's1', model: 'opus', cost: { total_cost_usd: '0.84', total_duration_ms: -5, total_api_duration_ms: 10 }, rate_limits: { five_hour: { used_percentage: Number.NaN, resets_at: null }, seven_day: [1, 2] } }
    expect(readingOf(json, T0)).toEqual({ session: 's1', atMs: T0, modelId: null, costUsd: null, durationMs: null, apiDurationMs: 10, fiveHourPct: null, fiveHourResetsAt: null, sevenDayPct: null, sevenDayResetsAt: null })
  })
})

describe('the session\'s estimate: the sum of the peaks of each stretch between drops', () => {
  it('steady growth: the latest figure', () => {
    expect(estimateOf(costs([0, 0.1, 0.4, 0.84]))).toBe(0.84)
  })
  it('a /clear drop: the figure before it and the figure since add up', () => {
    expect(estimateOf(costs([0.2, 0.9, 0, 0.3, 0.45]))).toBeCloseTo(1.35, 10)
    // Two drops.
    expect(estimateOf(costs([0.5, 0.1, 0.25, 0.05]))).toBeCloseTo(0.8, 10)
  })
  it('a resume that restores the total: nothing is counted twice', () => {
    // The run ended at 0.9; the resumed run starts from 0.9 and goes on.
    expect(estimateOf(costs([0.3, 0.9, 0.9, 1.2]))).toBe(1.2)
  })
  it('the app was closed in between: the readings it missed lose nothing', () => {
    // Seen 0.2 and 0.5, closed while the session went on to 0.8, open again at 0.95.
    expect(estimateOf(costs([0.2, 0.5, 0.95]))).toBe(0.95)
    // A /clear fell inside the gap: the peak before it is the last figure seen (0.5, the true one was 0.8).
    expect(estimateOf(costs([0.2, 0.5, 0.1]))).toBeCloseTo(0.6, 10)
  })
  it('no figure at all is null; an absent figure between two is not a drop', () => {
    expect(estimateOf([])).toBeNull()
    expect(estimateOf(costs([null, null]))).toBeNull()
    expect(estimateOf(costs([0.4, null, 0.6]))).toBe(0.6)
    expect(estimateOf(costs([0]))).toBe(0)
  })
})

describe('which readings are kept', () => {
  it('the next reading continues the last: same numbers present, no drop, same reset times', () => {
    const a = reading(min(0), { cost: 0.2 })
    expect(continues(a, reading(min(1), { cost: 0.3, fiveHour: [36, FIVE_HOUR_RESETS] }))).toBe(true)
    expect(continues(a, reading(min(1), { cost: 0.1 }))).toBe(false) // the dollar figure dropped
    expect(continues(a, reading(min(1), { cost: 0.3, fiveHour: [2, FIVE_HOUR_RESETS + 18_000] }))).toBe(false) // the 5-hour window reset
    expect(continues(a, reading(min(1), { cost: 0.3, sevenDay: [1, SEVEN_DAY_RESETS + 604_800] }))).toBe(false) // the weekly window reset
    expect(continues(a, reading(min(1), { cost: 0.3, fiveHour: null }))).toBe(false) // a window went away
    expect(continues(reading(min(0), { noRateLimits: true }), a)).toBe(false) // the limits appeared
    expect(continues(a, reading(min(1), { cost: null }))).toBe(false) // the figure went away
  })

  it('the first and the latest of each stretch stay; the readings between are written over', () => {
    const kept: UsageReading[] = []
    const take = (r: UsageReading): void => {
      const how = keepAs(kept[kept.length - 2] ?? null, kept[kept.length - 1] ?? null, r)
      if (how === 'replaces last') kept[kept.length - 1] = r
      else kept.push(r)
    }
    const all = [
      reading(min(0), { cost: 0, noRateLimits: true }), // before the first reply: no limits yet
      reading(min(1), { cost: 0.1, fiveHour: [34, FIVE_HOUR_RESETS] }),
      reading(min(2), { cost: 0.3, fiveHour: [36, FIVE_HOUR_RESETS] }),
      reading(min(3), { cost: 0.5, fiveHour: [38, FIVE_HOUR_RESETS] }),
      reading(min(4), { cost: 0.9, fiveHour: [41, FIVE_HOUR_RESETS] }),
      reading(min(5), { cost: 0, fiveHour: [41, FIVE_HOUR_RESETS] }), // /clear
      reading(min(6), { cost: 0.2, fiveHour: [43, FIVE_HOUR_RESETS] }),
      reading(min(200), { cost: 0.25, fiveHour: [3, FIVE_HOUR_RESETS + 18_000] }), // the window reset
      reading(min(201), { cost: 0.3, fiveHour: [4, FIVE_HOUR_RESETS + 18_000] }),
      reading(min(202), { cost: 0.45, fiveHour: [6, FIVE_HOUR_RESETS + 18_000] })
    ]
    all.forEach(take)
    expect(kept.map((r) => [(r.atMs - T0) / 60_000, r.costUsd, r.fiveHourPct])).toEqual([[0, 0, null], [1, 0.1, 34], [4, 0.9, 41], [5, 0, 41], [6, 0.2, 43], [200, 0.25, 3], [202, 0.45, 6]])
    // What is shown from the kept readings is what all of them would give.
    expect(sessionUsage(kept)).toEqual(sessionUsage(all))
    expect(sessionUsage(kept)!.estUsd).toBeCloseTo(1.35, 10)
  })
})

describe('the plan\'s limits', () => {
  it('where each window stood at the first and the latest reading that had it', () => {
    const u = sessionUsage([reading(min(0), { cost: 0, noRateLimits: true }), reading(min(1), { cost: 0.1 }), reading(min(30), { cost: 0.84, fiveHour: [41, FIVE_HOUR_RESETS], sevenDay: [13, SEVEN_DAY_RESETS] })])!
    expect(u.limits).toEqual({
      fiveHour: { first: { pct: 34, resetsAt: FIVE_HOUR_RESETS, atMs: min(1) }, latest: { pct: 41, resetsAt: FIVE_HOUR_RESETS, atMs: min(30) } },
      sevenDay: { first: { pct: 12, resetsAt: SEVEN_DAY_RESETS, atMs: min(1) }, latest: { pct: 13, resetsAt: SEVEN_DAY_RESETS, atMs: min(30) } },
      firstAtMs: min(0), latestAtMs: min(30)
    })
    expect(limitLines(u.limits, 'session', 'UTC')).toEqual([
      '5-hour limit: 34% → 41%, resets 14:50',
      'Weekly limit: 12% → 13%, resets Tue 13 Oct 16:00',
      "Plan limits are as Claude Code reported them at this session's first and latest reading (latest Fri 9 Oct 12:30). The limit is shared by every session of the account, so the change is not this session's alone."
    ])
  })

  it('a window that reset in between is said to have reset, never shown as a change', () => {
    const u = sessionUsage([reading(min(0), { fiveHour: [88, FIVE_HOUR_RESETS] }), reading(min(200), { fiveHour: [3, FIVE_HOUR_RESETS + 18_000] })])!
    const lines = limitLines(u.limits, 'session', 'UTC')
    expect(lines[0]).toBe('5-hour limit: 88% at the first reading; the window has reset since, now 3%, resets 19:50')
    expect(lines.join('\n')).not.toMatch(/88% → 3%|-\d/)
  })

  it('one reading, a window Claude Code stopped reporting, and none at all', () => {
    expect(limitLines(sessionUsage([reading(min(0), { sevenDay: null })])!.limits, 'session', 'UTC')).toEqual([
      '5-hour limit: 34%, resets 14:50',
      "Plan limits are as Claude Code reported them at this session's one reading (Fri 9 Oct 12:00). The limit is shared by every session of the account, so the change is not this session's alone."
    ])
    // The 5-hour window ended and Claude Code dropped it: the last figure is said to be the last one it gave.
    const dropped = sessionUsage([reading(min(0)), reading(min(60), { fiveHour: [41, FIVE_HOUR_RESETS] }), reading(min(400), { fiveHour: null })])!
    expect(limitLines(dropped.limits, 'session', 'UTC')[0]).toBe('5-hour limit: 34% → 41%, resets 14:50 (the last reading that had this window, 13:00; Claude Code has reported none since)')
    expect(limitLines(sessionUsage([reading(min(0), { noRateLimits: true })])!.limits, 'session', 'UTC')).toEqual(['Plan limits: Claude Code reported none (it reports them on a claude.ai subscription, after the first reply).'])
  })

  it('a ticket: the earliest first reading and the latest reading of its sessions', () => {
    const a = sessionUsage([reading(min(0), { fiveHour: [30, FIVE_HOUR_RESETS] }), reading(min(20), { fiveHour: [35, FIVE_HOUR_RESETS] })])!
    const b = sessionUsage([reading(min(10), { fiveHour: [33, FIVE_HOUR_RESETS] }), reading(min(50), { fiveHour: [47, FIVE_HOUR_RESETS] })])!
    const joined = joinLimits([a.limits, null, b.limits])!
    expect(limitLines(joined, 'ticket', 'UTC')).toEqual([
      '5-hour limit: 30% → 47%, resets 14:50',
      'Weekly limit: 12% → 12%, resets Tue 13 Oct 16:00',
      "Plan limits are as Claude Code reported them at this ticket's first and latest reading (latest Fri 9 Oct 12:50). The limit is shared by every session of the account, so the change is not this ticket's alone."
    ])
    expect(joinLimits([null, null])).toBeNull()
  })

  it('no reading: nothing, not an empty answer', () => {
    expect(sessionUsage([])).toBeNull()
  })

  it('a time on another day carries its day', () => {
    expect([clockWords(min(170), min(0), 'UTC'), clockWords(min(170), null, 'UTC'), clockWords(min(60 * 13), min(0), 'UTC'), clockWords(min(170), min(0), 'Asia/Kolkata')]).toEqual(['14:50', 'Fri 9 Oct 14:50', 'Sat 10 Oct 01:00', '20:20'])
  })
})
