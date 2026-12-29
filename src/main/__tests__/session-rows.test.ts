// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { describe, expect, it } from 'vitest'
import { nestingOf, sameRow, waitingBySession } from '../../renderer/src/ide/session-list'
import { contentGate } from '../../renderer/src/ide/content-gate'
import { waitingOn, type BoardState } from '../../renderer/src/board/types'

const s = (id: string, parent_id: string | null = null): { id: string; parent_id: string | null } => ({ id, parent_id })

describe('nestingOf', () => {
  // a > b > c, a > d, e alone, f under a session that is not in the list
  const here = [s('a'), s('b', 'a'), s('c', 'b'), s('d', 'a'), s('e'), s('f', 'gone')]
  const n = nestingOf(here)

  it('puts a session whose parent is not listed at the top level', () => {
    expect(n.roots.map((x) => x.id)).toEqual(['a', 'e', 'f'])
  })
  it('lists children in list order, and none for a leaf', () => {
    expect(n.kids('a').map((x) => x.id)).toEqual(['b', 'd'])
    expect(n.kids('c')).toEqual([])
  })
  it('finds everything below a session', () => {
    expect([...n.under('a')].sort()).toEqual(['b', 'c', 'd'])
    expect([...n.under('e')]).toEqual([])
  })
  it('offers as parents every other session not below it', () => {
    expect(n.parentsFor('a').map((x) => x.id)).toEqual(['e', 'f'])
    expect(n.parentsFor('c').map((x) => x.id)).toEqual(['a', 'b', 'd', 'e', 'f'])
  })
  it('matches the row count used for the Move button: others minus those below', () => {
    for (const x of here) expect(here.length - 1 - n.under(x.id).size).toBe(n.parentsFor(x.id).length)
  })
  it('ends on a parent loop in the data instead of walking forever', () => {
    const loop = nestingOf([s('x', 'y'), s('y', 'x')])
    expect([...loop.under('x')].sort()).toEqual(['x', 'y'])
  })
})

describe('waitingBySession', () => {
  const d = (session: string | null, status: string, product_at: string | null = null, later_at: string | null = null): BoardState['decisions'][number] =>
    ({ session, status, product_at, later_at }) as BoardState['decisions'][number]
  const board = {
    decisions: [d('a', 'open'), d('a', 'open'), d('a', 'answered'), d('a', 'open', '2026-12-01'), d('b', 'open', null, '2026-12-01'), d(null, 'open'), d('c', 'open')],
    reviews: [
      { session: 'a', status: 'open', changes: [{ verdict: 'question' }] }, { session: 'b', status: 'accepted', changes: [] },
      { session: 'c', status: 'open', changes: [] }, { session: 'c', status: 'open', changes: [{ verdict: 'reject' }] } // Claude is on the last one
    ],
    approvals: [{ session_id: 'b' }, { session_id: 'c' }]
  } as unknown as BoardState

  it('counts the same as waitingOn for every session', () => {
    const counts = waitingBySession(board)
    for (const sid of ['a', 'b', 'c', 'nobody']) expect(counts.get(sid) ?? 0).toBe(waitingOn(board, sid))
    expect(Object.fromEntries(counts)).toEqual({ a: 3, b: 1, c: 3 })
  })
})

describe('sameRow', () => {
  const actions = { open: (): void => {} }
  const row = (over: object = {}): object => ({ s: { id: 'a', title: 'T', activity: { status: 'working', detail: null, since: 'x' } }, label: 'T', count: 0, plan: { key: 'K-1', done: 1, total: 2 }, actions, ...over })

  it('holds when a new board read brings the same session and plan in new objects', () => {
    expect(sameRow(row(), row())).toBe(true)
  })
  it('breaks when the session, its activity or its plan changed', () => {
    expect(sameRow(row(), row({ s: { id: 'a', title: 'T2', activity: { status: 'working', detail: null, since: 'x' } } }))).toBe(false)
    expect(sameRow(row(), row({ s: { id: 'a', title: 'T', activity: { status: 'waiting', detail: null, since: 'x' } } }))).toBe(false)
    expect(sameRow(row(), row({ plan: { key: 'K-1', done: 2, total: 2 } }))).toBe(false)
    expect(sameRow(row(), row({ plan: undefined }))).toBe(false)
  })
  it('breaks on any other value, and on new handlers', () => {
    expect(sameRow(row(), row({ count: 1 }))).toBe(false)
    expect(sameRow(row(), row({ actions: { open: (): void => {} } }))).toBe(false)
    expect(sameRow(row(), row({ extra: true }))).toBe(false)
  })
})

describe('contentGate', () => {
  it('lets a value through only when its content differs from the last one let through', () => {
    const differs = contentGate<{ tasks: string[] }>({ tasks: [] })
    expect(differs({ tasks: [] })).toBe(false)
    expect(differs({ tasks: ['a'] })).toBe(true)
    expect(differs({ tasks: ['a'] })).toBe(false)
    expect(differs({ tasks: [] })).toBe(true)
  })
})
