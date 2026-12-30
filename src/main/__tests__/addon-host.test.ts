// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { mkdtempSync, readFileSync, statSync, writeFileSync, existsSync } from 'fs'
import { tmpdir } from 'os'
import { dirname, join } from 'path'
import { afterEach, describe, expect, it } from 'vitest'
import { AddonHost, MAX_CRASHES } from '../addon-host'
import { memoryState, settingsTableState, type AddonStateStore } from '../addon-state'
import { fileApprovals, memoryApprovals, type ApprovalStore } from '../addon-approvals'
import { runGit } from '../git-run'
import { openStore } from '../store'
import { optionHeld, relaunchArgs, safeModeFlag } from '../safe-mode'
import { tempAddonsDir, testSeal, wait, writeAddon } from './addon-fixtures'
import { clear, WINDOWS } from './any-system'

// SIGNOFF-59 step 1: the add-on host lists, watches, snapshots, rolls back and undoes.
let host: AddonHost | null = null
let dirs: string[] = []
afterEach(() => {
  host?.close()
  host = null
  for (const d of dirs) clear(dirname(d))
  dirs = []
})
const make = (o: { state?: AddonStateStore; safe?: boolean; onChanged?: () => void; settleMs?: number } = {}): { dir: string; h: AddonHost; state: AddonStateStore; approvals: ApprovalStore } => {
  const dir = tempAddonsDir()
  dirs.push(dir)
  const state = o.state ?? memoryState()
  const approvals = memoryApprovals()
  const seal = testSeal()
  host = new AddonHost(dir, { state, approvals, seal, safeMode: async () => !!o.safe, onChanged: o.onChanged ?? (() => {}), settleMs: o.settleMs })
  return { dir, h: host, state, approvals }
}
// The macOS dialog, answered: Allow, with or without "trust changes".
const allow = (trust = false) => async (): Promise<{ ok: boolean; trust: boolean }> => ({ ok: true, trust })
const log = async (dir: string): Promise<string[]> => (await runGit(dir, ['log', '--format=%s'])).split('\n').filter(Boolean)

describe('add-on host', () => {
  it('makes the folder a git repo with a first commit, once', async () => {
    const { dir, h } = make()
    await h.init()
    await h.init()
    expect(await log(dir)).toEqual(['start: add-ons folder'])
  })

  it('lists add-ons: waiting for you until allowed, then ready with its frame and entry URLs; bad manifests with the reason', async () => {
    const { dir, h } = make()
    await h.init()
    writeAddon(dir, 'hello', 'export function activate() {}')
    writeAddon(dir, 'broken', 'x', { api: 9 })
    let s = await h.list()
    expect(s.safeMode).toBe(false)
    expect(s.addons.map((a) => [a.id, a.status, a.reason])).toEqual([
      ['broken', 'invalid', 'api 9 is not supported (this app supports 1)'],
      ['hello', 'needs-approval', 'needs approval: not allowed yet']
    ])
    await h.review('hello', allow())
    s = await h.list()
    const hello = s.addons[1]
    expect([hello.status, hello.reason, hello.dataOnly, hello.trustChanges]).toEqual(['ready', null, false, false])
    expect(hello.hash).toMatch(/^[a-f0-9]{64}$/)
    expect([hello.entryUrl, hello.frameUrl]).toEqual([`signoff-addon://hello/${hello.hash}/main.js`, `signoff-addon://hello/${hello.hash}/__signoff_frame__.html`])
  })

  it('snapshots an add-on that loaded cleanly, and only that content', async () => {
    const { dir, h } = make()
    await h.init()
    writeAddon(dir, 'hello', 'export function activate() {}')
    const { hash } = (await h.list()).addons[0]
    // Not allowed yet: the window could not have loaded it, so nothing is snapshotted.
    await h.loaded('hello', hash!)
    expect(await log(dir)).toEqual(['start: add-ons folder'])
    await h.review('hello', allow())
    await h.loaded('hello', 'stale-hash')
    expect(await log(dir)).toEqual(['start: add-ons folder'])
    await h.loaded('hello', hash!)
    expect(await log(dir)).toEqual(['snapshot: hello 1.0.0', 'start: add-ons folder'])
    expect((await h.list()).activity.map((e) => [e.id, e.what, e.detail])).toEqual([['hello', 'approved', 'no permissions'], ['hello', 'loaded', 'version 1.0.0']])
  })

  it('undo goes back to the previous snapshot; with unloaded edits, to the last one', async () => {
    const { dir, h } = make()
    await h.init()
    const load = async (): Promise<void> => { await h.loaded('hello', (await h.list()).addons[0].hash!) }
    writeAddon(dir, 'hello', 'export const v = 1; export function activate() {}')
    await h.review('hello', allow(true))
    await load()
    expect((await h.list()).addons[0].canUndo).toBe(false)
    writeAddon(dir, 'hello', 'export const v = 2; export function activate() {}', { version: '2.0.0' })
    writeFileSync(join(dir, 'hello', 'extra.js'), 'export {}')
    await load()
    expect((await h.list()).addons[0].canUndo).toBe(true)
    await h.undo('hello')
    expect(readFileSync(join(dir, 'hello', 'main.js'), 'utf8')).toBe('export const v = 1; export function activate() {}')
    expect(existsSync(join(dir, 'hello', 'extra.js'))).toBe(false)
    // Back at a version that loaded before: no new question.
    const back = (await h.list()).addons[0]
    expect([back.manifest?.version, back.status]).toEqual(['1.0.0', 'ready'])
    expect((await log(dir))[0]).toBe('undo: hello back to 1.0.0')
    // An edit that never loaded: Undo drops it.
    writeAddon(dir, 'hello', 'broken(', { version: '3.0.0' })
    await h.undo('hello')
    expect(readFileSync(join(dir, 'hello', 'main.js'), 'utf8')).toBe('export const v = 1; export function activate() {}')
  })

  it('lists the versions that went live, newest first, and skips the guide examples folder', async () => {
    const { dir, h } = make()
    await h.init()
    const load = async (): Promise<void> => { await h.loaded('hello', (await h.list()).addons.find((a) => a.id === 'hello')!.hash!) }
    writeAddon(dir, 'examples', 'export function activate() {}')
    writeAddon(dir, 'hello', 'export const v = 1; export function activate() {}')
    await h.review('hello', allow(true))
    await load()
    writeAddon(dir, 'hello', 'export const v = 2; export function activate() {}', { version: '2.0.0' })
    await load()
    await h.undo('hello')
    const s = await h.list()
    expect(s.addons.map((a) => a.id)).toEqual(['hello'])
    expect(s.changes.map((c) => [c.id, c.what, c.detail])).toEqual([['hello', 'undo', 'back to 1.0.0'], ['hello', 'snapshot', 'version 2.0.0'], ['hello', 'snapshot', 'version 1.0.0']])
    expect(s.changes.every((c) => Math.abs(c.at - Date.now()) < 60_000)).toBe(true)
  })

  it('a failed start switches the add-on off and puts back its last good snapshot', async () => {
    const { dir, h } = make()
    await h.init()
    writeAddon(dir, 'hello', 'export function activate() {}')
    await h.review('hello', allow())
    await h.loaded('hello', (await h.list()).addons[0].hash!)
    writeAddon(dir, 'hello', 'export function activate() { throw new Error("boom") }', { version: '2.0.0' })
    await h.review('hello', allow())
    expect(await h.crashed('hello', 'boom', 'activate')).toEqual({ disabled: true, rolledBack: true, crashes: 1 })
    expect(readFileSync(join(dir, 'hello', 'main.js'), 'utf8')).toBe('export function activate() {}')
    const a = (await h.list()).addons[0]
    expect([a.status, a.lastError, a.manifest?.version]).toEqual(['disabled', 'boom', '1.0.0'])
  })

  it(`counts runtime crashes; the ${MAX_CRASHES}rd switches it off; never loaded means nothing to roll back`, async () => {
    const { dir, h } = make()
    await h.init()
    writeAddon(dir, 'hello', 'export function activate() {}')
    await h.review('hello', allow())
    expect(await h.crashed('hello', 'e1', 'runtime')).toEqual({ disabled: false, rolledBack: false, crashes: 1 })
    expect(await h.crashed('hello', 'e2', 'runtime')).toEqual({ disabled: false, rolledBack: false, crashes: 2 })
    expect(await h.crashed('hello', 'e3', 'runtime')).toEqual({ disabled: true, rolledBack: false, crashes: 3 })
    expect((await h.list()).addons[0].status).toBe('disabled')
    expect(existsSync(join(dir, 'hello', 'main.js'))).toBe(true)
    await h.setEnabled('hello', true)
    const a = (await h.list()).addons[0]
    expect([a.status, a.crashes]).toEqual(['ready', 0])
  })

  it('breaking the frame\'s rules switches it off at once, with the reason', async () => {
    const { dir, h } = make()
    await h.init()
    writeAddon(dir, 'hello', 'export function activate() {}')
    await h.review('hello', allow())
    expect(await h.crashed('hello', 'it flooded the app with messages', 'abuse')).toEqual({ disabled: true, rolledBack: false, crashes: 1 })
    const s = await h.list()
    expect([s.addons[0].status, s.activity.slice(-2).map((e) => [e.what, e.detail])]).toEqual(['disabled', [['crashed', 'broke the rules: it flooded the app with messages'], ['disabled', 'it flooded the app with messages']]])
  })

  it('a new permission waits for approval; allowing loads it; a further one waits again', async () => {
    const { dir, h } = make()
    await h.init()
    writeAddon(dir, 'reader', 'export function activate() {}', { permissions: ['files.read'] })
    let a = (await h.list()).addons[0]
    expect([a.status, a.reason, a.adds]).toEqual(['needs-approval', 'needs approval: not allowed yet; adds permission files.read', ['files.read']])
    await h.review('reader', allow())
    a = (await h.list()).addons[0]
    expect([a.status, a.adds]).toEqual(['ready', []])
    writeAddon(dir, 'reader', 'export function activate() {}', { permissions: ['files.read', 'process.spawn'] })
    a = (await h.list()).addons[0]
    expect([a.status, a.reason, a.adds]).toEqual(['needs-approval', 'needs approval: addon.json changed; adds permission process.spawn', ['process.spawn']])
  })

  it('keeps switches and settings in the settings table, and approvals in their own file, never in the table', async () => {
    const data = mkdtempSync(join(tmpdir(), 'addon-db-'))
    const db = openStore(join(data, 'board.db'))
    const { dir, h } = make({ state: settingsTableState(db) })
    await h.init()
    writeAddon(dir, 'hello', 'export function activate() {}')
    // A row a session wrote to approve itself, the way approvals were kept before: it counts for nothing.
    db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').run('addons', JSON.stringify({ approved: { hello: ['files.read', 'process.spawn'] }, approvedPrograms: { hello: ['sh -c x'] }, approvals: { hello: { hashes: ['x'] } } }))
    expect((await h.list()).addons[0].status).toBe('needs-approval')
    const file = join(data, 'addon-approvals.json')
    const kept = fileApprovals(file)
    const seal = testSeal()
    const onDisk = new AddonHost(dir, { state: settingsTableState(db), approvals: kept, seal, safeMode: async () => false, onChanged: () => {} })
    await onDisk.review('hello', allow())
    await onDisk.setEnabled('hello', false)
    await onDisk.setSetting('hello', 'greeted', 2)
    expect(Object.keys(JSON.parse((db.prepare('SELECT value FROM settings WHERE key = ?').get('addons') as { value: string }).value)).sort()).toEqual(['activity', 'crashes', 'disabled', 'lastError', 'settings'])
    if (!WINDOWS) expect(statSync(file).mode & 0o777).toBe(0o600) // Windows keeps rights another way
    const again = new AddonHost(dir, { state: settingsTableState(db), approvals: fileApprovals(file), seal, safeMode: async () => false, onChanged: () => {} })
    const a = (await again.list()).addons[0]
    expect([a.status, a.settings]).toEqual(['disabled', { greeted: 2 }])
    // A file that cannot be read: nothing counts as approved.
    writeFileSync(file, '{ nope')
    await again.setEnabled('hello', true)
    expect((await again.list()).addons[0].status).toBe('needs-approval')
    await expect(h.setSetting('hello', 'big', 'x'.repeat(70 * 1024))).rejects.toThrow('settings of hello would pass 64 KB')
  })

  it('reports safe mode from its check', async () => {
    const { h } = make({ safe: true })
    expect((await h.list()).safeMode).toBe(true)
  })

  it('watches the folder: an edit tells the window, its own commits do not', async () => {
    let changes = 0
    const { dir, h } = make({ onChanged: () => changes++, settleMs: 100 })
    await h.init()
    writeAddon(dir, 'hello', 'export function activate() {}')
    await h.review('hello', allow(true))
    h.watch()
    await wait(600)
    changes = 0
    await h.loaded('hello', (await h.list()).addons[0].hash!)
    await wait(600)
    expect(changes).toBe(0)
    writeFileSync(join(dir, 'hello', 'main.js'), 'export function activate() { }')
    await wait(800)
    expect(changes).toBe(1)
  })
})

describe('safe mode', () => {
  it('is on with --safe-mode, or when the modifier flags have Option', () => {
    expect(safeModeFlag(['/app', '--safe-mode'])).toBe(true)
    expect(safeModeFlag(['/app'])).toBe(false)
    expect(optionHeld('524288\n')).toBe(true)  // Option
    expect(optionHeld('1572864')).toBe(true)   // Option + Command
    expect(optionHeld('1048576')).toBe(false)  // Command only
    expect(optionHeld('0')).toBe(false)
    expect(optionHeld('garbage')).toBe(false)
  })

  it('relaunches with the flag added or dropped, the rest kept', () => {
    expect(relaunchArgs(['/electron', '.', '--safe-mode'], false)).toEqual(['.'])
    expect(relaunchArgs(['/electron', '.'], true)).toEqual(['.', '--safe-mode'])
  })
})
