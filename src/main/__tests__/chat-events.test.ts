// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { describe, expect, it } from 'vitest'
import { appendEvents, CHAT_PAGE, earlierCount, EMPTY_CHAT, KEEP_EVENTS, loadedEvents, trimToKeep } from '../../renderer/src/chat/chat-events'
import { foldTurns, toRows } from '../../renderer/src/chat/transcript'

const prompt = (text: string): Record<string, unknown> => ({ type: 'prompt', text })
const tool = (id: string): Record<string, unknown> => ({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name: 'Bash', input: {} }] } })
const result = (): Record<string, unknown> => ({ type: 'turn_end', ms: 1 })
const turn = (n: number, tools: number): Record<string, unknown>[] => [prompt(`p${n}`), ...Array.from({ length: tools }, (_, i) => tool(`t${n}-${i}`)), result()]

describe('the open chat keeps a bounded number of events', () => {
  it(`keeps at most ${KEEP_EVENTS} events as they arrive, and then shows Load earlier`, () => {
    let c = EMPTY_CHAT
    for (let i = 0; i < 300; i++) c = appendEvents(c, turn(i, 3)) // 1500 events
    expect(c.events.length).toBeLessThanOrEqual(KEEP_EVENTS)
    expect(c.more).toBe(true)
    expect(c.events.at(-1)).toEqual(result())
  })

  it('trims at a message you sent, so a turn keeps its tool calls under its prompt', () => {
    const events = [...turn(0, 3), ...turn(1, 3), ...turn(2, 3)] // 5 each
    const t = trimToKeep(events, 8)
    expect(t).toEqual({ events: turn(2, 3), trimmed: true })
    expect(foldTurns(toRows(t.events as never[])).map((r) => r.kind)).toEqual(['prompt', 'steps', 'result'])
  })

  it('cuts inside a turn longer than what is kept', () => {
    const events = turn(0, 20)
    const t = trimToKeep(events, 5)
    expect(t.events).toEqual(events.slice(-5))
  })

  it('adds a batch of events with one copy and keeps their order', () => {
    const c = appendEvents(EMPTY_CHAT, [prompt('a'), tool('x'), result()])
    expect(c.events).toEqual([prompt('a'), tool('x'), result()])
    expect(c.more).toBe(false)
    expect(appendEvents(c, [])).toBe(c)
  })

  it('Load earlier asks for a page more and keeps that many while new events arrive; a new session starts again', () => {
    const first = loadedEvents(Array.from({ length: KEEP_EVENTS }, (_, i) => prompt(`m${i}`)), true, KEEP_EVENTS)
    const n = earlierCount(first)
    expect(n).toBe(KEEP_EVENTS + CHAT_PAGE)
    const loaded = loadedEvents(Array.from({ length: n }, (_, i) => prompt(`m${i}`)), false, n)
    expect(loaded.events).toHaveLength(n)
    const after = appendEvents(loaded, [prompt('new')])
    expect(after.events).toHaveLength(n)
    expect(after.events.at(-1)).toEqual(prompt('new'))
    expect(after.more).toBe(true)
    expect(EMPTY_CHAT.keep).toBe(KEEP_EVENTS)
  })
})
