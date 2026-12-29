// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { describe, expect, it } from 'vitest'
import { symbolTrail } from '../../renderer/src/ide/breadcrumbs'

const at = (name: string, start: number, end: number, children?: ReturnType<typeof at>[]): { name: string; range: { start: { line: number }; end: { line: number } }; children?: ReturnType<typeof at>[] } => ({ name, range: { start: { line: start }, end: { line: end } }, ...(children ? { children } : {}) })

describe('breadcrumb symbols', () => {
  it('nested symbols around the line, outermost first; none outside', () => {
    const syms = [at('Order', 0, 20, [at('total', 2, 5), at('pay', 6, 12, [at('inner', 7, 8)])]), at('helper', 22, 25)]
    expect([symbolTrail(syms, 7), symbolTrail(syms, 3), symbolTrail(syms, 21), symbolTrail([], 1)]).toEqual([['Order', 'pay', 'inner'], ['Order', 'total'], [], []])
  })

  it('a flat answer: the symbols holding the line, widest first', () => {
    expect(symbolTrail([at('pay', 6, 12), at('Order', 0, 20)], 7)).toEqual(['Order', 'pay'])
  })
})
