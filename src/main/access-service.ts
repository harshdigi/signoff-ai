// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { readPerson, readPolicy, together } from '../shared/access'
import type { DayCounts } from '../shared/access-view'
import { FAILURES_A_DAY } from '../shared/failures'
import { FEEDBACK_A_DAY, feedbackProblem, type Feedback } from '../shared/feedback'
import { SignInEnded, type CheckIn, type SignedIn } from './access-keeper'
import type { SendReport } from './failures'

// The only code that talks to Firebase (SIGNOFF-68). It runs in the main process: the window has no network. You sign
// in on the owner's page in your browser (browser-sign-in.ts). The Firebase web key is no secret: it names the project, and
// what a user may read or write is decided by the database rules (firebase/firestore.rules).
export type ServiceConfig = { firebaseKey: string; firebaseProject: string }
type Fetch = typeof fetch
const TIMEOUT_MS = 15_000

async function call(f: Fetch, url: string, init: RequestInit, what: string): Promise<{ status: number; body: Record<string, unknown>; date: number }> {
  let res: Response
  try {
    res = await f(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) })
  } catch (e) {
    throw new Error(`${what}: no connection (${(e as Error).message})`)
  }
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>
  return { status: res.status, body, date: Date.parse(res.headers.get('date') ?? '') }
}
const form = (fields: Record<string, string>): RequestInit => ({ method: 'POST', headers: { accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(fields).toString() })
const json = (body: unknown, token?: string): RequestInit => ({ method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) })
const reason = (b: Record<string, unknown>): string => String((b.error as { message?: string } | undefined)?.message ?? b.error ?? 'no reason given')

// The two addresses Firebase Hosting gives a project's page; the first is the one the app opens.
export const signInOrigins = (c: ServiceConfig): string[] => [`https://${c.firebaseProject}.web.app`, `https://${c.firebaseProject}.firebaseapp.com`]

// Who the token the page sent back belongs to, as Firebase says it.
export async function whoSignedIn(c: ServiceConfig, refreshToken: string, f: Fetch = fetch): Promise<SignedIn> {
  const t = await freshToken(c, refreshToken, f)
  // Read from the token Firebase just gave us over https, so its signature needs no check here.
  const claims = JSON.parse(Buffer.from(t.token.split('.')[1] ?? '', 'base64url').toString() || '{}') as { user_id?: string; email?: string; email_verified?: boolean }
  if (!claims.user_id || !claims.email) throw new Error('Sign-in: this account has no email address. Use another way to sign in.')
  if (claims.email_verified !== true) throw new Error('Sign-in: confirm your email address first, then sign in again.')
  return { uid: claims.user_id, email: claims.email.toLowerCase(), refreshToken: t.refreshToken }
}

// ---- checking in --------------------------------------------------------------------------------------------------
const ENDED = ['TOKEN_EXPIRED', 'USER_DISABLED', 'USER_NOT_FOUND', 'INVALID_REFRESH_TOKEN']

async function freshToken(c: ServiceConfig, refreshToken: string, f: Fetch): Promise<{ token: string; refreshToken: string }> {
  const t = await call(f, `https://securetoken.googleapis.com/v1/token?key=${c.firebaseKey}`, form({ grant_type: 'refresh_token', refresh_token: refreshToken }), 'Access check')
  if (t.status !== 200) {
    if (ENDED.some((e) => reason(t.body).startsWith(e))) throw new SignInEnded(reason(t.body))
    throw new Error(`Access check: ${reason(t.body)}`)
  }
  return { token: String(t.body.id_token), refreshToken: String(t.body.refresh_token) }
}
const documents = (c: ServiceConfig): string => `https://firestore.googleapis.com/v1/projects/${c.firebaseProject}/databases/(default)/documents`

export const checkInWith = (c: ServiceConfig, version: string, counts: () => DayCounts[], f: Fetch = fetch): CheckIn => async (who) => {
  const { token, refreshToken } = await freshToken(c, who.refreshToken, f)
  const root = documents(c)
  const read = async (path: string): Promise<{ fields: Record<string, unknown> | null; created: string | null; date: number }> => {
    const r = await call(f, `${root}/${path}`, { headers: { authorization: `Bearer ${token}` } }, 'Access check')
    if (r.status === 404) return { fields: null, created: null, date: r.date }
    if (r.status !== 200) throw new Error(`Access check: ${path.split('/')[0]} (${r.status}) ${reason(r.body)}`)
    return { fields: plain(r.body.fields as Record<string, Value> | undefined), created: typeof r.body.createTime === 'string' ? r.body.createTime : null, date: r.date }
  }
  // Written first, so a new user's account is there to be read. It was made when they joined: Firebase keeps that
  // time itself, and nobody can change it.
  const seen = await call(f, `${root}:commit`, json({ writes: checkInWrites(c, who, version) }, token), 'Access check')
  // Fallback: when this is refused it is only logged. The switches are read all the same, so a lock always arrives.
  if (seen.status !== 200) console.warn(`last seen not saved: ${reason(seen.body)}`)
  const [policy, person, account] = await Promise.all([read('policy/current'), read(`people/${encodeURIComponent(who.email)}`), read(`accounts/${who.uid}`)])
  await sendCounts(c, who, token, counts(), f)
  if (!policy.fields) throw new Error('Access check: there is no policy/current record')
  if (Number.isNaN(policy.date)) throw new Error('Access check: the server did not say what time it is')
  return { answer: { policy: readPolicy(policy.fields), person: together(readPerson(person.fields, account.created), readPerson(account.fields, account.created)), at: policy.date }, refreshToken }
}

// "Request access" while the app is invite-only: requests/<account>, a list the owner reads in the console.
export async function requestAccess(c: ServiceConfig, who: SignedIn, f: Fetch = fetch): Promise<void> {
  const { token } = await freshToken(c, who.refreshToken, f)
  const name = `projects/${c.firebaseProject}/databases/(default)/documents/requests/${who.uid}`
  const r = await call(f, `${documents(c)}:commit`, json({ writes: [{ update: { name, fields: { email: { stringValue: who.email } } }, updateTransforms: [{ fieldPath: 'at', setToServerValue: 'REQUEST_TIME' }] }] }, token), 'Request access')
  if (r.status !== 200) throw new Error(`Request access: ${reason(r.body)}`)
}

// feedback/<account>_<day number>_<0 to 9>: what someone chose to tell the maker. The name is what limits it to ten a
// day (the rules check it), so a name already used means the next one is tried. It is never changed afterwards.
export const FEEDBACK_FIELDS = ['email', 'kind', 'text', 'stars', 'quote', 'version', 'at'] as const
export async function sendFeedback(c: ServiceConfig, who: SignedIn, version: string, feedback: Feedback, f: Fetch = fetch): Promise<void> {
  const problem = feedbackProblem(feedback)
  if (problem) throw new Error(problem)
  const { token } = await freshToken(c, who.refreshToken, f)
  const fields = {
    email: { stringValue: who.email }, kind: { stringValue: feedback.kind }, text: { stringValue: feedback.text.trim() }, stars: { integerValue: String(feedback.stars) },
    quote: { booleanValue: feedback.quote }, version: { stringValue: version }
  }
  // The server's day, not this Mac's: a wrong clock here must not lose what someone wrote.
  const clock = await call(f, `${documents(c)}/policy/current`, { headers: { authorization: `Bearer ${token}` } }, 'Feedback')
  const day = Math.floor((Number.isNaN(clock.date) ? Date.now() : clock.date) / (24 * 3600_000))
  for (let n = 0; n < FEEDBACK_A_DAY; n++) {
    const name = `projects/${c.firebaseProject}/databases/(default)/documents/feedback/${who.uid}_${day}_${n}`
    const r = await call(f, `${documents(c)}:commit`, json({ writes: [{ update: { name, fields }, currentDocument: { exists: false }, updateTransforms: [{ fieldPath: 'at', setToServerValue: 'REQUEST_TIME' }] }] }, token), 'Feedback')
    if (r.status === 200) return
    // 409: that name is taken. 403: the same, as the rules say it.
    if (r.status !== 409 && r.status !== 403) throw new Error(`Feedback was not sent: ${reason(r.body)}`)
  }
  throw new Error(`Feedback was not sent. You can send ${FEEDBACK_A_DAY} a day; try again tomorrow.`)
}

// failures/<account>_<day number>_<0 to 19>: what broke, already cleaned (shared/failures.ts). Named like feedback, which
// is what limits it. A name used from another computer is refused, so the next one is tried.
export const FAILURE_FIELDS = ['email', 'kind', 'error', 'where', 'version', 'system', 'count', 'first', 'last', 'at'] as const
export function failureSender(c: ServiceConfig, who: SignedIn, f: Fetch = fetch): SendReport {
  let ready: Promise<{ token: string; day: number }> | null = null
  let next = 0
  const start = async (): Promise<{ token: string; day: number }> => {
    const { token } = await freshToken(c, who.refreshToken, f)
    const clock = await call(f, `${documents(c)}/policy/current`, { headers: { authorization: `Bearer ${token}` } }, 'Failure report')
    return { token, day: Math.floor((Number.isNaN(clock.date) ? Date.now() : clock.date) / (24 * 3600_000)) }
  }
  return async (r, from) => {
    const { token, day } = await (ready ??= start())
    const text = (v: string): Value => ({ stringValue: v })
    const fields = {
      email: text(who.email), kind: text(r.kind), error: text(r.error), where: text(r.where), version: text(r.version), system: text(r.system),
      count: { integerValue: String(r.count) }, first: text(r.first), last: text(r.last)
    }
    for (next = Math.max(next, from); next < FAILURES_A_DAY; next++) {
      const name = `projects/${c.firebaseProject}/databases/(default)/documents/failures/${who.uid}_${day}_${next}`
      const sent = await call(f, `${documents(c)}:commit`, json({ writes: [{ update: { name, fields }, currentDocument: { exists: false }, updateTransforms: [{ fieldPath: 'at', setToServerValue: 'REQUEST_TIME' }] }] }, token), 'Failure report')
      if (sent.status === 200) { next++; return }
      if (sent.status !== 409 && sent.status !== 403) throw new Error(`Failure report: ${reason(sent.body)}`)
    }
    throw new Error('Failure report: today\'s are used up, or the server refuses them')
  }
}

// accounts/<account>/days/<day>: the day's totals, written over each time, so a day is never counted twice.
// Fallback: totals that could not be sent are only logged, and go with the next check. Access never depends on them.
export const COUNT_FIELDS = ['sessions', 'cards', 'reviews'] as const
async function sendCounts(c: ServiceConfig, who: SignedIn, token: string, days: DayCounts[], f: Fetch): Promise<void> {
  if (!days.length) return
  const writes = days.map((d) => ({ update: {
    name: `projects/${c.firebaseProject}/databases/(default)/documents/accounts/${who.uid}/days/${d.day}`,
    fields: Object.fromEntries(COUNT_FIELDS.map((k) => [k, { integerValue: String(d[k]) }]))
  } }))
  try {
    const r = await call(f, `${documents(c)}:commit`, json({ writes }, token), 'Daily totals')
    if (r.status !== 200) console.warn(`daily totals not sent: ${reason(r.body)}`)
  } catch (e) {
    console.warn(`daily totals not sent: ${(e as Error).message}`)
  }
}

// accounts/<account>: what the app writes about its own user. The daily totals above are the only other thing a check sends.
export const ACCOUNT_FIELDS = ['email', 'version', 'lastSeen'] as const
function checkInWrites(c: ServiceConfig, who: SignedIn, version: string): unknown[] {
  const name = `projects/${c.firebaseProject}/databases/(default)/documents/accounts/${who.uid}`
  return [
    { update: { name, fields: { email: { stringValue: who.email }, version: { stringValue: version } } }, updateMask: { fieldPaths: ['email', 'version'] },
      updateTransforms: [{ fieldPath: 'lastSeen', setToServerValue: 'REQUEST_TIME' }] }
  ]
}

type Value = { stringValue?: string; booleanValue?: boolean; timestampValue?: string; integerValue?: string; nullValue?: null }
// A Firestore date becomes its text, so the owner may use either a date or a text field.
const plain = (fields: Record<string, Value> = {}): Record<string, unknown> =>
  Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, v.stringValue ?? v.booleanValue ?? v.timestampValue ?? v.integerValue ?? (('nullValue' in v) ? undefined : v)]))
