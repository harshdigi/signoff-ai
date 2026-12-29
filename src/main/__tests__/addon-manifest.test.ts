// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { describe, expect, it } from 'vitest'
import { checkManifest, folderHash, manifestKey, readManifest } from '../addon-manifest'
import { addonKindAllowed, CODE_ADDONS_NEED_DEVELOPER_TOOLS, isDataOnly } from '../../shared/addon-kind'
import type { AddonManifest } from '../../shared/addon-api'

// SIGNOFF-59 step 1: addon.json is checked strictly; a bad one is not loaded and says why.
const folder = (): string => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'manifest-')))
  const f = join(root, 'hello')
  mkdirSync(f)
  writeFileSync(join(f, 'main.js'), 'export function activate() {}')
  return f
}
const good = { id: 'hello', name: 'Hello', version: '1.0.0', api: 1, entry: 'main.js', permissions: ['files.read'], description: 'hi' }
const reason = (raw: unknown, f = folder()): string => {
  const r = checkManifest(raw, f, 'hello')
  return r.ok ? 'ok' : r.reason
}

describe('add-on manifest', () => {
  it('accepts a good manifest as it is', () => {
    const f = folder()
    expect(checkManifest(good, f, 'hello')).toEqual({ ok: true, manifest: good })
  })

  it('refuses an id that is not a slug, or not its folder name', () => {
    expect(reason({ ...good, id: 'Hello World' })).toBe('id must be a slug: lowercase letters, digits and dashes')
    expect(reason({ ...good, id: '../hello' })).toBe('id must be a slug: lowercase letters, digits and dashes')
    expect(reason({ ...good, id: 'other' })).toBe('id "other" must match its folder name "hello"')
    expect(reason({ ...good, id: 'examples' })).toBe('"examples" is reserved: pick another id')
  })

  it('refuses an api version this app does not support', () => {
    expect(reason({ ...good, api: 2 })).toBe('api 2 is not supported (this app supports 1)')
    expect(reason({ ...good, api: '1' })).toBe('api 1 is not supported (this app supports 1)')
  })

  it('refuses an entry outside the folder, by ../ or by a link', () => {
    expect(reason({ ...good, entry: '../main.js' })).toBe('entry must be inside the add-on folder')
    expect(reason({ ...good, entry: '/etc/passwd.js' })).toBe('entry must be inside the add-on folder')
    const f = folder()
    const outside = join(f, '..', 'outside.js')
    writeFileSync(outside, 'export function activate() {}')
    symlinkSync(outside, join(f, 'linked.js'))
    expect(reason({ ...good, entry: 'linked.js' }, f)).toBe('entry must be inside the add-on folder')
  })

  it('refuses an entry that is not JavaScript or does not exist', () => {
    expect(reason({ ...good, entry: 'main.ts' })).toBe('entry must be a .js or .mjs file')
    expect(reason({ ...good, entry: 'missing.js' })).toBe('entry missing.js does not exist')
  })

  it('refuses unknown permissions and missing fields', () => {
    expect(reason({ ...good, permissions: ['network'] })).toBe('unknown permission network')
    expect(reason({ ...good, permissions: 'files.read' })).toBe('permissions must be a list of names')
    expect(reason({ ...good, name: '' })).toBe('name is missing')
    expect(reason({ ...good, description: undefined })).toBe('description is missing')
    expect(reason([])).toBe('addon.json must be an object')
  })

  // SIGNOFF-61: an add-on without an entry is data only. Nothing of it runs, so it may ask for nothing.
  it('tells a data-only add-on (no entry, JSON contributions) from a code add-on', () => {
    const f = folder()
    writeFileSync(join(f, 'dark.json'), '{}')
    const look: AddonManifest = { id: 'hello', name: 'Hello', version: '1.0.0', api: 1, permissions: [], description: 'hi', contributes: { themes: [{ name: 'Dark', path: 'dark.json', use: 'dark' }] } }
    const r = checkManifest(look, f, 'hello')
    expect(r).toEqual({ ok: true, manifest: look })
    expect([isDataOnly(look), isDataOnly(good), isDataOnly({ ...look, entry: 'main.js' })]).toEqual([true, false, false])
    // The one switch: code add-ons need developer tools, data-only add-ons never do.
    expect(CODE_ADDONS_NEED_DEVELOPER_TOOLS).toBe(true)
    expect([addonKindAllowed(look, false), addonKindAllowed(look, true), addonKindAllowed(good, false), addonKindAllowed(good, true)]).toEqual([true, true, false, true])
    // A code add-on may carry data too; it is still a code add-on.
    expect(checkManifest({ ...good, contributes: look.contributes }, f, 'hello')).toEqual({ ok: true, manifest: { ...good, contributes: look.contributes } })
    expect(reason({ ...look, contributes: undefined }, f)).toBe('entry is missing (an add-on without code needs contributes)')
    expect(reason({ ...look, entry: '' }, f)).toBe('entry is missing')
    expect(reason({ ...look, permissions: ['files.read'] }, f)).toBe('an add-on without an entry is data only: it cannot ask for permissions or language servers')
  })

  it('contributes names JSON files inside the folder, and nothing else', () => {
    const f = folder()
    writeFileSync(join(f, 'dark.json'), '{}')
    writeFileSync(join(f, 'big.json'), 'x'.repeat(2 * 1024 * 1024 + 1))
    writeFileSync(join(f, '..', 'outside.json'), '{}')
    symlinkSync(join(f, '..', 'outside.json'), join(f, 'linked.json'))
    const base = { id: 'hello', name: 'Hello', version: '1.0.0', api: 1, permissions: [], description: 'hi' }
    const why = (contributes: unknown): string => reason({ ...base, contributes }, f)
    expect(why({ themes: [{ name: 'D', path: 'dark.json' }], iconThemes: [{ path: 'dark.json' }], languages: [{ id: 'toml', extensions: ['.toml'], grammar: { scopeName: 'source.toml', path: 'dark.json' }, configuration: 'dark.json' }] })).toBe('ok')
    expect(why({})).toBe('contributes is empty')
    expect(why([])).toBe('contributes must be an object')
    expect(why({ scripts: [] })).toBe('contributes: unknown kind scripts')
    expect(why({ themes: [{ name: 'D', path: '../outside.json' }] })).toBe('theme D must be inside the add-on folder')
    expect(why({ themes: [{ name: 'D', path: 'linked.json' }] })).toBe('theme D must be inside the add-on folder')
    expect(why({ themes: [{ name: 'D', path: 'main.js' }] })).toBe('theme D must be a .json file')
    expect(why({ themes: [{ name: 'D', path: 'gone.json' }] })).toBe('theme D does not exist')
    expect(why({ themes: [{ name: 'D', path: 'big.json' }] })).toBe('theme D is larger than 2 MB')
    expect(why({ themes: [{ name: 'D', path: 'dark.json', use: 'both' }] })).toBe('theme D: use must be "dark" or "light"')
    expect(why({ iconThemes: [{ path: 'icons.js' }] })).toBe('icon theme must be a .json file')
    expect(why({ languages: [{ id: 'toml', extensions: '.toml' }] })).toBe('language toml: extensions must be a list of file endings')
    expect(why({ languages: [{ id: 'toml', extensions: [], grammar: { path: 'dark.json' } }] })).toBe('language toml: grammar needs a scopeName')
  })

  it('an approval is about addon.json but its version and description; the folder hash is the full SHA-256', () => {
    const f = folder()
    const m = { ...good, permissions: ['files.read' as const] }
    expect(manifestKey(m)).toBe(manifestKey({ ...m, version: '9.9.9', description: 'other words' }))
    for (const changed of [{ ...m, permissions: [] }, { ...m, name: 'Other' }, { ...m, entry: 'other.js' }, { ...m, permissions: ['files.read' as const, 'process.spawn' as const] }]) expect(manifestKey(changed)).not.toBe(manifestKey(m))
    const before = folderHash(f)
    expect(before).toMatch(/^[a-f0-9]{64}$/)
    writeFileSync(join(f, 'main.js'), 'export function activate() { }')
    expect(folderHash(f)).not.toBe(before)
  })

  it('reads addon.json from the folder, and says when it is missing or broken', () => {
    const f = folder()
    expect(readManifest(f, 'hello')).toEqual({ ok: false, reason: 'no addon.json' })
    writeFileSync(join(f, 'addon.json'), '{ nope')
    const r = readManifest(f, 'hello')
    expect(r.ok).toBe(false)
    expect(!r.ok && r.reason.startsWith('addon.json is not valid JSON:')).toBe(true)
    writeFileSync(join(f, 'addon.json'), JSON.stringify(good))
    expect(readManifest(f, 'hello')).toEqual({ ok: true, manifest: good })
  })
})
