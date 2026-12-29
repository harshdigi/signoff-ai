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

// ---- asking for it ------------------------------------------------------------------------------------------------
// One quiet line, never a dialog, once someone has really used the app: enough cards answered and reviews signed off,
// on enough different days. Then not before 60 days after "Not now", or half a year after they sent something.
export type Usage = { answers: number; days: number }
export const ENOUGH_USE: Usage = { answers: 20, days: 3 }
const DAY = 24 * 3600_000
export const ASK_AGAIN = { notNow: 60 * DAY, sent: 182 * DAY } as const
export const quietUntil = (why: keyof typeof ASK_AGAIN, now: number): string => String(now + ASK_AGAIN[why])
// kept: quietUntil as saved; null: never asked.
export const askNow = (use: Usage, kept: string | null, now: number): boolean =>
  use.answers >= ENOUGH_USE.answers && use.days >= ENOUGH_USE.days && !(Number(kept) > now)
