// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { beforeEach, describe, expect, it } from 'vitest'
import type { AccessNotice } from '../../shared/access'
import type { AccessOn, AccessView } from '../../shared/access-view'
import { openStore, type Store } from '../store'
import { LAST_DAY_MS, UpdateNotifier } from '../update-notifier'

const STOPS = '2027-02-01T00:00:00Z'
const AVAILABLE: AccessNotice = { kind: 'update-available', version: '1.1.0' }
const SOON: AccessNotice = { kind: 'update-soon', version: '1.1.0', from: STOPS }
const NEW = 'Signoff AI: new version', LAST = 'Signoff AI: update needed'
let db: Store, notice: AccessNotice | null, off: boolean, focused: boolean, enabled: boolean, now: number, told: string[][]
// A new one each time, as after a restart: what was told is read from the store.
const check = (): void => new UpdateNotifier(db, {
  view: () => (off ? { on: false } : ({ on: true, state: 'ok', notice, releaseNotes: 'Faster.' } as AccessOn)) as AccessView,
  focused: () => focused, enabled: () => enabled, notify: (title, body) => void told.push([title, body]), now: () => now
}).check()
beforeEach(() => { db = openStore(':memory:'); notice = AVAILABLE; off = false; focused = false; enabled = true; now = Date.parse(STOPS) - 10 * LAST_DAY_MS; told = [] })

describe('update notifications', () => {
  it('a new version is told once, also after a restart; the next version is told again', () => {
    check(); check()
    expect(told).toEqual([[NEW, 'Version 1.1.0 is available. Faster.']])
    notice = { kind: 'update-available', version: '1.2.0' }
    check()
    expect(told[1]).toEqual([NEW, 'Version 1.2.0 is available. Faster.'])
  })
  it('a version that will stop is told when it is new, and once more in its last day', () => {
    notice = SOON
    check(); check()
    now = Date.parse(STOPS) - LAST_DAY_MS - 1
    check()
    expect(told.map(([title]) => title)).toEqual([NEW])
    now += 1
    check(); check()
    expect(told.map(([title]) => title)).toEqual([NEW, LAST])
  })
  it('first heard of in its last day: told once, not twice', () => {
    notice = SOON
    now = Date.parse(STOPS) - 1000
    check(); check()
    expect(told.map(([title]) => title)).toEqual([LAST])
  })
  it('a deadline moved to a later date is told again on its own last day', () => {
    notice = SOON
    now = Date.parse(STOPS) - 1000
    check()
    notice = { ...SOON, from: '2027-03-01T00:00:00Z' }
    check()
    expect(told).toHaveLength(1)
    now = Date.parse('2027-02-28T12:00:00Z')
    check()
    expect(told.map(([title]) => title)).toEqual([LAST, LAST])
  })
  it('with the window in front the line is on screen, so it is not told, then or later', () => {
    focused = true
    check()
    focused = false
    check()
    expect(told).toEqual([])
  })
  it('switched off it tells nothing; switched on again it still tells', () => {
    enabled = false
    check()
    expect(told).toEqual([])
    enabled = true
    check()
    expect(told).toHaveLength(1)
  })
  it('nothing to say: no notice, a payment notice, or a copy without the account service', () => {
    notice = null
    check()
    notice = { kind: 'payment-soon', from: STOPS }
    check()
    notice = AVAILABLE; off = true
    check()
    expect(told).toEqual([])
  })
})
