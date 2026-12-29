// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import type { BoardState, Session } from '../board/types'

// The result of a session's ticket as the window sees it (SIGNOFF-62). Types mirror ResultView in
// src/main/delivery-facts.ts and Delivery in src/shared/delivery.ts (the renderer can't import main-process code).
// The main process works the report out; nothing here decides a status. Plain module (tests use it): the hook that
// asks main is in use-result.ts.
export type CriterionState = 'met' | 'not met' | 'not verified'
export type DeliveredCriterion = { idx: number; text: string; state: CriterionState; cases: { idx: number; status: string; checker: string | null }[] }
export type Delivery = { markdown: string; verdict: { line: string; criteria: number; met: number; notVerified: number; notMet: number }; criteria: DeliveredCriterion[]; notVerified: string[] }
export type ResultView = {
  plan: string | null
  delivery: Delivery | null
  posted: { decision: string; version: number; status: string } | null
  card: { id: string; state: 'waiting' | 'accepted' | 'sent back' | 'not counted'; at: string | null; current: boolean } | null
}

export const STATE_WORD: Record<CriterionState, string> = { met: 'Met', 'not met': 'Not met', 'not verified': 'Not verified' }
// The one command that posts a requirement, as the empty state shows it.
export const requireCommand = (plan: string): string => `signoff require --ticket ${plan} --id D<n> --goal "..." --criterion "..."`

// What on the board the report is worked out from. When any of it changes, the view asks main again.
export const reportInputs = (b: BoardState, s: Session): string => JSON.stringify([
  b.decisions.filter((d) => d.ticket === s.ticket).map((d) => [d.id, d.status, d.answer]),
  b.tests.filter((t) => t.plan === (s.ticket ?? s.id)).map((t) => [t.idx, t.title, t.status, t.verified_by, t.evidence, t.criterion, t.criterion_version]),
  b.reviews.filter((r) => r.ticket === s.ticket).map((r) => [r.id, r.status])
])

// The test plan's cases under the criteria they prove, then the ones tied to none. null: no requirement is signed,
// so the plan shows as one list, as before.
export type CaseGroup<T> = { criterion: DeliveredCriterion | null; cases: T[] }
export function byCriterion<T extends { idx: number }>(cases: T[], delivery: Delivery | null): CaseGroup<T>[] | null {
  if (!delivery) return null
  const tied = new Set(delivery.criteria.flatMap((c) => c.cases.map((x) => x.idx)))
  const groups: CaseGroup<T>[] = delivery.criteria.map((criterion) => ({ criterion, cases: cases.filter((c) => criterion.cases.some((x) => x.idx === c.idx)) }))
  const untied = cases.filter((c) => !tied.has(c.idx))
  return untied.length ? [...groups, { criterion: null, cases: untied }] : groups
}
