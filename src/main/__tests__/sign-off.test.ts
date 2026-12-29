// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { describe, expect, it } from 'vitest'
import { DEFAULTS } from '../settings'
import {
  approveTarget, consentWords, decisionStamp, DECLINE_ANSWERS, evidenceSummary, firstPick, isRecommended, leftOpen, LINGER_MS, optionClick, optionKey, optionLetter,
  optionNames, recommendedOption, reviewStamp, stampWhen, tagged, withComment
} from '../../renderer/src/board/sign-off'

// SIGNOFF-61: signing a card. One click on an option answers (the default), or select then Approve (the setting).
const OPTIONS = ['Reactivate the card :: Top up the same card.', 'Issue a new card :: A fresh card.', 'Store credit']
const NAMES = ['Reactivate the card', 'Issue a new card', 'Store credit']
const REC = 'Reactivate the card :: one balance per customer'

describe('the setting', () => {
  it('is off by default, so a click on an option answers as it always has', () => {
    expect(DEFAULTS.confirmBeforeSignOff).toBe(false)
    expect(optionClick(DEFAULTS.confirmBeforeSignOff, 'Store credit')).toEqual({ answer: 'Store credit' })
  })
})

describe('options', () => {
  it('names and letters', () => {
    expect(optionNames(OPTIONS)).toEqual(NAMES)
    expect([0, 1, 25, 26].map(optionLetter)).toEqual(['A', 'B', 'Z', '27'])
  })
  it('finds the recommended option, also when a label is cut short on either side', () => {
    expect(recommendedOption(OPTIONS, REC)).toBe('Reactivate the card')
    expect(isRecommended('Reactivate', 'Reactivate the card :: why')).toBe(true)
    expect(isRecommended('Reactivate the card for 90 days', 'Reactivate the card')).toBe(true)
    expect(recommendedOption(OPTIONS, null)).toBe(null)
    expect(recommendedOption(OPTIONS, 'Something not offered :: why')).toBe(null)
  })
})

describe('one click (off) and select then Approve (on)', () => {
  it('a click answers when off, selects when on', () => {
    expect(optionClick(false, 'Issue a new card')).toEqual({ answer: 'Issue a new card' })
    expect(optionClick(true, 'Issue a new card')).toEqual({ select: 'Issue a new card' })
  })
  it('on: the card opens with the suggestion selected; off: nothing is selected', () => {
    expect(firstPick(true, 'Reactivate the card')).toBe('Reactivate the card')
    expect(firstPick(true, null)).toBe(null)
    expect(firstPick(false, 'Reactivate the card')).toBe(null)
  })
  it('Approve answers the selection when on, the suggestion when off, and is not there without one', () => {
    expect(approveTarget(true, 'Store credit', 'Reactivate the card')).toBe('Store credit')
    expect(approveTarget(true, null, 'Reactivate the card')).toBe(null)
    expect(approveTarget(false, null, 'Reactivate the card')).toBe('Reactivate the card')
    expect(approveTarget(false, 'Store credit', null)).toBe(null)
  })
})

describe('keys on an option', () => {
  const key = (k: string, meta = false): { key: string; meta: boolean } => ({ key: k, meta })
  it('↑ and ↓ move between options and wrap, in both modes', () => {
    for (const confirm of [false, true]) {
      expect(optionKey(key('ArrowDown'), 0, NAMES, confirm, null)).toEqual({ move: 1 })
      expect(optionKey(key('ArrowDown'), 2, NAMES, confirm, null)).toEqual({ move: 0 })
      expect(optionKey(key('ArrowUp'), 0, NAMES, confirm, null)).toEqual({ move: 2 })
    }
  })
  it('off: Enter, Space and ⌘Enter answer the option', () => {
    expect(optionKey(key('Enter'), 1, NAMES, false, null)).toEqual({ answer: 'Issue a new card' })
    expect(optionKey(key(' '), 1, NAMES, false, null)).toEqual({ answer: 'Issue a new card' })
    expect(optionKey(key('Enter', true), 2, NAMES, false, null)).toEqual({ answer: 'Store credit' })
  })
  it('on: Enter and Space select; ⌘Enter answers the selected one, never an option that is only focused', () => {
    expect(optionKey(key('Enter'), 1, NAMES, true, 'Reactivate the card')).toEqual({ select: 'Issue a new card' })
    expect(optionKey(key(' '), 2, NAMES, true, null)).toEqual({ select: 'Store credit' })
    expect(optionKey(key('Enter', true), 1, NAMES, true, 'Reactivate the card')).toEqual({ answer: 'Reactivate the card' })
    expect(optionKey(key('Enter', true), 1, NAMES, true, null)).toEqual({ select: 'Issue a new card' })
  })
  it('leaves every other key alone: ← → (the walkthrough), Tab, Escape, letters', () => {
    for (const k of ['ArrowLeft', 'ArrowRight', 'Tab', 'Escape', 'a']) {
      expect(optionKey(key(k), 0, NAMES, false, null)).toBe(null)
      expect(optionKey(key(k), 0, NAMES, true, null)).toBe(null)
    }
    expect(optionKey(key('Enter'), 0, [], false, null)).toBe(null)
    expect(optionKey(key('Enter'), 5, NAMES, false, null)).toBe(null)
  })
})

describe('context tags', () => {
  it('reads Verified with its source, and Inferred', () => {
    expect(tagged('[verified app/models/gift_card.rb:48] top_up! raises')).toEqual({ tag: 'verified', source: 'app/models/gift_card.rb:48', text: 'top_up! raises' })
    expect(tagged('[inferred] Support re-issues these by hand')).toEqual({ tag: 'inferred', source: null, text: 'Support re-issues these by hand' })
    expect(tagged('  [Verified spec run] passes')).toEqual({ tag: 'verified', source: 'spec run', text: 'passes' })
  })
  it('a plain line, a bare [verified] and a tag in the middle carry no tag', () => {
    for (const line of ['Support re-issues these by hand', '[verified] no source named', 'It is [inferred] somewhere']) {
      expect(tagged(line)).toEqual({ tag: null, source: null, text: line })
    }
  })
})

describe('the folded code row', () => {
  it('names the first place and counts the rest', () => {
    expect(evidenceSummary([])).toBe('')
    expect(evidenceSummary(['app/models/gift_card.rb:48 :: top_up! raises'])).toBe('gift_card.rb:48')
    expect(evidenceSummary(['app/models/gift_card.rb:48', 'app/services/refund.rb:12 :: calls it'])).toBe('gift_card.rb:48 · +1 place')
    expect(evidenceSummary(['a.rb:1', 'b.rb:2', 'c.rb:3'])).toBe('a.rb:1 · +2 places')
  })
})

describe('stamps', () => {
  const d = (o: Partial<Parameters<typeof decisionStamp>[0]>): Parameters<typeof decisionStamp>[0] => ({ status: 'answered', level: 'ask', answer: 'Store credit', answered_at: '2026-12-24T14:36:00+05:30', answered_by: 'board', ...o })
  it('a decision: signed off by you, declined by you, or decided by Claude', () => {
    expect(decisionStamp(d({}))).toEqual({ kind: 'signed', word: 'Signed off', who: 'You', at: '2026-12-24T14:36:00+05:30' })
    expect(decisionStamp(d({ status: 'applied' }))?.kind).toBe('signed')
    for (const answer of DECLINE_ANSWERS) expect(decisionStamp(d({ answer }))).toMatchObject({ kind: 'declined', word: 'Declined', who: 'You' })
    expect(decisionStamp(d({ level: 'inform' }))).toMatchObject({ kind: 'claude', word: 'Claude decided', who: 'Claude' })
    expect(decisionStamp(d({ level: 'auto', answer: 'Decline' }))?.kind).toBe('claude')
  })
  // SIGNOFF-61: what Claude recorded itself is never drawn as your signature, also on an ordinary (ask) card.
  it('an answer Claude recorded for an item handed to it, or noted from the chat, carries Claude\'s stamp, not yours', () => {
    expect(decisionStamp(d({ answered_by: 'claude (Full auto)' }))).toEqual({ kind: 'claude', word: 'Claude decided', who: 'Claude', at: '2026-12-24T14:36:00+05:30' })
    expect(decisionStamp(d({ answered_by: 'claude (Plan first, then run)', answer: 'Approve', status: 'applied' }))?.who).toBe('Claude')
    expect(decisionStamp(d({ answered_by: 'chat' }))).toMatchObject({ kind: 'claude', word: 'Settled in the chat', who: 'Claude' })
    // Yours: answered on the card, confirmed from the terminal, or an approval the app recorded for you.
    expect(['board', 'terminal', 'user (app)'].map((answered_by) => decisionStamp(d({ answered_by }))?.who)).toEqual(['You', 'You', 'You'])
  })
  it('no stamp while open, or when withdrawn', () => {
    expect(decisionStamp(d({ status: 'open', answer: null }))).toBe(null)
    expect(decisionStamp(d({ status: 'withdrawn' }))).toBe(null)
  })

  it('a requirement and a result card: their own two answers, and a turn-down with a comment is never read as a yes', () => {
    expect(consentWords(null)).toEqual({ yes: 'Approve', no: 'Decline', label: null, comment: null })
    expect(consentWords('split')).toMatchObject({ yes: 'Approve', no: 'Decline', label: null })
    expect(consentWords('requirement')).toMatchObject({ yes: 'Approve', no: 'Change', label: 'Requirement' })
    expect(consentWords('result')).toMatchObject({ yes: 'Accept', no: 'Send back', label: 'Result' })
    expect(withComment('Send back', '  accept only once the expired case passes ')).toBe('Send back: accept only once the expired case passes')
    expect(decisionStamp(d({ kind: 'result', answer: 'Accept' }))).toMatchObject({ kind: 'signed', word: 'Signed off' })
    expect(decisionStamp(d({ kind: 'result', answer: 'Send back: accept only once the expired case passes' }))).toMatchObject({ kind: 'declined', word: 'Sent back', who: 'You' })
    expect(decisionStamp(d({ kind: 'requirement', answer: 'Change: add used-up cards' }))).toMatchObject({ kind: 'declined', word: 'Changes asked' })
    expect(decisionStamp(d({ kind: 'requirement', answer: 'Approve' }))).toMatchObject({ kind: 'signed' })
    // An ordinary card answered with words that start the same way is still signed.
    expect(decisionStamp(d({ answer: 'Change: the wording' }))).toMatchObject({ kind: 'signed' })
  })
  it('a review: accepted, sent back, dismissed; none while open or once replaced', () => {
    const r = (status: string, note: string | null = null): ReturnType<typeof reviewStamp> => reviewStamp({ status, submitted_at: '2026-12-24T14:36:00+05:30', note })
    expect([r('accepted'), r('changes_requested'), r('dismissed')].map((s) => [s?.kind, s?.word])).toEqual([['signed', 'Signed off'], ['declined', 'Sent back'], ['declined', 'Declined']])
    expect([r('open'), r('replaced')]).toEqual([null, null])
    // SIGNOFF-61: one Claude accepted itself (impl.reviews) is Claude's, not your signature.
    expect(r('accepted', 'Accepted by claude (Full auto)')).toMatchObject({ kind: 'claude', word: 'Claude accepted', who: 'Claude' })
    expect(r('accepted', 'looks good')?.who).toBe('You')
  })
  it('says when: the time today, the date before that, nothing without a time', () => {
    const now = new Date(2026, 11, 24, 18, 0).getTime()
    expect(stampWhen(new Date(2026, 11, 24, 14, 6).toISOString(), now)).toBe('14:06')
    expect(stampWhen(new Date(2026, 11, 23, 23, 59).toISOString(), now)).toBe('2026-12-23')
    expect(stampWhen(null, now)).toBe('')
    expect(stampWhen('not a time', now)).toBe('')
  })
})

describe('a signed card stays a moment', () => {
  it('the cards that just left the open list', () => {
    expect(leftOpen(['a', 'b', 'c'], ['a', 'c', 'd'])).toEqual(['b'])
    expect(leftOpen([], ['a'])).toEqual([])
    expect(leftOpen(['a'], ['a'])).toEqual([])
  })
  it('long enough for the pen stroke and the 320 ms stamp, short enough not to be in the way', () => {
    expect(LINGER_MS).toBeGreaterThanOrEqual(1500)
    expect(LINGER_MS).toBeLessThanOrEqual(4000)
  })
})
