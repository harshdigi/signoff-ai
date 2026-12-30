// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { mkdtempSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { beforeEach, describe, expect, it } from 'vitest'
import { openStore, type Store } from '../../main/store'
import { ASK, delegate, getAutonomy, kindsOf, MODES, setAutonomy } from '../autonomy'
import * as b from '../board'
import { recordedByClaude } from '../proof'
import { allowedHere, badStanding, OFFER_AFTER, standingOffer, type Standing } from '../standing'

let db: Store
let n = 0
let forged: Set<string>
beforeEach(() => {
  db = openStore(join(mkdtempSync(join(tmpdir(), 'standing-')), 'b.db'))
  forged = new Set()
  // Two worktrees of the shop, and another project.
  for (const [id, cwd] of [['s1', '/shop'], ['s2', '/worktrees/shop/x'], ['other', '/blog']]) { b.touchSession(db, id, { cwd }); db.prepare("UPDATE sessions SET mode = 'auto' WHERE id = ?").run(id) }
})
const card = (answer: string | null, o: { session?: string; item?: string } = {}): string => {
  const id = b.postDecision(db, { ticket: 'ABC-1', number: `D${++n}`, session: o.session ?? 's1', question: 'Commit?', action: 'consent', item: o.item ?? 'ship.commit' })
  if (answer) b.answerFromBoard(db, id, answer)
  return id
}
const offer = (id: string, standing: Standing[] = []): ReturnType<typeof standingOffer> =>
  standingOffer(db, id, { standing, fallback: ASK, signed: (d) => !forged.has(d), projectOf: async (cwd) => (cwd.includes('shop') ? '/shop' : '/blog') })
const approve = (times: number, o?: Parameters<typeof card>[1]): string => { let last = ''; for (let i = 0; i < times; i++) last = card('Approve', o); return last }
const rule = (over: Partial<Standing> = {}): Standing => ({ project: '/shop', item: 'ship.commit', on: true, since: '2027-01-01', ...over })

describe('the offer to stop asking', () => {
  it('comes with the tenth approval in a row of one kind in one project, across its worktrees', async () => {
    approve(5); const ninth = approve(OFFER_AFTER - 6, { session: 's2' })
    expect(await offer(ninth)).toBeNull()
    expect(await offer(approve(1))).toEqual({ project: '/shop', item: 'ship.commit', label: 'Commit', count: 10 })
  })
  it('one decline starts the count again; other kinds and other projects do not count', async () => {
    approve(9); card('Decline'); expect(await offer(approve(9))).toBeNull()
    approve(20, { session: 'other' }); approve(20, { item: 'ship.push' })
    expect(await offer(approve(1))).toMatchObject({ item: 'ship.commit', count: 10 })
  })
  it('a card of two kinds counts for each', async () => {
    approve(9); expect(await offer(approve(1, { item: 'ship.commit,ship.push' }))).toMatchObject({ item: 'ship.commit' })
  })
  it('never for what always asks, for an action with no kind, or for answers the app did not sign', async () => {
    expect(await offer(approve(30, { item: 'lock.deploy' }))).toBeNull()
    expect(await offer(approve(30, { item: '' }))).toBeNull()
    approve(9); forged.add(card('Approve')); expect(await offer(approve(1))).toBeNull()
  })
  it('asks once: not again after either answer, nor for what the session hands over already', async () => {
    const last = approve(10)
    expect([await offer(last, [rule()]), await offer(last, [rule({ on: false })])]).toEqual([null, null])
    setAutonomy(db, 's1', { mode: 'full' }); expect(await offer(last)).toBeNull()
  })
})

describe('once you said to stop asking', () => {
  const settle = (item: string, standing: Standing[], project = '/shop'): ReturnType<typeof delegate> => delegate(db, 's1', item, ASK, () => true, (i) => allowedHere(standing, project, i))
  it('Claude goes ahead there, and it is recorded as Claude, never as you', () => {
    const d = settle('ship.commit', [rule()])
    expect(d).toEqual({ by: 'claude (you said to stop asking for this here)' })
    const id = b.postDecision(db, { ticket: 'ABC-1', number: 'D900', session: 's1', question: 'Commit?', action: 'consent', item: 'ship.commit', byClaude: (d as { by: string }).by })
    expect(recordedByClaude(db, 'decision', id)).toBe(true)
  })
  it('only there, only that kind, only in Auto mode, and not when you chose to keep being asked', () => {
    for (const [item, rules, project] of [['ship.commit', [rule()], '/blog'], ['ship.push', [rule()], '/shop'], ['ship.commit', [rule({ on: false })], '/shop'], ['ship.commit,ship.push', [rule()], '/shop']] as const)
      expect(settle(item, [...rules], project), item + project).toHaveProperty('reason')
    db.prepare("UPDATE sessions SET mode = 'default' WHERE id = 's1'").run()
    expect(settle('ship.commit', [rule()])).toHaveProperty('reason')
  })
  it('a deploy, merge or delete can never be on the list, alone or joined to a commit', () => {
    expect(badStanding([rule({ item: 'lock.merge' })])).toContain('lock.merge')
    expect([badStanding([rule()]), allowedHere([rule({ item: 'lock.merge' })], '/shop', 'lock.merge')]).toEqual([null, false])
    setAutonomy(db, 's1', { mode: 'full' })
    expect(settle('ship.commit,lock.merge', [rule()])).toEqual({ reason: 'lock.merge always asks' })
  })
})

describe('kinds', () => {
  it('several in one card are settled only when all are handed over', () => {
    setAutonomy(db, 's1', { items: ['ship.commit'] })
    expect([delegate(db, 's1', 'ship.commit', ASK, () => true), delegate(db, 's1', 'ship.commit,ship.push', ASK, () => true)]).toEqual([{ by: 'claude (Custom)' }, { reason: 'ship.push is not handed to Claude in this session' }])
    expect([kindsOf(' ship.commit , ship.push '), kindsOf(null)]).toEqual([['ship.commit', 'ship.push'], []])
    expect(() => delegate(db, 's1', 'ship.commit,ship.rocket', ASK, () => true)).toThrow('unknown autonomy item: ship.rocket')
  })
  it('a session that chose Full auto earlier also has the kinds added since', () => {
    db.prepare('UPDATE sessions SET autonomy = ? WHERE id = ?').run(JSON.stringify({ mode: 'full', items: ['ship.commit'], plan: false }), 's1')
    expect(getAutonomy(db, 's1').items).toEqual([...MODES.full.items])
    db.prepare('UPDATE sessions SET autonomy = ? WHERE id = ?').run(JSON.stringify({ mode: 'custom', items: ['ship.commit'], plan: false }), 's1')
    expect(getAutonomy(db, 's1').items).toEqual(['ship.commit'])
  })
})
