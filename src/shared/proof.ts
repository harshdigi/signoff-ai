// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { createHash } from 'crypto'
import type { Store } from '../main/store'
import { GATE_SETUP_ITEM, ITEMS, kindsOf, PLAN_ITEM, REQUIREMENT_ITEM, RESULT_ITEM, SIGNED_TEXT_ITEMS } from './autonomy'
import { ESCALATION_ITEM } from './review-findings'

// Proof of who answered (SIGNOFF-61, finding H5). The store is a file any program of yours can write, so an answer
// counts only when one of these holds:
// - user: the app signed it when you answered in the app (main/signer.ts holds the key; nothing here does);
// - claude: Claude recorded it for something it may settle itself, and the row says so.
// Anything else reads as not answered.
export type ProofKind = 'decision' | 'approval' | 'review'
export const PROOF_KINDS: ProofKind[] = ['decision', 'approval', 'review']
export type Who = 'user' | 'claude'
// How a signature came to be (signatures.origin, covered by the signature).
// app: the app's own record of something it did itself (a gate run), not an answer of yours.
export type Origin = 'window' | 'dialog' | 'standing' | 'grandfathered' | 'app'

type DecisionRow = { id: string; status: string; action: string | null; command: string | null; autonomy_item: string | null; answer: string | null; answered_by: string | null; answered_at: string | null; draft: string | null }
type ReviewRow = { id: string; status: string; note: string | null; submitted_at: string | null; sensitive: string | null }

const decision = (db: Store, id: string): DecisionRow | undefined =>
  db.prepare('SELECT id, status, action, command, autonomy_item, answer, answered_by, answered_at, draft FROM decisions WHERE id = ?').get(id) as DecisionRow | undefined
const review = (db: Store, id: string): ReviewRow | undefined =>
  db.prepare('SELECT id, status, note, submitted_at, sensitive FROM reviews WHERE id = ?').get(id) as ReviewRow | undefined

// What a signature covers, in a fixed order; null when there is no such row.
// - decision: what was asked for (action, command, item) and the answer. Not the status: `signoff ack` moves it on.
//   A requirement, a result or a gate card (SIGNOFF-62): also the text you read on it (draft), as a hash. Other
//   cards keep the fields they were signed with, so no earlier signature changes.
// - approval: the call as Claude Code sent it, and the answer with the input that will run.
// - review: the outcome, the note, and each file's verdict, comment and diff.
// Changing any of these after signing makes the signature wrong.
export function signedFields(db: Store, kind: ProofKind, ref: string): (string | null)[] | null {
  if (kind === 'decision') {
    const d = decision(db, ref)
    if (!d) return null
    const fields = [d.id, d.action, d.command, d.autonomy_item, d.answer, d.answered_at]
    return SIGNED_TEXT_ITEMS.includes(d.autonomy_item ?? '') ? [...fields, createHash('sha256').update(d.draft ?? '').digest('hex')] : fields
  }
  if (kind === 'approval') {
    const a = db.prepare('SELECT id, session_id, tool_name, input, status, scope, result, answered_at FROM approvals WHERE id = ?').get(ref) as Record<string, string | null> | undefined
    return a ? [a.id, a.session_id, a.tool_name, a.input, a.status, a.scope, a.result, a.answered_at] : null
  }
  const r = review(db, ref)
  if (!r) return null
  const changes = db.prepare('SELECT change_id, file, verdict, comment, diff FROM review_changes WHERE review_id = ? ORDER BY change_id').all(ref) as { change_id: string; file: string; verdict: string; comment: string | null; diff: string }[]
  return [r.id, r.status, r.note, r.submitted_at, ...changes.flatMap((c) => [c.change_id, c.file, c.verdict, c.comment, createHash('sha256').update(c.diff).digest('hex')])]
}

// A decision only you can answer, whoever the row says answered it: a plan, a requirement, a result, a review
// disagreement put to you (shared/review-findings.ts), a repo's gate (shared/gate-setup.ts), a terminal action, an
// always-ask item, and an action that no autonomy item hands to Claude.
const YOURS_ALONE: readonly string[] = [PLAN_ITEM, REQUIREMENT_ITEM, RESULT_ITEM, ESCALATION_ITEM, GATE_SETUP_ITEM]
const onlyTheUser = (d: DecisionRow): boolean =>
  YOURS_ALONE.includes(d.autonomy_item ?? '') || d.action === 'terminal' || kindsOf(d.autonomy_item).some((k) => k.startsWith('lock.'))
  || (d.action === 'consent' && !(kindsOf(d.autonomy_item).length && kindsOf(d.autonomy_item).every((k) => ITEMS.includes(k))))

// A decision that "decided in the chat" (signoff settle) can never answer: the ones above, and every action.
export function onlyTheUserAnswers(db: Store, id: string): boolean {
  const d = decision(db, id)
  return !!d && (onlyTheUser(d) || d.action !== null)
}

// Recorded as Claude's own, for something Claude may settle (shown as "claude (...)" or "chat" on the card):
// - a decision settled at posting (inform, auto, or an item its autonomy hands over) or settled in the chat;
// - a review Claude accepted under impl.reviews, never a sensitive one.
// An approval (a permission prompt) is never Claude's.
export function recordedByClaude(db: Store, kind: ProofKind, ref: string): boolean {
  if (kind === 'decision') {
    const d = decision(db, ref)
    if (!d || !['answered', 'applied'].includes(d.status) || onlyTheUser(d)) return false
    if (d.answered_by === 'chat') return d.action === null
    return /^claude \(/.test(d.answered_by ?? '')
  }
  if (kind === 'review') {
    const r = review(db, ref)
    return !!r && r.status === 'accepted' && /^Accepted by claude \(/.test(r.note ?? '') && !(JSON.parse(r.sensitive || '[]') as unknown[]).length
  }
  return false
}

// Whether the row claims an answer at all. Open, withdrawn, dismissed, replaced and "answer in the terminal" allow
// nothing, so they need no proof.
export function claimsAnswer(db: Store, kind: ProofKind, ref: string): boolean {
  if (kind === 'decision') return ['answered', 'applied'].includes(decision(db, ref)?.status ?? '')
  if (kind === 'review') return ['accepted', 'changes_requested'].includes(review(db, ref)?.status ?? '')
  const a = db.prepare('SELECT status FROM approvals WHERE id = ?').get(ref) as { status: string } | undefined
  return ['allowed', 'denied'].includes(a?.status ?? '')
}

// A record the app keeps outside the store's own rows and signs as a whole (main/signer.ts seal):
// - addon: what you allowed an add-on in the app's dialog (main/addon-approvals.ts); ref is the add-on's id.
// - language-server: a program you allowed for the app's own language help (main/language-servers.ts); ref is the server's id.
// - gate: a gate command the app ran for a team member's commit (main/gate-runner.ts); ref is the gate_runs row's id.
export type SealKind = 'addon' | 'language-server' | 'gate'

export type Signature = { mac: string; origin: Origin; signed_at: string }
export const readSignature = (db: Store, kind: ProofKind | SealKind, ref: string): Signature | undefined =>
  db.prepare('SELECT mac, origin, signed_at FROM signatures WHERE kind = ? AND ref = ?').get(kind, ref) as Signature | undefined
export function writeSignature(db: Store, kind: ProofKind | SealKind, ref: string, s: Signature): void {
  db.prepare('INSERT INTO signatures (kind, ref, mac, origin, signed_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(kind, ref) DO UPDATE SET mac = excluded.mac, origin = excluded.origin, signed_at = excluded.signed_at')
    .run(kind, ref, s.mac, s.origin, s.signed_at)
}
