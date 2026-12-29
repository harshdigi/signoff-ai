// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { mkdtempSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { expect, it } from 'vitest'
import { touchSession } from '../../shared/board'
import { writeSignature, type Origin, type ProofKind } from '../../shared/proof'
import { dailyCounts, usageSoFar } from '../daily-counts'
import { openStore } from '../store'
import { TOUR_SESSION } from '../tour'

it('today and yesterday: sessions started, cards and reviews you answered yourself; not the walkthrough, not Claude', () => {
  const db = openStore(join(mkdtempSync(join(tmpdir(), 'counts-')), 'b.db'))
  const now = new Date(2027, 0, 2, 9).getTime()
  const session = (id: string, at: string): void => { touchSession(db, id, {}); db.prepare('UPDATE sessions SET started_at = ? WHERE id = ?').run(at, id) }
  session('a', '2027-01-02T00:00:05+05:30'); session('b', '2027-01-01T23:59:00+05:30'); session('c', '2026-12-31T10:00:00+05:30'); session(TOUR_SESSION, '2027-01-02T08:00:00+05:30')
  const signed = (kind: ProofKind, ref: string, origin: Origin): void => writeSignature(db, kind, ref, { mac: 'x', origin, signed_at: '2027-01-02T08:00:00+05:30' })
  signed('decision', 'd1', 'window'); signed('decision', 'd2', 'grandfathered'); signed('review', 'r1', 'window'); signed('approval', 'p1', 'window')
  expect(dailyCounts(db, now)).toEqual([{ day: '2027-01-01', sessions: 1, cards: 0, reviews: 0 }, { day: '2027-01-02', sessions: 1, cards: 1, reviews: 1 }])
  // Your own answers only: not Claude's, not from before signing, not permission prompts.
  expect(usageSoFar(db)).toEqual({ answers: 2, days: 1 })
})
