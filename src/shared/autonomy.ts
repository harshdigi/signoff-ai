// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { ESCALATION_ITEM } from './review-findings'
import { BoardError, now } from './board'
import type { Store } from '../main/store'

// Autonomy (SIGNOFF-24/D1): per session, a checklist of what Claude may decide on your behalf, grouped by phase.
// Modes are presets that tick the boxes; changing one box makes the mode "custom". Everything Claude decides alone is
// still recorded on the board. The locked items always ask (D2, strict floor) and can never be ticked.
export type Item = { id: string; label: string }
export type Phase = { id: string; label: string; items: Item[] }
export const PHASES: Phase[] = [
  { id: 'plan', label: 'Planning', items: [
    { id: 'plan.approach', label: 'Implementation approach' },
    { id: 'plan.naming', label: 'Naming and structure' },
    { id: 'plan.tests', label: 'Test plan cases' },
    { id: 'plan.split', label: 'How to split the work into steps' }
  ] },
  { id: 'impl', label: 'Implementing', items: [
    { id: 'impl.reviews', label: 'Accept its own code reviews' },
    { id: 'impl.details', label: 'Small design details inside the plan' },
    { id: 'impl.fixes', label: 'Fix failing tests and lint' },
    { id: 'impl.patterns', label: 'Pick between ways the project already does something' },
    { id: 'impl.surprise', label: 'Keep going when something unexpected turns up (and note it)' }
  ] },
  { id: 'ship', label: 'Shipping', items: [
    { id: 'ship.commit', label: 'Commit' },
    { id: 'ship.branch', label: 'Create a branch' },
    { id: 'ship.push', label: 'Push the feature branch' },
    { id: 'ship.pr', label: 'Open the pull request' },
    { id: 'ship.comments', label: 'Answer PR review comments' },
    { id: 'ship.build', label: 'Build a copy of the app on this computer (installing it still asks)' }
  ] },
  { id: 'after', label: 'After merge', items: [
    { id: 'after.monitor', label: 'Watch the change after it is merged' },
    { id: 'after.firefight', label: 'Prepare a fix branch if something breaks (pushing it still asks)' }
  ] }
]
// Always ask, whatever the mode (D2): shown greyed and locked.
export const LOCKED: Item[] = [
  { id: 'lock.deploy', label: 'Production deploys and rollbacks' },
  { id: 'lock.prodData', label: 'Anything touching production data' },
  { id: 'lock.merge', label: 'Merging pull requests' },
  { id: 'lock.main', label: 'Pushes to main, and force-pushes' },
  { id: 'lock.delete', label: 'Deleting data or branches' },
  { id: 'lock.messages', label: 'Messages to people (except a review request you ticked)' },
  { id: 'lock.money', label: 'Spending money' },
  { id: 'lock.secrets', label: 'Secrets' }
]
export const ITEMS = PHASES.flatMap((p) => p.items.map((i) => i.id))
// A card can be of several kinds at once, such as commit and push: "ship.commit,ship.push" (SIGNOFF-72).
export const kindsOf = (item: string | null | undefined): string[] => (item ?? '').split(',').map((k) => k.trim()).filter(Boolean)
// Says on an action that no kind fits it. It is stored without one, and always asks.
export const NO_KIND = 'none'

// plan: nothing is settled by Claude until you approve its plan (Plan first, then run; step 4). It is its own switch,
// so it stays on when you change a box.
export const MODES = {
  ask: { label: 'Ask as you go', items: [] as string[], plan: false },
  planFirst: { label: 'Plan first, then run', items: [...PHASES[1].items.map((i) => i.id), 'ship.commit', 'ship.branch'], plan: true },
  // Factory (SIGNOFF-62): inside the requirement you signed, Claude names, tests, splits, builds, commits and branches
  // alone. No plan switch: the requirement card is the gate, and only you answer it and the result card.
  // The approach, pushing, the pull request and everything after stay yours, like every locked item.
  factory: { label: 'Factory: sign the requirement, key decisions and result', items: ['plan.naming', 'plan.tests', 'plan.split', ...PHASES[1].items.map((i) => i.id), 'ship.commit', 'ship.branch'], plan: false },
  // What a new install starts with (SIGNOFF-76): nothing leaves this computer before you say so.
  fullAskPush: { label: 'Full auto, asks before a push', items: ITEMS.filter((i) => i !== 'ship.push' && i !== 'ship.pr'), plan: false },
  full: { label: 'Full auto', items: ITEMS, plan: false }
} as const
export type Mode = keyof typeof MODES | 'custom'
export type Autonomy = { mode: Mode; items: string[]; plan: boolean; discuss?: boolean }
export const ASK: Autonomy = { mode: 'ask', items: [], plan: false }
export const PLAN_ITEM = 'plan' // marks the plan's approval card; never settled by Claude
// The requirement card and the result card (SIGNOFF-62, shared/requirement.ts): yours alone to answer, like the plan.
export const REQUIREMENT_ITEM = 'requirement'
export const RESULT_ITEM = 'result'
// The card that proposes a repo's gate commands (SIGNOFF-62, shared/gate-setup.ts): yours alone, in every mode.
// No autonomy item, so nothing hands it to Claude and signoff post --item refuses it.
export const GATE_SETUP_ITEM = 'gate.setup'
// Cards whose text (draft) your signature covers too (shared/proof.ts signedFields).
export const SIGNED_TEXT_ITEMS: readonly string[] = [REQUIREMENT_ITEM, RESULT_ITEM, GATE_SETUP_ITEM]

// The preset these boxes (and the plan switch) match, else custom.
export function modeOf(items: string[], plan = false): Mode {
  const s = [...new Set(items)].sort().join(',')
  for (const [k, v] of Object.entries(MODES)) if (v.plan === plan && [...v.items].sort().join(',') === s) return k as Mode
  return 'custom'
}

// Checks a choice and settles its mode: known items only, never a locked one. A mode alone means its preset.
export function normalize(a: { mode?: string; items?: string[]; plan?: boolean }): Autonomy {
  if (a.items === undefined) {
    if (!a.mode || !(a.mode in MODES)) throw new BoardError(`unknown autonomy mode ${a.mode}`)
    const m = MODES[a.mode as keyof typeof MODES]
    return { mode: a.mode as Mode, items: [...m.items], plan: m.plan }
  }
  const locked = a.items.filter((i) => i.startsWith('lock.'))
  if (locked.length) throw new BoardError(`always asks, cannot be handed to Claude: ${locked.join(', ')}`)
  const unknown = a.items.filter((i) => !ITEMS.includes(i))
  if (unknown.length) throw new BoardError(`unknown autonomy item: ${unknown.join(', ')}`)
  const items = ITEMS.filter((i) => a.items!.includes(i))
  const plan = a.plan ?? false
  return { mode: modeOf(items, plan), items, plan }
}

// A session's autonomy: its own choice, else the default from Settings (passed in), else ask everything.
export function getAutonomy(db: Store, session: string, fallback: Autonomy = ASK): Autonomy {
  const r = db.prepare('SELECT autonomy FROM sessions WHERE id = ?').get(session) as { autonomy: string | null } | undefined
  if (!r) throw new BoardError(`no session ${session}`)
  if (!r.autonomy) return fallback
  const a = JSON.parse(r.autonomy) as Autonomy
  // A preset means what it says today, also for a session that chose it before a kind was added.
  const items = a.mode !== 'custom' && a.mode in MODES ? [...MODES[a.mode].items] : a.items
  return { ...a, items, plan: a.plan ?? false }
}

export function setAutonomy(db: Store, session: string, a: { mode?: string; items?: string[]; plan?: boolean }): Autonomy {
  // The Discuss switch is kept as it is when the checklist changes.
  const kept = (db.prepare('SELECT autonomy FROM sessions WHERE id = ?').get(session) as { autonomy: string | null } | undefined)?.autonomy
  const discuss = kept ? (JSON.parse(kept) as Autonomy).discuss : undefined
  const n = { ...normalize(a), ...(discuss === undefined ? {} : { discuss }) }
  const r = db.prepare('UPDATE sessions SET autonomy = ? WHERE id = ?').run(JSON.stringify(n), session)
  if (r.changes !== 1) throw new BoardError(`no session ${session}`)
  return n
}

export const allows = (a: Autonomy, item: string): boolean => !item.startsWith('lock.') && a.items.includes(item)

// Whether this session hands an item to Claude, and the name the board records it under.
// signed: whether a decision carries your own answer (the app signed it, main/signer.ts). Plan first counts only such a plan.
export type Signed = (decision: string) => boolean
// always: kinds you told the app to stop asking for in this project (shared/standing.ts).
// A card of several kinds is settled only when every one of them is handed over.
export function delegate(db: Store, session: string, item: string | undefined, fallback: Autonomy, signed: Signed, always: (item: string) => boolean = () => false): { by: string } | { reason: string } | null {
  const kinds = kindsOf(item)
  if (!kinds.length) return null
  const unknown = kinds.find((k) => !ITEMS.includes(k) && !LOCKED.some((l) => l.id === k))
  if (unknown) throw new BoardError(`unknown autonomy item: ${unknown}`)
  const locked = kinds.find((k) => k.startsWith('lock.'))
  if (locked) return { reason: `${locked} always asks` }
  const a = getAutonomy(db, session, fallback)
  const kept = kinds.find((k) => !allows(a, k) && !always(k))
  if (kept) return { reason: `${kept} is not handed to Claude in this session` }
  // Autonomy applies only while the session's Claude Code mode is Auto (in Manual it would stop at every permission).
  const cc = (db.prepare('SELECT mode FROM sessions WHERE id = ?').get(session) as { mode: string | null } | undefined)?.mode
  if (cc !== 'auto') return { reason: `Claude Code is in ${cc ?? 'an unknown'} mode, not Auto: autonomy is paused` }
  if (a.plan && !planApproved(db, session, signed)) return { reason: 'Plan first: the plan is not approved yet; post it with signoff plan and wait for the answer' }
  if (kinds.some((k) => !allows(a, k))) return { by: 'claude (you said to stop asking for this here)' }
  return { by: `claude (${a.mode === 'custom' ? 'Custom' : MODES[a.mode].label})` }
}

// Plan first: the user approved this session's latest plan card.
// An approval nobody signed (a row written by another program, or by the session) does not count.
export function latestPlan(db: Store, session: string): { id: string; status: string; answer: string | null } | undefined {
  return db.prepare("SELECT id, status, answer FROM decisions WHERE session_id = ? AND autonomy_item = ? ORDER BY created_at DESC, rowid DESC LIMIT 1").get(session, PLAN_ITEM) as { id: string; status: string; answer: string | null } | undefined
}
export function planApproved(db: Store, session: string, signed: Signed): boolean {
  const r = latestPlan(db, session)
  return !!r && ['answered', 'applied'].includes(r.status) && /^approve/i.test(r.answer ?? '') && signed(r.id)
}

// The one switch for a decision the user settled in the chat instead of on its card (SIGNOFF-60).
// - true: the session cannot close it. It notes what was decided on the card (signoff reply) and the user confirms.
// - false: the session closes it itself with signoff settle, as before SIGNOFF-60.
// Either way a plan, an approval, a terminal action and anything on the always-ask list stay the user's.
export const CHAT_SETTLED_NEEDS_CARD = true

// Why a session may not answer one of its decisions itself; null when it may.
// - how: 'answer' (signoff answer) or 'settle' (signoff settle, "the chat decided it").
// - ordinary: a plain question, not a plan, an action or an always-ask item. Only these can be noted and carried on
//   with; the others wait for the user.
export type SelfAnswerRule = { how: 'answer' | 'settle'; chatSettledNeedsCard: boolean; fallback: Autonomy; signed: Signed }
export type SelfAnswerRefusal = { why: string; ordinary: boolean }
export function whyNotSelfAnswer(db: Store, session: string, decision: string, rule: SelfAnswerRule): SelfAnswerRefusal | null {
  const d = db.prepare('SELECT autonomy_item, action FROM decisions WHERE id = ?').get(decision) as { autonomy_item: string | null; action: string | null } | undefined
  if (!d) throw new BoardError(`no decision ${decision}`)
  const item = d.autonomy_item
  if (item === PLAN_ITEM) return { why: 'only the user approves a plan', ordinary: false }
  if (item === REQUIREMENT_ITEM) return { why: 'only the user approves a requirement', ordinary: false }
  if (item === RESULT_ITEM) return { why: 'only the user accepts a result', ordinary: false }
  if (item === ESCALATION_ITEM) return { why: 'only the user rules on a review disagreement', ordinary: false }
  if (item === GATE_SETUP_ITEM) return { why: 'only the user approves a repo\'s gate', ordinary: false }
  if (d.action === 'terminal') return { why: 'only the user runs a terminal action', ordinary: false }
  if (d.action === 'consent') return { why: 'only the user approves or declines an action', ordinary: false }
  if (item?.startsWith('lock.')) return { why: `${item} always asks`, ordinary: false }
  // Handed to Claude by this session's autonomy, in Auto mode: the session's own to settle.
  const handed = item && ITEMS.includes(item) ? delegate(db, session, item, rule.fallback, rule.signed) : null
  if (handed && 'by' in handed) return null
  if (rule.how === 'settle' && !rule.chatSettledNeedsCard) return null
  if (!item) return { why: 'it was posted without an autonomy item (--item), so it is the user\'s to answer', ordinary: true }
  return { why: handed && 'reason' in handed ? handed.reason : `${item} is not something a session can settle`, ordinary: true }
}

// A review Claude may accept itself (impl.reviews): every file accepted, recorded with who accepted it.
export function acceptByClaude(db: Store, review: string, by: string): void {
  db.transaction(() => {
    db.prepare("UPDATE review_changes SET verdict = 'accept' WHERE review_id = ? AND verdict = 'pending'").run(review)
    const t = now()
    const r = db.prepare("UPDATE reviews SET status = 'accepted', note = ?, submitted_at = ?, updated_at = ? WHERE id = ? AND status = 'open'").run(`Accepted by ${by}`, t, t, review)
    if (r.changes !== 1) throw new BoardError(`${review} is not open`)
  })()
}

// The lines a session reads: its mode, what it may settle itself, and that everything else asks.
// Discuss or Decide (SIGNOFF-35): in Discuss the session talks it through in chat and posts nothing. Per session, kept
// with its autonomy; a session that never switched uses the default from Settings (Decide unless changed there).
export const DISCUSS_BRIEF = 'Mode: Discuss. Talk it through in the chat: options, trade-offs, your recommendation, questions back. Do not post decisions, reviews, plans, splits or actions, and do not change files; reading code and searching is fine. The user switches to Decide when it is time to act; then post what is still open, citing what was agreed in the chat.'
export const DECIDE_BRIEF = 'Mode: Decide. Work as usual: decisions, reviews and actions go on the board.'

export function getDiscuss(db: Store, session: string, fallback: boolean): boolean {
  const r = db.prepare('SELECT autonomy FROM sessions WHERE id = ?').get(session) as { autonomy: string | null } | undefined
  if (!r) throw new BoardError(`no session ${session}`)
  const d = r.autonomy ? (JSON.parse(r.autonomy) as Autonomy).discuss : undefined
  return d ?? fallback
}

export function setDiscuss(db: Store, session: string, on: boolean, fallback: Autonomy): void {
  const a = getAutonomy(db, session, fallback)
  db.prepare('UPDATE sessions SET autonomy = ? WHERE id = ?').run(JSON.stringify({ ...a, discuss: on }), session)
}

export function autonomyBrief(a: Autonomy): string {
  const mode = a.mode === 'custom' ? 'Custom' : MODES[a.mode].label
  if (!a.items.length) return `Autonomy: ${mode}. Nothing is handed to you: every decision and action waits for the user.`
  const plan = a.plan ? ' Plan first: agree the shape with the user in the chat, post only what is still open (at most 3 decisions at a time), then post the plan with signoff plan; until they approve it, nothing is settled by you.' : ''
  return `Autonomy: ${mode}. You may settle these yourself (name them with --item): ${a.items.join(', ')}. Everything else waits for the user. This applies only while your Claude Code mode is Auto.${plan}`
}
