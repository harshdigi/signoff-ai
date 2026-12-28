// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { describe, expect, it } from 'vitest'
import { MAX_HISTORY, whatChanged } from '../core-copy'

// SIGNOFF-59 step 7: one "What changed" list from add-on versions and copy events, newest first.
describe('what changed', () => {
  it('merges add-on versions and copy events by time, newest first', () => {
    const list = whatChanged(
      [{ at: 30, id: 'icons', what: 'snapshot', detail: 'version 1.1.0' }, { at: 10, id: 'icons', what: 'undo', detail: 'back to version 1.0.0' }],
      [{ at: 5, what: 'build', detail: 'abc staged' }, { at: 20, what: 'rollback', detail: 'abc: did not start' }, { at: 40, what: 'replay', detail: '1 change moved' }]
    )
    expect(list.map((i) => [i.at, i.source, i.title, i.detail])).toEqual([
      [40, 'core', 'Your build: replay', '1 change moved'],
      [30, 'add-on', 'icons', 'version 1.1.0'],
      [20, 'core', 'Your build: rollback', 'abc: did not start'],
      [10, 'add-on', 'icons: undo', 'back to version 1.0.0'],
      [5, 'core', 'Your build: build', 'abc staged']
    ])
  })

  it('keeps the newest MAX_HISTORY', () => {
    const events = Array.from({ length: 60 }, (_, i) => ({ at: i, what: 'build' as const, detail: String(i) }))
    const list = whatChanged([], events)
    expect(list).toHaveLength(MAX_HISTORY)
    expect([list[0].at, list.at(-1)?.at]).toEqual([59, 10])
  })
})
