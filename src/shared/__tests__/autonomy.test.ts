// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { mkdtempSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { beforeEach, describe, expect, it } from 'vitest'
import { openStore, type Store } from '../../main/store'
import { answer, postDecision, touchSession } from '../board'
import { getSettings, saveSettings } from '../../main/settings'
import { randomBytes } from 'crypto'
import { Signer } from '../../main/signer'
import { allows, ASK, autonomyBrief, CHAT_SETTLED_NEEDS_CARD, delegate, getAutonomy, getDiscuss, ITEMS, LOCKED, MODES, modeOf, normalize, PLAN_ITEM, planApproved, REQUIREMENT_ITEM, RESULT_ITEM, setAutonomy, setDiscuss, whyNotSelfAnswer } from '../autonomy'

let db: Store
// The app's signer with a key of its own for the test; signed: what the callers pass (main/signer.ts).
const signer = new Signer(randomBytes(32))
const signed = (id: string): boolean => signer.signed(db, 'decision', id)
beforeEach(() => {
  db = openStore(join(mkdtempSync(join(tmpdir(), 'autonomy-')), 'board.db'))
  touchSession(db, 's', {})
})

describe('autonomy', () => {
  it('modes are presets: Plan first ticks all of Implementing plus commit and branch; Full ticks everything not locked', () => {
    expect(normalize({ mode: 'ask' })).toEqual({ mode: 'ask', items: [], plan: false })
    expect(normalize({ mode: 'planFirst' }).plan).toBe(true)
    expect(normalize({ mode: 'planFirst' }).items).toEqual(['impl.reviews', 'impl.details', 'impl.fixes', 'impl.patterns', 'impl.surprise', 'ship.commit', 'ship.branch'])
    expect(normalize({ mode: 'full' }).items).toEqual(ITEMS)
    expect(ITEMS.some((i) => i.startsWith('lock.'))).toBe(false)
  })

  it('changing one box makes it custom; ticking a preset\'s boxes again finds the preset', () => {
    const plan = [...MODES.planFirst.items]
    expect(normalize({ items: [...plan, 'ship.push'] }).mode).toBe('custom')
    expect(normalize({ items: [...plan].reverse(), plan: true }).mode).toBe('planFirst')
    expect(normalize({ items: [...plan] }).mode).toBe('custom') // same boxes without the plan switch
    expect(modeOf([])).toBe('ask')
  })

  it('Discuss or Decide: the default from Settings until switched; the switch survives a checklist change', () => {
    touchSession(db, 'd1', {})
    expect(getDiscuss(db, 'd1', false)).toBe(false)
    expect(getDiscuss(db, 'd1', true)).toBe(true)
    setDiscuss(db, 'd1', true, ASK)
    expect(getDiscuss(db, 'd1', false)).toBe(true)
    setAutonomy(db, 'd1', { mode: 'full' })
    expect(getDiscuss(db, 'd1', false)).toBe(true)
    expect(getAutonomy(db, 'd1').mode).toBe('full')
    setDiscuss(db, 'd1', false, ASK)
    expect(getDiscuss(db, 'd1', true)).toBe(false)
  })

  it('refuses locked and unknown items, and unknown modes', () => {
    expect(() => normalize({ items: ['impl.fixes', 'lock.deploy'] })).toThrow('always asks, cannot be handed to Claude: lock.deploy')
    expect(() => normalize({ items: ['impl.nope'] })).toThrow('unknown autonomy item: impl.nope')
    expect(() => normalize({ mode: 'yolo' })).toThrow('unknown autonomy mode yolo')
    expect(allows({ mode: 'custom', items: ['lock.deploy'], plan: false }, 'lock.deploy')).toBe(false)
  })

  it('a session uses its own choice, else the Settings default, else ask everything', () => {
    expect(getAutonomy(db, 's')).toEqual(ASK)
    saveSettings(db, { autonomy: normalize({ mode: 'planFirst' }) })
    expect(() => saveSettings(db, { autonomy: { mode: 'custom', items: ['lock.money'], plan: false } })).toThrow('always asks')
    expect(getAutonomy(db, 's', getSettings(db).autonomy).mode).toBe('planFirst')
    setAutonomy(db, 's', { items: ['impl.fixes'] })
    expect(getAutonomy(db, 's', getSettings(db).autonomy)).toEqual({ mode: 'custom', items: ['impl.fixes'], plan: false })
    expect(() => setAutonomy(db, 'nobody', { mode: 'ask' })).toThrow('no session nobody')
  })

  it('plan first: nothing is settled by Claude until the user approves its plan card', () => {
    setAutonomy(db, 's', { mode: 'planFirst' })
    db.prepare("UPDATE sessions SET mode = 'default' WHERE id = 's'").run()
    expect(delegate(db, 's', 'impl.details', ASK, signed)).toEqual({ reason: 'Claude Code is in default mode, not Auto: autonomy is paused' })
    db.prepare("UPDATE sessions SET mode = 'auto' WHERE id = 's'").run()
    expect(delegate(db, 's', 'impl.details', ASK, signed)).toEqual({ reason: 'Plan first: the plan is not approved yet; post it with signoff plan and wait for the answer' })
    postDecision(db, { ticket: 'K-1', number: 'D1', session: 's', question: 'Approve the plan?', action: 'consent', item: PLAN_ITEM })
    expect(planApproved(db, 's', signed)).toBe(false)
    answer(db, 'K-1/D1', 'Approve', 'you')
    // SIGNOFF-61: an approval the app did not sign (written to the store by anything else) is not an approval.
    expect(planApproved(db, 's', signed)).toBe(false)
    signer.sign(db, 'decision', 'K-1/D1', 'window')
    expect(delegate(db, 's', 'impl.details', ASK, signed)).toEqual({ by: 'claude (Plan first, then run)' })
    // Changed after signing: no longer the answer that was signed.
    db.prepare("UPDATE decisions SET answer = 'Approve, and also deploy' WHERE id = 'K-1/D1'").run()
    expect(planApproved(db, 's', signed)).toBe(false)
    // A new plan card (a changed plan) needs approving again.
    postDecision(db, { ticket: 'K-1', number: 'D2', session: 's', question: 'Approve the new plan?', action: 'consent', item: PLAN_ITEM })
    expect(planApproved(db, 's', signed)).toBe(false)
  })

  // SIGNOFF-60: which of its own decisions a session may answer (signoff answer / settle run inside it).
  it('a session may answer its own decision only where its autonomy hands that kind to Claude; never a plan, an action or an always-ask item', () => {
    setAutonomy(db, 's', { items: ['impl.details', 'ship.commit'] })
    db.prepare("UPDATE sessions SET mode = 'default' WHERE id = 's'").run() // posted while autonomy is paused, so all wait
    postDecision(db, { ticket: 'K-2', number: 'D1', session: 's', question: 'Which limit?' })
    postDecision(db, { ticket: 'K-2', number: 'D2', session: 's', question: 'Helper name?', item: 'impl.details' })
    postDecision(db, { ticket: 'K-2', number: 'D3', session: 's', question: 'Push?', item: 'ship.push' })
    postDecision(db, { ticket: 'K-2', number: 'D4', session: 's', question: 'Approve the plan?', action: 'consent', item: PLAN_ITEM })
    postDecision(db, { ticket: 'K-2', number: 'D5', session: 's', question: 'Run it?', action: 'terminal', command: 'git push' })
    postDecision(db, { ticket: 'K-2', number: 'D6', session: 's', question: 'Deploy?', item: 'lock.deploy' })
    postDecision(db, { ticket: 'K-2', number: 'D7', session: 's', question: 'Commit?', action: 'consent', item: 'ship.commit' })
    db.prepare("UPDATE sessions SET mode = 'auto' WHERE id = 's'").run()
    const all = ['D1', 'D2', 'D3', 'D4', 'D5', 'D6', 'D7']
    const why = (how: 'answer' | 'settle', chatSettledNeedsCard: boolean): (string | null)[] =>
      all.map((n) => whyNotSelfAnswer(db, 's', `K-2/${n}`, { how, chatSettledNeedsCard, fallback: ASK, signed })?.why ?? null)
    const never = ['only the user approves a plan', 'only the user runs a terminal action', 'lock.deploy always asks', 'only the user approves or declines an action']
    const strict = ["it was posted without an autonomy item (--item), so it is the user's to answer", null, 'ship.push is not handed to Claude in this session', ...never]
    // The switch on (CHAT_SETTLED_NEEDS_CARD): answer and settle follow the same rule.
    expect(CHAT_SETTLED_NEEDS_CARD).toBe(true)
    expect(why('settle', true)).toEqual(strict)
    expect(why('answer', true)).toEqual(strict)
    // The switch off: settle may close an ordinary question again; answer and the never-list do not change.
    expect(why('settle', false)).toEqual([null, null, null, ...never])
    expect(why('answer', false)).toEqual(strict)
    // Only ordinary questions can be noted and carried on with; the rest wait for the user.
    expect(all.map((n) => whyNotSelfAnswer(db, 's', `K-2/${n}`, { how: 'settle', chatSettledNeedsCard: true, fallback: ASK, signed })?.ordinary ?? null)).toEqual([true, null, true, false, false, false, false])
    expect(() => whyNotSelfAnswer(db, 's', 'K-2/D9', { how: 'settle', chatSettledNeedsCard: true, fallback: ASK, signed })).toThrow('no decision K-2/D9')
  })

  // SIGNOFF-62, step 3: the Factory preset. You sign the requirement, the key decisions and the result.
  describe('Factory preset', () => {
    const HANDED = ['plan.naming', 'plan.tests', 'plan.split', 'impl.reviews', 'impl.details', 'impl.fixes', 'impl.patterns', 'impl.surprise', 'ship.commit', 'ship.branch']
    const rule = { chatSettledNeedsCard: true, fallback: ASK, signed }
    const factory = (): void => {
      setAutonomy(db, 's', { mode: 'factory' })
      db.prepare("UPDATE sessions SET mode = 'auto' WHERE id = 's'").run()
    }
    it('hands over naming, test cases, the split, all of Implementing, commit and branch; no plan switch', () => {
      expect(normalize({ mode: 'factory' })).toEqual({ mode: 'factory', items: HANDED, plan: false })
      expect(MODES.factory.label).toBe('Factory: sign the requirement, key decisions and result')
      expect(modeOf([...HANDED].reverse())).toBe('factory')
      expect(modeOf(HANDED, true)).toBe('custom')
      expect(ITEMS.filter((i) => !HANDED.includes(i))).toEqual(['plan.approach', 'ship.push', 'ship.pr', 'ship.comments', 'ship.build', 'after.monitor', 'after.firefight'])
      expect(autonomyBrief(normalize({ mode: 'factory' }))).toBe(`Autonomy: Factory: sign the requirement, key decisions and result. You may settle these yourself (name them with --item): ${HANDED.join(', ')}. Everything else waits for the user. This applies only while your Claude Code mode is Auto.`)
    })
    it('every handed item settles without a plan, in Auto mode only', () => {
      factory()
      for (const item of HANDED) expect([item, delegate(db, 's', item, ASK, signed)]).toEqual([item, { by: 'claude (Factory: sign the requirement, key decisions and result)' }])
      db.prepare("UPDATE sessions SET mode = 'default' WHERE id = 's'").run()
      expect(delegate(db, 's', 'impl.fixes', ASK, signed)).toEqual({ reason: 'Claude Code is in default mode, not Auto: autonomy is paused' })
    })
    it('the approach, pushing, the pull request and what comes after still wait', () => {
      factory()
      for (const item of ['plan.approach', 'ship.push', 'ship.pr', 'ship.comments', 'ship.build', 'after.monitor', 'after.firefight']) {
        expect([item, delegate(db, 's', item, ASK, signed)]).toEqual([item, { reason: `${item} is not handed to Claude in this session` }])
      }
    })
    it('every locked item still asks, and cannot be added to it', () => {
      factory()
      for (const l of LOCKED) {
        expect([l.id, delegate(db, 's', l.id, ASK, signed), allows(getAutonomy(db, 's'), l.id)]).toEqual([l.id, { reason: `${l.id} always asks` }, false])
        expect(() => setAutonomy(db, 's', { items: [...HANDED, l.id] })).toThrow(`always asks, cannot be handed to Claude: ${l.id}`)
        postDecision(db, { ticket: 'K-3', number: `L${LOCKED.indexOf(l)}`, session: 's', question: l.label, item: l.id })
        expect(whyNotSelfAnswer(db, 's', `K-3/L${LOCKED.indexOf(l)}`, { ...rule, how: 'answer' })).toEqual({ why: `${l.id} always asks`, ordinary: false })
      }
      expect(LOCKED.map((l) => l.id)).toEqual(['lock.deploy', 'lock.prodData', 'lock.merge', 'lock.main', 'lock.delete', 'lock.messages', 'lock.money', 'lock.secrets'])
    })
    it('the requirement card, the result card and a plan card are still only yours; a handed question is the session\'s', () => {
      factory()
      postDecision(db, { ticket: 'K-3', number: 'D1', session: 's', question: 'Approve the requirement?', action: 'consent', item: REQUIREMENT_ITEM })
      postDecision(db, { ticket: 'K-3', number: 'D2', session: 's', question: 'Accept the result?', action: 'consent', item: RESULT_ITEM })
      postDecision(db, { ticket: 'K-3', number: 'D3', session: 's', question: 'Approve the plan?', action: 'consent', item: PLAN_ITEM })
      postDecision(db, { ticket: 'K-3', number: 'D4', session: 's', question: 'Helper name?', item: 'plan.naming' })
      postDecision(db, { ticket: 'K-3', number: 'D5', session: 's', question: 'Round up or down?' })
      postDecision(db, { ticket: 'K-3', number: 'D6', session: 's', question: 'Which approach?', item: 'plan.approach' })
      postDecision(db, { ticket: 'K-3', number: 'D7', session: 's', question: 'Commit?', action: 'consent', item: 'ship.commit' })
      for (const how of ['answer', 'settle'] as const) {
        expect(['D1', 'D2', 'D3', 'D4', 'D5', 'D6', 'D7'].map((n) => whyNotSelfAnswer(db, 's', `K-3/${n}`, { ...rule, how })?.why ?? null)).toEqual([
          'only the user approves a requirement', 'only the user accepts a result', 'only the user approves a plan', null,
          "it was posted without an autonomy item (--item), so it is the user's to answer", 'plan.approach is not handed to Claude in this session', 'only the user approves or declines an action'
        ])
      }
      // The two step-1 items are not kinds a session can be handed, in this preset or any.
      expect(() => normalize({ items: [REQUIREMENT_ITEM] })).toThrow('unknown autonomy item: requirement')
      expect(() => delegate(db, 's', RESULT_ITEM, ASK, signed)).toThrow('unknown autonomy item: result')
    })
  })
})
