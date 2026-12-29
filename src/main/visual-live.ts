// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { createHash } from 'crypto'
import { readFileSync, statSync } from 'fs'
import { frameDocument, LIVE_CSP, LIVE_MAX_HTML } from '../shared/live-visual'
import { ADDON_SCHEME } from './addon-scheme'
import { allowedFile, type ImagePlaces } from './visual-images'

// A live visual's page, served to its sealed frame (shared/live-visual.ts).
// - The page is read under the same folder guard as a local picture (the session's folders, symlinks followed),
//   wrapped (the policy, then the kit, then the page) and kept in memory. The frame loads that copy, so the file the
//   session can still edit is never what runs.
// - It goes out through the add-on scheme, because that is the only address the window's CSP lets a frame load
//   (frame-src signoff-addon:). It is NOT an add-on and does not use the add-on path:
//   - its host is LIVE_HOST, which has a dot, so it can never be an add-on's id (addon-manifest.ts ID_PATTERN) nor a
//     folder of the add-ons directory; nothing under it is read from disk;
//   - it is answered here, before the add-on handler, whether developer tools are on or off; no manifest, no
//     approval, no permission, no call to the main process, no entry in any add-on list;
//   - every answer carries LIVE_CSP: no source but the page's own inline code and data: images, no connection, no
//     frames, and `sandbox allow-scripts`.
// - Named by its content: the same page has the same address; a changed page gets a new one, so nothing stale is
//   shown. FRAMES_KEPT newest are kept; after a restart the window asks again and the page is wrapped again.
export const LIVE_HOST = 'visuals.live'
export const LIVE_PAGE = 'frame.html'
export const FRAMES_KEPT = 40
export type LiveAnswer = { ok: true; url: string } | { ok: false; why: string }

const HEADERS = { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': LIVE_CSP, 'x-content-type-options': 'nosniff', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' }

export class LiveFrames {
  private pages = new Map<string, string>() // content hash → wrapped page, oldest first

  // Keeps the wrapped page and gives the address its frame loads.
  put(html: string): string {
    const page = frameDocument(html)
    const hash = createHash('sha256').update(page).digest('hex').slice(0, 32)
    this.pages.delete(hash)
    this.pages.set(hash, page)
    while (this.pages.size > FRAMES_KEPT) this.pages.delete(this.pages.keys().next().value!)
    return `${ADDON_SCHEME}://${LIVE_HOST}/${hash}/${LIVE_PAGE}`
  }

  // The answer to a request on the add-on scheme, when it is for a live visual. null: not ours (an add-on's address).
  serve(url: string): Response | null {
    let u: URL
    try {
      u = new URL(url)
    } catch {
      return null
    }
    if (u.protocol !== `${ADDON_SCHEME}:` || u.hostname !== LIVE_HOST) return null
    const hit = /^\/([a-f0-9]{32})\/frame\.html$/.exec(u.pathname)
    const page = hit && !u.search ? this.pages.get(hit[1]) : undefined
    // Anything else under this host is refused here: it never falls through to the add-on files.
    return page === undefined ? new Response('not found', { status: 404, headers: HEADERS }) : new Response(page, { status: 200, headers: HEADERS })
  }
}
// One for the app: ipc-visuals.ts puts pages in, the scheme handler (ipc-addons.ts) serves them.
export const liveFrames = new LiveFrames()

export function liveFrame(src: string, places: ImagePlaces, frames: LiveFrames): LiveAnswer {
  const found = allowedFile(src, places, { '.html': 'text/html', '.htm': 'text/html' }, 'A live visual is an .html file')
  if ('why' in found) return { ok: false, why: found.why }
  if (statSync(found.real).size > LIVE_MAX_HTML) return { ok: false, why: `Larger than ${LIVE_MAX_HTML / 1024} KB: not shown` }
  return { ok: true, url: frames.put(readFileSync(found.real, 'utf8')) }
}
