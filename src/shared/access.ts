// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2

// Who may use the released app, and what it tells them (SIGNOFF-68). Pure: the main process fetches, this decides.
// - policy: one record the owner edits in Firebase. person: the owner's record about one user, by email.
// - A copy built without Firebase settings has neither, and none of this applies to it.

export const ACCESS_MODES = ['open', 'allowlist', 'paid', 'locked'] as const
export type AccessMode = (typeof ACCESS_MODES)[number]
export type Policy = {
  mode: AccessMode
  message: string                 // shown with any lock
  payFrom: string | null          // when 'paid' begins; before it: a notice only. null: at once
  price: string                   // as text: "₹499 a month"
  payUrl: string | null
  freeIfJoinedBefore: string | null
  latestVersion: string | null    // the newest release; null: nothing to announce
  releaseNotes: string
  minVersion: string | null       // the oldest version allowed; null: any
  minVersionFrom: string | null   // when that begins; before it: a notice. null: at once
  contributeUrl: string | null
}
// free: always allowed, whatever the mode; only a block or a too old version stops them.
export type Person = { free: boolean; blocked: boolean; paidUntil: string | null; joinedAt: string | null }
export const UNKNOWN_PERSON: Person = { free: false, blocked: false, paidUntil: null, joinedAt: null }

// ok: go ahead. Every other state stops new sessions and new messages, and nothing else.
export type AccessState = 'ok' | 'blocked' | 'update-required' | 'locked' | 'payment-required' | 'not-invited'
export type AccessNotice = { kind: 'payment-soon'; from: string } | { kind: 'update-soon'; version: string; from: string } | { kind: 'update-available'; version: string }
export type Access = { state: AccessState; notice: AccessNotice | null }

const time = (iso: string): number => Date.parse(iso)
const begun = (from: string | null, now: number): boolean => from === null || time(from) <= now

// "1.0.10" is newer than "1.0.9". Compared number by number; a missing part counts as 0.
export function isOlder(a: string, b: string): boolean {
  const [x, y] = [a, b].map((v) => v.split('.').map(Number))
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) < (y[i] ?? 0)
  return false
}

const isFree = (p: Policy, who: Person): boolean =>
  who.free || (!!p.freeIfJoinedBefore && !!who.joinedAt && time(who.joinedAt) < time(p.freeIfJoinedBefore))
const hasPaid = (who: Person, now: number): boolean => !!who.paidUntil && time(who.paidUntil) > now

// The one place that decides. In order: a block, a version that is too old, then the mode.
export function accessFor(p: Policy, who: Person, version: string, now: number): Access {
  const stop = (state: AccessState): Access => ({ state, notice: null })
  if (who.blocked) return stop('blocked')
  const tooOld = !!p.minVersion && isOlder(version, p.minVersion)
  if (tooOld && begun(p.minVersionFrom, now)) return stop('update-required')
  const exempt = isFree(p, who)
  if (p.mode === 'locked' && !exempt) return stop('locked')
  if (p.mode === 'allowlist' && !exempt) return stop('not-invited')
  const owes = p.mode === 'paid' && !exempt && !hasPaid(who, now)
  if (owes && begun(p.payFrom, now)) return stop('payment-required')
  // One notice at a time: what will stop you first, then what is merely new.
  const soon: AccessNotice[] = [
    ...(tooOld ? [{ kind: 'update-soon' as const, version: p.latestVersion ?? p.minVersion!, from: p.minVersionFrom! }] : []),
    ...(owes ? [{ kind: 'payment-soon' as const, from: p.payFrom! }] : [])
  ].sort((a, b) => time(a.from) - time(b.from))
  if (soon.length) return { state: 'ok', notice: soon[0] }
  return { state: 'ok', notice: p.latestVersion && isOlder(version, p.latestVersion) ? { kind: 'update-available', version: p.latestVersion } : null }
}

// ---- reading the owner's records ----------------------------------------------------------------------------------
// They are typed by hand in a console, so every field is checked. A policy with a mistake is refused as a whole and
// the app keeps its last good answer: a typing slip must never lock people out, nor let a half-read rule apply.
export class PolicyError extends Error {}
type Raw = Record<string, unknown>
const text = (r: Raw, k: string): string => {
  const v = r[k] ?? ''
  if (typeof v !== 'string') throw new PolicyError(`${k} is not text`)
  return v.trim()
}
const date = (r: Raw, k: string): string | null => {
  const v = text(r, k)
  if (v && Number.isNaN(time(v))) throw new PolicyError(`${k} is not a date: ${v}`)
  return v || null
}
const version = (r: Raw, k: string): string | null => {
  const v = text(r, k)
  if (v && !/^\d+(\.\d+){0,3}$/.test(v)) throw new PolicyError(`${k} is not a version: ${v}`)
  return v || null
}
// Opened in the browser, so https only.
const link = (r: Raw, k: string): string | null => {
  const v = text(r, k)
  if (v && !(URL.canParse(v) && new URL(v).protocol === 'https:')) throw new PolicyError(`${k} is not an https address`)
  return v || null
}
// "true" and "false" typed as text count too: text is what the console offers first.
const flag = (r: Raw, k: string): boolean => {
  const raw = r[k] ?? false
  const typed = typeof raw === 'string' ? raw.trim().toLowerCase() : null
  const v = typed === 'true' ? true : typed === 'false' || typed === '' ? false : raw
  if (typeof v !== 'boolean') throw new PolicyError(`${k} is not true or false`)
  return v
}
export function readPolicy(r: Raw): Policy {
  const mode = text(r, 'mode')
  if (!(ACCESS_MODES as readonly string[]).includes(mode)) throw new PolicyError(`mode is not one of ${ACCESS_MODES.join(', ')}: "${mode}"`)
  return {
    mode: mode as AccessMode, message: text(r, 'message'), payFrom: date(r, 'payFrom'), price: text(r, 'price'), payUrl: link(r, 'payUrl'),
    freeIfJoinedBefore: date(r, 'freeIfJoinedBefore'), latestVersion: version(r, 'latestVersion'), releaseNotes: text(r, 'releaseNotes'),
    minVersion: version(r, 'minVersion'), minVersionFrom: date(r, 'minVersionFrom'), contributeUrl: link(r, 'contributeUrl')
  }
}
// Both places where the owner may write about someone (people/<email> and their account record) count together:
// blocked in either is blocked, free in either is free, and the later paid date holds.
export const together = (a: Person, b: Person): Person => ({
  free: a.free || b.free, blocked: a.blocked || b.blocked,
  paidUntil: a.paidUntil && b.paidUntil ? (time(a.paidUntil) > time(b.paidUntil) ? a.paidUntil : b.paidUntil) : a.paidUntil ?? b.paidUntil,
  joinedAt: a.joinedAt ?? b.joinedAt
})
// r: null when the owner has no record of this person.
export const readPerson = (r: Raw | null, joinedAt: string | null): Person =>
  r ? { free: flag(r, 'free'), blocked: flag(r, 'blocked'), paidUntil: date(r, 'paidUntil'), joinedAt } : { ...UNKNOWN_PERSON, joinedAt }
