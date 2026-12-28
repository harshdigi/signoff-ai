// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { describe, expect, it } from 'vitest'
import { ITEMS, LOCKED, MODES, modeOf, normalize, PHASES } from '../../shared/autonomy'
import { PLAIN } from '../../shared/plain-words'
import { resolve, type Catalog } from '../../renderer/src/chat/autonomy-choice'
import { alwaysAsks, ASK_CHOICES, ASK_DETAIL, askLabel, autoModeState, chipLabel, LOCKED_WORDS, needsAutoMode } from '../../renderer/src/chat/claude-asks'

// SIGNOFF-60: the Claude asks control. Its three choices are the autonomy presets; nothing new is stored.
const catalog: Catalog = { phases: PHASES, locked: LOCKED, modes: MODES as unknown as Catalog['modes'] }

describe('Claude asks: the three choices', () => {
  it('are the presets ask, planFirst and full, 1:1, in that order', () => {
    expect([...ASK_CHOICES]).toEqual(Object.keys(MODES))
    expect(ASK_CHOICES.map((k) => PLAIN.asks[k])).toEqual(['Everything', 'The important things', 'Nothing, runs on its own'])
    for (const k of ASK_CHOICES) expect(ASK_DETAIL[k].length, k).toBeGreaterThan(20)
  })
  it('picking one stores exactly that preset, and reading a preset back names the choice', () => {
    for (const k of ASK_CHOICES) {
      const stored = normalize({ mode: k })
      expect(stored).toEqual({ mode: k, items: [...MODES[k].items], plan: MODES[k].plan })
      expect(resolve(catalog, { mode: k })).toEqual(stored)
      expect(askLabel(modeOf(stored.items, stored.plan))).toBe(PLAIN.asks[k])
    }
  })
  it('a mix made in Customize is Custom; setting it back to a preset names that choice again', () => {
    const mix = resolve(catalog, { items: ['ship.commit'], plan: false })
    expect(mix.mode).toBe('custom')
    expect(chipLabel(mix.mode)).toBe('Claude asks: Custom')
    expect(chipLabel(resolve(catalog, { items: [], plan: false }).mode)).toBe('Claude asks: Everything')
    expect(chipLabel(resolve(catalog, { items: [...MODES.planFirst.items], plan: true }).mode)).toBe('Claude asks: The important things')
    expect(chipLabel(resolve(catalog, { items: ITEMS, plan: false }).mode)).toBe('Claude asks: Nothing, runs on its own')
  })
  it('what each choice says matches what its preset hands to Claude', () => {
    expect(MODES.ask.items).toEqual([])
    // The important things: plan approval, then implementing, commit and branch; pushing and the pull request still ask.
    expect(MODES.planFirst.plan).toBe(true)
    expect(MODES.planFirst.items).toEqual(expect.arrayContaining(['impl.fixes', 'ship.commit']))
    expect(MODES.planFirst.items.filter((i) => i === 'ship.push' || i === 'ship.pr')).toEqual([])
    expect(MODES.full.items).toEqual(expect.arrayContaining(['ship.push', 'ship.pr']))
  })
})

describe('Claude asks: Auto mode', () => {
  const ask = normalize({ mode: 'ask' })
  const important = normalize({ mode: 'planFirst' })
  const nothing = normalize({ mode: 'full' })
  it('only a choice that hands work to Claude needs Auto mode', () => {
    expect([ask, important, nothing].map(needsAutoMode)).toEqual([false, true, true])
    expect(needsAutoMode({ items: ['ship.commit'] })).toBe(true)
  })
  it('Everything is in effect in any mode', () => {
    for (const mode of ['default', 'acceptEdits', 'plan', 'auto', null]) expect(autoModeState(ask, mode, false)).toBe('in-effect')
  })
  it('the other two put the one question unless the chat is in Auto mode', () => {
    for (const a of [important, nothing]) {
      expect(autoModeState(a, 'auto', false)).toBe('in-effect')
      for (const mode of ['default', 'acceptEdits', 'plan', null]) expect(autoModeState(a, mode, false), String(mode)).toBe('ask')
    }
  })
  it('after Not now the choice stays marked as not in effect, until the chat is in Auto mode', () => {
    expect(autoModeState(important, 'default', true)).toBe('declined')
    expect(autoModeState(nothing, null, true)).toBe('declined')
    expect(autoModeState(important, 'auto', true)).toBe('in-effect')
  })
})

describe('Claude asks: what always asks', () => {
  it('is one sentence covering the eight locked items', () => {
    expect(LOCKED).toHaveLength(8)
    expect(alwaysAsks(LOCKED)).toBe('Always asks: production, merges, pushes to main, deletes, messages to people, money and secrets')
  })
  // Fails when a locked item is added without a short word for the sentence.
  it('every locked item has a short word', () => {
    expect(LOCKED.map((i) => i.id).filter((id) => !(id in LOCKED_WORDS))).toEqual([])
  })
  it('an item without a short word is named in full, not dropped', () => {
    expect(alwaysAsks([LOCKED[2], { id: 'lock.new', label: 'Renaming the company' }])).toBe('Always asks: merges and renaming the company')
    expect(alwaysAsks([LOCKED[7]])).toBe('Always asks: secrets')
    expect(alwaysAsks([])).toBe('')
  })
})
