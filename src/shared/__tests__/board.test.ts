// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { mkdtempSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { beforeEach, describe, expect, it } from 'vitest'
import { openStore, type Store } from '../../main/store'
import * as b from '../board'

let db: Store
beforeEach(() => {
  db = openStore(join(mkdtempSync(join(tmpdir(), 'board-ops-')), 'board.db'))
})
const status = (id: string): string => (db.prepare('SELECT status FROM decisions WHERE id = ?').get(id) as { status: string }).status

describe('decisions', () => {
  it('keeps the exact text to approve (draft) on the decision', () => {
    b.postDecision(db, { ticket: 'ABC-1', number: 'D2', session: 's', question: 'Post this reply?', draft: '  Removed. `a.rb` keeps a why-comment.\n' })
    expect(db.prepare('SELECT draft FROM decisions WHERE id = ?').get('ABC-1/D2')).toEqual({ draft: 'Removed. `a.rb` keeps a why-comment.' })
  })
  it('post, answer, ack', () => {
    expect(b.postDecision(db, { ticket: 'abc-1', number: 'd1', session: 's', question: 'Q?' })).toBe('ABC-1/D1')
    expect(() => b.ack(db, 'ABC-1/D1', 's')).toThrow('ABC-1/D1 is open, not answered')
    b.answer(db, 'ABC-1/D1', 'yes', 'board')
    b.ack(db, 'ABC-1/D1', 's')
    expect(status('ABC-1/D1')).toBe('applied')
  })

  it('an answered decision is reopened only with force', () => {
    b.postDecision(db, { ticket: 'ABC-1', number: 'D1', session: 's', question: 'Q?' })
    b.answer(db, 'ABC-1/D1', 'yes', 'board')
    expect(() => b.postDecision(db, { ticket: 'ABC-1', number: 'D1', session: 's', question: 'again' })).toThrow(/already answered/)
    b.postDecision(db, { ticket: 'ABC-1', number: 'D1', session: 's', question: 'again', force: true })
    expect(status('ABC-1/D1')).toBe('open')
  })

  it('actions get default options; terminal needs a command', () => {
    b.postDecision(db, { ticket: 'ABC-1', number: 'D9', session: 's', question: 'Commit?', action: 'consent' })
    expect(() => b.postDecision(db, { ticket: 'ABC-1', number: 'D10', session: 's', question: 'Push', action: 'terminal' })).toThrow(/needs --command/)
    b.postDecision(db, { ticket: 'ABC-1', number: 'D10', session: 's', question: 'Push', action: 'terminal', command: 'git  push -u origin x' })
    const rows = db.prepare('SELECT options, command FROM decisions ORDER BY id DESC').all()
    expect(rows).toEqual([{ options: '["Approve","Decline"]', command: null }, { options: '["Done"]', command: 'git push -u origin x' }])
  })

  it('withdraw needs a reason and an open decision', () => {
    b.postDecision(db, { ticket: 'ABC-1', number: 'D51', session: 's', question: 'Name?' })
    expect(() => b.withdraw(db, 'ABC-1/D51', 's', ' ')).toThrow('say why it is withdrawn')
    b.withdraw(db, 'ABC-1/D51', 's', 'D48 chose metadata')
    expect(() => b.withdraw(db, 'ABC-1/D51', 's', 'again')).toThrow('ABC-1/D51 is withdrawn, not open')
  })
})

describe('message delivery', () => {
  it('an answer from the board tells its session; each way of handing it over is recorded; stuck ones can be resent', () => {
    b.postDecision(db, { ticket: 'ABC-1', number: 'D1', session: 's', question: 'Retry?' })
    expect(b.answerFromBoard(db, 'ABC-1/D1', ' Yes ')).toBe('s')
    const row = (): Record<string, unknown> => db.prepare('SELECT decision_id, via, delivered_at IS NOT NULL AS delivered, submitted_at IS NOT NULL AS submitted, failed FROM messages').get() as never
    expect(row()).toEqual({ decision_id: 'ABC-1/D1', via: null, delivered: 0, submitted: 0, failed: null })
    // Typed into the terminal: delivered, not yet submitted; still in the input box: failed.
    const [m] = b.popMessages(db, 's', 'terminal')
    expect(m.text).toBe('The user answered ABC-1/D1 ("Retry?"): Yes\nAct on it now, then: signoff ack --ticket ABC-1 --id D1')
    expect(row()).toMatchObject({ via: 'terminal', delivered: 1, submitted: 0 })
    b.markFailed(db, [m.id], 'typed into the terminal but not submitted')
    expect(row()).toMatchObject({ failed: 'typed into the terminal but not submitted', submitted: 0 })
    // Resend: back in the queue; the Stop hook hands it to Claude directly, so it counts as submitted.
    expect(b.resendMessage(db, m.id)).toBe('s')
    expect(row()).toEqual({ decision_id: 'ABC-1/D1', via: null, delivered: 0, submitted: 0, failed: null })
    b.popMessages(db, 's', 'stop')
    expect(row()).toEqual({ decision_id: 'ABC-1/D1', via: 'stop', delivered: 1, submitted: 1, failed: null })
    expect(() => b.resendMessage(db, 'nope')).toThrow('no message nope')
  })
})

describe('later and reopen', () => {
  const row = (id: string): { status: string; later_at: string | null; withdrawn_reason: string | null } =>
    db.prepare('SELECT status, later_at, withdrawn_reason FROM decisions WHERE id = ?').get(id) as never
  const thread = (id: string): string[] => (db.prepare('SELECT text FROM decision_thread WHERE decision_id = ? ORDER BY id').all(id) as { text: string }[]).map((t) => t.text)

  it('Later sets an open decision aside and tells the session; Bring back returns it', () => {
    b.postDecision(db, { ticket: 'ABC-1', number: 'D1', session: 's', question: 'Which limit?' })
    b.setAside(db, 'ABC-1/D1')
    expect(row('ABC-1/D1')).toMatchObject({ status: 'open', withdrawn_reason: null })
    expect(row('ABC-1/D1').later_at).not.toBeNull()
    expect(b.popMessages(db, 's').map((m) => m.text)).toEqual(['The user set ABC-1/D1 ("Which limit?") aside for later.\nDo not wait for it and do not ask it again. Keep working on what does not depend on it; the answer comes as usual when they pick it up.'])
    expect(() => b.setAside(db, 'ABC-1/D1')).toThrow('ABC-1/D1 is already set aside')
    b.bringBack(db, 'ABC-1/D1')
    expect(row('ABC-1/D1')).toEqual({ status: 'open', later_at: null, withdrawn_reason: null })
    expect(() => b.bringBack(db, 'ABC-1/D1')).toThrow('ABC-1/D1 is not set aside')
    expect(thread('ABC-1/D1')).toEqual(['Set aside for later', 'Brought back from later'])
  })

  it('Later needs an open decision that is not waiting on product', () => {
    b.postDecision(db, { ticket: 'ABC-1', number: 'D2', session: 's', question: 'Q?' })
    b.openForProduct(db, 'ABC-1/D2', 'Need copy')
    expect(() => b.setAside(db, 'ABC-1/D2')).toThrow('ABC-1/D2 is waiting on product; bring it back first')
    b.postDecision(db, { ticket: 'ABC-1', number: 'D3', session: 's', question: 'Q?' })
    b.answer(db, 'ABC-1/D3', 'Yes', 'board')
    expect(() => b.setAside(db, 'ABC-1/D3')).toThrow('ABC-1/D3 is answered; only an open decision can be set aside')
  })

  it('Reopen undoes a dismiss and tells the session to wait again; only a withdrawn decision reopens', () => {
    b.postDecision(db, { ticket: 'ABC-1', number: 'D4', session: 's', question: 'Retry failed payouts?' })
    b.withdraw(db, 'ABC-1/D4', 'you', 'made moot by another answer')
    b.popMessages(db, 's')
    b.reopen(db, 'ABC-1/D4')
    expect(row('ABC-1/D4')).toEqual({ status: 'open', later_at: null, withdrawn_reason: null })
    expect(thread('ABC-1/D4')).toEqual(['Reopened (it was withdrawn: made moot by another answer)'])
    expect(b.popMessages(db, 's').map((m) => m.text)).toEqual(['The user reopened ABC-1/D4 ("Retry failed payouts?"); it was withdrawn earlier. It is open again: wait for the answer as usual (signoff wait --ticket ABC-1 --id D4).'])
    expect(() => b.reopen(db, 'ABC-1/D4')).toThrow('ABC-1/D4 is open; only a dismissed decision can be reopened')
  })
})

describe('open for product', () => {
  it('parks an open decision with your note, tells the session, and can be taken back', () => {
    b.postDecision(db, { ticket: 'ABC-1', number: 'D1', session: 's', question: 'Show the amount on expired links?' })
    b.openForProduct(db, 'ABC-1/D1', '  Confirm with product: should expired links show the amount?  ')
    const row = (): { status: string; product_note: string | null; product_at: string | null } => db.prepare('SELECT status, product_note, product_at FROM decisions WHERE id = ?').get('ABC-1/D1') as never
    expect(row()).toMatchObject({ status: 'open', product_note: 'Confirm with product: should expired links show the amount?' })
    expect(row().product_at).not.toBeNull()
    expect((db.prepare('SELECT text FROM decision_thread WHERE decision_id = ?').all('ABC-1/D1') as { text: string }[]).map((t) => t.text)).toEqual(['Open for product: Confirm with product: should expired links show the amount?'])
    expect(b.popMessages(db, 's').map((m) => m.text)).toEqual(['The user sent ABC-1/D1 ("Show the amount on expired links?") to the product team: Confirm with product: should expired links show the amount?\nDo not wait for it and do not ask it again. Keep working on what does not depend on it; the answer comes as usual when product replies.'])
    b.backFromProduct(db, 'ABC-1/D1')
    expect(row()).toEqual({ status: 'open', product_note: null, product_at: null })
    expect(() => b.backFromProduct(db, 'ABC-1/D1')).toThrow('ABC-1/D1 is not open for product')
  })

  it('needs a note and an open decision', () => {
    b.postDecision(db, { ticket: 'ABC-1', number: 'D2', session: 's', question: 'Q?' })
    expect(() => b.openForProduct(db, 'ABC-1/D2', ' ')).toThrow('say what you need from product')
    b.answer(db, 'ABC-1/D2', 'Yes', 'board')
    expect(() => b.openForProduct(db, 'ABC-1/D2', 'x')).toThrow('ABC-1/D2 is answered; only an open decision can wait on product')
  })
})

describe('inbox', () => {
  it('pops each message exactly once', () => {
    b.touchSession(db, 's', { ticket: 'ABC-1' })
    b.queueMessage(db, 's', 'one', 'board')
    expect(b.popMessages(db, 's').map((m) => m.text)).toEqual(['one'])
    expect(b.popMessages(db, 's')).toEqual([])
    expect(() => b.queueMessage(db, 's', '  ', 'board')).toThrow('message is empty')
    expect(() => b.queueMessage(db, 'nobody', 'x', 'board')).toThrow('no session nobody')
  })
})

describe('reviews', () => {
  const PATCH = '# db/migrate/x_add_vat.rb  (new)\n+class AddVat\n+end\n\n# packs/billing/app/models/invoice.rb  (annotation)\n+#  customer_vat :string\n'

  it('splits hash headers and git diffs into files', () => {
    expect(b.splitPatch(PATCH).map((c) => c.file)).toEqual(['db/migrate/x_add_vat.rb', 'packs/billing/app/models/invoice.rb'])
    const git = 'diff --git a/a.rb b/a.rb\n--- a/a.rb\n+++ b/a.rb\n@@ -1 +1 @@\n-x\n+y\ndiff --git a/b.rb b/b.rb\n--- a/b.rb\n+++ b/b.rb\n-p\n+q\n'
    expect(b.splitPatch(git).map((c) => c.file)).toEqual(['a.rb', 'b.rb'])
    // A plain unified diff starts with "--- a/…": the file is named by its "+++ b/…" line, not "proposal".
    expect(b.splitPatch('--- a/src/x.ts\n+++ b/src/x.ts\n@@ -1 +1 @@\n-a\n+b').map((c) => c.file)).toEqual(['src/x.ts'])
    // Several files in a plain diff: each "--- a/…" after a hunk starts the next one.
    expect(b.splitPatch('--- a/x.ts\n+++ b/x.ts\n@@ -1 +1 @@\n-a\n+b\n--- a/y.ts\n+++ b/y.ts\n@@ -2 +2 @@\n-c\n+d').map((c) => c.file)).toEqual(['x.ts', 'y.ts'])
  })

  const propose = (over: Partial<Parameters<typeof b.addReview>[1]> = {}): b.Proposed =>
    b.addReview(db, { ticket: 'ABC-1', session: 's', title: 'PR 1', patch: PATCH, sensitive: [], checks: [], impact: null, ...over })
  const FILES = [{ id: 'C1', file: 'db/migrate/x_add_vat.rb' }, { id: 'C2', file: 'packs/billing/app/models/invoice.rb' }]
  const rows = (id: string): unknown[] => db.prepare('SELECT change_id AS id, verdict, comment, version FROM review_changes WHERE review_id = ? ORDER BY rowid').all(id)

  it('one sign-off accepts every file, also one with an open question; no file is accepted on its own', () => {
    expect(propose()).toEqual({ id: 'R-1', version: 1, changes: FILES, updated: [], removed: [] })
    expect(() => b.setVerdict(db, 'R-1', 'C1', 'accept' as 'reject')).toThrow('a file is not accepted on its own')
    expect(() => b.setVerdict(db, 'R-1', 'C2', 'question', ' ')).toThrow('write the question')
    expect(() => b.setVerdict(db, 'R-1', 'C2', 'reject')).toThrow('write what should change')
    b.setVerdict(db, 'R-1', 'C2', 'question', 'why?')
    expect(b.submitReview(db, 'R-1', { version: 1 })).toBe('accepted')
    expect(rows('R-1')).toEqual([{ id: 'C1', verdict: 'accept', comment: null, version: 1 }, { id: 'C2', verdict: 'accept', comment: 'why?', version: 1 }])
    expect(() => b.setVerdict(db, 'R-1', 'C2', 'reject', 'late')).toThrow('R-1 is already accepted')
  })

  it('a change you ask for reaches the session at once, the review stays open, and the new version lands on it', () => {
    propose()
    expect(b.setVerdict(db, 'R-1', 'C2', 'reject', 'use text')).toBe('s')
    const [told] = b.popMessages(db, 's').map((m) => m.text)
    expect(told).toContain('The user asks for a change in R-1 C2 (packs/billing/app/models/invoice.rb, in "PR 1"): use text')
    expect(told).toContain('signoff propose --review R-1')
    expect(() => b.submitReview(db, 'R-1', { version: 1 })).toThrow('R-1 waits for a change you asked for')
    expect(propose({ title: 'PR 1 v2', patch: PATCH.replace(':string', ':text') })).toEqual({ id: 'R-1', version: 2, changes: FILES, updated: ['C2'], removed: [] })
    expect(db.prepare('SELECT id, status, title, version FROM reviews').all()).toEqual([{ id: 'R-1', status: 'open', title: 'PR 1 v2', version: 2 }])
    expect(rows('R-1')).toEqual([{ id: 'C1', verdict: 'pending', comment: null, version: 1 }, { id: 'C2', verdict: 'pending', comment: null, version: 2 }])
    // The conversation stays with the file.
    expect(db.prepare("SELECT change_id, who, text FROM review_thread WHERE review_id = 'R-1'").all()).toEqual([{ change_id: 'C2', who: 'you', text: 'use text' }])
  })

  it('a version you have not seen is never signed', () => {
    propose()
    propose({ patch: PATCH.replace(':string', ':text') })
    expect(() => b.submitReview(db, 'R-1', { version: 1 })).toThrow('Claude updated R-1 just now (version 2). Nothing was signed')
    expect(db.prepare("SELECT status FROM reviews WHERE id = 'R-1'").get()).toEqual({ status: 'open' })
    expect(b.submitReview(db, 'R-1', { version: 2 })).toBe('accepted')
  })

  it('a request comes back to you when the new version leaves the file as it was, or Claude answers in words', () => {
    propose()
    b.setVerdict(db, 'R-1', 'C1', 'reject', 'use a generator')
    propose({ patch: PATCH.replace(':string', ':text') })
    expect(rows('R-1')[0]).toEqual({ id: 'C1', verdict: 'pending', comment: 'use a generator', version: 1 })
    b.setVerdict(db, 'R-1', 'C1', 'reject', 'please')
    expect(b.askedForChanges(db, 'R-1')).toBe(true)
    b.reviewReply(db, 'R-1', 'C1', 's', 'It has to stay: the table exists already')
    expect([b.askedForChanges(db, 'R-1'), rows('R-1')[0]]).toEqual([false, { id: 'C1', verdict: 'pending', comment: 'please', version: 1 }])
  })

  it('taking a request back frees the sign-off and tells the session', () => {
    propose()
    b.setVerdict(db, 'R-1', 'C1', 'reject', 'use a generator')
    b.popMessages(db, 's')
    expect(b.setVerdict(db, 'R-1', 'C1', 'pending')).toBe('s')
    expect(b.popMessages(db, 's').map((m) => m.text)).toEqual(['The user took back the change they asked for in R-1 C1 (db/migrate/x_add_vat.rb, in "PR 1"). Leave that file as it was proposed.'])
    expect(b.submitReview(db, 'R-1', { version: 1 })).toBe('accepted')
  })

  it('a new version can add and drop files: ids stay, a new file gets the next one, a dropped one is listed', () => {
    propose()
    b.setVerdict(db, 'R-1', 'C1', 'question', 'needed?')
    const next = propose({ patch: '# packs/billing/app/models/invoice.rb  (annotation)\n+#  customer_vat :string\n\n# app/new.rb  (new)\n+z\n' })
    expect(next).toEqual({ id: 'R-1', version: 2, changes: [FILES[1], { id: 'C3', file: 'app/new.rb' }], updated: ['C3'], removed: ['db/migrate/x_add_vat.rb'] })
    expect(db.prepare("SELECT removed FROM reviews WHERE id = 'R-1'").get()).toEqual({ removed: '["db/migrate/x_add_vat.rb"]' })
  })

  it('a change that shares no file is its own review, unless the open one is named; other tickets and sessions are left alone', () => {
    propose()
    const other = '# app/other.rb  (new)\n+x\n'
    expect(propose({ patch: other }).id).toBe('R-2')
    expect(propose({ patch: '# app/third.rb  (new)\n+x\n', updates: 'r-2' })).toMatchObject({ id: 'R-2', version: 2, removed: ['app/other.rb'] })
    expect(propose({ ticket: 'XYZ-9' }).id).toBe('R-3')
    b.touchSession(db, 'else', {})
    expect(propose({ session: 'else' }).id).toBe('R-4')
    expect(() => propose({ session: 'else', updates: 'R-1' })).toThrow('R-1 was posted by another session')
    expect(() => propose({ updates: 'R-3' })).toThrow('R-3 is on XYZ-9, not ABC-1')
    b.submitReview(db, 'R-1', { version: 1 })
    expect(() => propose({ updates: 'R-1' })).toThrow('R-1 is already accepted')
    expect(propose().id).toBe('R-5') // a signed review is never reopened by a proposal
  })

  it('dismiss closes an open review and tells its session', () => {
    b.addReview(db, { ticket: 'ABC-1', session: 's', title: 'PR 1', patch: PATCH, sensitive: [], checks: [], impact: null })
    expect(b.dismissReview(db, 'R-1')).toBe('s')
    expect(db.prepare("SELECT status, note FROM reviews WHERE id = 'R-1'").get()).toEqual({ status: 'dismissed', note: 'Dismissed on the board' })
    expect(b.popMessages(db, 's').map((m) => m.text)).toEqual(['The user dismissed R-1 ("PR 1"). Do not apply it; stop waiting for it.'])
    expect(() => b.dismissReview(db, 'R-1')).toThrow('R-1 is already dismissed')
  })

  it('the session that posted a review can withdraw it; others cannot', () => {
    b.addReview(db, { ticket: 'ABC-1', session: 's', title: 'PR 1', patch: PATCH, sensitive: [], checks: [], impact: null })
    expect(() => b.withdrawReview(db, 'R-1', 's', ' ')).toThrow('say why it is withdrawn')
    expect(() => b.withdrawReview(db, 'R-1', 'other', 'stale')).toThrow('R-1 was posted by another session; the user can Dismiss it on the board')
    b.withdrawReview(db, 'R-1', 's', 'replaced by R-9')
    expect(db.prepare("SELECT status, note FROM reviews WHERE id = 'R-1'").get()).toEqual({ status: 'dismissed', note: 'Withdrawn by its session: replaced by R-9' })
    expect(() => b.withdrawReview(db, 'R-1', 's', 'again')).toThrow('R-1 is already dismissed')
  })

  it('a question on a file and the sign-off reach the session', () => {
    b.addReview(db, { ticket: 'ABC-1', session: 's', title: 'PR 1', patch: PATCH, sensitive: [], checks: [], impact: null })
    expect(b.setVerdict(db, 'R-1', 'C2', 'question', 'why a new column?')).toBe('s')
    expect(b.popMessages(db, 's').map((m) => m.text)).toEqual([
      'The user asks about R-1 C2 (packs/billing/app/models/invoice.rb, in "PR 1"): why a new column?\nAnswer in the file\'s thread as short points, one per line ("- ..."), written to a file: signoff review-reply --id R-1 --change C2 --text-file <file>. Do not apply the file until the review is submitted.'
    ])
    expect(b.submitReview(db, 'R-1', { version: 1 })).toBe('accepted')
    expect(b.popMessages(db, 's').map((m) => m.text)).toEqual([
      'The user signed off R-1 ("PR 1"): all files accepted. See it with: signoff review --id R-1\nApply exactly that version.'
    ])
  })
})

describe('decision levels', () => {
  
  it('inform and auto are settled at once by Claude and need a decision plus evidence', () => {
    expect(() => b.postDecision(db, { ticket: 'K-1', number: 'D1', session: 's1', question: 'Which error?', level: 'inform', evidence: ['a.rb:3'] })).toThrow('--level inform needs --recommend: what you decided')
    expect(() => b.postDecision(db, { ticket: 'K-1', number: 'D1', session: 's1', question: 'Which error?', level: 'inform', recommend: 'x' })).toThrow('--level inform needs --evidence: the code or doc that already settles it')
    expect(() => b.postDecision(db, { ticket: 'K-1', number: 'D1', session: 's1', question: 'Push?', level: 'auto', recommend: 'x', evidence: ['e'], action: 'consent' })).toThrow('--level auto cannot be an action; actions always wait for the user')
    b.postDecision(db, { ticket: 'K-1', number: 'D1', session: 's1', question: 'Which error?', level: 'inform', recommend: 'Return the existing InvalidEmail error', evidence: ['app/errors.rb:12'] })
    expect(db.prepare('SELECT level, status, answer, answered_by FROM decisions').get()).toEqual({ level: 'inform', status: 'answered', answer: 'Return the existing InvalidEmail error', answered_by: 'claude (inform)' })
  })

  it('an objection reopens it as an ask and tells the session why', () => {
    b.touchSession(db, 's1', {})
    b.postDecision(db, { ticket: 'K-1', number: 'D1', session: 's1', question: 'Which error?', level: 'inform', recommend: 'Reuse InvalidEmail', evidence: ['app/errors.rb:12'] })
    expect(() => b.object(db, 'K-1/D1', ' ')).toThrow('say what you disagree with')
    b.object(db, 'K-1/D1', 'Customers need a field-level error')
    expect(db.prepare('SELECT level, status, answer FROM decisions').get()).toEqual({ level: 'ask', status: 'open', answer: null })
    expect(b.popMessages(db, 's1').map((m) => m.text)).toEqual([
      'The user objects to K-1/D1 ("Which error?"), which you settled as inform: Customers need a field-level error\nIt is an open ask decision now. Rework or re-propose, then wait for their answer.'
    ])
    expect(() => b.object(db, 'K-1/D1', 'again')).toThrow('K-1/D1 was asked, not decided by Claude; answer it instead')
  })
})

describe('typed messages', () => {
  it('are logged as delivered, so the Stop hook never hands them over again', () => {
    b.touchSession(db, 's1', {})
    expect(() => b.logTyped(db, 'nope', 'hi')).toThrow('no session nope')
    const m = b.logTyped(db, 's1', ' look at D2 ')
    expect([m.text, m.by]).toEqual(['look at D2', 'typed'])
    expect(b.pendingMessages(db, 's1')).toEqual([])
    expect(b.popMessages(db, 's1')).toEqual([])
    expect(db.prepare('SELECT delivered_at IS NOT NULL AS d FROM messages').get()).toEqual({ d: 1 })
  })
})

describe('timestamps', () => {
  it('use the local time and UTC offset of the machine, in the prototype format', () => {
    const s = b.now(new Date('2026-10-06T10:07:56Z'))
    expect(s).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}$/)
    expect(new Date(s).toISOString()).toBe('2026-10-06T10:07:56.000Z') // same instant, whatever the zone
  })
})

describe('rename and remove sessions', () => {
  it('renames with a trimmed name, and refuses empty or long names', () => {
    b.touchSession(db, 's1', { title: 'New chat' })
    b.renameSession(db, 's1', '  ABC-9015 invoice filter  ')
    expect(db.prepare('SELECT title FROM sessions').get()).toEqual({ title: 'ABC-9015 invoice filter' })
    expect(() => b.renameSession(db, 's1', '  ')).toThrow('the name is empty')
    expect(() => b.renameSession(db, 's1', 'x'.repeat(81))).toThrow('the name is 80 characters at most')
    expect(() => b.renameSession(db, 'nope', 'x')).toThrow('no session nope')
  })

  it('removing hides a session but keeps its decisions; restoring brings it back', () => {
    b.touchSession(db, 's1', {})
    b.postDecision(db, { ticket: 'ABC-1', number: 'D1', session: 's1', question: 'Q?' })
    b.setRemoved(db, 's1', true)
    expect(db.prepare('SELECT archived FROM sessions').get()).toEqual({ archived: 1 })
    expect(db.prepare('SELECT id FROM decisions').all()).toEqual([{ id: 'ABC-1/D1' }])
    b.setRemoved(db, 's1', false)
    expect(db.prepare('SELECT archived FROM sessions').get()).toEqual({ archived: 0 })
  })

  it('a question asked under a decision is kept in its thread and sent to the session that posted it', async () => {
    const { askAbout, pendingMessages, postDecision, touchSession } = await import('../board')
    const { openStore } = await import('../../main/store')
    const { mkdtempSync } = await import('fs')
    const { tmpdir } = await import('os')
    const { join } = await import('path')
    const db = openStore(join(mkdtempSync(join(tmpdir(), 'ask-')), 'b.db'))
    touchSession(db, 's1', {})
    postDecision(db, { ticket: 'ABC-1', number: 'D3', session: 's1', question: 'Which limit?' })
    askAbout(db, 'ABC-1/D3', 'Draft a Slack message for this')
    expect(db.prepare("SELECT who, text FROM decision_thread WHERE decision_id = 'ABC-1/D3'").all()).toEqual([{ who: 'you', text: 'Draft a Slack message for this' }])
    expect(pendingMessages(db, 's1').map((m) => m.text)).toEqual(['The user asks about ABC-1/D3 ("Which limit?"): Draft a Slack message for this\nAnswer under the decision as short points, one per line ("- ..."), written to a file: signoff reply --ticket ABC-1 --id D3 --text-file <file> (do not change the decision itself).'])
  })
})

describe('session parents', () => {
  it('nests a session under another, refuses loops, and moves it back to the top', () => {
    for (const id of ['lead-0001', 'step-0002', 'deep-0003']) b.touchSession(db, id, {})
    b.setParent(db, 'step-0002', 'lead-0001')
    b.setParent(db, 'deep-0003', 'step-0002')
    const parent = (id: string): unknown => (db.prepare('SELECT parent_id FROM sessions WHERE id = ?').get(id) as { parent_id: string | null }).parent_id
    expect([parent('step-0002'), parent('deep-0003')]).toEqual(['lead-0001', 'step-0002'])
    expect(() => b.setParent(db, 'lead-0001', 'deep-0003')).toThrow('deep-000 is already under this session')
    expect(() => b.setParent(db, 'lead-0001', 'lead-0001')).toThrow('a session cannot be its own parent')
    expect(() => b.setParent(db, 'lead-0001', 'nobody')).toThrow('no session nobody')
    b.setParent(db, 'step-0002', null)
    expect(parent('step-0002')).toBeNull()
  })

  it('finds a session by the first characters of its id', () => {
    for (const id of ['abcdef-1111', 'abcdef-2222', 'zzzzzz-9999']) b.touchSession(db, id, {})
    expect(b.sessionByPrefix(db, 'zzzzzz')).toBe('zzzzzz-9999')
    expect(() => b.sessionByPrefix(db, 'abcdef')).toThrow('abcdef matches 2 sessions; give more of the id')
    expect(() => b.sessionByPrefix(db, 'abc')).toThrow('give at least the first 6 characters of the session id')
    expect(() => b.sessionByPrefix(db, 'qqqqqq')).toThrow('no session starts with qqqqqq')
  })
})

describe('delete a removed session', () => {
  it('deletes the session and what it made; others lose the link; a session not removed is refused', () => {
    for (const id of ['gone', 'kid', 'keep']) b.touchSession(db, id, {})
    b.setParent(db, 'kid', 'gone')
    b.postDecision(db, { ticket: 'KA-1', number: 'D1', session: 'gone', question: 'Q?', options: ['A', 'B'] })
    b.postDecision(db, { ticket: 'KA-1', number: 'D2', session: 'keep', question: 'Other?', options: ['A', 'B'] })
    b.addReview(db, { ticket: 'KA-1', session: 'gone', title: 'r', patch: '# a.rb  (new)\n+x\n', sensitive: [], checks: [], impact: null })
    b.queueMessage(db, 'gone', 'hi', 'board')
    db.prepare("INSERT INTO chat_events (session_id, seq, event, created_at) VALUES ('gone', 1, '{}', 't')").run()
    expect(() => b.deleteSession(db, 'gone')).toThrow('only a removed session can be deleted: remove it first')
    b.setRemoved(db, 'gone', true)
    b.deleteSession(db, 'gone')
    const n = (sql: string): number => (db.prepare(sql).get() as { n: number }).n
    expect([
      n("SELECT COUNT(*) AS n FROM sessions WHERE id = 'gone'"),
      n("SELECT COUNT(*) AS n FROM decisions WHERE session_id = 'gone'"),
      n("SELECT COUNT(*) AS n FROM reviews WHERE session_id = 'gone'"),
      n("SELECT COUNT(*) AS n FROM messages WHERE session_id = 'gone'"),
      n("SELECT COUNT(*) AS n FROM chat_events WHERE session_id = 'gone'"),
      n("SELECT COUNT(*) AS n FROM memory WHERE session = 'gone'")
    ]).toEqual([0, 0, 0, 0, 0, 0])
    expect(db.prepare("SELECT parent_id FROM sessions WHERE id = 'kid'").get()).toEqual({ parent_id: null })
    expect(status('KA-1/D2')).toBe('open')
  })
})
