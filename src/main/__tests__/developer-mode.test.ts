// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { dirname, join } from 'path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { AddonHost } from '../addon-host'
import { addonFolders } from '../addon-manifest'
import { addonUrl, serveAddonFile } from '../addon-scheme'
import { folderHash } from '../addon-manifest'
import { memoryState } from '../addon-state'
import { askToSetDeveloper, DEVELOPER_OFF, developerFile, developerOn, developerQuestion, DeveloperSwitch, requireDeveloperFor } from '../developer-mode'
import { LspHost, type ServerRef } from '../lsp-host'
import { allowsAll, anySeal, writeAddon } from './addon-fixtures'

// SIGNOFF-60: developer tools (add-ons, language servers, Customize Signoff, your own build) are off unless you
// turn them on, and the main process refuses them while off.
let data = ''
const at = (): Date => new Date('2026-12-24T10:00:00Z')
const start = (): DeveloperSwitch => new DeveloperSwitch(developerFile(data), () => addonFolders(join(data, 'addons')).length > 0, at)
const record = (): unknown => JSON.parse(readFileSync(developerFile(data), 'utf8'))

beforeEach(() => { data = realpathSync(mkdtempSync(join(tmpdir(), 'dev-mode-'))) })
afterEach(() => rmSync(data, { recursive: true, force: true }))

describe('the developer switch', () => {
  it('a new install starts off, and the file is written so a later start does not look for add-ons again', () => {
    expect(start().state()).toEqual({ on: false, migrated: false })
    expect(record()).toEqual({ on: false, migrated: false, changedAt: '2026-12-24T10:00:00.000Z' })
    // An add-on folder dropped in afterwards (by a session, by anyone) does not switch it on.
    writeAddon(join(data, 'addons'), 'late', 'export function activate() {}')
    expect(start().state()).toEqual({ on: false, migrated: false })
    expect(developerOn(data)).toBe(false)
  })

  it('an install that already had add-ons starts on, once, and says it was migrated', () => {
    writeAddon(join(data, 'addons'), 'mine', 'export function activate() {}')
    const first = start()
    expect(first.state()).toEqual({ on: true, migrated: true })
    expect(developerOn(data)).toBe(true)
    // Turned off by you: it stays off at the next start, although the add-on is still there.
    expect(first.set(false)).toEqual({ on: false, migrated: false })
    expect(start().state()).toEqual({ on: false, migrated: false })
  })

  it('is read once: a file changed while the app runs does nothing until the next start', () => {
    const running = start()
    writeFileSync(developerFile(data), JSON.stringify({ on: true, migrated: false, changedAt: 'x' }))
    expect(running.on()).toBe(false)
    expect(() => running.require()).toThrow(DEVELOPER_OFF)
    expect(start().on()).toBe(true)
  })

  it('a file that cannot be read counts as off, and is not taken for a first start', () => {
    writeAddon(join(data, 'addons'), 'mine', 'export function activate() {}')
    writeFileSync(developerFile(data), '{ not json')
    expect(start().state()).toEqual({ on: false, migrated: false })
    expect(developerOn(data)).toBe(false)
    expect(readFileSync(developerFile(data), 'utf8')).toBe('{ not json')
    // Anything but a true "on" is off.
    writeFileSync(developerFile(data), JSON.stringify({ on: 'yes' }))
    expect(start().on()).toBe(false)
  })

  it('changes only after you agree in the dialog; the same value asks nothing', async () => {
    const sw = start()
    const asked: boolean[] = []
    const confirm = (answer: boolean) => async (on: boolean): Promise<boolean> => { asked.push(on); return answer }
    expect(await askToSetDeveloper(sw, true, confirm(false))).toEqual({ state: { on: false, migrated: false }, changed: false })
    expect(record()).toMatchObject({ on: false })
    expect(await askToSetDeveloper(sw, true, confirm(true))).toEqual({ state: { on: true, migrated: false }, changed: true })
    expect(record()).toMatchObject({ on: true })
    expect(await askToSetDeveloper(sw, true, confirm(true))).toEqual({ state: { on: true, migrated: false }, changed: false })
    expect(asked).toEqual([true, true])
    expect([developerQuestion(true).yes, developerQuestion(false).yes]).toEqual(['Turn on', 'Turn off'])
  })

  it('refuses a Claude session in the add-ons folder or your copy of the app while off', () => {
    const folders = [join(data, 'addons'), join(data, 'core')]
    const off = start()
    expect(() => requireDeveloperFor(off, folders, join(data, 'addons'))).toThrow(`Customize Signoff works in ${join(data, 'addons')} and needs developer tools. Turn them on in Settings.`)
    expect(() => requireDeveloperFor(off, folders, join(data, 'core', 'src'))).toThrow('needs developer tools')
    expect(() => requireDeveloperFor(off, folders, join(data, 'addons-notes'))).not.toThrow()
    expect(() => requireDeveloperFor(off, folders, '/work/repo')).not.toThrow()
    off.set(true)
    expect(() => requireDeveloperFor(off, folders, join(data, 'addons'))).not.toThrow()
  })
})

describe('with developer tools off, the main process', () => {
  it('lists no add-on, says why, and changes nothing', async () => {
    const dir = join(data, 'addons')
    writeAddon(dir, 'hello', 'export function activate() {}')
    let on = false
    const host = new AddonHost(dir, { state: memoryState(), approvals: allowsAll(dir), seal: anySeal, safeMode: async () => false, onChanged: () => {}, allowed: () => on })
    expect(await host.list()).toEqual({ safeMode: false, dir, addons: [], activity: [], changes: [], off: DEVELOPER_OFF })
    expect(await host.changes()).toEqual([])
    await expect(host.init()).rejects.toThrow(DEVELOPER_OFF)
    await expect(host.review('hello', async () => ({ ok: true, trust: true }))).rejects.toThrow(DEVELOPER_OFF)
    await expect(host.running('hello')).rejects.toThrow('no add-on hello')
    await expect(host.crashed('hello', 'x', 'runtime')).rejects.toThrow(DEVELOPER_OFF)
    await expect(host.setEnabled('hello', true)).rejects.toThrow(DEVELOPER_OFF)
    await expect(host.loaded('hello', 'abc')).rejects.toThrow(DEVELOPER_OFF)
    await expect(host.setSetting('hello', 'k', 1)).rejects.toThrow(DEVELOPER_OFF)
    expect(() => host.watch()).toThrow(DEVELOPER_OFF)
    expect(existsSync(join(dir, '.git'))).toBe(false)
    // Turned on: the same host lists it.
    on = true
    await host.init()
    const listed = await host.list()
    expect([listed.off, listed.addons.map((a) => [a.id, a.status])]).toEqual([undefined, [['hello', 'ready']]])
    host.close()
  })

  it('serves no add-on file', async () => {
    const dir = join(data, 'addons')
    writeAddon(dir, 'hello', 'export function activate() {}')
    const url = addonUrl('hello', folderHash(join(dir, 'hello')), 'main.js')
    const refused = serveAddonFile(dir, url, { developerOn: false, bootstrap: '' })
    expect([refused.status, await refused.text()]).toEqual([403, 'add-ons are off'])
    expect(serveAddonFile(dir, url, { developerOn: true, bootstrap: '' }).status).toBe(200)
  })

  it('starts no language server', async () => {
    const spawned: string[] = []
    const lsp = new LspHost({ onEvent: () => {}, allowed: () => false, spawn: (program) => { spawned.push(program.path); throw new Error('must not start') } })
    const ref: ServerRef = { addonId: 'servers', hash: 'h1', spec: { id: 'fake', languages: ['ruby'], command: 'fake-lsp', args: [] }, program: { path: '/approved/fake-lsp', args: [] } }
    mkdirSync(join(data, 'repo'))
    await expect(lsp.open(ref, join(data, 'repo'))).rejects.toThrow(DEVELOPER_OFF)
    expect([spawned, lsp.running()]).toEqual([[], []])
    expect(dirname(developerFile(data))).toBe(data)
  })
})
