// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { join } from '../../shared/path'
import { readFileSync } from 'fs'
import { pathToFileURL } from 'url'
import { describe, expect, it } from 'vitest'
import { waitForBrowserSignIn } from '../browser-sign-in'

const SITE = join(__dirname, '../../../firebase/site/sign-in')
const PAGE = 'https://shop.web.app'
type Methods = {
  enabledMethods(key: string, ask: (url: string, init: { body: string }) => Promise<unknown>): Promise<{ password: boolean; providers: [string, string][] }>
  handOver(hash: string): { action: string; code: string } | null
  inWords(e: { code?: string; message?: string }): string
}
const page = (): Promise<Methods> => import(/* @vite-ignore */ pathToFileURL(join(SITE, 'methods.js')).href) as Promise<Methods>
const post = (url: string, body: Record<string, string>, origin = PAGE): Promise<number> =>
  fetch(url, { method: 'POST', headers: { origin }, body: new URLSearchParams(body) }).then((r) => r.status)

describe('coming back from the browser', () => {
  it('the link the app opens is what the page reads, and the token arrives once', async () => {
    const w = await waitForBrowserSignIn([PAGE])
    const to = (await page()).handOver(new URL(w.url).hash)!
    expect(w.url.startsWith(`${PAGE}/#`)).toBe(true) // after the #, so no server sees the code
    expect(await post(to.action, { code: to.code, token: 'r0' })).toBe(200)
    expect(await w.token).toBe('r0')
    await expect(post(to.action, { code: to.code, token: 'again' })).rejects.toThrow()
  })
  it('refuses another site, a wrong or missing code, a wrong path, and keeps waiting', async () => {
    const w = await waitForBrowserSignIn([PAGE])
    const to = (await page()).handOver(new URL(w.url).hash)!
    expect([
      await post(to.action, { code: to.code, token: 'theirs' }, 'https://evil.example'), await post(to.action, { code: 'x'.repeat(32), token: 'theirs' }), await post(to.action, { token: 'theirs' }),
      await post(to.action.replace('signed-in', 'other'), { code: to.code, token: 'theirs' }), (await fetch(to.action, { headers: { origin: PAGE } })).status
    ]).toEqual([404, 403, 403, 404, 404])
    await post(to.action, { code: to.code, token: 'mine' })
    expect(await w.token).toBe('mine')
  })
  it('stopping ends it; waiting too long says so', async () => {
    const w = await waitForBrowserSignIn([PAGE])
    w.stop()
    expect(await w.token).toBeNull()
    await expect((await waitForBrowserSignIn([PAGE], { lastsMs: 5 })).token).rejects.toThrow('within 10 minutes')
  })
})

describe('the sign-in page', () => {
  const says = (off: Record<string, string>) => async (url: string, init: { body: string }): Promise<unknown> => {
    const id = url.includes('signInWithPassword') ? 'password' : (JSON.parse(init.body) as { providerId: string }).providerId
    return { json: async () => (id in off ? { error: { message: off[id] } } : { authUri: 'x' }) }
  }
  it('shows what Firebase has turned on, and only hides what it says is off', async () => {
    const { enabledMethods } = await page()
    const others = ['apple.com', 'microsoft.com', 'github.com', 'facebook.com', 'twitter.com', 'yahoo.com']
    const off = Object.fromEntries(others.map((p) => [p, 'OPERATION_NOT_ALLOWED : not enabled']))
    expect(await enabledMethods('k', says({ ...off, password: 'INVALID_LOGIN_CREDENTIALS' }))).toEqual({ password: true, providers: [['google.com', 'Google']] })
    expect((await enabledMethods('k', says({ ...off, password: 'PASSWORD_LOGIN_DISABLED' }))).password).toBe(false)
    expect((await enabledMethods('k', async () => { throw new Error('offline') })).providers).toHaveLength(7)
  })
  it('hands over to this Mac only, and only from the app\'s own link', async () => {
    const { handOver } = await page()
    const code = 'a'.repeat(32)
    expect(handOver(`#port=5000&code=${code}`)).toEqual({ action: 'http://127.0.0.1:5000/signed-in', code })
    for (const bad of ['', '#port=80&code=' + code, '#port=5000@evil.example&code=' + code, '#port=5000', '#port=5000&code=<script>']) expect(handOver(bad), bad).toBeNull()
  })
  // The app takes the sign-in only from this page's address, which a browser hides ("Origin: null") when a page posts
  // from https to 127.0.0.1 under a stricter policy. The code is after the #, so no referrer ever carries it.
  it('lets the browser say which site the sign-in comes from', () => {
    expect(readFileSync(join(SITE, 'index.html'), 'utf8')).toContain('<meta name="referrer" content="origin">')
    expect(readFileSync(join(SITE, '../../firebase.json'), 'utf8')).toContain('{ "key": "Referrer-Policy", "value": "origin" }')
  })
  it('an unconfirmed email is never handed over, and no project setting is written into the page', () => {
    const js = readFileSync(join(SITE, 'page.js'), 'utf8')
    expect(js).toMatch(/if \(user\.emailVerified\) return done\(user\)/)
    expect(js.match(/done\(/g)).toHaveLength(2)
    expect(js).not.toMatch(/AIza|apiKey:/)
  })
})
