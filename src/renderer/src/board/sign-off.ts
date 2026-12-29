// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { split2 } from './option'

// Signing a card off, kept out of Cards.tsx so tests can check it (SIGNOFF-61).
// - confirm: the setting confirmBeforeSignOff (main/settings.ts). Off, the default: a click on an option answers.
//   On: a click selects the option and Approve answers.

// ---- options ----------------------------------------------------------------------------------------------------
export const optionNames = (options: string[]): string[] => options.map((o) => split2(o)[0])
// A, B, C … ; past Z: the number.
export const optionLetter = (i: number): string => (i < 26 ? String.fromCharCode(65 + i) : String(i + 1))

// Whether an option is the one the recommendation names (the label may be cut short on either side).
export const isRecommended = (name: string, recommend: string | null): boolean => {
  const label = recommend ? split2(recommend)[0] : ''
  return !!label && (name === label || label.startsWith(name) || name.startsWith(label))
}
// The recommended option's name; null: none recommended, or the recommendation names no option.
export const recommendedOption = (options: string[], recommend: string | null): string | null =>
  optionNames(options).find((n) => isRecommended(n, recommend)) ?? null

export type OptionAct = { answer: string } | { select: string }
// A click on an option.
export const optionClick = (confirm: boolean, name: string): OptionAct => (confirm ? { select: name } : { answer: name })
// The option picked when a card opens. On: the recommended one, as on paper with the tab already placed. Off: none.
export const firstPick = (confirm: boolean, recommended: string | null): string | null => (confirm ? recommended : null)
// What Approve answers; null: no Approve yet.
// - On: the selected option.
// - Off: the recommended option (a click on any option still answers at once).
export const approveTarget = (confirm: boolean, selected: string | null, recommended: string | null): string | null =>
  confirm ? selected : recommended

// A key pressed on option `at`. null: not ours, the key goes on as before.
// - ↑ ↓ move between options (the ends wrap). ← → are left alone: the walkthrough uses them.
// - Off: Enter, Space or ⌘Enter answers that option.
// - On: Enter or Space selects it; ⌘Enter answers the selected one (none selected yet: it selects).
export type KeyAct = { move: number } | OptionAct | null
export function optionKey(k: { key: string; meta: boolean }, at: number, names: string[], confirm: boolean, selected: string | null): KeyAct {
  const n = names.length
  if (!n || at < 0 || at >= n) return null
  if (k.key === 'ArrowDown') return { move: (at + 1) % n }
  if (k.key === 'ArrowUp') return { move: (at - 1 + n) % n }
  if (k.key !== 'Enter' && k.key !== ' ') return null
  if (!confirm) return { answer: names[at] }
  if (k.meta && k.key === 'Enter') return selected ? { answer: selected } : { select: names[at] }
  return { select: names[at] }
}

// ---- approval cards ---------------------------------------------------------------------------------------------
// The two answers of an approval card (action 'consent'), as its buttons say and send them.
// - A requirement (kind 'requirement'): Approve, or Change with what should change.
// - A result (kind 'result'): Accept, or Send back with what is missing.
// - A repo's gate (kind 'gate-setup'): Approve, or Change with what should change.
// - Any other approval: Approve or Decline, with no comment.
// - A review disagreement (kind 'findings', SIGNOFF-62) is no approval: it has three options. Only its label is used.
// label: the word the card carries so it is not taken for an ordinary approval; comment: what the box asks for.
export type ConsentWords = { yes: string; no: string; label: string | null; comment: string | null }
export const consentWords = (kind: string | null): ConsentWords =>
  kind === 'requirement' ? { yes: 'Approve', no: 'Change', label: 'Requirement', comment: 'What should change? Claude posts a new version for you to approve.' }
  : kind === 'result' ? { yes: 'Accept', no: 'Send back', label: 'Result', comment: 'What is missing or wrong? Claude continues from this.' }
  : kind === 'gate-setup' ? { yes: 'Approve', no: 'Change', label: 'Gate', comment: 'What should change? Claude proposes the gate again for you to approve.' }
  : kind === 'findings' ? { yes: 'Approve', no: 'Decline', label: 'Review findings', comment: null }
  : { yes: 'Approve', no: 'Decline', label: null, comment: null }
// An option that needs your words before it answers: "Neither" on a review disagreement opens the comment box, and
// what you write there is the answer (your own ruling).
export const asksComment = (kind: string | null, option: string): boolean => kind === 'findings' && /^neither$/i.test(option.trim())
// The answer a comment sends: the word first, so it is never read as the other answer ("Send back: accept after ...").
export const withComment = (word: string, text: string): string => `${word}: ${text.trim()}`

// ---- context lines ----------------------------------------------------------------------------------------------
// "[verified app/models/gift_card.rb:48] top_up! raises" and "[inferred] Support re-issues by hand" carry a tag.
// A bare "[verified]" names no check, so it is not a tag.
export type Tagged = { tag: 'verified' | 'inferred' | null; source: string | null; text: string }
const TAG = /^\s*\[(verified\s+([^\]]+)|inferred)\]\s*(.*)$/i
export function tagged(line: string): Tagged {
  const m = TAG.exec(line)
  if (!m) return { tag: null, source: null, text: line }
  return m[2] ? { tag: 'verified', source: m[2].trim(), text: m[3] } : { tag: 'inferred', source: null, text: m[3] }
}

// ---- evidence ---------------------------------------------------------------------------------------------------
// The folded "Code it refers to" row: the first place, and how many more. "gift_card.rb:48 · +1 place".
export function evidenceSummary(evidence: string[]): string {
  if (!evidence.length) return ''
  const first = split2(evidence[0])[0].split('/').pop() ?? ''
  const more = evidence.length - 1
  return more ? `${first} · +${more} place${more === 1 ? '' : 's'}` : first
}

// ---- stamps -----------------------------------------------------------------------------------------------------
// What a settled card is stamped with. Three looks; the word says the outcome again, so colour is never alone.
export type StampKind = 'signed' | 'declined' | 'claude'
export type Stamp = { kind: StampKind; word: string; who: string; at: string | null }
// Answers that turn a card down (Cards.tsx sends these exact words).
export const DECLINE_ANSWERS: readonly string[] = ['Decline', 'Not now']

type Settled = { status: string; level: string; answer: string | null; answered_at: string | null; answered_by: string | null; kind?: string | null }
// What a turned-down card is stamped: a requirement you want changed, a result you sent back, anything else declined.
const TURNED_DOWN: Record<string, string> = { requirement: 'Changes asked', result: 'Sent back', 'gate-setup': 'Changes asked' }
// Claude's own answer, never drawn as your signature (shared/proof.ts recordedByClaude): settled at posting (inform,
// auto, or an item this session's autonomy hands over: "claude (...)"), or noted from the chat by the session ("chat").
const byClaude = (d: Settled): boolean => d.level !== 'ask' || d.answered_by === 'chat' || /^claude \(/.test(d.answered_by ?? '')
// null: still open, or withdrawn (a withdrawn card says why in words; it was not signed).
export function decisionStamp(d: Settled): Stamp | null {
  if (d.status !== 'answered' && d.status !== 'applied') return null
  if (byClaude(d)) return { kind: 'claude', word: d.answered_by === 'chat' ? 'Settled in the chat' : 'Claude decided', who: 'Claude', at: d.answered_at }
  const no = consentWords(d.kind ?? null).no
  const declined = !!d.answer && (DECLINE_ANSWERS.includes(d.answer) || (!!TURNED_DOWN[d.kind ?? ''] && (d.answer === no || d.answer.startsWith(`${no}:`))))
  return { kind: declined ? 'declined' : 'signed', word: declined ? TURNED_DOWN[d.kind ?? ''] ?? 'Declined' : 'Signed off', who: 'You', at: d.answered_at }
}
// null: open, or replaced by a newer proposal.
// A review Claude accepted itself (impl.reviews, autonomy.ts acceptByClaude) says so in its note: Claude's stamp.
export function reviewStamp(r: { status: string; submitted_at: string | null; note: string | null }): Stamp | null {
  if (r.status === 'accepted' && /^Accepted by claude \(/.test(r.note ?? '')) return { kind: 'claude', word: 'Claude accepted', who: 'Claude', at: r.submitted_at }
  if (r.status === 'accepted') return { kind: 'signed', word: 'Signed off', who: 'You', at: r.submitted_at }
  if (r.status === 'changes_requested') return { kind: 'declined', word: 'Sent back', who: 'You', at: r.submitted_at }
  if (r.status === 'dismissed') return { kind: 'declined', word: 'Declined', who: 'You', at: r.submitted_at }
  return null
}

// When, short: "14:36" today, else the date "2026-12-24". Empty: no time recorded.
export function stampWhen(at: string | null, now = Date.now()): string {
  if (!at) return ''
  const d = new Date(at)
  if (isNaN(d.getTime())) return ''
  const p = (n: number): string => String(n).padStart(2, '0')
  const day = (x: Date): string => `${x.getFullYear()}-${p(x.getMonth() + 1)}-${p(x.getDate())}`
  return day(d) === day(new Date(now)) ? `${p(d.getHours())}:${p(d.getMinutes())}` : day(d)
}

// ---- a signed card stays a moment -------------------------------------------------------------------------------
// Waiting lists show open cards only, so a card would vanish the instant it is signed. It stays LINGER_MS, stamped.
export const LINGER_MS = 2400
// The ids that were open at the last look and are not now.
export const leftOpen = (before: readonly string[], open: readonly string[]): string[] => before.filter((id) => !open.includes(id))
