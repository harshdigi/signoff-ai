// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import type { Store } from '../main/store'
import { getAutonomy, ITEMS, kindsOf, PHASES, type Autonomy, type Signed } from './autonomy'

// "Stop asking me for this" (SIGNOFF-72). When you have approved the same kind of go-ahead OFFER_AFTER times in a row in
// one project, the app offers to stop asking for that kind there. Nothing changes until you accept.
// - Only kinds on the autonomy checklist. Deploys, merges, deletes, messages, money and secrets are not on it, so they
//   can never be offered.
// - Counted: your own answers in the app (signed by it), newest first, up to the first one you did not approve.
// - on false: you chose to keep being asked, so it is not offered again. Both are listed in Settings, and can be removed.
export type Standing = { project: string; item: string; on: boolean; since: string }
export type StandingOffer = { project: string; item: string; label: string; count: number }
export const OFFER_AFTER = 10

export const allowedHere = (standing: Standing[], project: string | null, item: string): boolean =>
  !!project && ITEMS.includes(item) && standing.some((s) => s.on && s.project === project && s.item === item)
export const labelOf = (item: string): string => PHASES.flatMap((p) => p.items).find((i) => i.id === item)?.label ?? item

export function badStanding(list: Standing[]): string | null {
  const bad = list.find((s) => !ITEMS.includes(s.item) || !s.project || typeof s.on !== 'boolean')
  return bad ? `cannot be always allowed: ${bad.item}` : null
}

type Answered = { autonomy_item: string; answer: string | null; id: string; cwd: string | null }
const APPROVED = 'Approve'

// The offer to make after this answer; null: none. projectOf: a session folder's repository, the same for all its worktrees.
export async function standingOffer(db: Store, decision: string, o: { standing: Standing[]; fallback: Autonomy; signed: Signed; projectOf: (cwd: string) => Promise<string | null> }): Promise<StandingOffer | null> {
  const d = db.prepare("SELECT d.autonomy_item, d.answer, d.session_id, s.cwd FROM decisions d JOIN sessions s ON s.id = d.session_id WHERE d.id = ? AND d.action = 'consent'").get(decision) as
    { autonomy_item: string | null; answer: string | null; session_id: string; cwd: string | null } | undefined
  if (!d?.cwd || d.answer !== APPROVED || !o.signed(decision)) return null
  const project = await o.projectOf(d.cwd)
  if (!project) return null
  const handed = getAutonomy(db, d.session_id, o.fallback).items
  for (const item of kindsOf(d.autonomy_item)) {
    if (!ITEMS.includes(item) || handed.includes(item) || o.standing.some((s) => s.project === project && s.item === item)) continue
    const answered = db.prepare(`SELECT d.id, d.autonomy_item, d.answer, s.cwd FROM decisions d JOIN sessions s ON s.id = d.session_id
      WHERE d.action = 'consent' AND d.answered_by = 'board' AND d.autonomy_item LIKE ? AND d.status IN ('answered', 'applied') ORDER BY d.answered_at DESC, d.rowid DESC LIMIT 200`).all(`%${item}%`) as Answered[]
    let count = 0
    for (const a of answered) {
      if (!kindsOf(a.autonomy_item).includes(item) || !a.cwd || (await o.projectOf(a.cwd)) !== project) continue
      if (a.answer !== APPROVED || !o.signed(a.id)) break
      if (++count === OFFER_AFTER) return { project, item, label: labelOf(item), count }
    }
  }
  return null
}
