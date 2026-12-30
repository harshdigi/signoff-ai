// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { join } from '../../shared/path'
import { describe, expect, it, vi } from 'vitest'
import {
  CARD, cardPlace, findTarget, firstRun, LAST_STEP, reopen, stepIndex, stepTargets, stepText, TOUR_CLOSED, TOUR_STEPS, tourKey, tourStep, type Rect, type TourState
} from '../../renderer/src/ide/tour-flow'
import { readFileSync } from 'fs'

// The walkthrough's steps, controls, target lookup and Help → Walkthrough.
const open = (at: number): TourState => ({ at, open: true, finished: false })

describe('tour state', () => {
  it('has the seven steps in order', () => {
    expect(TOUR_STEPS.map((s) => s.id)).toEqual(['setup', 'project', 'session', 'watch', 'decision', 'review', 'done'])
  })
  it('Next and Back move one step; Back stops at the first; Next on the last finishes', () => {
    expect(tourStep(open(2), 'next')).toEqual(open(3))
    expect(tourStep(open(2), 'back')).toEqual(open(1))
    expect(tourStep(open(0), 'back')).toEqual(open(0))
    expect(tourStep(open(LAST_STEP), 'next')).toEqual({ at: LAST_STEP, open: false, finished: true })
  })
  it('Skip closes it from any step and marks it done; a closed tour ignores presses', () => {
    for (let at = 0; at <= LAST_STEP; at++) expect(tourStep(open(at), 'skip')).toEqual({ at, open: false, finished: true })
    expect(tourStep(TOUR_CLOSED, 'next')).toBe(TOUR_CLOSED)
  })
  it('runs once per install: from Setup when it is not ready, else from Pick a project; never once done', () => {
    expect(firstRun(false, false)).toEqual(open(stepIndex('setup')))
    expect(firstRun(false, true)).toEqual(open(stepIndex('project')))
    expect(firstRun(true, true)).toEqual(TOUR_CLOSED)
    expect(firstRun(true, false)).toEqual(TOUR_CLOSED)
  })
  it('Help → Walkthrough reopens from Start your first session, or from Setup when it is not ready', () => {
    expect(reopen(true)).toEqual(open(2))
    expect(TOUR_STEPS[2].id).toBe('session')
    expect(reopen(false)).toEqual(open(0))
  })
  it('the first session step says it is a real session that uses tokens', () => {
    expect(TOUR_STEPS[stepIndex('session')].text.join(' ')).toContain('one short turn of tokens')
  })
})

describe('keys', () => {
  it('Esc skips, → and Enter go on, ← goes back; nothing while typing; Enter on a button is the button\'s', () => {
    expect(tourKey('Escape', false, false)).toBe('skip')
    expect(tourKey('ArrowRight', false, false)).toBe('next')
    expect(tourKey('Enter', false, false)).toBe('next')
    expect(tourKey('ArrowLeft', false, false)).toBe('back')
    expect(tourKey('Enter', false, true)).toBe(null)
    expect(tourKey('ArrowRight', false, true)).toBe('next')
    for (const k of ['Escape', 'Enter', 'ArrowLeft', 'ArrowRight']) expect(tourKey(k, true, false)).toBe(null)
    expect(tourKey('a', false, false)).toBe(null)
  })
})

describe('targets', () => {
  const r = (top: number, left: number, width = 100, height = 30): Rect => ({ top, left, width, height })
  it('takes the first name with an element on screen, in the step\'s order', () => {
    const rects: Record<string, Rect[]> = { composer: [r(0, 0, 0, 0), r(500, 300)], 'new-session': [r(10, 10)] }
    expect(findTarget(['composer', 'new-session'], (n) => rects[n] ?? [])).toEqual({ name: 'composer', rect: r(500, 300) })
    expect(findTarget(['missing', 'new-session'], (n) => rects[n] ?? [])).toEqual({ name: 'new-session', rect: r(10, 10) })
  })
  it('none on screen (none there, or only hidden ones): null, so the card sits centred', () => {
    const lookup = vi.fn((n: string) => (n === 'hidden' ? [r(0, 0, 0, 0)] : []))
    expect(findTarget(['decision:TOUR/1', 'hidden'], lookup)).toBe(null)
    expect(lookup).toHaveBeenCalledTimes(2)
    expect(cardPlace(null, { width: 1000, height: 800 })).toEqual({ top: (800 - CARD.h) / 2, left: (1000 - CARD.w) / 2 })
  })
  it('the card goes under the target, above it when there is no room, and stays inside the window', () => {
    const view = { width: 1000, height: 800 }
    expect(cardPlace(r(100, 50), view)).toEqual({ top: 100 + 30 + CARD.gap, left: 50 })
    expect(cardPlace(r(700, 50), view)).toEqual({ top: 700 - CARD.gap - CARD.h, left: 50 })
    expect(cardPlace(r(100, 950), view).left).toBe(1000 - CARD.w - 8)
    const tall = cardPlace(r(0, 10, 200, 800), view)
    expect(tall).toEqual({ top: 8, left: 10 + 200 + CARD.gap })
  })
  it('the sample decision and review are found by their ids; without an id, only the page', () => {
    const decision = TOUR_STEPS[stepIndex('decision')]
    const review = TOUR_STEPS[stepIndex('review')]
    expect(stepTargets(decision, { decision: 'TOUR/1', review: null })).toEqual(['decision:TOUR/1', 'decisions'])
    expect(stepTargets(decision, { decision: null, review: null })).toEqual(['decisions'])
    expect(stepTargets(review, { decision: null, review: 'R-7' })).toEqual(['review:R-7', 'decisions'])
  })
})

describe('both layouts', () => {
  // The data-tour names each layout puts on screen, and the file that marks each one.
  // pick-project: the welcome screen; decision:/review: the sample cards in All decisions (open in both layouts).
  const ide = join(__dirname, '../../renderer/src')
  const PRO: Record<string, string> = {
    'pick-project': 'App.tsx', composer: 'chat/ChatPanel.tsx', 'new-session': 'App.tsx', 'active-session': 'ide/Sidebar.tsx',
    decisions: 'board/Views.tsx', 'decision:': 'board/Cards.tsx', 'review:': 'board/Cards.tsx'
  }
  const SIMPLE: Record<string, string> = { ...PRO, changes: 'ide/SimpleTabs.tsx', questions: 'ide/SimpleTabs.tsx' }
  const ids = { decision: 'TOUR/1', review: 'R-1' }
  const onScreen = (marks: Record<string, string>) => (name: string): Rect[] =>
    Object.keys(marks).some((m) => (m.endsWith(':') ? name.startsWith(m) : name === m)) ? [{ top: 10, left: 10, width: 50, height: 20 }] : []
  it('each mark is in the code that draws it', () => {
    for (const [name, file] of Object.entries(SIMPLE)) {
      const code = readFileSync(join(ide, file), 'utf8')
      expect(code.includes(`'${name}`) || code.includes(`"${name}`) || code.includes(`\`${name}`), `${name} in ${file}`).toBe(true)
      expect(code).toContain('data-tour')
    }
  })
  it('every step with targets finds one in Simple and in Pro', () => {
    for (const step of TOUR_STEPS.filter((x) => x.targets.length && x.id !== 'done')) {
      expect(findTarget(stepTargets(step, ids), onScreen(PRO)), `${step.id} in Pro`).not.toBe(null)
      expect(findTarget(stepTargets(step, ids), onScreen(SIMPLE)), `${step.id} in Simple`).not.toBe(null)
    }
  })
  it('the last step has no target in either layout, so its card stays centred', () => {
    const done = TOUR_STEPS[stepIndex('done')]
    expect(findTarget(stepTargets(done, ids), onScreen(SIMPLE))).toBe(null)
    expect(findTarget(stepTargets(done, ids), onScreen(PRO))).toBe(null)
  })
  it('only the last step changes its words in Simple; Pro keeps every step as it was', () => {
    for (const step of TOUR_STEPS) expect(stepText(step, 'pro')).toBe(step.text)
    expect(TOUR_STEPS.filter((x) => stepText(x, 'simple') !== x.text).map((x) => x.id)).toEqual(['done'])
    expect(stepText(TOUR_STEPS[stepIndex('done')], 'simple').join(' ')).toContain('More ▸')
  })
})
