// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { mkdtempSync, readFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { readPerson, readPolicy } from '../../shared/access'
import { accessCard, hiddenForNow, LATER_MS, noticeLine, type AccessOn } from '../../shared/access-view'
import { accessDesk, NO_ACCESS_SERVICE, type AccessDesk, type DeskParts } from '../access-desk'
import { AccessKeeper } from '../access-keeper'
import { requestAccess } from '../access-service'
import type { SignInWait } from '../browser-sign-in'

const WHO = { uid: '42', email: 'mona@shop.test', refreshToken: 'secret-token' }
const PAGE = 'https://shop.web.app/#port=5000&code=one-time'
const wait = (over: Partial<SignInWait> = {}): SignInWait => ({ url: PAGE, token: Promise.resolve('from-page'), stop: () => {}, ...over })
const vault = { available: () => true, encrypt: (t: string) => Buffer.from(t), decrypt: (d: Buffer) => d.toString() }
let policy: Record<string, unknown>, opened: string[], keeper: AccessKeeper
const desk = (over: Partial<DeskParts> = {}): AccessDesk => {
  keeper = new AccessKeeper({ file: join(mkdtempSync(join(tmpdir(), 'desk-')), 'a'), vault, version: '1.0.0', checkIn: async (w) => ({ answer: { policy: readPolicy(policy), person: readPerson(null, null), at: Date.now() }, refreshToken: w.refreshToken }) })
  return accessDesk({ keeper, waitForBrowser: async () => wait(), whoSignedIn: async () => WHO, requestAccess: async () => {}, sendFeedback: async () => {}, failures: () => ({ on: true, waiting: [], sent: [] }), sendFailures: async () => {}, openUrl: (u) => void opened.push(u), openUpdate: () => void opened.push('releases'), changed: () => {}, counts: () => [], usage: () => ({ answers: 0, days: 0 }), ...over })
}
const on = (d: AccessDesk): AccessOn => d.view() as AccessOn
beforeEach(() => { policy = { mode: 'open' }; opened = []; vi.spyOn(console, 'warn').mockImplementation(() => {}) })

describe('the lock', () => {
  it('nothing starts before you sign in; after it, all goes on', async () => {
    const d = desk()
    expect(() => d.need()).toThrow('Sign in to Signoff AI first.')
    await d.signIn()
    expect(() => d.need()).not.toThrow()
    expect([on(d).state, on(d).email, opened]).toEqual(['ok', 'mona@shop.test', [PAGE]])
  })
  it('each stop says its own reason, and lifts at the next check', async () => {
    const d = desk()
    await d.signIn()
    const said: string[] = []
    for (const p of [{ mode: 'locked' }, { mode: 'allowlist' }, { mode: 'paid' }, { mode: 'open', minVersion: '2.0' }]) {
      policy = p
      await d.check()
      try { d.need() } catch (e) { said.push((e as Error).message) }
    }
    expect(said).toEqual(['Signoff AI is paused right now.', 'Signoff AI is invite-only right now.', 'Signoff AI needs a subscription.', 'Update Signoff AI to go on.'])
    policy = { mode: 'open' }
    await d.check()
    expect(() => d.need()).not.toThrow()
  })
  it('a copy built without the account service has no sign-in and stops nothing', () => {
    expect([NO_ACCESS_SERVICE.view(), NO_ACCESS_SERVICE.need()]).toEqual([{ on: false }, undefined])
  })
  it('stands at the two places everything passes, before any worktree is made', () => {
    const src = (f: string): string => readFileSync(join(__dirname, '..', f), 'utf8')
    for (const head of ['  create(cwd: string', '  send(session: string']) expect(src('chat.ts').split(head)[1].split('\n')[1].trim()).toBe('this.needAccess()')
    expect(src('ipc-ide.ts')).toMatch(/chat\.needAccess\(\)\n\s+const started = await teams\.start/)
    expect(src('ipc-ide.ts')).toMatch(/ticket:startSubtask'[^\n]*\n\s+trusted\(\)\n\s+chat\.needAccess\(\)/)
  })
})

describe('signing in from the window', () => {
  it('says so while it waits; cancel ends it, and you can start again', async () => {
    let end: (t: string | null) => void = () => {}
    const d = desk({ waitForBrowser: async () => wait({ token: new Promise((r) => { end = r }), stop: () => end(null) }) })
    const run = d.signIn()
    await vi.waitFor(() => expect(on(d).signingIn).toBe(true))
    await d.signIn() // a second press opens no second page
    d.cancel()
    await run
    expect([on(d).signingIn, on(d).state, on(d).signInProblem, opened]).toEqual([false, 'sign-in', null, [PAGE]])
  })
  it('a refusal is shown and you can try again', async () => {
    const d = desk({ whoSignedIn: async () => { throw new Error('Sign-in: confirm your email address first') } })
    await d.signIn()
    expect([on(d).signInProblem, on(d).signingIn]).toEqual(['Sign-in: confirm your email address first', false])
  })
  it('the window never gets a token or an address, and names pages only', async () => {
    policy = { mode: 'open', payUrl: 'https://pay.example/x', contributeUrl: 'https://coffee.example/me' }
    const d = desk()
    await d.signIn()
    expect(JSON.stringify(d.view())).not.toMatch(/secret-token|one-time|pay\.example|coffee\.example/)
    d.open('contribute'); d.open('pay'); d.open('update')
    expect(opened.slice(1)).toEqual(['https://coffee.example/me', 'https://pay.example/x', 'releases'])
    policy = { mode: 'open' }
    await d.check()
    expect(() => d.open('contribute')).toThrow('there is no page to open')
  })
  it('asking for access sends your email only', async () => {
    const sent: string[] = []
    const f = (async (url: string, init: RequestInit) => { sent.push(String(init.body)); return new Response(JSON.stringify(url.includes('token') ? { id_token: 'id', refresh_token: 'r' } : {}), { status: 200 }) }) as unknown as typeof fetch
    await requestAccess({ firebaseKey: 'k', firebaseProject: 'shop' }, WHO, f)
    const w = (JSON.parse(sent[1]) as { writes: { update: { name: string; fields: object } }[] }).writes[0].update
    expect([w.name.split('/').slice(-2), w.fields]).toEqual([['requests', '42'], { email: { stringValue: 'mona@shop.test' } }])
  })
})

describe('what the window says', () => {
  const view = (over: Partial<AccessOn>): AccessOn => ({ on: true, state: 'ok', email: 'mona@shop.test', message: '', price: '', notice: null, releaseNotes: '', canPay: false, canContribute: false, requested: false, counts: [], failures: { on: true, waiting: [], sent: [] }, usage: { answers: 0, days: 0 }, checkedAt: null, problem: null, signingIn: false, signInProblem: null, ...over })
  it('your own words win over the built-in ones', () => {
    expect(accessCard(view({ state: 'locked', message: 'Back on Monday.' }))!.text).toBe('Back on Monday.')
    expect(accessCard(view({ state: 'payment-required', price: '₹499 a month', canPay: true }))).toEqual({ title: 'Subscribe to go on', text: 'Signoff AI now needs a subscription. ₹499 a month', act: { does: 'open-pay', label: 'Subscribe' } })
    expect(accessCard(view({ state: 'payment-required' }))!.act).toBeNull() // no page set yet: no dead button
  })
  it('only a plain new version can be put off, for 3 days, until the next version', () => {
    expect(noticeLine(view({ notice: { kind: 'update-soon', version: '2.0', from: '2027-02-01' } }))).toMatchObject({ text: 'Update to version 2.0 by 1 Feb 2027. This version stops then.', later: null })
    expect(noticeLine(view({ notice: { kind: 'update-available', version: '2.0' } }))!.later).toBe('2.0')
    expect([hiddenForNow('2.0|1000', '2.0', 1000 + LATER_MS - 1), hiddenForNow('2.0|1000', '2.0', 1000 + LATER_MS), hiddenForNow('2.0|1000', '2.1', 1001), hiddenForNow(null, '2.0', 0)]).toEqual([true, false, false, false])
  })
})
