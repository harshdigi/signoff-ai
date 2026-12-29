// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import Database from 'better-sqlite3'
import { randomBytes } from 'crypto'
import { mkdtempSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { beforeEach, describe, expect, it } from 'vitest'
import { openStore, SCHEMA_VERSION, type Store } from '../../main/store'
import { Signer } from '../../main/signer'
import { UNDO_V40 } from '../../main/store/__tests__/undo'
import { REQUIREMENT_ITEM } from '../autonomy'
import { answer, deleteSession, postDecision, setRemoved, touchSession } from '../board'
import { settle } from '../stale'
import { addCase, cases, setCase, type TestCase } from '../testplan'
import { approvedRequirements, criterionOf, criterionStatus, postRequirement, requirementChanges, requirementText, requirementVersions, signedRequirement, standingLines, standingOf, tieCase } from '../requirement'

// SIGNOFF-62, step 1: the requirement you sign, and criteria whose status comes from their test cases only.
let db: Store
const signer = new Signer(randomBytes(32))
// The app's own check (main/signer.ts): your signature fits the card as it is now.
const yours = (id: string): boolean => signer.who(db, 'decision', id) === 'user'
// You answer the card in the app: the answer is saved and signed in one go (main/ipc-board.ts board:answer).
const inApp = (id: string, text: string): void => db.transaction(() => { answer(db, id, text, 'board'); signer.sign(db, 'decision', id, 'window') })()
const require1 = (number = 'D1', criteria = ['A valid card lowers the total', 'An expired card is refused'], goal = 'Customers can pay with a gift card'): ReturnType<typeof postRequirement> =>
  postRequirement(db, { ticket: 'abc-12', number, session: 's', goal, criteria, outOfScope: ['Buying gift cards'] })
beforeEach(() => {
  db = openStore(join(mkdtempSync(join(tmpdir(), 'requirement-')), 'board.db'))
  touchSession(db, 's', {})
})

describe('criterionStatus: worked out from the tied test cases only', () => {
  const c = (status: TestCase['status'], verified_by: TestCase['verified_by'] = status === 'pending' ? null : 'claude'): Pick<TestCase, 'status' | 'verified_by'> => ({ status, verified_by })
  it('no case tied: not verified', () => {
    expect(criterionStatus([])).toEqual({ state: 'not verified', cases: 0, pass: 0, fail: 0, pending: 0, blocked: 0, verifiedBy: [] })
  })
  it('all pass: met, with the counts and who verified', () => {
    expect(criterionStatus([c('pass'), c('pass')])).toEqual({ state: 'met', cases: 2, pass: 2, fail: 0, pending: 0, blocked: 0, verifiedBy: ['claude'] })
  })
  it('one fail among passes: not met', () => {
    expect(criterionStatus([c('pass'), c('fail'), c('pass')])).toEqual({ state: 'not met', cases: 3, pass: 2, fail: 1, pending: 0, blocked: 0, verifiedBy: ['claude'] })
  })
  it('a pending case: not verified, even when the others pass', () => {
    expect(criterionStatus([c('pass'), c('pending')])).toEqual({ state: 'not verified', cases: 2, pass: 1, fail: 0, pending: 1, blocked: 0, verifiedBy: ['claude'] })
  })
  it('a blocked case: not verified; with a fail beside it: not met', () => {
    expect(criterionStatus([c('pass'), c('blocked')])).toEqual({ state: 'not verified', cases: 2, pass: 1, fail: 0, pending: 0, blocked: 1, verifiedBy: ['claude'] })
    expect(criterionStatus([c('blocked'), c('fail'), c('pending')]).state).toBe('not met')
  })
  it('mixed verifiers: both are named, you first', () => {
    expect(criterionStatus([c('pass', 'claude'), c('pass', 'you')])).toEqual({ state: 'met', cases: 2, pass: 2, fail: 0, pending: 0, blocked: 0, verifiedBy: ['you', 'claude'] })
  })
  it('the store has nowhere to keep a status: a criterion is its words', () => {
    expect((db.prepare("SELECT name FROM pragma_table_info('requirement_criteria')").all() as { name: string }[]).map((r) => r.name)).toEqual(['plan', 'version', 'idx', 'text'])
  })
})

describe('posting a requirement', () => {
  it('is a card only the user answers, carrying the exact text; the rows hold the same', () => {
    const r = require1()
    expect(r).toMatchObject({ plan: 'ABC-12', version: 1, decision: 'ABC-12/D1', goal: 'Customers can pay with a gift card', outOfScope: ['Buying gift cards'], criteria: [{ idx: 1, text: 'A valid card lowers the total' }, { idx: 2, text: 'An expired card is refused' }] })
    const text = '# Requirement: ABC-12 (version 1)\n\n**Goal:** Customers can pay with a gift card\n\n## Done means\n1. A valid card lowers the total\n2. An expired card is refused\n\n## Out of scope\n- Buying gift cards'
    expect(requirementText(r)).toBe(text)
    expect(db.prepare('SELECT status, action, kind, item, autonomy_item, draft, options, question FROM decisions WHERE id = ?').get('ABC-12/D1')).toEqual({
      status: 'open', action: 'consent', kind: 'requirement', item: '{"plan":"ABC-12","version":1}', autonomy_item: REQUIREMENT_ITEM, draft: text,
      options: JSON.stringify(['Approve :: Claude builds to this, and the result is checked against it', 'Change :: with your comment, Claude posts a new version']), question: 'Approve the requirement for ABC-12?'
    })
    expect(requirementVersions(db, 'ABC-12')).toEqual([r])
  })

  it('needs a goal and at least one short criterion, each listed once', () => {
    expect(() => require1('D1', [])).toThrow('a requirement needs at least one criterion')
    expect(() => require1('D1', ['ok'], '  ')).toThrow('a requirement needs a goal')
    expect(() => require1('D1', ['x'.repeat(201)])).toThrow('keep each criterion short and checkable (200 characters at most)')
    expect(() => require1('D1', ['Same', 'same'])).toThrow('two criteria say the same thing')
    expect(() => require1('D1', ['ok', ' '])).toThrow('a criterion is empty')
    expect(requirementVersions(db, 'ABC-12')).toEqual([])
    expect(db.prepare('SELECT count(*) AS n FROM decisions').get()).toEqual({ n: 0 })
  })

  it('an id that is already another decision is refused', () => {
    postDecision(db, { ticket: 'ABC-12', number: 'D1', session: 's', question: 'Round up?' })
    expect(() => require1('D1')).toThrow('ABC-12/D1 is already another decision; give the requirement its own --id')
  })
})

describe('the signed requirement is the newest version the user approved', () => {
  it('an open card, and a row that only says answered, do not count', () => {
    require1()
    expect(signedRequirement(db, 'ABC-12', yours)).toBe(null)
    // Written by something that is not the app, dressed up as the board.
    db.prepare("UPDATE decisions SET status = 'answered', answer = 'Approve', answered_by = 'board', answered_at = 't' WHERE id = 'ABC-12/D1'").run()
    expect(signedRequirement(db, 'ABC-12', yours)).toBe(null)
    // "Decided in the chat" is the session's record, never yours.
    db.prepare("UPDATE decisions SET status = 'open', answer = NULL, answered_by = NULL, answered_at = NULL WHERE id = 'ABC-12/D1'").run()
    settle(db, 'ABC-12/D1', 's', 'Approve', false)
    expect(signedRequirement(db, 'ABC-12', yours)).toBe(null)
  })

  it('approved in the app: it counts, with when; "Change" does not', () => {
    const r = require1()
    inApp('ABC-12/D1', 'Approve')
    const at = (db.prepare("SELECT answered_at FROM decisions WHERE id = 'ABC-12/D1'").get() as { answered_at: string }).answered_at
    expect(signedRequirement(db, 'ABC-12', yours)).toEqual({ ...r, signed_at: at })
    require1('D2', ['Only this'])
    inApp('ABC-12/D2', 'Change: also refuse expired cards')
    expect(signedRequirement(db, 'ABC-12', yours)?.version).toBe(1)
  })

  it('the card text changed after signing: it does not count', () => {
    require1()
    inApp('ABC-12/D1', 'Approve')
    db.prepare("UPDATE decisions SET draft = replace(draft, 'An expired card is refused', 'An expired card is accepted') WHERE id = 'ABC-12/D1'").run()
    expect(yours('ABC-12/D1')).toBe(false)
    expect(signedRequirement(db, 'ABC-12', yours)).toBe(null)
  })

  it('the stored criteria changed after signing: it does not count', () => {
    require1()
    inApp('ABC-12/D1', 'Approve')
    db.prepare("UPDATE requirement_criteria SET text = 'An expired card is accepted' WHERE plan = 'ABC-12' AND idx = 2").run()
    expect(yours('ABC-12/D1')).toBe(true) // the card is as signed; the rows no longer match it
    expect(signedRequirement(db, 'ABC-12', yours)).toBe(null)
    db.prepare("UPDATE requirement_criteria SET text = 'An expired card is refused' WHERE plan = 'ABC-12' AND idx = 2").run()
    db.prepare("INSERT INTO requirement_criteria (plan, version, idx, text) VALUES ('ABC-12', 1, 3, 'Slipped in')").run()
    expect(signedRequirement(db, 'ABC-12', yours)).toBe(null)
    db.prepare("DELETE FROM requirement_criteria WHERE idx = 3").run()
    db.prepare("UPDATE requirements SET goal = 'Something else' WHERE plan = 'ABC-12'").run()
    expect(signedRequirement(db, 'ABC-12', yours)).toBe(null)
  })

  it('a card that stopped being a requirement card does not count', () => {
    require1()
    inApp('ABC-12/D1', 'Approve')
    db.prepare("UPDATE decisions SET autonomy_item = 'impl.details' WHERE id = 'ABC-12/D1'").run()
    expect(signedRequirement(db, 'ABC-12', () => true)).toBe(null)
  })
})

describe('a change after signing is a new version on a new card', () => {
  it('the signed version stays until the new one is approved; both stay readable', () => {
    const v1 = require1()
    inApp('ABC-12/D1', 'Approve')
    const v2 = require1('D2', ['A valid card lowers the total', 'An expired card is refused with a message', 'A used-up card is refused'])
    expect(v2).toMatchObject({ version: 2, decision: 'ABC-12/D2' })
    expect(db.prepare("SELECT question, context FROM decisions WHERE id = 'ABC-12/D2'").get()).toEqual({
      question: 'Approve version 2 of the requirement for ABC-12?',
      context: JSON.stringify(['Replaces version 1.', 'Added criterion: "An expired card is refused with a message"', 'Added criterion: "A used-up card is refused"', 'Removed criterion: "An expired card is refused"'])
    })
    expect(signedRequirement(db, 'ABC-12', yours)?.version).toBe(1)
    inApp('ABC-12/D2', 'Approve')
    expect(signedRequirement(db, 'ABC-12', yours)?.version).toBe(2)
    expect(requirementVersions(db, 'ABC-12')).toEqual([v1, v2])
    expect(approvedRequirements(db, 'ABC-12', yours).map((r) => r.version)).toEqual([1, 2])
    expect(requirementChanges(v2, v2)).toEqual(['Same words as before'])
  })

  it('editing a signed version is refused, whatever it was answered with', () => {
    require1()
    inApp('ABC-12/D1', 'Approve')
    expect(() => require1('D1', ['Something easier'])).toThrow('ABC-12/D1 is already answered: its requirement cannot be edited. A change is a new version on a new card: signoff require with a new --id')
    expect(requirementVersions(db, 'ABC-12')[0].criteria.map((c) => c.text)).toEqual(['A valid card lowers the total', 'An expired card is refused'])
    expect(signedRequirement(db, 'ABC-12', yours)?.version).toBe(1)
  })

  it('a version nobody answered yet is replaced in place; an older open card is withdrawn by a newer one', () => {
    require1()
    expect(require1('D1', ['Only this'])).toMatchObject({ version: 1, criteria: [{ idx: 1, text: 'Only this' }] })
    expect(requirementVersions(db, 'ABC-12')).toHaveLength(1)
    expect(require1('D2')).toMatchObject({ version: 2 })
    expect(db.prepare("SELECT status, withdrawn_reason FROM decisions WHERE id = 'ABC-12/D1'").get()).toEqual({ status: 'withdrawn', withdrawn_reason: 'Replaced by ABC-12/D2 (version 2 of the requirement)' })
    expect(requirementVersions(db, 'ABC-12').map((r) => r.version)).toEqual([1, 2])
  })
})

describe('test cases tied to criteria', () => {
  const signed = (): NonNullable<ReturnType<typeof signedRequirement>> => signedRequirement(db, 'ABC-12', yours)!
  it('a criterion outside the signed requirement is refused; with none signed, every tie is', () => {
    addCase(db, 'ABC-12', { title: 'Pay with a card' })
    expect(() => tieCase(db, 'ABC-12', 1, 1, null)).toThrow('no signed requirement for ABC-12, so there is no criterion to tie a case to')
    require1()
    inApp('ABC-12/D1', 'Approve')
    expect(() => tieCase(db, 'ABC-12', 1, 3, signed())).toThrow('criterion 3 is not in the signed requirement of ABC-12 (version 1 has 1 to 2)')
    expect(() => tieCase(db, 'ABC-12', 1, 0, signed())).toThrow('criterion 0 is not in the signed requirement')
    expect(() => tieCase(db, 'ABC-12', 9, 1, signed())).toThrow('no test case 9 in ABC-12')
    tieCase(db, 'ABC-12', 1, 2, signed())
    expect(cases(db, 'ABC-12').map((c) => [c.criterion, c.criterion_version])).toEqual([[2, 1]])
    tieCase(db, 'ABC-12', 1, null, signed())
    expect(cases(db, 'ABC-12').map((c) => [c.criterion, c.criterion_version])).toEqual([[null, null]])
  })

  it('where the plan stands: each criterion from its own cases, the rest listed as not tied', () => {
    require1()
    inApp('ABC-12/D1', 'Approve')
    for (const title of ['Pay with a card', 'Pay with two cards', 'Expired card', 'Old smoke test']) addCase(db, 'ABC-12', { title })
    tieCase(db, 'ABC-12', 1, 1, signed())
    tieCase(db, 'ABC-12', 2, 1, signed())
    tieCase(db, 'ABC-12', 3, 2, signed())
    setCase(db, 'ABC-12', 1, { status: 'pass', by: 'claude', session: 's', evidence: 'spec/checkout_spec.rb:12 green' })
    setCase(db, 'ABC-12', 2, { status: 'pass', by: 'you' })
    setCase(db, 'ABC-12', 3, { status: 'fail', by: 'claude', session: 's' })
    const s = standingOf(signed(), requirementVersions(db, 'ABC-12'), cases(db, 'ABC-12'))
    expect(s.criteria.map((x) => [x.criterion.idx, x.status.state, x.cases.map((c) => c.idx), x.status.verifiedBy])).toEqual([[1, 'met', [1, 2], ['you', 'claude']], [2, 'not met', [3], ['claude']]])
    expect(s.untied.map((c) => c.idx)).toEqual([4])
    expect(cases(db, 'ABC-12').map((c) => c.verified_session)).toEqual(['s', null, 's', null])
    expect(standingLines(signed(), s).slice(1)).toEqual([
      'Goal: Customers can pay with a gift card',
      '1. [met] A valid card lowers the total  (2 of 2 cases pass: #1 pass, #2 pass)',
      '2. [not met] An expired card is refused  (0 of 1 cases pass: #3 fail)',
      'Out of scope: Buying gift cards',
      'Not tied to a criterion: #4'
    ])
  })

  it('a new version keeps the cases of criteria whose words did not change; a reworded criterion loses its cases', () => {
    require1()
    inApp('ABC-12/D1', 'Approve')
    addCase(db, 'ABC-12', { title: 'Pay with a card' })
    addCase(db, 'ABC-12', { title: 'Expired card' })
    tieCase(db, 'ABC-12', 1, 1, signed())
    tieCase(db, 'ABC-12', 2, 2, signed())
    setCase(db, 'ABC-12', 1, { status: 'pass', by: 'claude' })
    setCase(db, 'ABC-12', 2, { status: 'pass', by: 'claude' })
    // Version 2 puts a new criterion first and rewords the expired-card one.
    require1('D2', ['A used-up card is refused', 'A valid card lowers the total', 'An expired card is refused with a message'])
    inApp('ABC-12/D2', 'Approve')
    const versions = requirementVersions(db, 'ABC-12')
    expect(cases(db, 'ABC-12').map((c) => criterionOf(c, signed(), versions))).toEqual([2, null])
    const s = standingOf(signed(), versions, cases(db, 'ABC-12'))
    expect(s.criteria.map((x) => x.status.state)).toEqual(['not verified', 'met', 'not verified'])
    expect(s.untied.map((c) => c.idx)).toEqual([2])
  })
})

describe('the store', () => {
  it('an upgrade from version 39 keeps the test cases as they were, tied to no criterion', () => {
    const path = join(mkdtempSync(join(tmpdir(), 'requirement-v39-')), 'board.db')
    openStore(path).close()
    // As version 39 left it: no requirement tables, and test cases without the three new columns.
    const old = new Database(path)
    old.exec(UNDO_V40)
    old.prepare("INSERT INTO test_cases (plan, idx, title, steps, expected, status, verified_by, evidence, created_at, updated_at) VALUES ('ABC-12', 1, 'Pay with a card', 'buy one', 'total is lower', 'pass', 'claude', 'spec green', 't1', 't2')").run()
    old.pragma('user_version = 39')
    old.close()
    db = openStore(path)
    expect(db.pragma('user_version', { simple: true })).toBe(SCHEMA_VERSION)
    expect(SCHEMA_VERSION).toBeGreaterThanOrEqual(40)
    expect(cases(db, 'ABC-12')).toEqual([{ plan: 'ABC-12', idx: 1, title: 'Pay with a card', steps: 'buy one', expected: 'total is lower', status: 'pass', verified_by: 'claude', evidence: 'spec green', created_at: 't1', updated_at: 't2', criterion: null, criterion_version: null, verified_session: null }])
    touchSession(db, 's', {})
    const r = require1()
    inApp('ABC-12/D1', 'Approve')
    expect(standingOf(r, [r], cases(db, 'ABC-12')).untied.map((c) => c.idx)).toEqual([1])
  })

  it('deleting a session takes the requirement versions its cards carried', () => {
    require1()
    touchSession(db, 'other', {})
    postRequirement(db, { ticket: 'ABC-12', number: 'D2', session: 'other', goal: 'Second try', criteria: ['One thing'] })
    setRemoved(db, 'other', true)
    deleteSession(db, 'other')
    expect(requirementVersions(db, 'ABC-12').map((r) => [r.version, r.decision])).toEqual([[1, 'ABC-12/D1']])
    expect(db.prepare('SELECT plan, version, idx FROM requirement_criteria ORDER BY version, idx').all()).toEqual([{ plan: 'ABC-12', version: 1, idx: 1 }, { plan: 'ABC-12', version: 1, idx: 2 }])
  })
})
