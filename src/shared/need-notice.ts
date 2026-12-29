// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { PLAIN } from './plain-words'

// Something that needs you, told once as a notice: in the app when it is focused, else a macOS notification.
// Pure: main (activity-notify.ts) builds notices, the renderer (NoticeStack) shows them.

// A decision waits on you while open, not sent to the product team and not set aside.
export const onYou = (d: { status: string; product_at: string | null; later_at: string | null }): boolean =>
  d.status === 'open' && !d.product_at && !d.later_at
// A review waits on you while open, except while its session still works on a change you asked for (SIGNOFF-67).
export const reviewOnYou = (r: { status: string; changes: { verdict: string }[] }): boolean =>
  r.status === 'open' && !r.changes.some((c) => c.verdict === 'reject')

// A session's name: its title, else its ticket, else the start of its id.
export const sessionLabel = (s: { id: string; title: string | null; ticket: string | null } | undefined): string =>
  s ? s.title || s.ticket || s.id.slice(0, 8) : 'unknown session'

// Where Open goes: a decision's card, or a session tab (files = Changes).
// restartSessions: not a place; the button asks to restart the running sessions (main/stale-sessions.ts).
export type NoticeTarget = { decision: string } | { session: string | null; tab: 'chat' | 'files' } | { restartSessions: true }
// key: the same thing has the same key, so it is told once.
// button: the button's word when it is not "Open". stays: shown until you close it or press its button.
export type Notice = { key: string; line: string; session: string; target: NoticeTarget; button?: string; stays?: boolean }

export const decisionLine = (d: { action: 'consent' | 'terminal' | null; question: string }): string =>
  `${d.action ? PLAIN.action[d.action] : PLAIN.decision}: ${d.question}`
export const reviewLine = (title: string): string => `${PLAIN.review}: ${title}`
export const approvalLine = (tool: string): string => `Allow or deny: ${tool}`

// Session statuses: the first three need you; done is only told while you are elsewhere.
export const NEED_STATUSES = ['waiting', 'crashed', 'stuck'] as const
export type NoticeStatus = (typeof NEED_STATUSES)[number] | 'done'
export const statusLine = (status: NoticeStatus, detail: string | null): string =>
  status === 'waiting' ? `Waiting on you${detail ? `: ${detail}` : ''}`
    : status === 'crashed' ? 'Claude Code ended unexpectedly'
      : status === 'stuck' ? 'Looks stuck' : 'Done'
