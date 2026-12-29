// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { randomBytes, timingSafeEqual } from 'crypto'
import { createServer, type IncomingMessage } from 'http'
import type { AddressInfo } from 'net'

// Signing in through the owner's Firebase page (firebase/site), in your browser (SIGNOFF-68).
// - The page signs you in with whatever is enabled there and posts Firebase's refresh token back to this Mac.
// - It is taken once, on 127.0.0.1 only, at a port macOS picks, from that page's address, and only with the one-time
//   code this app put in the link. So another site cannot sign you in to an account of its own.
// - What comes back is not believed: the app asks Firebase who the token belongs to (access-service.ts).
export const SIGN_IN_MS = 10 * 60_000
const MAX_BODY = 16 * 1024
export type SignInWait = { url: string; token: Promise<string | null>; stop: () => void } // token: null when stopped

const read = (req: IncomingMessage): Promise<string> => new Promise((done, fail) => {
  let body = ''
  req.setEncoding('utf8')
  req.on('data', (d: string) => { body += d; if (body.length > MAX_BODY) { fail(new Error('too long')); req.destroy() } })
  req.on('end', () => done(body))
  req.on('error', fail)
})
const page = (title: string, text: string): string =>
  `<!doctype html><meta charset="utf-8"><title>${title}</title><style>body{font:16px system-ui;display:grid;place-content:center;height:90vh;text-align:center;color-scheme:light dark}</style><h2>${title}</h2><p>${text}</p>`

export async function waitForBrowserSignIn(origins: string[], o: { lastsMs?: number } = {}): Promise<SignInWait> {
  const code = randomBytes(24).toString('base64url')
  let settle: (token: string | null) => void = () => {}
  let fail: (e: Error) => void = () => {}
  const token = new Promise<string | null>((a, b) => { settle = a; fail = b })
  const server = createServer((req, res) => {
    const say = (status: number, title: string, text: string): void => void res.writeHead(status, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'", connection: 'close' }).end(page(title, text))
    if (req.method !== 'POST' || req.url !== '/signed-in' || !origins.includes(req.headers.origin ?? '')) return say(404, 'Nothing here', 'This address is only for signing in to Signoff AI.')
    void read(req).then((body) => {
      const f = new URLSearchParams(body)
      const [sent, mine] = [Buffer.from(f.get('code') ?? ''), Buffer.from(code)]
      const refresh = f.get('token')
      if (sent.length !== mine.length || !timingSafeEqual(sent, mine) || !refresh) return say(403, 'That link is old', 'Go back to Signoff AI and press Sign in again.')
      say(200, 'You are signed in', 'You can close this tab and go back to Signoff AI.')
      stop(refresh)
    }).catch(() => res.destroy())
  })
  const timer = setTimeout(() => { fail(new Error('Nobody signed in within 10 minutes. Press Sign in to try again.')); server.close() }, o.lastsMs ?? SIGN_IN_MS)
  const stop = (t: string | null): void => { clearTimeout(timer); settle(t); server.close() }
  await new Promise<void>((up, down) => server.once('error', down).listen(0, '127.0.0.1', up))
  const { port } = server.address() as AddressInfo
  // After the #: the browser does not send this part to any server.
  return { url: `${origins[0]}/#port=${port}&code=${code}`, token, stop: () => stop(null) }
}
