// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import type { FailuresView } from './failures'
import type { AccessNotice, AccessState } from './access'
import type { Usage } from './feedback'

// What the window is told about access (SIGNOFF-68), and the words it shows. No token ever goes to the window.
export type AccessViewState = AccessState | 'sign-in' | 'connect'
export type AccessView =
  | { on: false } // a copy built without the account service: no sign-in, nothing sent
  | {
    on: true; state: AccessViewState; email: string | null; message: string; price: string; notice: AccessNotice | null; releaseNotes: string
    canPay: boolean; canContribute: boolean; requested: boolean // requested: you asked for an invite in this run
    counts: DayCounts[]             // the daily totals the next check sends; empty: turned off
    usage: Usage                    // how much you have used the app: when to ask for feedback; never sent
    failures: FailuresView          // what broke: waiting to be sent, and sent (shared/failures.ts)
    checkedAt: number | null; problem: string | null
    signingIn: boolean; signInProblem: string | null // signingIn: waiting for you in the browser
  }
export type AccessOn = Extract<AccessView, { on: true }>
export type AccessPage = 'pay' | 'contribute' | 'update' | 'sign-in'

// A day's totals, as sent. day: "2027-01-31", local.
export type DayCounts = { day: string; sessions: number; cards: number; reviews: number }
export const SENT = 'Your email address, the app version, when the app last checked in, and three totals a day: sessions started, cards answered, reviews signed off. When something breaks: the error, where in the app it happened, your system and how often.'
export const COUNTS_OFF = 'You can turn the daily totals and the failure reports off in Settings.'
export const NEVER_SENT = 'Never your code, prompts, files, repo names or tickets.'
// The same promise under every stop.
export const STILL_YOURS = 'Running sessions finish. You can still read everything, answer open cards and copy your work.'

export type AccessCard = { title: string; text: string; act: { does: 'sign-in' | 'check' | 'request' | 'open-pay' | 'open-update'; label: string } | null }
const orElse = (theirs: string, ours: string): string => theirs || ours

// The card for a state that stops you; null when nothing does.
export function accessCard(v: AccessOn): AccessCard | null {
  switch (v.state) {
    case 'ok': return null
    case 'sign-in': return { title: 'Sign in to Signoff AI', text: 'It is free. You sign in once, in your browser.', act: { does: 'sign-in', label: 'Sign in' } }
    case 'connect': return { title: 'Connect once to go on', text: `The app has not reached its account service for a while.${v.problem ? ` ${v.problem}.` : ''}`, act: { does: 'check', label: 'Try again' } }
    case 'blocked': return { title: 'This account cannot use Signoff AI', text: orElse(v.message, 'Contact the maker of the app if you think this is a mistake.'), act: null }
    case 'locked': return { title: 'Signoff AI is paused', text: orElse(v.message, 'It will be back. Check again later.'), act: { does: 'check', label: 'Check again' } }
    case 'not-invited': return { title: 'Signoff AI is invite-only right now', text: v.requested ? 'Your request was sent. This opens by itself once you are let in.' : orElse(v.message, 'Ask for access and you will be let in soon.'), act: v.requested ? { does: 'check', label: 'Check again' } : { does: 'request', label: 'Request access' } }
    case 'payment-required': return { title: 'Subscribe to go on', text: [orElse(v.message, 'Signoff AI now needs a subscription.'), v.price].filter(Boolean).join(' '), act: v.canPay ? { does: 'open-pay', label: 'Subscribe' } : null }
    case 'update-required': return { title: 'Update to go on', text: orElse(v.releaseNotes, 'This version is no longer supported.'), act: { does: 'open-update', label: 'Get the update' } }
  }
}

const day = (iso: string): string => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
export type AccessLine = { text: string; label: string; opens: 'pay' | 'update'; later: string | null } // later: its key when it may be hidden for a while
export function noticeLine(v: AccessOn): AccessLine | null {
  const n = v.notice
  if (!n) return null
  if (n.kind === 'payment-soon') return { text: `From ${day(n.from)} Signoff AI needs a subscription.${v.price ? ` ${v.price}` : ''}`, label: 'Subscribe', opens: 'pay', later: null }
  if (n.kind === 'update-soon') return { text: `Update to version ${n.version} by ${day(n.from)}. This version stops then.`, label: 'Get the update', opens: 'update', later: null }
  return { text: `Version ${n.version} is available.${v.releaseNotes ? ` ${v.releaseNotes}` : ''}`, label: 'Get the update', opens: 'update', later: n.version }
}
export const LATER_MS = 3 * 24 * 3600_000
export const hiddenForNow = (kept: string | null, key: string, now: number): boolean => {
  const [version, at] = (kept ?? '').split('|')
  return version === key && now - Number(at) < LATER_MS
}
// Said when something refuses to start or send.
export const refusal = (state: Exclude<AccessViewState, 'ok'>): string => ({
  'sign-in': 'Sign in to Signoff AI first.', connect: 'Connect to the internet once, so the app can check your access.', blocked: 'This account cannot use Signoff AI.',
  locked: 'Signoff AI is paused right now.', 'not-invited': 'Signoff AI is invite-only right now.', 'payment-required': 'Signoff AI needs a subscription.', 'update-required': 'Update Signoff AI to go on.'
})[state]
