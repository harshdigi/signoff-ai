// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2

// The lead's Review loop list as the window sees it (SIGNOFF-62, step 2). Types mirror ReviewLoopRow in
// src/main/gate-runner.ts, GateFact in src/shared/gate.ts and FindingsFact in src/shared/review-findings.ts (the
// renderer can't import main-process code). The main process works the facts out; this only words them.
export type GateFact =
  | { state: 'not set'; head: string }
  | { state: 'green'; sha: string; commands: string[] }
  | { state: 'red'; sha: string; failed: string[] }
  | { state: 'stale'; sha: string; head: string }
  | { state: 'not run'; head: string }
export type FindingsFact = { open: number; fixed: number; disputed: number; closed: number; withdrawn: number; round: number; escalation: string | null }
export type ReviewLoopRow = { session: string; title: string; role: string; state: string; gate: GateFact | null; gateProblem: string | null; findings: FindingsFact }
export const MAX_ROUNDS = 2 // as in shared/review-findings.ts
export const LOOP_POLL_MS = 20_000 // how often the list asks main again while it shows

const short = (sha: string): string => sha.slice(0, 10)
// The gate in one word and the rest of the line. look: the colour class the word carries (the word always says it too).
export type GateWords = { word: string; look: 'met' | 'not-met' | 'not-verified' | null; rest: string }
export function gateWords(r: Pick<ReviewLoopRow, 'gate' | 'gateProblem'>): GateWords {
  const g = r.gate
  if (r.gateProblem) return { word: 'Not read', look: 'not-verified', rest: r.gateProblem }
  if (!g) return { word: 'No gate', look: null, rest: 'this role reads only' }
  if (g.state === 'green') return { word: 'Green', look: 'met', rest: `on commit ${short(g.sha)} (${g.commands.join(', ')})` }
  if (g.state === 'red') return { word: 'Red', look: 'not-met', rest: `on commit ${short(g.sha)}: ${g.failed.join(', ')}` }
  if (g.state === 'stale') return { word: 'Stale', look: 'not-verified', rest: `ran on ${short(g.sha)}, the piece is on ${short(g.head)} now` }
  if (g.state === 'not run') return { word: 'Not run', look: 'not-verified', rest: `on commit ${short(g.head)}` }
  return { word: 'Not set', look: 'not-verified', rest: 'no gate command for this repo: nothing runs' }
}

// "1 open · 2 fixed · 1 disputed · 3 closed · 1 withdrawn", states with none left out; "none" when there are none.
export function findingsWords(f: FindingsFact): string {
  const parts = (['open', 'fixed', 'disputed', 'closed', 'withdrawn'] as const).filter((s) => f[s] > 0).map((s) => `${f[s]} ${s}`)
  return parts.length ? parts.join(' · ') : 'none'
}
export const roundWords = (f: FindingsFact): string => (f.round === 0 ? 'no round yet' : f.round > MAX_ROUNDS ? `past round ${MAX_ROUNDS}` : `round ${f.round} of ${MAX_ROUNDS}`)

// When the list asks main again: a piece changed (its state, a note), or a review disagreement card moved.
export const loopInputs = (pieces: { id: string; state: string; updated_at: string }[], cards: { id: string; status: string; kind: string | null }[]): string =>
  JSON.stringify([pieces.map((p) => [p.id, p.state, p.updated_at]), cards.filter((d) => d.kind === 'findings').map((d) => [d.id, d.status])])
