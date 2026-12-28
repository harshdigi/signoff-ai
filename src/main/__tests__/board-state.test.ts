// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { mkdtempSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { describe, expect, it } from 'vitest'
import { decisionThread, readBoard } from '../board-state'
import { openStore } from '../store'
import { addReview, addToThread, postDecision, setVerdict, submitReview, touchSession } from '../../shared/board'
import { getApproval, requestApproval } from '../../shared/approvals'
import { recordActivity } from '../../shared/activity'

describe('board state', () => {
  it("each session carries its live status from the hooks, or null before any hook reported", () => {
    const db = openStore(join(mkdtempSync(join(tmpdir(), 'bs-')), 'b.db'))
    touchSession(db, 's1', {})
    touchSession(db, 's2', {})
    recordActivity(db, 's1', { status: 'working', detail: 'Bash: npm test' }, Date.parse('2026-12-08T10:00:00Z'))
    expect(Object.fromEntries(readBoard(db).sessions.map((s) => [s.id, s.activity]))).toEqual({
      s1: { status: 'working', detail: 'Bash: npm test', since: '2026-12-08T10:00:00.000Z' }, s2: null
    })
  })

  it('sends a decision thread\'s count only; the messages come with board:thread (SIGNOFF-38-PERF/D1)', () => {
    const db = openStore(join(mkdtempSync(join(tmpdir(), 'bs-')), 'b.db'))
    touchSession(db, 's1', {})
    const id = postDecision(db, { ticket: 'KA-1', number: 'D1', session: 's1', question: 'Which?' })
    addToThread(db, id, 'you', 'why?')
    addToThread(db, id, 'claude', 'because')
    const d = readBoard(db).decisions.find((x) => x.id === id)!
    expect([d.thread_count, 'thread' in d]).toEqual([2, false])
    expect(decisionThread(db, id).map((t) => `${t.who}: ${t.text}`)).toEqual(['you: why?', 'claude: because'])
  })

  it('sends diffs only for open reviews; closed ones carry their size, so the board stays small', () => {
    const db = openStore(join(mkdtempSync(join(tmpdir(), 'bs-')), 'b.db'))
    touchSession(db, 's1', {})
    const patch = 'diff --git a/x.rb b/x.rb\n--- a/x.rb\n+++ b/x.rb\n@@ -1 +1 @@\n-a\n+b\n'
    const open = addReview(db, { ticket: 'KA-1', session: 's1', title: 'open one', patch, sensitive: [], checks: [], impact: null })
    const done = addReview(db, { ticket: 'KA-2', session: 's1', title: 'done one', patch, sensitive: [], checks: [], impact: null })
    setVerdict(db, done.id, 'C1', 'accept')
    submitReview(db, done.id)
    const reviews = readBoard(db).reviews
    const change = (id: string): { diff: string | null; lines: number } => reviews.find((r) => r.id === id)!.changes[0]
    expect(change(open.id).diff).toContain('+b')
    expect(change(done.id)).toMatchObject({ diff: null, lines: change(open.id).lines })
  })

  it('a permission prompt past the hook timeout drops out: it goes to the terminal', () => {
    const db = openStore(join(mkdtempSync(join(tmpdir(), 'bs-')), 'b.db'))
    touchSession(db, 's1', {})
    const old = requestApproval(db, 's1', 'Bash', { command: 'ls' }, undefined, () => true)
    db.prepare('UPDATE approvals SET created_at = ? WHERE id = ?').run(new Date(Date.now() - 601_000).toISOString(), old.id)
    const fresh = requestApproval(db, 's1', 'Bash', { command: 'pwd' }, undefined, () => true)
    expect(readBoard(db).approvals.map((a) => a.id)).toEqual([fresh.id])
    expect(getApproval(db, old.id).status).toBe('terminal')
  })
})
