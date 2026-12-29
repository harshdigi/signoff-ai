// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { readPolicy, UNKNOWN_PERSON } from '../../shared/access'
import { AccessKeeper, SignInEnded, type Answer, type CheckIn } from '../access-keeper'
import { ACCOUNT_FIELDS, COUNT_FIELDS, checkInWith, signInOrigins, whoSignedIn } from '../access-service'

const DAY = 24 * 3600_000
const vault = { available: () => true, encrypt: (t: string) => Buffer.from(t).reverse(), decrypt: (d: Buffer) => { const t = Buffer.from(d).reverse().toString(); if (!t.startsWith('{')) throw new Error('not ours'); return t } }
const WHO = { uid: '42', email: 'mona@shop.test', refreshToken: 'r0' }
let file: string, now: number, mode: string, fail: Error | null
const answer = (): Answer => ({ policy: readPolicy({ mode }), person: UNKNOWN_PERSON, at: now })
const checkIn: CheckIn = async () => { if (fail) throw fail; return { answer: answer(), refreshToken: 'r1' } }
const keeper = (over: Partial<ConstructorParameters<typeof AccessKeeper>[0]> = {}): AccessKeeper => new AccessKeeper({ file, vault, version: '1.0.0', checkIn, now: () => now, ...over })

beforeEach(() => {
  file = join(mkdtempSync(join(tmpdir(), 'access-')), 'access')
  ;[now, mode, fail] = [Date.parse('2027-01-01T00:00:00Z'), 'open', null]
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})

describe('the last answer', () => {
  it('is kept over a restart, and holds without a connection for 14 days', async () => {
    expect(keeper().standing()).toEqual({ state: 'sign-in' })
    await keeper().signedIn(WHO)
    fail = new Error('no connection')
    now += 13 * DAY
    const k = keeper()
    await k.check()
    expect(k.standing()).toMatchObject({ state: 'ok', email: 'mona@shop.test', problem: 'no connection' })
    now += 2 * DAY
    expect(k.standing()).toEqual({ state: 'connect', email: 'mona@shop.test', problem: 'no connection' })
    fail = null
    await k.check()
    expect(k.standing()).toMatchObject({ state: 'ok', problem: null })
  })
  it('a lock holds without a connection too, and lifts at the next check', async () => {
    mode = 'locked'
    const k = keeper()
    await k.signedIn(WHO)
    fail = new Error('offline')
    await k.check()
    expect(k.standing().state).toBe('locked')
    ;[fail, mode] = [null, 'open']
    await k.check()
    expect(k.standing().state).toBe('ok')
  })
  it('a clock set back adds no days, also over a restart', async () => {
    const start = now
    await keeper().signedIn(WHO)
    now = start + 15 * DAY
    expect(keeper().standing().state).toBe('connect')
    now = start + DAY
    expect(keeper().standing().state).toBe('connect')
  })
  it('a policy with a typing mistake never locks: the last good answer stays', async () => {
    const k = keeper()
    await k.signedIn(WHO)
    mode = 'lokced'
    await k.check()
    expect(k.standing()).toMatchObject({ state: 'ok', problem: expect.stringContaining('mode is not one of') as string })
  })
  it('a changed file counts as none, and is never plain text', async () => {
    await keeper().signedIn(WHO)
    expect(readFileSync(file, 'utf8')).not.toContain('refreshToken')
    writeFileSync(file, '{"who":{}}')
    expect(keeper().standing()).toEqual({ state: 'sign-in' })
  })
})

describe('signing in and out', () => {
  it('the first check failing asks to connect, it does not let in or lock', async () => {
    fail = new Error('offline')
    const k = keeper()
    await k.signedIn(WHO)
    expect(k.standing()).toEqual({ state: 'connect', email: 'mona@shop.test', problem: 'offline' })
  })
  it('signing out removes the file; a sign-in Firebase ended does the same', async () => {
    const k = keeper()
    await k.signedIn(WHO)
    k.signOut()
    expect([k.standing().state, existsSync(file)]).toEqual(['sign-in', false])
    await k.signedIn(WHO)
    fail = new SignInEnded('USER_DISABLED')
    await k.check()
    expect([k.standing().state, existsSync(file)]).toEqual(['sign-in', false])
  })
  it('an answer that arrives after you signed out is dropped', async () => {
    let go = (): void => {}
    const slow: CheckIn = () => new Promise((r) => { go = () => r({ answer: answer(), refreshToken: 'x' }) })
    const k = keeper({ checkIn: slow })
    const signing = k.signedIn(WHO)
    k.signOut()
    go()
    await signing
    expect([k.standing().state, existsSync(file)]).toEqual(['sign-in', false])
  })
  it('without a Keychain nothing is written', async () => {
    const k = keeper({ vault: { ...vault, available: () => false } })
    await k.signedIn(WHO)
    expect([k.standing().state, existsSync(file)]).toEqual(['ok', false])
  })
})

describe('what goes over the network', () => {
  const C = { firebaseKey: 'web-key', firebaseProject: 'shop' }
  type Sent = { url: string; body: string; auth: string | null }
  const server = (replies: Record<string, [number, unknown][]>): { f: typeof fetch; sent: Sent[] } => {
    const sent: Sent[] = []
    const f = (async (url: string, init: RequestInit) => {
      sent.push({ url, body: String(init.body ?? ''), auth: new Headers(init.headers).get('authorization') })
      const key = Object.keys(replies).find((k) => url.includes(k))
      if (!key) throw new Error(`unexpected request ${url}`)
      const [status, body] = replies[key].length > 1 ? replies[key].shift()! : replies[key][0]
      return new Response(JSON.stringify(body), { status, headers: { date: 'Fri, 01 Jan 2027 00:00:00 GMT' } })
    }) as unknown as typeof fetch
    return { f, sent }
  }
  const idToken = (claims: object): string => `h.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.s`
  it('asks Firebase who signed in, and wants a confirmed email', async () => {
    const as = (claims: object): Promise<unknown> => whoSignedIn(C, 'from-page', server({ 'v1/token': [[200, { id_token: idToken(claims), refresh_token: 'r0' }]] }).f)
    expect(await as({ user_id: '42', email: 'Mona@Shop.test', email_verified: true })).toEqual(WHO)
    await expect(as({ user_id: '42', email: 'mona@shop.test', email_verified: false })).rejects.toThrow('confirm your email')
    await expect(as({ user_id: '42' })).rejects.toThrow('has no email address')
    expect(signInOrigins(C)).toEqual(['https://shop.web.app', 'https://shop.firebaseapp.com'])
  })
  it('a check sends the email, the version and a time, and nothing else', async () => {
    const { f, sent } = server({
      'v1/token': [[200, { id_token: 'id', refresh_token: 'r1' }]], ':commit': [[200, {}]],
      'policy/current': [[200, { fields: { mode: { stringValue: 'paid' }, payFrom: { timestampValue: '2027-02-01T00:00:00Z' }, minVersion: { nullValue: null } } }]],
      'people/mona%40shop.test': [[404, {}]], 'accounts/42': [[200, { fields: {}, createTime: '2026-12-30T10:00:00Z' }]]
    })
    const r = await checkInWith(C, '1.2.0', () => [], f)(WHO)
    expect(r).toMatchObject({ refreshToken: 'r1', answer: { at: Date.parse('2027-01-01T00:00:00Z'), person: { free: false, joinedAt: '2026-12-30T10:00:00Z' }, policy: { mode: 'paid', payFrom: '2027-02-01T00:00:00Z', minVersion: null } } })
    const { writes } = JSON.parse(sent.find((s) => s.url.endsWith(':commit'))!.body) as { writes: { update: { name: string; fields: object }; updateTransforms: { fieldPath: string }[] }[] }
    expect(writes.map((w) => [w.update.name.split('/').slice(-2).join('/'), ...Object.keys(w.update.fields), ...w.updateTransforms.map((t) => t.fieldPath)])).toEqual([['accounts/42', ...ACCOUNT_FIELDS]])
    expect(sent.filter((s) => s.url.includes('firestore')).every((s) => s.auth === 'Bearer id')).toBe(true)
  })
  it('daily totals: one record a day with three numbers; a failure there never fails the check', async () => {
    const day = { day: '2027-01-01', sessions: 3, cards: 2, reviews: 1 }
    const replies = (days: [number, unknown]): Parameters<typeof server>[0] => ({ 'v1/token': [[200, { id_token: 'id', refresh_token: 'r1' }]], ':commit': [[200, {}], days], 'policy/current': [[200, { fields: { mode: { stringValue: 'open' } } }]], 'people/mona%40shop.test': [[404, {}]], 'accounts/42': [[200, {}]] })
    const { f, sent } = server(replies([200, {}]))
    await checkInWith(C, '1', () => [day], f)(WHO)
    const { writes } = JSON.parse(sent.filter((s) => s.url.endsWith(':commit'))[1].body) as { writes: { update: { name: string; fields: object } }[] }
    expect(writes.map((w) => [w.update.name.split('/documents/')[1], w.update.fields])).toEqual([['accounts/42/days/2027-01-01', { sessions: { integerValue: '3' }, cards: { integerValue: '2' }, reviews: { integerValue: '1' } }]])
    await expect(checkInWith(C, '1', () => [day], server(replies([403, { error: { message: 'no' } }])).f)(WHO)).resolves.toMatchObject({ answer: { policy: { mode: 'open' } } })
  })
  it('a block written on the account record arrives, even when saving last seen is refused', async () => {
    const { f } = server({ 'v1/token': [[200, { id_token: 'id', refresh_token: 'r1' }]], ':commit': [[403, { error: { message: 'Missing or insufficient permissions.' } }]],
      'policy/current': [[200, { fields: { mode: { stringValue: 'open' } } }]], 'people/': [[404, {}]], 'accounts/42': [[200, { fields: { email: { stringValue: 'mona@shop.test' }, blocked: { booleanValue: true } }, createTime: '2026-12-30T10:00:00Z' }]] })
    const k = keeper({ checkIn: checkInWith(C, '1', () => [], f), now: () => Date.parse('2027-01-01T00:00:00Z') })
    await k.signedIn(WHO)
    expect(k.standing()).toMatchObject({ state: 'blocked', problem: null })
  })
  it('a revoked sign-in ends it; a server error does not', async () => {
    const said = (status: number, message: string): Promise<unknown> => checkInWith(C, '1', () => [], server({ 'v1/token': [[status, { error: { message } }]] }).f)(WHO)
    await expect(said(400, 'USER_DISABLED')).rejects.toBeInstanceOf(SignInEnded)
    const down = await said(503, 'try later').catch((e: unknown) => e)
    expect([down instanceof SignInEnded, (down as Error).message]).toEqual([false, 'Access check: try later'])
  })
  it('the database rules let the app write exactly the fields it sends', () => {
    const rules = readFileSync(join(__dirname, '../../../firebase/firestore.rules'), 'utf8')
    expect(rules).toContain(`affectedKeys().hasOnly([${ACCOUNT_FIELDS.map((f) => `'${f}'`).join(', ')}])`)
    for (const fields of [ACCOUNT_FIELDS, COUNT_FIELDS]) expect(rules).toContain(`hasOnly([${fields.map((f) => `'${f}'`).join(', ')}])`)
    expect(rules.match(/allow [^:]*(write|delete|list)/g)).toBeNull()
  })
})
