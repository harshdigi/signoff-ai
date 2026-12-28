// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import type { Notice } from '../../../shared/need-notice'

// The notice stack's rules, pure (NoticeStack.tsx draws it):
// - at most MAX_NOTICES shown; a new one drops the oldest;
// - the same key never twice, even after it was closed (the last MAX_TOLD_KEYS keys are remembered);
// - each hides NOTICE_SHOW_MS after it came; hovering the stack pauses every clock.
export const NOTICE_SHOW_MS = 8000
export const MAX_NOTICES = 3
export const MAX_TOLD_KEYS = 200

// hideAt: when it hides; null while paused, with left ms still to go.
export type ShownNotice = { notice: Notice; hideAt: number | null; left: number }
export type NoticeStack = { shown: ShownNotice[]; told: ReadonlySet<string>; paused: boolean }

export const EMPTY_STACK: NoticeStack = { shown: [], told: new Set(), paused: false }

// What a notice is about, for its icon and colour (the words are the notice's own line):
// - stuck: a session that crashed or looks stuck;
// - done: a session that finished;
// - needs-you: everything else, which waits on you (a question, a change, a permission, a waiting session).
// Read from the key main builds (activity-notify.ts): "stuck:<session>:<time>", "decision:<id>", …
export type NoticeKind = 'needs-you' | 'stuck' | 'done'
export function noticeKind(key: string): NoticeKind {
  const head = key.slice(0, key.indexOf(':'))
  return head === 'stuck' || head === 'crashed' ? 'stuck' : head === 'done' ? 'done' : 'needs-you'
}

export function pushNotice(s: NoticeStack, notice: Notice, now: number): NoticeStack {
  if (s.told.has(notice.key)) return s
  // stays: no clock at all (hideAt stays null through hover and after it).
  const entry: ShownNotice = { notice, hideAt: s.paused || notice.stays ? null : now + NOTICE_SHOW_MS, left: NOTICE_SHOW_MS }
  return { ...s, shown: [...s.shown, entry].slice(-MAX_NOTICES), told: new Set([...s.told, notice.key].slice(-MAX_TOLD_KEYS)) }
}

// The last one closed: the stack is gone, so is the hover; the next one's clock runs.
export function dropNotice(s: NoticeStack, key: string): NoticeStack {
  const shown = s.shown.filter((e) => e.notice.key !== key)
  return { ...s, shown, paused: shown.length ? s.paused : false }
}

export function pauseNotices(s: NoticeStack, now: number): NoticeStack {
  if (s.paused) return s
  return { ...s, paused: true, shown: s.shown.map((e) => ({ ...e, hideAt: null, left: e.hideAt === null ? e.left : Math.max(0, e.hideAt - now) })) }
}

export function resumeNotices(s: NoticeStack, now: number): NoticeStack {
  if (!s.paused) return s
  return { ...s, paused: false, shown: s.shown.map((e) => ({ ...e, hideAt: e.notice.stays ? null : now + e.left })) }
}

export function dropExpired(s: NoticeStack, now: number): NoticeStack {
  const shown = s.shown.filter((e) => e.hideAt === null || e.hideAt > now)
  return shown.length === s.shown.length ? s : { ...s, shown }
}

// ms until the next one hides; null: nothing to hide (empty, or paused).
export function nextHideIn(s: NoticeStack, now: number): number | null {
  const times = s.shown.flatMap((e) => (e.hideAt === null ? [] : [e.hideAt]))
  return times.length ? Math.max(0, Math.min(...times) - now) : null
}
