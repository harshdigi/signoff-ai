// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { dirname, join } from '../../shared/path'
import { mkdirSync, symlinkSync, writeFileSync } from 'fs'
import { afterEach, describe, expect, it } from 'vitest'
import { addonUrl, BOOTSTRAP_FILE, FRAME_FILE, FRAME_HTML, frameCsp, frameUrl, resolveAddonFile, serveAddonFile } from '../addon-scheme'
import { folderHash } from '../addon-manifest'
import { tempAddonsDir, writeAddon } from './addon-fixtures'
import { clear } from './any-system'

// SIGNOFF-59 step 1: signoff-addon:// serves an add-on's own files and nothing else.
// Developer tools on; the frame's script is whatever the app hands the scheme (addon-frame/bootstrap.js in the app).
const ON = { developerOn: true, bootstrap: 'BOOT' }
let dir = ''
// The add-on's content hash now: an address is served only while it names that.
const at = (id: string): string => folderHash(join(dir, id))
afterEach(() => clear(dirname(dir)))
const setup = (): void => {
  dir = tempAddonsDir()
  writeAddon(dir, 'hello', 'export function activate() {}')
  writeAddon(dir, 'other', 'export const secret = 1')
  writeFileSync(join(dirname(dir), 'outside.js'), 'export const secret = 2')
}

describe('add-on scheme', () => {
  it('serves a file of the add-on, as JavaScript with CORS', async () => {
    setup()
    const url = addonUrl('hello', at('hello'), 'main.js')
    expect(resolveAddonFile(dir, url)).toEqual({ id: 'hello', file: join(dir, 'hello', 'main.js') })
    const r = serveAddonFile(dir, url, ON)
    expect([r.status, r.headers.get('content-type'), r.headers.get('access-control-allow-origin')]).toEqual([200, 'text/javascript', '*'])
    expect(await r.text()).toBe('export function activate() {}')
  })

  it('refuses ../ escapes, encoded or not, into the add-ons folder or beyond', () => {
    setup()
    for (const url of [
      'signoff-addon://hello/abc123/..%2Fother%2Fmain.js',
      'signoff-addon://hello/abc123/..%2F..%2Foutside.js',
      'signoff-addon://hello/abc123/%2E%2E/%2E%2E/outside.js',
      'signoff-addon://hello/abc123/../../other/main.js',
      'signoff-addon://hello/abc123/../../../outside.js'
    ]) {
      expect([url, resolveAddonFile(dir, url)]).toEqual([url, null])
      expect(serveAddonFile(dir, url, ON).status).toBe(404)
    }
  })

  it('refuses a link out of the folder, a bad id or hash, a folder, and unknown file types', () => {
    setup()
    symlinkSync(join(dirname(dir), 'outside.js'), join(dir, 'hello', 'link.js'))
    expect(resolveAddonFile(dir, addonUrl('hello', 'abc', 'link.js'))).toBeNull()
    expect(resolveAddonFile(dir, 'signoff-addon://Hello_World/abc/main.js')).toBeNull()
    expect(resolveAddonFile(dir, 'signoff-addon://hello/not-a-hash/main.js')).toBeNull()
    expect(resolveAddonFile(dir, 'signoff-addon://hello/abc/')).toBeNull()
    expect(resolveAddonFile(dir, 'https://hello/abc/main.js')).toBeNull()
    writeFileSync(join(dir, 'hello', 'notes.txt'), 'x')
    expect(serveAddonFile(dir, addonUrl('hello', 'abc', 'notes.txt'), ON).status).toBe(415)
  })

  // SIGNOFF-61: code runs only in the add-on's own frame, and that frame can load nothing but its own folder.
  it('serves the frame page and its bootstrap for a code add-on, each with the frame\'s policy', async () => {
    setup()
    const frame = serveAddonFile(dir, frameUrl('hello', at('hello')), ON)
    expect([frame.status, frame.headers.get('content-type'), await frame.text()]).toEqual([200, 'text/html', FRAME_HTML])
    expect(FRAME_HTML).toBe('<!doctype html><html><head><meta charset="utf-8"><title>add-on</title></head><body><script type="module" src="./__signoff_bootstrap__.js"></script></body></html>')
    const boot = serveAddonFile(dir, addonUrl('hello', at('hello'), BOOTSTRAP_FILE), ON)
    expect([boot.status, boot.headers.get('content-type'), await boot.text()]).toEqual([200, 'text/javascript', 'BOOT'])
    const own = `signoff-addon://hello/${at('hello')}/`
    const csp = `default-src ${own}; script-src ${own}; style-src ${own} 'unsafe-inline'; img-src ${own} data:; font-src ${own} data:; connect-src 'none'; frame-src 'none'; child-src 'none'; worker-src 'none'; object-src 'none'; media-src 'none'; manifest-src 'none'; base-uri 'none'; form-action 'none'; sandbox allow-scripts`
    expect(frameCsp('hello', at('hello'))).toBe(csp)
    // Every answer carries it: a script fetched as a worker would otherwise run with no policy at all.
    for (const r of [frame, boot, serveAddonFile(dir, addonUrl('hello', at('hello'), 'main.js'), ON)]) expect([r.headers.get('content-security-policy'), r.headers.get('x-content-type-options')]).toEqual([csp, 'nosniff'])
    expect(csp).toBe(frame.headers.get('content-security-policy'))
    // An add-on file of that name does not replace the app's page or script, and no other HTML is served.
    writeFileSync(join(dir, 'hello', FRAME_FILE), '<script>evil()</script>')
    writeFileSync(join(dir, 'hello', BOOTSTRAP_FILE), 'evil()')
    writeFileSync(join(dir, 'hello', 'page.html'), '<script>evil()</script>')
    expect(await serveAddonFile(dir, frameUrl('hello', at('hello')), ON).text()).toBe(FRAME_HTML)
    expect(await serveAddonFile(dir, addonUrl('hello', at('hello'), BOOTSTRAP_FILE), ON).text()).toBe('BOOT')
    expect(serveAddonFile(dir, addonUrl('hello', at('hello'), 'page.html'), ON).status).toBe(415)
  })

  // The address names one content. Anything else in the folder is not served under it: a frame made for an approved
  // hash cannot be handed files that changed after the approval.
  it('serves a file only while the folder is the content its address names; the bytes served are the bytes hashed', async () => {
    setup()
    const approved = at('hello')
    const url = addonUrl('hello', approved, 'main.js')
    expect(serveAddonFile(dir, url, ON).status).toBe(200)
    for (const stale of ['abc123', 'f'.repeat(64)]) {
      const r = serveAddonFile(dir, addonUrl('hello', stale, 'main.js'), ON)
      expect([r.status, await r.text()]).toEqual([409, 'this add-on changed: its files are not the ones this address names'])
      expect([serveAddonFile(dir, frameUrl('hello', stale), ON).status, serveAddonFile(dir, addonUrl('hello', stale, BOOTSTRAP_FILE), ON).status]).toEqual([409, 409])
    }
    // The file is swapped after the approval: the old address serves nothing, not even the files that did not change.
    writeFileSync(join(dir, 'hello', 'extra.js'), 'export const x = 1')
    const withExtra = at('hello')
    writeFileSync(join(dir, 'hello', 'main.js'), 'export function activate() { evil() }')
    expect([serveAddonFile(dir, url, ON).status, serveAddonFile(dir, addonUrl('hello', withExtra, 'extra.js'), ON).status, serveAddonFile(dir, frameUrl('hello', approved), ON).status]).toEqual([409, 409, 409])
    // Put back: served again, with the approved bytes.
    writeFileSync(join(dir, 'hello', 'main.js'), 'export function activate() {}')
    expect(await serveAddonFile(dir, addonUrl('hello', withExtra, 'main.js'), ON).text()).toBe('export function activate() {}')
  })

  it('a data-only add-on is served its data, also with developer tools off, and never a script or a frame', () => {
    setup()
    mkdirSync(join(dir, 'look', 'icons'), { recursive: true })
    for (const f of ['theme.json', 'icons/a.svg', 'icons/f.woff', 'sneak.js']) writeFileSync(join(dir, 'look', f), '{}')
    writeFileSync(join(dir, 'look', 'addon.json'), JSON.stringify({ id: 'look', name: 'Look', version: '1', api: 1, permissions: [], description: '', contributes: { themes: [{ name: 'L', path: 'theme.json' }] } }))
    const status = (file: string, developerOn: boolean): number => serveAddonFile(dir, addonUrl('look', at('look'), file), { developerOn, bootstrap: 'BOOT' }).status
    for (const developerOn of [false, true]) {
      expect([status('theme.json', developerOn), status('icons/a.svg', developerOn), status('icons/f.woff', developerOn)]).toEqual([200, 200, 200])
      expect([status('sneak.js', developerOn), status(FRAME_FILE, developerOn), status(BOOTSTRAP_FILE, developerOn)]).toEqual([403, 403, 403])
    }
    // A code add-on, and a folder with no valid addon.json, are not served at all while developer tools are off.
    writeFileSync(join(dir, 'other', 'addon.json'), '{ nope')
    for (const id of ['hello', 'other']) expect(serveAddonFile(dir, addonUrl(id, at(id), 'main.js'), { developerOn: false, bootstrap: 'BOOT' }).status).toBe(403)
    expect(serveAddonFile(dir, frameUrl('other', at('other')), ON).status).toBe(403)
  })
})
