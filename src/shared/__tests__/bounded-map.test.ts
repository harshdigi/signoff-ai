// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { describe, expect, it } from 'vitest'
import { BoundedMap } from '../bounded-map'

describe('BoundedMap', () => {
  it('keeps at most max entries, dropping the oldest set', () => {
    const m = new BoundedMap<string, number>(2)
    m.set('a', 1).set('b', 2).set('c', 3)
    expect([...m]).toEqual([['b', 2], ['c', 3]])
  })

  it('setting a key again makes it the newest', () => {
    const m = new BoundedMap<string, number>(2)
    m.set('a', 1).set('b', 2).set('a', 10).set('c', 3)
    expect([...m]).toEqual([['a', 10], ['c', 3]])
  })

  it('is a Map otherwise', () => {
    const m = new BoundedMap<string, number>(3)
    m.set('a', 1)
    expect(m.get('a')).toBe(1)
    expect(m.delete('a')).toBe(true)
    expect(m.size).toBe(0)
    expect(m instanceof Map).toBe(true)
  })
})
