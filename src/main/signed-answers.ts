// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { applyGateSetup } from '../shared/gate-setup'
import { jobsWaitingForGate } from '../shared/jobs'
import { applyRuling } from '../shared/review-findings'
import { sourceProblem } from './gate-candidates'
import type { Signer } from './signer'
import type { Store } from './store'

// What the app itself does with an answer of yours, at the moment it signs it. One place, so the card in the window
// (ipc-board.ts board:answer) and signoff answer from your terminal (index.ts confirmAnswer) do the same.
// - A review disagreement: the ruling is applied to its findings (shared/review-findings.ts).
// - A gate card: approved, the repo's gate becomes the card's commands (shared/gate-setup.ts).
// - Any other card: nothing.
// Call it in the transaction that saves and signs the answer: a refusal here undoes the answer too.
// Returns the sessions to wake.
export function applySignedAnswer(db: Store, signer: Signer, decision: string): string[] {
  const signed = (d: string): boolean => signer.signed(db, 'decision', d)
  return [...new Set([
    ...applyRuling(db, decision, signed),
    ...applyGateSetup(db, decision, { signed, sourceProblem, waitingJobs: (repo) => jobsWaitingForGate(db, repo, { signed }) })
  ])]
}
