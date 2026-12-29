// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { describe, expect, it, vi } from 'vitest'
import { readFolded, readTicketsOpen, saveFolded, saveTicketsOpen } from '../../renderer/src/ide/folded-sessions'
import { menuMove } from '../../renderer/src/ide/menu-keys'
import { press } from '../../renderer/src/ide/press'
import { matchesName, subtasksDone, ticketsWithoutSession, tidyable, type SessionStatus } from '../../renderer/src/ide/session-list'
import { tallyPick } from '../../renderer/src/ide/tally'

const NOW = new Date('2026-12-29T12:00:00+05:30').getTime()
const s = (id: string, o: { days?: number; parent?: string; status?: SessionStatus; title?: string } = {}): {
  id: string; parent_id: string | null; state: SessionStatus; updated_at: string; activity: { status: SessionStatus }; title: string; ticket: null; branch: string
} => ({
  id, parent_id: o.parent ?? null, state: 'waiting', updated_at: new Date(NOW - (o.days ?? 30) * 86_400_000).toISOString(),
  activity: { status: o.status ?? 'idle' }, title: o.title ?? id, ticket: null, branch: `b-${id}`
})
const tidied = (list: ReturnType<typeof s>[], waiting: [string, number][] = [], keep: string[] = []): string[] =>
  tidyable(list, new Map(waiting), new Set(keep), NOW).map((x) => x.id)

describe('tidy up', () => {
  it('offers idle and done sessions untouched for over 7 days, and nothing else', () => {
    expect(tidied([s('old'), s('done', { status: 'done' }), s('new', { days: 6 }), s('busy', { status: 'working' }), s('stuck', { status: 'stuck' }), s('asks', { status: 'waiting' })])).toEqual(['old', 'done'])
  })
  it('keeps one that waits on you, and the ones it is told to keep', () => {
    expect(tidied([s('a'), s('b'), s('c')], [['a', 1]], ['b'])).toEqual(['c'])
  })
  it('keeps the parents of a session that stays; an old group goes whole', () => {
    expect(tidied([s('top'), s('mid', { parent: 'top' }), s('leaf', { parent: 'mid', days: 1 }), s('p'), s('k', { parent: 'p' })])).toEqual(['p', 'k'])
  })
  it('ends when two sessions name each other as parent', () => {
    expect(tidied([s('x', { parent: 'y', days: 1 }), s('y', { parent: 'x' })])).toEqual([])
  })
  it('leaves a session whose time cannot be read', () => {
    expect(tidied([{ ...s('a'), updated_at: '' }])).toEqual([])
  })
})

describe('the name filter', () => {
  it('needs every word, in any of the name, ticket, branch or description', () => {
    const x = { title: 'Gift cards', ticket: 'ABC-42', branch: null, description: 'checkout' }
    expect(matchesName(x, 'abc gift')).toBe(true)
    expect(matchesName(x, 'gift refunds')).toBe(false)
    expect(matchesName(x, '  ')).toBe(true)
  })
  it('keeps the parents of a match, and works with a status pick', () => {
    const list = [s('p'), s('k', { parent: 'p', title: 'Refunds' }), s('r', { title: 'Refunds two', status: 'working' })]
    expect(tallyPick(list, new Map(), null, 'refunds')).toEqual({ ids: new Set(['k', 'p', 'r']), picked: 2 })
    expect(tallyPick(list, new Map(), 'working', 'refunds')).toEqual({ ids: new Set(['r']), picked: 1 })
  })
})

describe('folded groups', () => {
  const store = (value: string | null): { getItem: () => string | null; setItem: (k: string, v: string) => void } => ({ getItem: () => value, setItem: (_k, v) => { value = v } })
  it('are read back, without sessions that are gone', () => {
    const at = store(null)
    saveFolded(at, new Set(['a', 'gone']), new Set(['a', 'b']))
    expect(readFolded(at)).toEqual(new Set(['a']))
  })
  it('unreadable storage: nothing is folded', () => {
    expect(readFolded(store('{broken'))).toEqual(new Set())
    expect(readFolded(store('{"a":1}'))).toEqual(new Set())
  })
})

describe('tickets without a session', () => {
  it('are the open tickets whose plan session is missing from the list', () => {
    const open = [{ key: 'A', plan_session: 's1' }, { key: 'B', plan_session: 'gone' }, { key: 'C', plan_session: null }]
    expect(ticketsWithoutSession(open, new Set(['s1'])).map((t) => t.key)).toEqual(['B', 'C'])
  })
  it('say how far they are, or nothing without subtasks', () => {
    expect(subtasksDone([{ status: 'done' }, { status: 'open' }])).toBe('1 of 2 done')
    expect(subtasksDone([])).toBe('')
  })
  it('stay folded until opened, then as you left them', () => {
    let value: string | null = null
    const at = { getItem: () => value, setItem: (_k: string, v: string) => { value = v } }
    expect(readTicketsOpen(at)).toBe(false)
    saveTicketsOpen(at, true)
    expect(readTicketsOpen(at)).toBe(true)
    saveTicketsOpen(at, false)
    expect(readTicketsOpen(at)).toBe(false)
  })
})

describe('keys', () => {
  it('move through a menu and wrap; other keys are not ours', () => {
    expect([menuMove('ArrowDown', -1, 3), menuMove('ArrowDown', 2, 3), menuMove('ArrowUp', 0, 3), menuMove('Home', 2, 3), menuMove('End', 0, 3)]).toEqual([0, 0, 2, 0, 2])
    expect(menuMove('a', 0, 3)).toBeNull()
    expect(menuMove('ArrowDown', -1, 0)).toBeNull()
  })
  it('Enter and Space press a row; a key on a button inside it does not', () => {
    const run = vi.fn(), row = {}
    const key = (k: string, target: object): void => press(run).onKeyDown({ key: k, target, currentTarget: row, preventDefault: () => {}, stopPropagation: () => {} })
    key('Enter', row); key(' ', row)
    expect(run).toHaveBeenCalledTimes(2)
    key('Enter', {}); key('Tab', row)
    expect(run).toHaveBeenCalledTimes(2)
  })
})
