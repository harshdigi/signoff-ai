// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { HeldAnswers, UNDO_MS } from '../../renderer/src/board/held-answer'

describe('a one-click answer waits before it is sent', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })
  const sent = (error: string | null = null): ReturnType<typeof vi.fn<() => Promise<string | null>>> => vi.fn(async () => error)

  it('sends once, after the wait and not before', async () => {
    const h = new HeldAnswers(), send = sent()
    h.hold('T/D1', 'A', send)
    await vi.advanceTimersByTimeAsync(UNDO_MS - 1)
    expect(send).not.toHaveBeenCalled()
    expect(h.get('T/D1')?.state).toBe('held')
    await vi.advanceTimersByTimeAsync(1)
    expect(send).toHaveBeenCalledTimes(1)
    expect(h.get('T/D1')).toBeUndefined()
  })
  it('Undo: never sent, and the card can be answered again', async () => {
    const h = new HeldAnswers(), first = sent(), second = sent()
    h.hold('T/D1', 'A', first)
    h.undo('T/D1')
    h.hold('T/D1', 'B', second)
    await vi.advanceTimersByTimeAsync(UNDO_MS)
    expect(first).not.toHaveBeenCalled()
    expect(second).toHaveBeenCalledTimes(1)
  })
  it('a second click does not replace the first answer or restart its wait', async () => {
    const h = new HeldAnswers(), first = sent(), second = sent()
    h.hold('T/D1', 'A', first)
    await vi.advanceTimersByTimeAsync(UNDO_MS - 1)
    h.hold('T/D1', 'B', second)
    await vi.advanceTimersByTimeAsync(UNDO_MS)
    expect(first).toHaveBeenCalledTimes(1)
    expect(second).not.toHaveBeenCalled()
  })
  it('a failed send keeps its reason, and the card can be answered again', async () => {
    const h = new HeldAnswers(), again = sent()
    h.hold('T/D1', 'A', sent('T/D1 is withdrawn'))
    await vi.advanceTimersByTimeAsync(UNDO_MS)
    expect(h.get('T/D1')).toMatchObject({ state: 'failed', error: 'T/D1 is withdrawn' })
    h.hold('T/D1', 'B', again)
    await vi.advanceTimersByTimeAsync(UNDO_MS)
    expect(again).toHaveBeenCalledTimes(1)
    expect(h.get('T/D1')).toBeUndefined()
  })
  it('closing the window sends what is held, once', async () => {
    const h = new HeldAnswers(), one = sent(), two = sent()
    h.hold('T/D1', 'A', one)
    h.hold('T/D2', 'B', two)
    h.sendAll()
    await vi.advanceTimersByTimeAsync(UNDO_MS)
    expect(one).toHaveBeenCalledTimes(1)
    expect(two).toHaveBeenCalledTimes(1)
  })
})
