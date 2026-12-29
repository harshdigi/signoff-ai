// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2

// What people tell the maker (SIGNOFF-68): a suggestion, a problem, or a review with stars. Sent only when they press
// Send, with exactly what they typed; saved where only the maker can read it.
export const FEEDBACK_KINDS = [
  { id: 'suggestion', label: 'Suggest an improvement', ask: 'What would make Signoff AI better for you?' },
  { id: 'problem', label: 'Report a problem', ask: 'What went wrong, and what did you expect?' },
  { id: 'review', label: 'Review the app', ask: 'What do you like, and what gets in your way? (optional)' }
] as const
export type FeedbackKind = (typeof FEEDBACK_KINDS)[number]['id']
// stars: 1 to 5 for a review, else 0. quote: the maker may show this review publicly.
export type Feedback = { kind: FeedbackKind; text: string; stars: number; quote: boolean }
export const FEEDBACK_MAX = 2000
export const FEEDBACK_A_DAY = 10
export const FEEDBACK_SENT = 'Your words, your email address and the app version. Leave out code and passwords.'

// Why it cannot be sent as it is; null: it can.
export function feedbackProblem(f: Feedback): string | null {
  if (!FEEDBACK_KINDS.some((k) => k.id === f.kind)) return 'Pick what this is about.'
  if (f.kind === 'review' ? !(Number.isInteger(f.stars) && f.stars >= 1 && f.stars <= 5) : f.stars !== 0) return 'Pick 1 to 5 stars.'
  if (f.kind !== 'review' && !f.text.trim()) return 'Write a few words first.'
  if (f.text.trim().length > FEEDBACK_MAX) return `Keep it under ${FEEDBACK_MAX} characters.`
  return null
}

// ---- asking for a review ------------------------------------------------------------------------------------------
// One quiet line, never a dialog: first after a week of use, 60 days after "Not now", half a year after a review.
const DAY = 24 * 3600_000
export const ASK_AFTER = { firstUse: 7 * DAY, notNow: 60 * DAY, reviewed: 182 * DAY } as const
export const askAt = (what: keyof typeof ASK_AFTER, now: number): string => String(now + ASK_AFTER[what])
// kept: when to ask, as saved; null or damaged: the clock starts now, so nobody is asked at once.
export const askNow = (kept: string | null, now: number): boolean => !!kept && Number(kept) > 0 && now >= Number(kept)
