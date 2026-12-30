// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { join } from '../../shared/path'
import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'
import { asksComment, consentWords } from '../../renderer/src/board/sign-off'
import { findingsWords, gateWords, loopInputs, MAX_ROUNDS as SHOWN_ROUNDS, roundWords, type FindingsFact } from '../../renderer/src/ide/review-loop'
import { ESCALATION_KIND, ESCALATION_OPTIONS, MAX_ROUNDS } from '../../shared/review-findings'
import { GROUPS } from '../runs'

// What the window words for the review loop (SIGNOFF-62, step 2). The facts come from main; these only say them.
const none: FindingsFact = { open: 0, fixed: 0, disputed: 0, closed: 0, withdrawn: 0, round: 0, escalation: null }
const src = (p: string): string => readFileSync(join(__dirname, '../../..', p), 'utf8')

describe('the Review loop list', () => {
  it('says the gate in a word that never leans on colour alone, with the commit', () => {
    const sha = 'c0ffee1234567890'
    expect(gateWords({ gate: { state: 'green', sha, commands: ['test', 'lint'] }, gateProblem: null })).toEqual({ word: 'Green', look: 'met', rest: 'on commit c0ffee1234 (test, lint)' })
    expect(gateWords({ gate: { state: 'red', sha, failed: ['lint'] }, gateProblem: null })).toEqual({ word: 'Red', look: 'not-met', rest: 'on commit c0ffee1234: lint' })
    expect(gateWords({ gate: { state: 'stale', sha, head: 'beef000000aa' }, gateProblem: null })).toEqual({ word: 'Stale', look: 'not-verified', rest: 'ran on c0ffee1234, the piece is on beef000000 now' })
    expect(gateWords({ gate: { state: 'not run', head: sha }, gateProblem: null })).toEqual({ word: 'Not run', look: 'not-verified', rest: 'on commit c0ffee1234' })
    expect(gateWords({ gate: { state: 'not set', head: sha }, gateProblem: null })).toEqual({ word: 'Not set', look: 'not-verified', rest: 'no gate command for this repo: nothing runs' })
    expect(gateWords({ gate: null, gateProblem: null })).toEqual({ word: 'No gate', look: null, rest: 'this role reads only' })
    expect(gateWords({ gate: null, gateProblem: 'the folder of session imp is not there' })).toEqual({ word: 'Not read', look: 'not-verified', rest: 'the folder of session imp is not there' })
  })

  it('counts findings by state, leaving out empty states, and says the round', () => {
    expect([findingsWords(none), roundWords(none)]).toEqual(['none', 'no round yet'])
    const f = { ...none, open: 1, disputed: 2, closed: 3, round: 2 }
    expect([findingsWords(f), roundWords(f)]).toEqual(['1 open · 2 disputed · 3 closed', 'round 2 of 2'])
    expect(roundWords({ ...none, round: 3 })).toBe('past round 2')
    expect(SHOWN_ROUNDS).toBe(MAX_ROUNDS) // the window's copy of the limit is the store's
  })

  it('asks main again when a piece or a review disagreement card changes, and not for other cards', () => {
    const pieces = [{ id: 'imp', state: 'working', updated_at: 't1' }]
    const cards = [{ id: 'ABC-12/D1', status: 'open', kind: null }, { id: 'ABC-12/F1', status: 'open', kind: 'findings' }]
    const base = loopInputs(pieces, cards)
    expect(loopInputs(pieces, [{ ...cards[0], status: 'answered' }, cards[1]])).toBe(base)
    expect(loopInputs(pieces, [cards[0], { ...cards[1], status: 'answered' }])).not.toBe(base)
    expect(loopInputs([{ ...pieces[0], updated_at: 't2' }], cards)).not.toBe(base)
  })
})

describe('the review disagreement card', () => {
  it('is labelled, keeps its three options, and "Neither" asks for your words before it answers', () => {
    expect(consentWords(ESCALATION_KIND).label).toBe('Review findings')
    expect(consentWords(ESCALATION_KIND).comment).toBeNull() // what you type is sent as it is, not as "Decline: ..."
    const names = ESCALATION_OPTIONS.map((o) => o.split(' :: ')[0])
    expect(names.map((n) => asksComment(ESCALATION_KIND, n))).toEqual([false, false, true])
    expect(asksComment(null, 'Neither')).toBe(false) // any other card: an option named Neither answers as usual
    expect(src('src/renderer/src/board/Cards.tsx')).toContain("asksComment(d.kind, text) ? setPanel('other')")
  })
})

describe('the Run panel', () => {
  it('lists the gate group like the others', () => {
    expect(GROUPS).toContain('gate')
    expect(src('src/renderer/src/ide/Run.tsx')).toContain("['gate', 'Gate']")
    expect(src('src/renderer/src/ide/types.ts')).toContain("| 'other' | 'gate'")
  })
})
