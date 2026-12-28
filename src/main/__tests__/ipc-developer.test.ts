// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AddonUpkeep } from '../addon-upkeep'
import type { CoreManager } from '../core-manager'
import { testSeal, writeAddon } from './addon-fixtures'

// SIGNOFF-60: the window's add-on, core, language-server and developer calls, as the main process answers them.
// Electron is faked: handlers are kept by channel, the add-on scheme by its one handler, the dialog answers `answer`.
type Handler = (e: unknown, ...a: unknown[]) => unknown
const handlers = new Map<string, Handler>()
let scheme: ((req: { url: string }) => Response) | null = null
const switches: [string, string][] = []
const appListeners: [string, (e: unknown, contents: unknown) => void][] = []
const quit = vi.fn()
const relaunch = vi.fn()
let answer = 1 // the dialog button pressed: 0 = the action, 1 = Cancel
let checkbox = false // the dialog's checkbox, as left when a button was pressed
const asked: { message: string; buttons: string[]; detail?: string; checkboxLabel?: string; defaultId?: number; cancelId?: number }[] = []
vi.mock('electron', () => ({
  ipcMain: { handle: (channel: string, fn: Handler) => handlers.set(channel, fn) },
  protocol: { handle: (_scheme: string, fn: (req: { url: string }) => Response) => { scheme = fn }, registerSchemesAsPrivileged: () => {} },
  app: { quit, relaunch, commandLine: { appendSwitch: (name: string, value: string) => switches.push([name, value]) }, on: (event: string, fn: (e: unknown, contents: unknown) => void) => appListeners.push([event, fn]) },
  dialog: { showMessageBox: async (...a: unknown[]) => { asked.push(a[a.length - 1] as { message: string; buttons: string[] }); return { response: answer, checkboxChecked: checkbox } } }
}))

// The sender is the window's top frame, as the app's own page is (addons:call checks that).
const mainFrame = {}
const call = async (channel: string, ...a: unknown[]): Promise<unknown> => handlers.get(channel)!({ senderFrame: mainFrame, sender: { mainFrame } }, ...a)
const OFF = 'Developer tools are off. Turn them on in Settings to use add-ons, language servers and your own builds.'
// Every call that only developer tools may make, with arguments that would do something if it went through.
const GATED: [string, ...unknown[]][] = [
  ['addons:setEnabled', 'hello', true], ['addons:review', 'hello', false], ['addons:undo', 'hello'], ['addons:loaded', 'hello', 'abc'],
  ['addons:crashed', 'hello', 'boom', 'runtime'], ['addons:noticeSeen', 'k'], ['addons:call', 'hello', 'settings.set', ['k', 1]], ['addons:call', 'hello', 'files.read', ['/repo', 'a.ts']],
  ['addons:customize'], ['addons:restart', true], ['core:cancel'], ['core:restart'], ['lsp:open', 'hello', 'srv', '/repo'], ['lsp:check', 'hello']
]

let data = ''
let changed: boolean[] = []
let created: string[] = []
let read: string[] = []
const core = { view: vi.fn(async () => ({ exists: false })), cancel: vi.fn(), restart: vi.fn(), ensureCopy: vi.fn(async () => {}) }
const upkeep = { needsFix: vi.fn(() => ({})), recheck: vi.fn(), seen: vi.fn(), crashDisabled: vi.fn() }

// The handlers as index.ts registers them, over a temp data folder. hadAddons: what the first start finds.
async function register(hadAddons: boolean): Promise<void> {
  const { AddonHost } = await import('../addon-host')
  const { AddonBroker } = await import('../addon-broker')
  const { fileApprovals, approvalsFile } = await import('../addon-approvals')
  const { memoryState } = await import('../addon-state')
  const { DeveloperSwitch, developerFile } = await import('../developer-mode')
  const { approvalDialog, registerAddonIpc } = await import('../ipc-addons')
  const { registerDeveloperIpc } = await import('../ipc-developer')
  const { registerLspIpc } = await import('../ipc-lsp')
  const { LspHost } = await import('../lsp-host')
  const { openStore } = await import('../store')
  const developer = new DeveloperSwitch(developerFile(data), () => hadAddons)
  const dir = join(data, 'addons')
  writeAddon(dir, 'hello', 'export function activate() {}')
  // Approvals as the app keeps them: a file in the data folder, written only after the dialog.
  const approvals = fileApprovals(approvalsFile(dir))
  const host = new AddonHost(dir, { state: memoryState(), approvals, seal: testSeal(), safeMode: async () => false, onChanged: () => {}, allowed: () => developer.on() })
  const create = (cwd: string): string => { created.push(cwd); return 'customize-1' }
  const broker = new AddonBroker(host, { readFile: async (root, path) => { read.push(`${root}/${path}`); return 'text' } })
  registerAddonIpc(host, () => {}, openStore(join(data, 'board.db')), create, upkeep as unknown as AddonUpkeep, core as unknown as CoreManager, developer, broker, approvalDialog(() => null))
  registerLspIpc(host, new LspHost({ onEvent: () => {}, allowed: () => developer.on() }), async () => ['/repo'], developer)
  registerDeveloperIpc(developer, () => null, (on) => changed.push(on))
}

beforeEach(() => {
  data = realpathSync(mkdtempSync(join(tmpdir(), 'ipc-dev-')))
  handlers.clear()
  scheme = null
  answer = 1
  asked.length = 0
  changed = []
  created = []
  read = []
  checkbox = false
  vi.clearAllMocks()
})
afterEach(() => rmSync(data, { recursive: true, force: true }))

describe('developer tools off: what the window is told', () => {
  it('every add-on, core and language-server call is refused before it does anything', async () => {
    await register(false)
    for (const [channel, ...a] of GATED) await expect(call(channel, ...a), channel).rejects.toThrow(OFF)
    expect([core.cancel.mock.calls, core.restart.mock.calls, core.ensureCopy.mock.calls, upkeep.seen.mock.calls, quit.mock.calls, relaunch.mock.calls, created, read, asked]).toEqual([[], [], [], [], [], [], [], [], []])
  })

  it('the list is empty with the reason, your copy has no state, and no add-on file is served', async () => {
    await register(false)
    expect(await call('addons:list')).toEqual({ safeMode: false, dir: join(data, 'addons'), addons: [], activity: [], changes: [], off: OFF })
    expect(await call('core:state')).toBeNull()
    expect(core.view).not.toHaveBeenCalled()
    expect(scheme!({ url: 'signoff-addon://hello/abc123/main.js' }).status).toBe(403)
    expect(await call('developer:state')).toEqual({ on: false, migrated: false })
  })

  it('the switch changes only through the macOS dialog; Cancel changes nothing', async () => {
    await register(false)
    expect(await call('developer:ask', true)).toEqual({ on: false, migrated: false })
    expect([asked.map((q) => [q.message, q.buttons]), changed]).toEqual([[['Turn on developer tools?', ['Turn on', 'Cancel']]], []])
    await expect(call('addons:customize')).rejects.toThrow(OFF)
    // Anything but a plain true asks to turn it off, which it already is: nothing is asked.
    expect(await call('developer:ask', 'yes')).toEqual({ on: false, migrated: false })
    expect(asked).toHaveLength(1)
  })

  it('turned on in the dialog: add-ons are listed and served, Customize Signoff opens', async () => {
    await register(false)
    answer = 0
    expect(await call('developer:ask', true)).toEqual({ on: true, migrated: false })
    expect(changed).toEqual([true])
    const listed = (await call('addons:list')) as { off?: string; addons: { id: string }[] }
    expect([listed.off, listed.addons.map((a) => a.id)]).toEqual([undefined, ['hello']])
    const { hash } = ((await call('addons:list')) as { addons: { hash: string }[] }).addons[0]
    expect([scheme!({ url: `signoff-addon://hello/${hash}/main.js` }).status, scheme!({ url: 'signoff-addon://hello/abc123/main.js' }).status]).toEqual([200, 409])
    // The frame's script is the app's own bootstrap, bundled as text.
    expect(await scheme!({ url: `signoff-addon://hello/${hash}/__signoff_bootstrap__.js` }).text()).toBe(readFileSync(join(__dirname, '..', 'addon-frame', 'bootstrap.js'), 'utf8'))
    expect(await call('addons:customize')).toBe('customize-1')
    expect([created, core.ensureCopy.mock.calls.length]).toEqual([[join(data, 'addons')], 1])
    expect(await call('core:state')).toEqual({ exists: false })
    // And off again, also only after the dialog.
    expect(await call('developer:ask', false)).toEqual({ on: false, migrated: false })
    expect([asked.map((q) => q.message), changed]).toEqual([['Turn on developer tools?', 'Turn off developer tools?'], [true, false]])
    await expect(call('addons:review', 'hello', false)).rejects.toThrow(OFF)
  })

  it('an install that already had add-ons keeps working: on from the first start', async () => {
    await register(true)
    expect(await call('developer:state')).toEqual({ on: true, migrated: true })
    expect(((await call('addons:list')) as { addons: unknown[] }).addons).toHaveLength(1)
  })
})

// SIGNOFF-61 (audit C1, M8): a code add-on is allowed only in the macOS dialog, and its calls are decided here.
describe('allowing an add-on, and what its frame may ask', () => {
  type Listed = { addons: { id: string; status: string; ask: boolean; reason: string | null }[] }
  const hello = async (): Promise<Listed['addons'][number]> => ((await call('addons:list')) as Listed).addons[0]

  it('the page has no call that approves: only one that opens the dialog', async () => {
    await register(true)
    expect([...handlers.keys()].filter((c) => /approve/i.test(c))).toEqual([])
    expect(handlers.has('addons:setSetting')).toBe(false)
    const preload = readFileSync(join(__dirname, '..', '..', 'preload', 'index.ts'), 'utf8')
    expect([/addons:approve/.test(preload), /\bapprove:/.test(preload.slice(preload.indexOf('  addons: {'), preload.indexOf('  developer: {')))]).toEqual([false, false])
    const page = ['AddonsView.tsx', 'use-addons.ts', 'window-addons.ts'].map((f) => readFileSync(join(__dirname, '..', '..', 'renderer', 'src', 'addons', f), 'utf8')).join('\n')
    expect(/addons\.approve/.test(page)).toBe(false)
  })

  it('"Not now" (the default button, and Escape) allows nothing; "Allow" allows exactly what was shown', async () => {
    await register(true)
    expect([(await hello()).status, (await hello()).ask]).toEqual(['needs-approval', true])
    expect(await call('addons:review', 'hello', true)).toEqual({ asked: true, approved: false })
    const q = asked[0]
    expect([q.message, q.buttons, q.defaultId, q.cancelId]).toEqual(['Allow the add-on "hello"?', ['Allow', 'Not now'], 1, 1])
    expect(q.detail).toContain('hello (hello), version 1.0.0')
    expect(q.detail).toContain('It asks for no extra permission.')
    expect(q.checkboxLabel).toMatch(/^Trust changes to this add-on/)
    expect([(await hello()).status, (await hello()).ask, existsSync(join(data, 'addon-approvals.json'))]).toEqual(['needs-approval', false, true])
    // The app does not ask about the same version by itself again; the Review button does.
    expect(await call('addons:review', 'hello', true)).toEqual({ asked: false, approved: false })
    expect(asked).toHaveLength(1)
    answer = 0
    expect(await call('addons:review', 'hello', false)).toEqual({ asked: true, approved: true })
    expect((await hello()).status).toBe('ready')
    const kept = JSON.parse(readFileSync(join(data, 'addon-approvals.json'), 'utf8')) as { approvals: Record<string, { hashes: string[]; permissions: string[]; trustChanges: boolean }> }
    expect([kept.approvals.hello.hashes.length, kept.approvals.hello.permissions, kept.approvals.hello.trustChanges]).toEqual([1, [], false])
  })

  it('a frame\'s call is refused in main without the approved permission, and only the top frame may forward one', async () => {
    await register(true)
    // Not allowed yet: nothing of it may call.
    await expect(call('addons:call', 'hello', 'settings.set', ['k', 1])).rejects.toThrow('add-on hello is needs-approval')
    answer = 0
    await call('addons:review', 'hello', false)
    await expect(call('addons:call', 'hello', 'files.read', ['/repo', 'a.ts'])).rejects.toThrow('hello needs permission files.read')
    await expect(call('addons:call', 'hello', 'process.checkLanguageServers', [])).rejects.toThrow('hello needs permission process.spawn')
    await expect(call('addons:call', 'hello', 'terminal.spawnShell', [])).rejects.toThrow('add-ons have no call terminal.spawnShell')
    await expect(call('addons:call', '../hello', 'settings.set', ['k', 1])).rejects.toThrow('addons:call needs the add-on id')
    await expect(call('addons:call', 'nobody', 'settings.set', ['k', 1])).rejects.toThrow('no add-on nobody')
    expect(read).toEqual([])
    expect(await call('addons:call', 'hello', 'settings.set', ['k', 1])).toBeUndefined()
    // From a frame inside the page (an add-on's own frame, if it ever had a bridge): refused.
    const frame = {}
    await expect(handlers.get('addons:call')!({ senderFrame: frame, sender: { mainFrame } }, 'hello', 'settings.set', ['k', 2])).rejects.toThrow('refused addons:call')
    const listed = (await call('addons:list')) as { addons: { settings: unknown }[]; activity: { id: string; what: string; detail: string }[] }
    expect(listed.addons[0].settings).toEqual({ k: 1 })
    // Each refusal is in the Activity list, once per add-on and call.
    expect(listed.activity.filter((e) => e.what === 'refused').map((e) => [e.id, e.detail])).toEqual([
      ['hello', 'settings.set: add-on hello is needs-approval'], ['hello', 'files.read: hello needs permission files.read'],
      ['hello', 'process.checkLanguageServers: hello needs permission process.spawn'], ['nobody', 'settings.set: no add-on nobody']
    ])
  })

  it('before the app is ready: the switches add-on frames rely on are set', async () => {
    const { ADDON_FRAME_SWITCHES, registerAddonSchemePrivileges } = await import('../ipc-addons')
    switches.length = 0
    appListeners.length = 0
    registerAddonSchemePrivileges()
    expect(switches).toEqual(ADDON_FRAME_SWITCHES.map(([n, v]) => [n, v]))
    expect(switches).toEqual([
      ['host-resolver-rules', 'MAP * ~NOTFOUND, EXCLUDE localhost'], ['proxy-server', 'http://127.0.0.1:9'], ['proxy-bypass-list', 'localhost;127.0.0.1;[::1]'],
      ['enable-blink-features', 'BlockingFocusWithoutUserActivation']
    ])
    // And every window, as it is made, gets the WebRTC policy.
    const policies: string[] = []
    expect(appListeners.map(([event]) => event)).toEqual(['web-contents-created'])
    appListeners[0][1]({}, { setWebRTCIPHandlingPolicy: (p: string) => policies.push(p) })
    expect(policies).toEqual(['disable_non_proxied_udp'])
  })
})

// One shape for the switch (shared/developer-state.ts): what main answers is what the window reads.
describe('developer:state, as the window reads it', () => {
  it('reads main\'s answer as it is, for off, on and migrated; anything else is off', async () => {
    const { readDeveloperState, DEVELOPER_UNREAD } = await import('../../renderer/src/ide/developer-mode')
    await register(false)
    expect(readDeveloperState(await call('developer:state'))).toEqual({ on: false, migrated: false })
    answer = 0
    expect(readDeveloperState(await call('developer:ask', true))).toEqual({ on: true, migrated: false })
    handlers.clear()
    rmSync(join(data, 'developer-tools.json'))
    await register(true)
    expect(readDeveloperState(await call('developer:state'))).toEqual({ on: true, migrated: true })
    for (const unclear of [true, 'on', 1, null, undefined, {}, { on: 'yes' }, { developerMode: true }, { enabled: true }]) expect(readDeveloperState(unclear), String(unclear)).toEqual(DEVELOPER_UNREAD)
  })
})

describe('a build request left for the app', () => {
  it('is taken either way, and builds only while developer tools are on', async () => {
    const { openStore } = await import('../store')
    const { pendingCoreBuild, requestCoreBuild, takeCoreBuildWhen } = await import('../core-state')
    const db = openStore(join(data, 'board.db'))
    expect(takeCoreBuildWhen(db, true)).toBe('none')
    requestCoreBuild(db, 1)
    expect([takeCoreBuildWhen(db, false), pendingCoreBuild(db)]).toEqual(['ignored', null])
    requestCoreBuild(db, 2)
    expect([takeCoreBuildWhen(db, true), pendingCoreBuild(db)]).toEqual(['build', null])
  })
})
