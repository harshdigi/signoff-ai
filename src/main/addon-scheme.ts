// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { extname, join, realpathSync, relative, sep } from '../shared/path'
import { existsSync, statSync } from 'fs'
import { EVERY_FILE, folderHash, folderHashWith, ID_PATTERN, inside, readManifest } from './addon-manifest'
import { addonKindAllowed, isDataOnly } from '../shared/addon-kind'

// Add-on files reach the window through their own scheme. URL: signoff-addon://<id>/<hash>/<file>. The hash is the
// folder's content hash: a changed add-on gets new URLs, so no cache ever serves old code.
// - Only files inside that add-on's own folder are served; ../, links out of the folder and other add-ons are refused.
// - The hash in the URL must be the folder's hash at the moment of the request, and the bytes served are the bytes
//   that were hashed. So a frame made for an approved hash can only ever load that approved content: files changed
//   after the approval (or swapped while the frame loads) are answered with 409, not served.
// - Code runs only in the add-on's own frame (SIGNOFF-61): <hash>/__signoff_frame__.html is a page made here, which
//   loads the app's bootstrap (<hash>/__signoff_bootstrap__.js), which imports the add-on's entry. The app's page
//   never runs an add-on file as script: its CSP allows this scheme for frames, images and fonts only.
// - Every answer carries the frame's Content-Security-Policy: scripts, styles, images and fonts from that add-on's
//   own <id>/<hash>/ only; no connection of any kind; no frames, workers, forms or plugins; and `sandbox
//   allow-scripts`, so the page is closed off even if something opens it outside the app's sandboxed iframe.
// - A data-only add-on is served its data files (fonts, images, JSON) and never a script or a frame.
export const ADDON_SCHEME = 'signoff-addon'
export const FRAME_FILE = '__signoff_frame__.html'
export const BOOTSTRAP_FILE = '__signoff_bootstrap__.js'
const HASH_PATTERN = /^[a-f0-9]{1,64}$/

const TYPES: Record<string, string> = {
  '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.css': 'text/css',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp',
  '.woff': 'font/woff', '.woff2': 'font/woff2' // icon theme fonts (fileIcons.registerTheme)
}
const CODE_TYPES = ['.js', '.mjs']

export const addonUrl = (id: string, hash: string, file: string): string => `${ADDON_SCHEME}://${id}/${hash}/${file.split('/').map(encodeURIComponent).join('/')}`
export const frameUrl = (id: string, hash: string): string => addonUrl(id, hash, FRAME_FILE)

// The one policy of an add-on's frame and of everything it loads. `own` is that add-on at that hash, nothing wider.
export function frameCsp(id: string, hash: string): string {
  const own = `${ADDON_SCHEME}://${id}/${hash}/`
  return [
    `default-src ${own}`, `script-src ${own}`, `style-src ${own} 'unsafe-inline'`, `img-src ${own} data:`, `font-src ${own} data:`,
    "connect-src 'none'", "frame-src 'none'", "child-src 'none'", "worker-src 'none'", "object-src 'none'", "media-src 'none'", "manifest-src 'none'",
    "base-uri 'none'", "form-action 'none'", 'sandbox allow-scripts'
  ].join('; ')
}

// The frame's page: nothing but the bootstrap. The add-on's entry is named by the app's page in its first message.
export const FRAME_HTML = `<!doctype html><html><head><meta charset="utf-8"><title>add-on</title></head><body><script type="module" src="./${BOOTSTRAP_FILE}"></script></body></html>`

type Parsed = { id: string; hash: string; rel: string }

function parseAddonUrl(url: string): Parsed | null {
  let u: URL
  try {
    u = new URL(url)
  } catch {
    return null
  }
  if (u.protocol !== `${ADDON_SCHEME}:` || !ID_PATTERN.test(u.hostname)) return null
  const parts = u.pathname.split('/').filter(Boolean)
  if (parts.length < 2 || !HASH_PATTERN.test(parts[0])) return null
  try {
    return { id: u.hostname, hash: parts[0], rel: parts.slice(1).map(decodeURIComponent).join('/') }
  } catch {
    return null
  }
}

// The file a URL names, or null when the URL is not a well-formed add-on URL or points outside the add-on's folder.
export function resolveAddonFile(addonsDir: string, url: string): { id: string; file: string } | null {
  const p = parseAddonUrl(url)
  if (!p) return null
  const folder = join(addonsDir, p.id)
  const file = join(folder, p.rel)
  if (p.rel.split('/').includes('..') || !inside(folder, file) || !existsSync(file) || !statSync(file).isFile()) return null
  if (!inside(realpathSync(folder), realpathSync(file))) return null
  return { id: p.id, file }
}

// developerOn: the developer switch (developer-mode.ts). bootstrap: the frame's script, as text (addon-frame/bootstrap.js).
export type ServeOptions = { developerOn: boolean; bootstrap: string }

// The answer to one request. Unknown file types are refused rather than guessed.
export function serveAddonFile(addonsDir: string, url: string, o: ServeOptions): Response {
  const p = parseAddonUrl(url)
  if (!p) return new Response('not found', { status: 404 })
  // Which kind of add-on this is decides what is served at all: read from its addon.json, never from the request.
  const m = readManifest(join(addonsDir, p.id), p.id)
  const dataOnly = m.ok && isDataOnly(m.manifest)
  const allowed = m.ok ? addonKindAllowed(m.manifest, o.developerOn) : o.developerOn
  if (!allowed) return new Response('add-ons are off', { status: 403 })
  // The page is file:// in a build (origin "null") or the dev server, and a frame's origin is opaque: both need CORS.
  const headers = (type: string): Record<string, string> => ({
    'content-type': type, 'access-control-allow-origin': '*', 'cache-control': 'no-cache',
    'content-security-policy': frameCsp(p.id, p.hash), 'x-content-type-options': 'nosniff'
  })
  const folder = join(addonsDir, p.id)
  const changed = (): Response => new Response('this add-on changed: its files are not the ones this address names', { status: 409 })
  if (p.rel === FRAME_FILE || p.rel === BOOTSTRAP_FILE) {
    if (dataOnly || !m.ok) return new Response('this add-on has no code', { status: 403 })
    if (folderHash(folder) !== p.hash) return changed()
    return p.rel === FRAME_FILE ? new Response(FRAME_HTML, { status: 200, headers: headers('text/html') }) : new Response(o.bootstrap, { status: 200, headers: headers('text/javascript') })
  }
  const hit = resolveAddonFile(addonsDir, url)
  if (!hit) return new Response('not found', { status: 404 })
  const ext = extname(hit.file).toLowerCase()
  const type = TYPES[ext]
  if (!type) return new Response('file type not served', { status: 415 })
  if (dataOnly && CODE_TYPES.includes(ext)) return new Response('this add-on has no code', { status: 403 })
  // Hashed and read in one pass: what is served is what the hash in the address stands for.
  const now = folderHashWith(folder, relative(folder, hit.file).split(sep).join('/'), EVERY_FILE)
  if (now.hash !== p.hash || !now.bytes) return changed()
  return new Response(new Uint8Array(now.bytes), { status: 200, headers: headers(type) })
}
