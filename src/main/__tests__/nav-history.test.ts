// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { describe, expect, it } from 'vitest'
import { back, forward, NO_HISTORY, visit } from '../../renderer/src/ide/nav-history'

const at = (path: string, line: number): { root: string; path: string; line: number } => ({ root: '/r', path, line })

describe('back / forward through code', () => {
  it('goes back to where you jumped from, and forward again', () => {
    let h = visit(NO_HISTORY, at('a.rb', 3)) // a.rb:3 -> b.rb:1
    h = visit(h, at('b.rb', 1)) // b.rb:1 -> c.rb:9
    const b1 = back(h, at('c.rb', 9))!
    expect(b1.to).toEqual(at('b.rb', 1))
    const b2 = back(b1.history, at('b.rb', 1))!
    expect(b2.to).toEqual(at('a.rb', 3))
    expect(back(b2.history, at('a.rb', 3))).toBeNull()
    const f1 = forward(b2.history, at('a.rb', 3))!
    expect(f1.to).toEqual(at('b.rb', 1))
    expect(forward(f1.history, at('b.rb', 1))!.to).toEqual(at('c.rb', 9))
  })

  it('a new jump clears forward; the same place twice is kept once; at most 50 places', () => {
    let h = visit(NO_HISTORY, at('a.rb', 1))
    h = back(h, at('b.rb', 1))!.history
    h = visit(visit(h, at('a.rb', 1)), at('a.rb', 1))
    expect(h).toEqual({ back: [at('a.rb', 1)], forward: [] })
    for (let i = 0; i < 60; i++) h = visit(h, at('x.rb', i))
    expect(h.back).toHaveLength(50)
    expect(h.back.at(-1)).toEqual(at('x.rb', 59))
  })
})
