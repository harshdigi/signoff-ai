// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { describe, expect, it } from 'vitest'
import type { Notice } from '../../shared/need-notice'
import { dropExpired, dropNotice, EMPTY_STACK, MAX_NOTICES, MAX_TOLD_KEYS, nextHideIn, NOTICE_SHOW_MS, pauseNotices, pushNotice, resumeNotices } from '../../renderer/src/ide/notice-stack'

const notice = (key: string): Notice => ({ key, line: `Question: ${key}?`, session: 'Fix login', target: { decision: key } })
const keys = (s: typeof EMPTY_STACK): string[] => s.shown.map((e) => e.notice.key)

describe('notice stack', () => {
  it(`shows at most ${MAX_NOTICES}, dropping the oldest`, () => {
    let s = EMPTY_STACK
    for (const k of ['a', 'b', 'c', 'd']) s = pushNotice(s, notice(k), 0)
    expect(keys(s)).toEqual(['b', 'c', 'd'])
  })

  it(`remembers only the last ${MAX_TOLD_KEYS} keys told`, () => {
    let s = EMPTY_STACK
    for (let i = 0; i <= MAX_TOLD_KEYS; i++) s = pushNotice(s, notice(`k${i}`), 0)
    expect(s.told.size).toBe(MAX_TOLD_KEYS)
    expect(s.told.has('k0')).toBe(false)
    expect(s.told.has(`k${MAX_TOLD_KEYS}`)).toBe(true)
  })

  it('a notice that stays (Restart background sessions) has no clock: not after the time, not after a hover', () => {
    const staying: Notice = { ...notice('stale-sessions'), button: 'Restart', stays: true }
    let s = pushNotice(pushNotice(EMPTY_STACK, staying, 0), notice('a'), 0)
    expect(nextHideIn(s, 0)).toBe(NOTICE_SHOW_MS) // only the ordinary one's clock
    s = resumeNotices(pauseNotices(s, 1000), 2000)
    s = dropExpired(s, 10 * NOTICE_SHOW_MS)
    expect([keys(s), nextHideIn(s, 10 * NOTICE_SHOW_MS)]).toEqual([['stale-sessions'], null])
    expect(keys(dropNotice(s, 'stale-sessions'))).toEqual([]) // closed, or its button pressed
  })

  it('never shows the same item twice, even after it was closed', () => {
    let s = pushNotice(EMPTY_STACK, notice('a'), 0)
    s = pushNotice(s, notice('a'), 1)
    expect(keys(s)).toEqual(['a'])
    s = pushNotice(dropNotice(s, 'a'), notice('a'), 2)
    expect(keys(s)).toEqual([])
  })

  it(`hides each one ${NOTICE_SHOW_MS / 1000} s after it came`, () => {
    let s = pushNotice(EMPTY_STACK, notice('a'), 0)
    s = pushNotice(s, notice('b'), 3000)
    expect(nextHideIn(s, 1000)).toBe(NOTICE_SHOW_MS - 1000)
    expect(keys(dropExpired(s, NOTICE_SHOW_MS - 1))).toEqual(['a', 'b'])
    s = dropExpired(s, NOTICE_SHOW_MS)
    expect([keys(s), nextHideIn(s, NOTICE_SHOW_MS)]).toEqual([['b'], 3000])
    expect(nextHideIn(dropExpired(s, 3000 + NOTICE_SHOW_MS), 0)).toBeNull()
  })

  it('hover pauses every clock; leaving resumes with the time that was left', () => {
    let s = pushNotice(EMPTY_STACK, notice('a'), 0)
    s = pauseNotices(s, 5000)
    s = pushNotice(s, notice('b'), 6000) // came while paused: waits too
    expect([nextHideIn(s, 60_000), keys(dropExpired(s, 60_000))]).toEqual([null, ['a', 'b']])
    s = resumeNotices(s, 60_000)
    expect(nextHideIn(s, 60_000)).toBe(3000)
    expect(keys(dropExpired(s, 63_000))).toEqual(['b'])
  })

  it('closing the last one while hovered unpauses, so the next one still hides', () => {
    let s = pauseNotices(pushNotice(EMPTY_STACK, notice('a'), 0), 0)
    s = pushNotice(dropNotice(s, 'a'), notice('b'), 100)
    expect(nextHideIn(s, 100)).toBe(NOTICE_SHOW_MS)
  })
})
