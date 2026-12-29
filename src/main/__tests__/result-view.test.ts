// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { describe, expect, it } from 'vitest'
import type { BoardState, Session } from '../../renderer/src/board/types'
import { byCriterion, reportInputs, requireCommand, type Delivery } from '../../renderer/src/ide/result-view'

// SIGNOFF-62: how the window lays the test plan out under the signed requirement, and when it asks for the report again.
const delivery: Delivery = {
  markdown: '', verdict: { line: '1 of 2 met, 1 not verified, 0 not met', criteria: 2, met: 1, notVerified: 1, notMet: 0 }, notVerified: [],
  criteria: [{ idx: 1, text: 'A valid card lowers the total', state: 'met', cases: [{ idx: 2, status: 'pass', checker: 'you' }] }, { idx: 2, text: 'An expired card is refused', state: 'not verified', cases: [] }]
}

describe('the test plan under a signed requirement', () => {
  it('cases sit under the criterion they prove; the rest come last as not tied; a criterion with none still shows', () => {
    const cases = [{ idx: 1 }, { idx: 2 }, { idx: 3 }]
    expect(byCriterion(cases, delivery)).toEqual([{ criterion: delivery.criteria[0], cases: [{ idx: 2 }] }, { criterion: delivery.criteria[1], cases: [] }, { criterion: null, cases: [{ idx: 1 }, { idx: 3 }] }])
    expect(byCriterion([{ idx: 2 }], delivery)).toHaveLength(2) // nothing untied: no last group
  })
  it('no requirement signed: one list, as before', () => {
    expect(byCriterion([{ idx: 1 }], null)).toBe(null)
  })
  it('the empty state names the one command that posts a requirement', () => {
    expect(requireCommand('ABC-12')).toBe('signoff require --ticket ABC-12 --id D<n> --goal "..." --criterion "..."')
  })
  it('the report is asked for again when its part of the board changes, and not for another ticket', () => {
    const s = { id: 's1', ticket: 'ABC-12' } as Session
    const board = (o: Partial<BoardState>): BoardState => ({ comments: [], tests: [], sessions: [], decisions: [], reviews: [], approvals: [], messages: [], tickets: [], ...o })
    const tc = (plan: string, status: string): BoardState['tests'][number] => ({ plan, idx: 1, title: 'Pay', steps: '', expected: '', status, verified_by: null, evidence: null, created_at: '', updated_at: '', criterion: null, criterion_version: null, verified_session: null } as BoardState['tests'][number])
    const base = reportInputs(board({ tests: [tc('ABC-12', 'pending')] }), s)
    expect(reportInputs(board({ tests: [tc('ABC-12', 'pass')] }), s)).not.toBe(base)
    expect(reportInputs(board({ tests: [tc('ABC-12', 'pending'), tc('ABC-99', 'pass')] }), s)).toBe(base)
    expect(reportInputs(board({ tests: [tc('ABC-12', 'pending')], decisions: [{ id: 'ABC-12/D1', ticket: 'ABC-12', status: 'answered', answer: 'Approve' } as BoardState['decisions'][number]] }), s)).not.toBe(base)
  })
})
