// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { describe, expect, it } from 'vitest'
import { checkerOf, deliveryReport, verdictOf, type DeliveryFacts } from '../delivery'
import { standingOf, type SignedRequirement } from '../requirement'
import { labelledPoints, unlabelled } from '../sensitive'
import type { SpecRun } from '../spec-runs'
import type { TestCase } from '../testplan'

// SIGNOFF-62, step 1: the result report is worked out from recorded facts; nothing in it is typed by the model
// except the labelled "what was built" points.
const requirement = (version = 1, criteria = ['A valid card lowers the total', 'An expired card is refused', 'A used-up card is refused'], outOfScope: string[] = []): SignedRequirement => ({
  plan: 'ABC-12', version, goal: 'Customers can pay with a gift card', outOfScope, decision: `ABC-12/D${version}`, created_at: '2026-12-29T09:00:00+05:30', signed_at: `2026-12-29T10:0${version}:11+05:30`,
  criteria: criteria.map((text, i) => ({ idx: i + 1, text }))
})
const tc = (idx: number, criterion: number | null, status: TestCase['status'], o: Partial<TestCase> = {}): TestCase => ({
  plan: 'ABC-12', idx, title: `Case ${idx}`, steps: '', expected: '', status, verified_by: status === 'pending' ? null : 'claude', evidence: status === 'pending' ? null : `spec/checkout_spec.rb:${idx} ran`,
  created_at: '', updated_at: '', criterion, criterion_version: criterion === null ? null : 1, verified_session: status === 'pending' ? null : 'builder-session', ...o
})
const facts = (cases: TestCase[], o: Partial<DeliveryFacts> = {}): DeliveryFacts => {
  const r = o.requirement ?? requirement()
  return {
    requirement: r, earlier: [], standing: standingOf(r, [r], cases), readers: [], decisions: [], settledByClaude: [],
    built: [{ verified: 'app/models/gift_card.rb:48', text: 'redeem! lowers the order total' }], diffStat: ' app/models/gift_card.rb | 12 ++++\n 1 file changed, 12 insertions(+)', sensitive: [], specs: [], runs: [], ...o
  }
}
const section = (md: string, title: string): string[] => md.split(`## ${title}\n`)[1].split('\n## ')[0].trimEnd().split('\n')

describe('the verdict is worked out by rule', () => {
  it('all met, the one criterion, and a mix', () => {
    expect(verdictOf(['met', 'met', 'met'])).toEqual({ line: 'All 3 criteria met', criteria: 3, met: 3, notVerified: 0, notMet: 0 })
    expect(verdictOf(['met']).line).toBe('The one criterion is met')
    expect(verdictOf(['met', 'not verified', 'not met', 'not verified'])).toEqual({ line: '1 of 4 met, 2 not verified, 1 not met', criteria: 4, met: 1, notVerified: 2, notMet: 1 })
  })
  it('who checked a case: you, the builder, or a session that only reads', () => {
    expect(checkerOf(tc(1, 1, 'pending'), [])).toBe(null)
    expect(checkerOf(tc(1, 1, 'pass', { verified_by: 'you', verified_session: null }), [])).toBe('you')
    expect(checkerOf(tc(1, 1, 'pass'), [])).toBe('the builder')
    expect(checkerOf(tc(1, 1, 'pass', { verified_session: null }), ['verifier-session'])).toBe('the builder') // an older row: no session recorded
    expect(checkerOf(tc(1, 1, 'pass', { verified_session: 'verifier-session' }), ['verifier-session'])).toBe('another session')
  })
})

describe('the result report', () => {
  it('nothing run: every criterion is not verified, and each gap is listed', () => {
    const d = deliveryReport(facts([], { built: null, diffStat: null, specs: [{ repo: 'shop_service', root: '/r', file: 'spec/checkout_spec.rb', framework: 'rspec' }] }))
    expect(d.verdict.line).toBe('0 of 3 met, 3 not verified, 0 not met')
    expect(d.markdown.split('\n').slice(0, 3)).toEqual(['# Result: ABC-12', '', '**0 of 3 met, 3 not verified, 0 not met.**'])
    expect(section(d.markdown, 'Requirement')).toEqual(['- Goal: Customers can pay with a gift card', '- Signed by you: 2026-12-29 10:01, version 1 (ABC-12/D1)'])
    expect(section(d.markdown, 'Was it met')).toEqual([
      '1. **Not verified**: A valid card lowers the total', '   - No test case is tied to it.',
      '2. **Not verified**: An expired card is refused', '   - No test case is tied to it.',
      '3. **Not verified**: A used-up card is refused', '   - No test case is tied to it.'
    ])
    expect(section(d.markdown, 'Key decisions')).toEqual(['- No choice between options was put on the board for this ticket.', '- Claude settled no decision alone.'])
    expect(section(d.markdown, 'What was built')).toEqual(['- Claude has not listed what was built yet (signoff deliver).', '', 'Files changed:', '', '```', '(not read: the session has no folder)', '```', '', 'No review on this ticket touched a sensitive area.'])
    expect(section(d.markdown, 'Checks run')).toEqual(['- Test plan: no test cases.', '- Spec files changed: 1 (0 run in the app, 1 not run)', '  - `shop_service/spec/checkout_spec.rb`: not run'])
    expect(d.notVerified).toEqual([
      'Criterion 1 (A valid card lowers the total): no test case is tied to it',
      'Criterion 2 (An expired card is refused): no test case is tied to it',
      'Criterion 3 (A used-up card is refused): no test case is tied to it',
      'Spec file not run: `shop_service/spec/checkout_spec.rb`',
      'What was built: not listed yet'
    ])
    expect(section(d.markdown, 'Not verified')).toEqual(d.notVerified.map((l) => `- ${l}`))
  })

  it('all met, checked by you and by a session that only reads: nothing is left under Not verified', () => {
    const run: SpecRun = { id: '1', root: '/r', target: 'spec/checkout_spec.rb', status: 'passed', examples: [{ name: 'lowers the total', status: 'passed', file: 'spec/checkout_spec.rb', line: 4, message: null }], summary: '', error: null, started_at: 1, framework: 'rspec' }
    const d = deliveryReport(facts([tc(1, 1, 'pass', { verified_by: 'you', verified_session: null }), tc(2, 2, 'pass', { verified_session: 'verifier-session' }), tc(3, 3, 'pass', { verified_by: 'you', verified_session: null })], {
      readers: ['verifier-session'], specs: [{ repo: 'shop_service', root: '/r', file: 'spec/checkout_spec.rb', framework: 'rspec' }], runs: [run]
    }))
    expect(d.verdict.line).toBe('All 3 criteria met')
    expect(d.criteria.map((c) => [c.idx, c.state, c.cases])).toEqual([
      [1, 'met', [{ idx: 1, status: 'pass', checker: 'you' }]], [2, 'met', [{ idx: 2, status: 'pass', checker: 'another session' }]], [3, 'met', [{ idx: 3, status: 'pass', checker: 'you' }]]
    ])
    expect(section(d.markdown, 'Was it met').slice(0, 3)).toEqual(['1. **Met**: A valid card lowers the total', '   - 1 of 1 passing, verified by you', '   - #1 Case 1: pass, checked by you. Evidence: spec/checkout_spec.rb:1 ran'])
    expect(section(d.markdown, 'Checks run')).toEqual(['- Test plan: 3 of 3 cases passing, 0 failing, 0 pending, 0 blocked', '- Spec files changed: 1 (1 run in the app, 0 not run)', '  - `shop_service/spec/checkout_spec.rb`: passing (1 example, rspec)'])
    expect(d.notVerified).toEqual([])
    expect(section(d.markdown, 'Not verified')).toEqual(['- Nothing: no criterion is unverified, no case was checked by the builder alone, every changed spec file ran, and no point is inferred.'])
  })

  it('one not met and one not verified: the words say so, and a pass never hides a fail', () => {
    const d = deliveryReport(facts([tc(1, 1, 'pass', { verified_by: 'you' }), tc(2, 2, 'pass', { verified_by: 'you' }), tc(3, 2, 'fail', { verified_by: 'you', evidence: 'expired card went through:\n  total was 0' }), tc(4, 3, 'pending'), tc(5, 3, 'blocked', { verified_by: 'you', evidence: null })]))
    expect(d.verdict.line).toBe('1 of 3 met, 1 not verified, 1 not met')
    expect(section(d.markdown, 'Was it met').slice(3)).toEqual([
      '2. **Not met**: An expired card is refused', '   - 1 of 2 passing, verified by you',
      '   - #2 Case 2: pass, checked by you. Evidence: spec/checkout_spec.rb:2 ran', '   - #3 Case 3: fail, checked by you. Evidence: expired card went through: total was 0',
      '3. **Not verified**: A used-up card is refused', '   - 0 of 2 passing, verified by you', '   - #4 Case 4: pending', '   - #5 Case 5: blocked, checked by you. No evidence recorded'
    ])
    expect(d.notVerified).toEqual(['Criterion 3 (A used-up card is refused): #4 is pending, #5 is blocked'])
  })

  it('builder-only verification: the criterion reads met, and each such case is listed as checked by the builder only', () => {
    const d = deliveryReport(facts([tc(1, 1, 'pass'), tc(2, 2, 'pass'), tc(3, 3, 'pass', { verified_by: 'you' }), tc(4, null, 'pass')]))
    expect(d.verdict.line).toBe('All 3 criteria met')
    expect(section(d.markdown, 'Was it met').slice(0, 3)).toEqual(['1. **Met**: A valid card lowers the total', '   - 1 of 1 passing, verified by Claude', '   - #1 Case 1: pass, checked by the builder. Evidence: spec/checkout_spec.rb:1 ran'])
    expect(d.notVerified).toEqual(['#1 Case 1: checked by the builder only', '#2 Case 2: checked by the builder only', '#4 Case 4: checked by the builder only', 'Test cases tied to no criterion, so they prove none: #4'])
  })

  it('inferred points, sensitive areas, decisions and out of scope are carried as recorded', () => {
    const built = '- [verified app/models/gift_card.rb:48] redeem! lowers the order total\n- [inferred] Support re-issues lost cards by hand\nNot a point\n- [verified spec/checkout_spec.rb] the expired case'
    expect(unlabelled(built)).toEqual([])
    const d = deliveryReport(facts([tc(1, 1, 'pass', { verified_by: 'you' })], {
      requirement: requirement(1, ['A valid card lowers the total'], ['Buying gift cards']), built: labelledPoints(built),
      sensitive: [{ area: 'money', why: ['app/payments/redeem.rb'], review: 'R-3' }, { area: 'claude', why: ['changes a refund promise'], review: 'R-3' }],
      decisions: [
        { id: 'ABC-12/D2', question: 'Round the remaining balance up or down?', chosen: 'Down', by: 'you', why: 'matches refunds' },
        { id: 'ABC-12/D3', question: 'Which error for an expired card?', chosen: 'Reuse CardExpired', by: 'claude', why: null },
        { id: 'ABC-12/D5', question: 'Allow two cards on one order?', chosen: null, by: 'open', why: null },
        { id: 'ABC-12/D6', question: 'Keep the old endpoint?', chosen: 'Yes', by: 'nobody', why: null }
      ],
      settledByClaude: [{ id: 'ABC-12/D3', question: 'Which error for an expired card?', answer: 'Reuse CardExpired' }, { id: 'ABC-12/D4', question: 'Helper name?', answer: 'apply_gift_card' }]
    }))
    expect(d.verdict.line).toBe('The one criterion is met')
    expect(section(d.markdown, 'Key decisions')).toEqual([
      '1. Round the remaining balance up or down? **Down**, chosen by you (ABC-12/D2). Why: matches refunds',
      '2. Which error for an expired card? **Reuse CardExpired**, chosen by Claude (ABC-12/D3)',
      '3. Allow two cards on one order? still open, waiting for you (ABC-12/D5)',
      '4. Keep the old endpoint? **Yes**, its answer was not made in the app, so it does not count (ABC-12/D6)',
      '- Claude settled 2 decisions alone:', '  - ABC-12/D3 Which error for an expired card? → Reuse CardExpired', '  - ABC-12/D4 Helper name? → apply_gift_card'
    ])
    expect(section(d.markdown, 'What was built')).toEqual([
      '- [verified app/models/gift_card.rb:48] redeem! lowers the order total', '- [inferred] Support re-issues lost cards by hand', '- [verified spec/checkout_spec.rb] the expired case', '',
      'Files changed:', '', '```', ' app/models/gift_card.rb | 12 ++++\n 1 file changed, 12 insertions(+)', '```', '',
      'Sensitive areas the reviews touched:', '- Payments and money (R-3): app/payments/redeem.rb', '- Marked by Claude (R-3): changes a refund promise'
    ].flatMap((l) => l.split('\n')))
    expect(d.notVerified).toEqual(['Inferred, not checked: Support re-issues lost cards by hand', 'ABC-12/D6: its answer was not made in the app', 'Out of scope, so not built and not checked: Buying gift cards'])
  })

  it('a requirement changed twice: the version, how many times, and what changed each time', () => {
    const v1 = requirement(1, ['A valid card lowers the total'])
    const v2 = requirement(2, ['A valid card lowers the total', 'An expired card is refused'])
    const v3 = { ...requirement(3, ['A valid card lowers the total', 'An expired card is refused with a message'], ['Buying gift cards']), goal: 'Customers can pay with one gift card' }
    const cases = [tc(1, 1, 'pass', { verified_by: 'you' }), tc(2, 2, 'pass', { verified_by: 'you', criterion_version: 2 })]
    const d = deliveryReport(facts(cases, { requirement: v3, earlier: [v1, v2], standing: standingOf(v3, [v1, v2, v3], cases) }))
    expect(section(d.markdown, 'Requirement')).toEqual([
      '- Goal: Customers can pay with one gift card', '- Signed by you: 2026-12-29 10:03, version 3 (ABC-12/D3)', '- Changed 2 times since you first signed it:',
      '  - Version 2, signed 2026-12-29 10:02: Added criterion: "An expired card is refused"',
      '  - Version 3, signed 2026-12-29 10:03: Goal reworded: "Customers can pay with one gift card"; Added criterion: "An expired card is refused with a message"; Removed criterion: "An expired card is refused"; Added out of scope: "Buying gift cards"'
    ])
    // The reworded criterion lost its case: an old pass does not prove the new words.
    expect(d.verdict.line).toBe('1 of 2 met, 1 not verified, 0 not met')
    expect(d.notVerified).toEqual(['Criterion 2 (An expired card is refused with a message): no test case is tied to it', 'Test cases tied to no criterion, so they prove none: #2', 'Out of scope, so not built and not checked: Buying gift cards'])
  })

  it('spec files: failing and could-not-run are said; not read is said too', () => {
    const specs = [{ repo: 'shop_service', root: '/r', file: 'spec/a_spec.rb', framework: 'rspec' }, { repo: 'shop_service', root: '/r', file: 'spec/b_spec.rb', framework: 'rspec' }]
    const runs: SpecRun[] = [
      { id: '1', root: '/r', target: 'spec/a_spec.rb', status: 'failed', examples: [{ name: 'x', status: 'failed', file: 'spec/a_spec.rb', line: 3, message: 'no' }, { name: 'y', status: 'passed', file: 'spec/a_spec.rb', line: 9, message: null }], summary: '', error: null, started_at: 2, framework: 'rspec' },
      { id: '2', root: '/r', target: 'spec/b_spec.rb', status: 'error', examples: [], summary: '', error: 'boot failed\nLoadError: cannot load such file', started_at: 3, framework: 'rspec' }
    ]
    const d = deliveryReport(facts([], { specs, runs }))
    expect(section(d.markdown, 'Checks run').slice(1)).toEqual(['- Spec files changed: 2 (2 run in the app, 0 not run)', '  - `shop_service/spec/a_spec.rb`: 1 failing (2 examples, rspec)', '  - `shop_service/spec/b_spec.rb`: could not run (LoadError: cannot load such file)'])
    expect(d.notVerified).toContain('Spec file could not run: `shop_service/spec/b_spec.rb`')
    const unread = deliveryReport(facts([], { specs: null }))
    expect(section(unread.markdown, 'Checks run')[1]).toBe('- Spec files: not read (the changed files could not be listed).')
    expect(unread.notVerified).toContain('Spec files: not read')
  })
})
