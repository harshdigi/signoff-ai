// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { beforeEach, describe, expect, it } from 'vitest'
import { touchSession } from '../../shared/board'
import { basisLines, chipWords, costReportLines, costTable, moneyWords, spanWords, usageOf } from '../../shared/session-cost'
import { sessionCostOf, ticketCostOf, type Transcripts } from '../cost-facts'
import { parseRun } from '../map-claude'
import { openStore, type Store } from '../store'
import { TranscriptCopies } from '../transcript-copies'

// SIGNOFF-62 step 4: time and cost of a session and of a ticket, from what was recorded and nothing else.
let dir: string
let db: Store
let copies: TranscriptCopies
// Only the recorded path, or Signoff's copy: never this Mac's own ~/.claude.
const transcripts: Transcripts = { locate: (session, recorded) => copies.locate(session, recorded, dir) }

const at = (min: number, sec = 0): string => new Date(Date.UTC(2026, 9, 7, 10, min, sec)).toISOString()
let seq = 0
const stored = (session: string, event: Record<string, unknown>, when: string): void =>
  void db.prepare('INSERT INTO chat_events (session_id, seq, event, created_at) VALUES (?, ?, ?, ?)').run(session, ++seq, JSON.stringify(event), when)
const usage = (input: number, cacheRead: number, output: number): Record<string, number> => ({ input_tokens: input, cache_creation_input_tokens: 0, cache_read_input_tokens: cacheRead, output_tokens: output })
// A transcript the way Claude Code writes one: a reply is one line per part, each with the request's usage.
const transcript = (session: string, lines: Record<string, unknown>[]): string => {
  const p = join(dir, `${session}.jsonl`)
  writeFileSync(p, lines.map((l) => JSON.stringify(l) + '\n').join(''))
  db.prepare('UPDATE sessions SET transcript = ? WHERE id = ?').run(p, session)
  return p
}
const prompt = (text: string, when: string): Record<string, unknown> => ({ type: 'user', uuid: `u-${when}`, timestamp: when, message: { role: 'user', content: text } })
const reply = (id: string, u: Record<string, number>, when: string, more: Record<string, unknown> = {}): Record<string, unknown> =>
  ({ type: 'assistant', uuid: `a-${id}-${when}`, timestamp: when, message: { id, role: 'assistant', content: [{ type: 'text', text: 'ok' }], usage: u }, ...more })
const turnEnd = (ms: number | undefined, when: string): Record<string, unknown> => ({ type: 'system', subtype: 'turn_duration', uuid: `t-${when}`, timestamp: when, ...(ms === undefined ? {} : { durationMs: ms }) })

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'cost-facts-'))
  db = openStore(join(dir, 'board.db'))
  copies = new TranscriptCopies(join(dir, 'copies'), () => true)
  seq = 0
})

describe('time and cost of one session', () => {
  it('a chat whose stored events carry Claude Code\'s cost: its time, turns, tokens and money', async () => {
    touchSession(db, 'chat-1', { title: 'Gift cards', via: 'chat' })
    stored('chat-1', { type: 'prompt', text: 'add gift cards' }, at(0))
    stored('chat-1', { type: 'assistant', message: { id: 'm1', content: [], usage: usage(100, 900, 50) } }, at(1))
    stored('chat-1', { type: 'result', subtype: 'success', duration_ms: 90_000, total_cost_usd: 0.3, usage: usage(100, 900, 50) }, at(2))
    stored('chat-1', { type: 'assistant', message: { id: 'm2', content: [], usage: usage(200, 1800, 70) } }, at(30))
    stored('chat-1', { type: 'result', subtype: 'success', duration_ms: 630_000, total_cost_usd: 0.84, usage: usage(200, 1800, 70) }, at(40))
    const c = await sessionCostOf(db, 'chat-1', transcripts)
    expect(c).toEqual({ session: 'chat-1', title: 'Gift cards', role: 'session', activeMs: 720_000, timeFrom: 'turns', turns: 2, untimedTurns: 0, tokensIn: 3000, tokensOut: 120, costUsd: 0.84, costFrom: 'results', setAsideUsd: null, limits: null, notRecorded: [] })
    expect(chipWords(c)).toBe('12 min · $0.84')
    // Asked again after another turn: only the new events are read, and nothing is counted twice.
    stored('chat-1', { type: 'result', subtype: 'success', duration_ms: 60_000, total_cost_usd: 0.9 }, at(45))
    expect(await sessionCostOf(db, 'chat-1', transcripts)).toMatchObject({ activeMs: 780_000, turns: 3, tokensIn: 3000, tokensOut: 120, costUsd: 0.9 })
    expect(await sessionCostOf(db, 'chat-1', transcripts)).toMatchObject({ activeMs: 780_000, turns: 3, costUsd: 0.9 })
    expect(basisLines(c)).toEqual(['Time: the sum of 2 timed turns.', 'Tokens: 3,000 in (cached reads included), 120 out.', 'Cost: $0.84 (USD), as Claude Code reported it.'])
  })

  it('Claude Code\'s cost is "so far" in one run of it: a restart begins again, and the runs add up', async () => {
    touchSession(db, 'chat-2', { title: 'Two runs' })
    for (const [i, cost] of [0.2, 0.5, 0.1, 0.25].entries()) stored('chat-2', { type: 'result', duration_ms: 60_000, total_cost_usd: cost }, at(i))
    expect((await sessionCostOf(db, 'chat-2', transcripts)).costUsd).toBeCloseTo(0.75, 10)
  })

  it('a chat with no cost on its events: the money is not recorded, and is not worked out from its tokens', async () => {
    touchSession(db, 'chat-3', { title: 'No cost' })
    stored('chat-3', { type: 'prompt', text: 'hi' }, at(0))
    stored('chat-3', { type: 'assistant', message: { id: 'm1', content: [], usage: usage(5_000_000, 0, 900_000) } }, at(1))
    stored('chat-3', { type: 'turn_end', ms: 720_000 }, at(12))
    const c = await sessionCostOf(db, 'chat-3', transcripts)
    expect(c).toEqual({ session: 'chat-3', title: 'No cost', role: 'session', activeMs: 720_000, timeFrom: 'turns', turns: 1, untimedTurns: 0, tokensIn: 5_000_000, tokensOut: 900_000, costUsd: null, costFrom: null, setAsideUsd: null, limits: null, notRecorded: ['cost'] })
    expect(chipWords(c)).toBe('12 min · cost not recorded')
    expect(basisLines(c)[2]).toBe('Cost: not recorded. Claude Code\'s estimate is recorded only for a Claude Code session Signoff AI started or restarted with "Record cost and plan use from Claude Code" on in Settings; a session started in your own terminal has none. Tokens are not turned into money.')
  })

  it('a session in a terminal: turns and tokens from its transcript, a reply counted once, helper agents counted, no money', async () => {
    touchSession(db, 'term-1', { title: 'In tmux' })
    const p = transcript('term-1', [
      prompt('fix the bug', at(0)),
      // One reply saved as two lines; the second holds the final count.
      reply('m1', usage(10, 990, 1), at(0, 5)),
      reply('m1', usage(10, 990, 40), at(0, 6)),
      // A helper agent's reply: not a chat line, but paid for.
      reply('h1', usage(300, 0, 20), at(0, 30), { isSidechain: true }),
      turnEnd(65_000, at(1, 5)),
      prompt('and the test', at(20)),
      reply('m2', usage(20, 1980, 60), at(20, 30)),
      turnEnd(undefined, at(21))
    ])
    const c = await sessionCostOf(db, 'term-1', transcripts)
    expect(c).toEqual({ session: 'term-1', title: 'In tmux', role: 'session', activeMs: 65_000, timeFrom: 'turns', turns: 2, untimedTurns: 1, tokensIn: 3300, tokensOut: 120, costUsd: null, costFrom: null, setAsideUsd: null, limits: null, notRecorded: ['the time of 1 of 2 turns', 'cost'] })
    expect(chipWords(c)).toBe('1 min · cost not recorded')
    expect(basisLines(c)[0]).toBe('Time: the sum of 1 timed turn (1 more had no time recorded).')
    // Read on from where it stopped: only the new lines are added.
    appendFileSync(p, [reply('m3', usage(5, 0, 5), at(22)), turnEnd(10_000, at(22, 10))].map((l) => JSON.stringify(l) + '\n').join(''))
    expect(await sessionCostOf(db, 'term-1', transcripts)).toMatchObject({ activeMs: 75_000, turns: 3, tokensIn: 3305, tokensOut: 125 })
  })

  it('no turn was timed: the time is first to last message, and says so', async () => {
    touchSession(db, 'term-2', { title: 'Untimed' })
    transcript('term-2', [prompt('one', at(0)), reply('m1', usage(1, 0, 1), at(3)), prompt('two', at(42))])
    const c = await sessionCostOf(db, 'term-2', transcripts)
    expect(c).toMatchObject({ activeMs: 42 * 60_000, timeFrom: 'first to last', turns: null, notRecorded: ['turns', 'cost'] })
    expect(basisLines(c)[0]).toBe('Time: from the first message to the last, waiting included (no turn was timed).')
  })

  it('nothing recorded at all reads "not recorded", never 0', async () => {
    touchSession(db, 'empty', { title: 'Just opened' })
    const c = await sessionCostOf(db, 'empty', transcripts)
    expect(c).toEqual({ session: 'empty', title: 'Just opened', role: 'session', activeMs: null, timeFrom: null, turns: null, untimedTurns: 0, tokensIn: null, tokensOut: null, costUsd: null, costFrom: null, setAsideUsd: null, limits: null, notRecorded: ['time', 'turns', 'tokens', 'cost'] })
    expect(chipWords(c)).toBe('time and cost not recorded')
    const words = [chipWords(c), ...basisLines(c), ...costTable('This session', [c], null)].join('\n')
    expect(words).not.toMatch(/\b0\b/)
    expect(words).not.toMatch(/\$/)
  })

  it('the transcript is gone but Signoff kept a copy: the copy is counted', async () => {
    touchSession(db, 'kept', { title: 'Copied' })
    const p = transcript('kept', [prompt('hi', at(0)), reply('m1', usage(7, 0, 3), at(1)), turnEnd(30_000, at(1, 1))])
    expect(await copies.save('kept', p)).toBe('copied')
    rmSync(p)
    expect(await sessionCostOf(db, 'kept', transcripts)).toMatchObject({ activeMs: 30_000, turns: 1, tokensIn: 7, tokensOut: 3 })
  })

  it('an unknown session is an error, not an empty answer', async () => {
    await expect(sessionCostOf(db, 'nobody', transcripts)).rejects.toThrow('no session nobody')
  })
})

describe('time and cost of a ticket with a team', () => {
  const team = (): void => {
    touchSession(db, 'lead', { ticket: 'ABC-12', title: 'ABC-12 · plan' })
    db.prepare("UPDATE sessions SET workflow = 'feature', started_at = ? WHERE id = 'lead'").run(at(0))
    for (const [id, role, title, min] of [['impl', 'implementer', 'Redeem a card', 1], ['rev', 'reviewer', 'Review redeem', 2], ['impl-2', 'implementer', 'Refund to a card', 3]] as const) {
      touchSession(db, id, { ticket: 'ABC-12', title })
      db.prepare('UPDATE sessions SET role = ?, parent_id = ?, started_at = ? WHERE id = ?').run(role, 'lead', at(min), id)
    }
    // Under the lead, but on another ticket: that ticket's, not this one's.
    touchSession(db, 'other', { ticket: 'ABC-99', title: 'Something else' })
    db.prepare("UPDATE sessions SET parent_id = 'lead' WHERE id = 'other'").run()
    // A helper the reviewer started, with no ticket of its own: part of this one.
    touchSession(db, 'rev-helper', { title: 'Read the specs' })
    db.prepare("UPDATE sessions SET parent_id = 'rev', started_at = ? WHERE id = 'rev-helper'").run(at(4))
    // lead: an older chat with Claude Code's cost. impl: a transcript. rev: first to last only. impl-2, rev-helper: nothing.
    stored('lead', { type: 'assistant', message: { id: 'l1', content: [], usage: usage(1000, 0, 100) } }, at(0))
    stored('lead', { type: 'result', duration_ms: 300_000, total_cost_usd: 0.5 }, at(5))
    transcript('impl', [prompt('build it', at(6)), reply('i1', usage(2000, 8000, 400), at(7)), turnEnd(600_000, at(16))])
    transcript('rev', [prompt('review it', at(17)), reply('r1', usage(500, 0, 50), at(19))])
    stored('other', { type: 'result', duration_ms: 1000, total_cost_usd: 9 }, at(1))
  }

  it('sums its sessions, team members and their helpers included, with a line per session', async () => {
    team()
    const c = await ticketCostOf(db, 'abc-12', transcripts)
    expect(c.ticket).toBe('ABC-12')
    expect(c.sessions.map((s) => [s.session, s.role, s.title, s.activeMs, s.timeFrom, s.tokensIn, s.costUsd])).toEqual([
      ['lead', 'lead', 'ABC-12 · plan', 300_000, 'turns', 1000, 0.5],
      ['impl', 'implementer', 'Redeem a card', 600_000, 'turns', 10_000, null],
      ['rev', 'reviewer', 'Review redeem', 120_000, 'first to last', 500, null],
      ['impl-2', 'implementer', 'Refund to a card', null, null, null, null],
      ['rev-helper', 'session', 'Read the specs', null, null, null, null]
    ])
    expect(c.total).toEqual({ sessions: 5, activeMs: 1_020_000, timeFrom: 'turns', withTime: 3, firstToLast: 1, turns: 2, untimedTurns: 0, withTurns: 2, tokensIn: 11_500, tokensOut: 550, withTokens: 3, costUsd: 0.5, withCost: 1, withEstimate: 0, costFrom: 'results', setAsideUsd: null, limits: null })
  })

  it('costReportLines: the totals say how many sessions each number covers, then a line per role', async () => {
    team()
    expect(costReportLines(await ticketCostOf(db, 'ABC-12', transcripts))).toEqual([
      '- Time: 17 min, recorded for 3 of 5 sessions (1 from first to last message, waiting included).',
      '- Cost: $0.50 (USD, as Claude Code reported it), recorded for 1 of 5 sessions; not recorded for the other 4.',
      '- Tokens: 11,500 in (cached reads included), 550 out, recorded for 3 of 5 sessions.',
      '- By role:',
      '  - lead: time 5 min, 1,000 tokens in, 100 out, cost $0.50',
      '  - implementer (2 sessions): time 10 min, recorded for 1 of 2 sessions, 10,000 tokens in, 400 out, cost not recorded',
      '  - reviewer: time 2 min, 500 tokens in, 50 out, cost not recorded',
      '  - session: time not recorded, tokens not recorded, cost not recorded'
    ])
  })

  it('the table for signoff cost', async () => {
    team()
    const c = await ticketCostOf(db, 'ABC-12', transcripts)
    expect(costTable('Time and cost of ABC-12, 5 sessions', c.sessions, c.total)).toEqual([
      'Time and cost of ABC-12, 5 sessions',
      'Session           Role         Time             Turns         Tokens in        Tokens out    Cost (USD)',
      'ABC-12 · plan     lead         5 min            1             1,000            100           $0.50',
      'Redeem a card     implementer  10 min           1             10,000           400           not recorded',
      'Review redeem     reviewer     2 min *          not recorded  500              50            not recorded',
      'Refund to a card  implementer  not recorded     not recorded  not recorded     not recorded  not recorded',
      'Read the specs    session      not recorded     not recorded  not recorded     not recorded  not recorded',
      // A total over some of the sessions says how many: the others are not counted in as nothing.
      'Total                          17 min (3 of 5)  2 (2 of 5)    11,500 (3 of 5)  550 (3 of 5)  $0.50 (1 of 5)',
      'Time: 17 min, recorded for 3 of 5 sessions (1 from first to last message, waiting included).',
      'Cost: $0.50 (USD, as Claude Code reported it), recorded for 1 of 5 sessions; not recorded for the other 4.',
      'Tokens: 11,500 in (cached reads included), 550 out, recorded for 3 of 5 sessions.',
      '* from the first message to the last, waiting included (no turn was timed).',
      'Claude Code\'s estimate is recorded only for a Claude Code session Signoff AI started or restarted with "Record cost and plan use from Claude Code" on in Settings; a session started in your own terminal has none.',
      'Cost is in USD and only what Claude Code reported. Tokens in count cached reads too. Nothing is worked out from a price list.'
    ])
  })

  it('a ticket where no session recorded money: the total says not recorded, never $0', async () => {
    touchSession(db, 'solo', { ticket: 'ABC-13', title: 'Solo' })
    transcript('solo', [prompt('go', at(0)), reply('s1', usage(10, 0, 5), at(1)), turnEnd(60_000, at(1, 1))])
    const c = await ticketCostOf(db, 'ABC-13', transcripts)
    expect(c.total.costUsd).toBeNull()
    const lines = costReportLines(c)
    expect(lines).toEqual([
      '- Time: 1 min.',
      '- Cost: not recorded (Claude Code reported none, and tokens are not turned into money).',
      '- Tokens: 10 in (cached reads included), 5 out.',
      '- By role:',
      '  - session: time 1 min, 10 tokens in, 5 out, cost not recorded'
    ])
    expect(lines.join('\n')).not.toMatch(/\$/)
  })

  it('a ticket with no session', async () => {
    const c = await ticketCostOf(db, 'ABC-404', transcripts)
    expect(c).toEqual({ ticket: 'ABC-404', sessions: [], total: { sessions: 0, activeMs: null, timeFrom: null, withTime: 0, firstToLast: 0, turns: null, untimedTurns: 0, withTurns: 0, tokensIn: null, tokensOut: null, withTokens: 0, costUsd: null, withCost: 0, withEstimate: 0, costFrom: null, setAsideUsd: null, limits: null } })
    expect(costReportLines(c)).toEqual(['- Time and cost: no session is recorded for ABC-404.'])
  })
})

describe('the words', () => {
  it('time', () => {
    expect([400, 45_000, 59_600, 12 * 60_000, 65 * 60_000, 3 * 3600_000].map(spanWords)).toEqual(['under 1 s', '45 s', '1 min', '12 min', '1 h 5 min', '3 h 0 min'])
  })
  it('money: a recorded amount under a cent is not shown as zero', () => {
    expect([0.84, 12, 0.004, 0].map(moneyWords)).toEqual(['$0.84', '$12.00', 'under $0.01', '$0.00'])
  })
  it('one reader of Claude Code\'s usage record, also behind the map\'s runs', () => {
    expect(usageOf({ input_tokens: 1, cache_creation_input_tokens: 2, cache_read_input_tokens: 3, output_tokens: 4 }, 0.5)).toEqual({ input: 6, output: 4, costUsd: 0.5 })
    expect(usageOf(undefined, 0.5)).toBeNull()
    expect(parseRun(JSON.stringify({ result: 'ok', usage: { input_tokens: 1, output_tokens: 4 } }))).toEqual({ reply: 'ok', usage: { input: 1, output: 4, costUsd: null } })
    expect(parseRun(JSON.stringify({ result: 'ok' }))).toEqual({ reply: 'ok', usage: null })
  })
})
