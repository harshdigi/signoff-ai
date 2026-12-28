// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { dirname, join } from 'path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AddonHost, type ConfirmApproval } from '../addon-host'
import { AddonBroker } from '../addon-broker'
import { memoryApprovals, type ApprovalStore } from '../addon-approvals'
import { memoryState, type AddonStateStore } from '../addon-state'
import { runGit } from '../git-run'
import { AddonRuntime } from '../../renderer/src/addons/runtime'
import { AddonRegistry, CardStore, editorTheme, fileIconFor } from '../../renderer/src/addons/registry'
import { contribute, EventBus, Scope, type EditorPort } from '../../renderer/src/addons/signoff-api'
import { FrameSession, type SessionDeps } from '../../renderer/src/addons/frame-broker'
import { ACTIVATE_TIMEOUT_MS, HEARTBEAT_MISSES, HEARTBEAT_MS, MAX_BAD_MESSAGES, RATE_LIMIT, type HostMessage } from '../../renderer/src/addons/frame-protocol'
import { matchChord, parseAddonChord, parseChord } from '../../renderer/src/addons/chords'
import { boardEvents } from '../../renderer/src/addons/board-events'
import { nodeFrame, realTimers, type NodeFrame } from './addon-frame-rig'
import { tempAddonsDir, testSeal, writeAddon } from './addon-fixtures'
import type { AddonInfo, Disposable } from '../../shared/addon-api'

// SIGNOFF-59 steps 1-2 and SIGNOFF-61: the window's runtime against a real host and folder. Each code add-on runs
// behind the real frame bootstrap and the real page-side session, joined by a MessageChannel (addon-frame-rig.ts);
// its calls for files, programs and settings go through the real main-process broker.
type Rig = {
  dir: string; host: AddonHost; runtime: AddonRuntime; registry: AddonRegistry; events: EventBus; cards: CardStore; notices: string[]
  state: AddonStateStore; approvals: ApprovalStore; frames: Map<string, NodeFrame>; themes: string[]; languages: string[]; developer: { on: boolean }
  sync: () => Promise<void>; allow: (id: string, trust?: boolean) => Promise<void>
}
let rigs: Rig[] = []
afterEach(async () => {
  for (const r of rigs) {
    await r.runtime.stopAll()
    rmSync(dirname(r.dir), { recursive: true, force: true })
  }
  rigs = []
  delete (globalThis as Record<string, unknown>).addonLog
})
const builtinIconTheme = async (): Promise<{ raw: unknown; assetUrl: (p: string) => string | null }> => ({ raw: { iconDefinitions: {} }, assetUrl: () => null })
const yes = (trust = false): ConfirmApproval => async () => ({ ok: true, trust })

async function rig(): Promise<Rig> {
  const dir = tempAddonsDir()
  const state = memoryState()
  const approvals = memoryApprovals()
  const developer = { on: true }
  const host = new AddonHost(dir, { state, approvals, seal: testSeal(), safeMode: async () => false, onChanged: () => {}, allowed: () => developer.on })
  await host.init()
  const broker = new AddonBroker(host, { readFile: async (root, path) => `${root}/${path}` })
  const registry = new AddonRegistry()
  const events = new EventBus()
  const cards = new CardStore()
  const notices: string[] = []
  const themes: string[] = []
  const languages: string[] = []
  const editor: EditorPort = {
    registerTheme: (name) => { themes.push(name); return { dispose: () => { themes.splice(themes.indexOf(name), 1) } } },
    registerLanguage: (l) => { languages.push(l.id); return { dispose: () => { languages.splice(languages.indexOf(l.id), 1) } } }
  }
  const deps: Omit<SessionDeps, 'timers' | 'heartbeat'> = { registry, events, cards, editor, builtinIconTheme, call: (id, method, args) => broker.call(id, method, args) }
  const frames = new Map<string, NodeFrame>()
  const runtime = new AddonRuntime({
    openFrame: (info, hooks) => {
      const f = nodeFrame(dir, info, deps, hooks)
      frames.set(info.id, f)
      return f.session
    },
    // As window-addons.ts applies them, with main's own reading of the files.
    applyData: async (info: AddonInfo): Promise<Disposable> => {
      const data = await host.data(info.id)
      const scope = new Scope(() => {})
      const c = contribute(info.id, deps)
      for (const t of data.themes) scope.track(c.editorTheme(t.name, t.data, t.use))
      for (const t of data.iconThemes) scope.track(c.iconTheme(t.theme, t.assetBaseUrl))
      for (const l of data.languages) scope.track(c.language(l))
      return scope
    },
    host: { loaded: (id, hash) => host.loaded(id, hash), crashed: (id, m, p) => host.crashed(id, m, p) },
    notify: (t) => notices.push(t)
  })
  const r: Rig = {
    dir, host, runtime, registry, events, cards, notices, state, approvals, frames, themes, languages, developer,
    sync: async () => runtime.sync(await host.list()),
    allow: async (id, trust = false) => { await host.review(id, yes(trust)) }
  }
  rigs.push(r)
  return r
}
const addonLog = (): string[] => ((globalThis as Record<string, unknown>).addonLog as string[] | undefined) ?? []
const LOGGING = (tag: string): string => `
globalThis.addonLog = globalThis.addonLog ?? []
export function activate(signoff) {
  globalThis.addonLog.push('activate ${tag}')
  signoff.commands.register('c', 'Command ${tag}', () => {})
  signoff.events.on('fileOpened', () => globalThis.addonLog.push('opened ${tag}'))
}
export function deactivate() { globalThis.addonLog.push('deactivate ${tag}') }
`
const eventually = (check: () => void): Promise<void> => vi.waitFor(check, { timeout: 5000, interval: 20 })

describe('add-on runtime', () => {
  it('loads the example add-on end to end: command, side view, Ruby icon, settings, snapshot', async () => {
    const r = await rig()
    cpSync(join(__dirname, '..', 'addon-examples', 'hello'), join(r.dir, 'hello'), { recursive: true })
    await r.allow('hello')
    await r.sync()
    expect(r.runtime.ids()).toEqual(['hello'])
    expect(r.registry.list('commands').map((c) => [c.addon, c.id, c.title])).toEqual([['hello', 'hello.say', 'Hello: say hello']])
    expect(r.registry.list('sideViews').map((v) => [v.addon, v.view])).toEqual([['hello', { id: 'hello', title: 'Hello' }]])
    // The provider runs in the frame: the first look asks, the answer arrives a moment later and is kept.
    expect(fileIconFor(r.registry, 'app/models/user.rb', false)).toBeNull()
    await eventually(() => expect(fileIconFor(r.registry, 'app/models/user.rb', false)?.startsWith('data:image/svg+xml;charset=utf-8,%3Csvg')).toBe(true))
    expect([fileIconFor(r.registry, 'src/a.ts', false), fileIconFor(r.registry, 'app/x.rb', true)]).toEqual([null, null])
    // The side view is drawn in the frame's own document, on an element the frame made.
    const { session, document } = r.frames.get('hello')!
    const handle = r.registry.list('sideViews')[0].handle
    session.showView(handle)
    await eventually(() => expect(document.made.map((e) => e.textContent)).toEqual(['Hello from an add-on. Greeted 0 times.']))
    session.hideView(handle)
    await eventually(() => expect([document.made[0].textContent, document.made[0].removed]).toEqual(['', true]))
    r.registry.list('commands')[0].run()
    await eventually(() => expect(r.state.read().settings.hello).toEqual({ greeted: 1 }))
    expect((await runGit(r.dir, ['log', '--format=%s'])).split('\n')[0]).toBe('snapshot: hello 1.0.0')
  })

  it('no code add-on loads until you allowed it in the dialog, also one that asks for no permission', async () => {
    const r = await rig()
    writeAddon(r.dir, 'plain', LOGGING('v1'))
    await r.sync()
    expect([r.runtime.ids(), addonLog()]).toEqual([[], []])
    const a = (await r.host.list()).addons[0]
    expect([a.status, a.reason, a.ask]).toEqual(['needs-approval', 'needs approval: not allowed yet', true])
    // "Not now": still waiting, and the app does not ask about this version by itself again.
    expect(await r.host.review('plain', async () => ({ ok: false, trust: false }), true)).toEqual({ asked: true, approved: false })
    expect(await r.host.review('plain', yes(), true)).toEqual({ asked: false, approved: false })
    await r.sync()
    expect(r.runtime.ids()).toEqual([])
    await r.allow('plain')
    await r.sync()
    expect([r.runtime.ids(), addonLog()]).toEqual([['plain'], ['activate v1']])
  })

  it('a changed add-on waits again; one whose changes you trust reloads: deactivate runs and its parts are removed first', async () => {
    const r = await rig()
    writeAddon(r.dir, 'logger', LOGGING('v1'))
    await r.allow('logger')
    await r.sync()
    writeAddon(r.dir, 'logger', LOGGING('v2'), { version: '2.0.0' })
    await r.sync()
    expect([r.runtime.ids(), addonLog(), r.registry.list('commands')]).toEqual([[], ['activate v1', 'deactivate v1'], []])
    expect((await r.host.list()).addons[0].reason).toBe('needs approval: its files changed')
    await r.allow('logger', true)
    await r.sync()
    writeAddon(r.dir, 'logger', LOGGING('v3'), { version: '3.0.0' })
    await r.sync()
    expect(addonLog()).toEqual(['activate v1', 'deactivate v1', 'activate v2', 'deactivate v2', 'activate v3'])
    expect(r.registry.list('commands').map((c) => c.title)).toEqual(['Command v3'])
    r.events.emit('fileOpened', { root: '/r', path: 'a.ts' })
    await eventually(() => expect(addonLog().slice(-1)).toEqual(['opened v3']))
    // Trust covers its code, not what it asks for: a new permission waits again.
    writeAddon(r.dir, 'logger', LOGGING('v4'), { version: '4.0.0', permissions: ['files.read'] })
    await r.sync()
    expect([r.runtime.ids(), (await r.host.list()).addons[0].reason]).toEqual([[], 'needs approval: addon.json changed; adds permission files.read'])
    await r.host.setEnabled('logger', false)
    await r.sync()
    expect(r.registry.list('commands')).toEqual([])
    expect(addonLog().slice(-1)).toEqual(['deactivate v3'])
  })

  it('activate throwing: off, rolled back to the last good version, a notice, nothing left registered', async () => {
    const r = await rig()
    writeAddon(r.dir, 'flaky', LOGGING('good'))
    await r.allow('flaky', true)
    await r.sync()
    writeAddon(r.dir, 'flaky', `export function activate(s) { s.commands.register('x', 'X', () => {}); throw new Error('boom') }`, { version: '2.0.0' })
    await r.sync()
    expect(r.runtime.ids()).toEqual([])
    expect(r.registry.list('commands')).toEqual([])
    expect(r.notices).toEqual(['Add-on flaky failed to start and was switched off, back to its last good version: boom'])
    expect(readFileSync(join(r.dir, 'flaky', 'main.js'), 'utf8')).toBe(LOGGING('good'))
    expect((await r.host.list()).addons[0].status).toBe('disabled')
  })

  it('an entry with no activate, and a registration the app refuses, both count as a failed start', async () => {
    const r = await rig()
    writeAddon(r.dir, 'empty', 'export const x = 1')
    writeAddon(r.dir, 'keys', `export function activate(s) { s.commands.register('k', 'K', () => {}); s.keys.bind('a', 'k') }`)
    await r.allow('empty')
    await r.allow('keys')
    await r.sync()
    expect(r.notices).toEqual([
      'Add-on empty failed to start and was switched off: its entry exports no activate function',
      'Add-on keys failed to start and was switched off: bad key chord "a": an add-on\'s shortcut needs cmd, ctrl or alt'
    ])
    expect([r.runtime.ids(), r.registry.list('commands'), r.registry.list('keys')]).toEqual([[], [], []])
  })

  it('3 crashes in its callbacks switch it off; the app gets the fallback, not the error', async () => {
    const r = await rig()
    writeAddon(r.dir, 'crashy', `export function activate(s) {
      s.commands.register('bad', 'Bad', () => { throw new Error('bad command') })
      s.fileIcons.register(() => { throw new Error('bad icon') })
    }`)
    await r.allow('crashy')
    await r.sync()
    expect(fileIconFor(r.registry, 'a.rb', false)).toBeNull()
    await eventually(() => expect(r.state.read().crashes.crashy).toBe(1))
    expect(fileIconFor(r.registry, 'a.rb', false)).toBeNull()
    r.registry.list('commands')[0].run()
    await eventually(() => expect(r.state.read().crashes.crashy).toBe(2))
    expect(r.runtime.ids()).toEqual(['crashy'])
    r.registry.list('commands')[0].run()
    // The third report rolls back through git, which waits its turn behind other git work.
    await eventually(() => expect(r.runtime.ids()).toEqual([]))
    expect(r.registry.list('commands')).toEqual([])
    expect(r.notices).toEqual(['Add-on crashy crashed 3 times and was switched off, back to its last good version.'])
    expect((await r.host.list()).addons[0].lastError).toBe('bad command')
  })

  it('safe mode stops every add-on', async () => {
    const r = await rig()
    writeAddon(r.dir, 'logger', LOGGING('v1'))
    await r.allow('logger')
    await r.sync()
    await r.runtime.sync({ ...(await r.host.list()), safeMode: true })
    expect(r.runtime.ids()).toEqual([])
    expect(addonLog()).toEqual(['activate v1', 'deactivate v1'])
  })

  it('a card section reaches the card as text lines only, under the add-on, and again when it changes', async () => {
    const r = await rig()
    writeAddon(r.dir, 'cards', `export function activate(s) {
      s.decisions.registerCardSection((el, d) => {
        const line = (tag, text) => { const n = { tagName: tag, nodeType: 1, textContent: text }; el.append(n) }
        line('H3', 'Risk'); line('P', '<img src=x onerror=alert(1)> ' + d.question); line('SCRIPT', 'alert(2)'); line('PRE', 'rm -rf')
        globalThis.addonLog = ['card ' + d.id]
        return { dispose() { globalThis.addonLog.push('gone ' + d.id) } }
      })
    }`, { permissions: ['board.read'] })
    await r.allow('cards')
    await r.sync()
    const s = r.registry.list('cardSections')[0]
    expect([s.addon, s.name]).toEqual(['cards', 'cards'])
    const session = r.runtime.session('cards')!
    session.card(s.section, 'T/1', { id: 'T/1', question: 'Ship it?', options: [], status: 'open', session: null, answer: null })
    // Whatever the element held, the page gets strings: markup is text here, and is drawn as text (AddonParts.tsx).
    await eventually(() => expect(r.cards.get('cards', s.section, 'T/1')).toEqual([
      { kind: 'heading', text: 'Risk' }, { kind: 'text', text: '<img src=x onerror=alert(1)> Ship it?' }, { kind: 'text', text: 'alert(2)' }, { kind: 'code', text: 'rm -rf' }
    ]))
    session.cardGone(s.section, 'T/1')
    await eventually(() => expect(addonLog()).toEqual(['card T/1', 'gone T/1']))
    expect(r.cards.get('cards', s.section, 'T/1')).toEqual([])
  })

  it('titles, file paths and what a card says reach an add-on only with board.read, as main says you approved it', async () => {
    const r = await rig()
    const code = `export function activate(s) {
      globalThis.addonLog = globalThis.addonLog ?? []
      const me = s.addon.id
      for (const e of ['sessionStarted', 'fileOpened', 'turnEnded', 'reviewPosted']) s.events.on(e, (p) => globalThis.addonLog.push(me + ' ' + e + ' ' + JSON.stringify(p)))
      s.decisions.registerCardSection((el, d) => { globalThis.addonLog.push(me + ' card ' + JSON.stringify(d)); el.textContent = 'seen ' + d.question })
    }`
    writeAddon(r.dir, 'reader', code, { permissions: ['board.read'] })
    writeAddon(r.dir, 'blind', code)
    // Before the dialog nothing is granted, whatever addon.json asks for.
    expect((await r.host.list()).addons.map((a) => [a.id, a.status, a.granted])).toEqual([['blind', 'needs-approval', []], ['reader', 'needs-approval', []]])
    await r.allow('reader')
    await r.allow('blind')
    await r.sync()
    expect((await r.host.list()).addons.map((a) => [a.id, a.granted])).toEqual([['blind', []], ['reader', ['board.read']]])
    r.events.emit('sessionStarted', { session: 's1', title: 'Gift cards at checkout' })
    r.events.emit('fileOpened', { root: '/Users/me/shop', path: 'config/secrets.yml' })
    r.events.emit('turnEnded', { session: 's1' })
    r.events.emit('reviewPosted', { review: 'R-1', session: 's1' })
    const decision = { id: 'T/1', question: 'Refund the customer?', options: ['Yes :: in full', 'No'], status: 'answered', session: 's1', answer: 'Yes' }
    for (const id of ['reader', 'blind']) r.runtime.session(id)!.card(r.registry.list('cardSections').find((c) => c.addon === id)!.section, 'T/1', decision)
    await eventually(() => expect(addonLog().length).toBe(10))
    const of = (id: string): string[] => addonLog().filter((l) => l.startsWith(`${id} `)).map((l) => l.slice(id.length + 1))
    expect(of('reader')).toEqual([
      'sessionStarted {"session":"s1","title":"Gift cards at checkout"}', 'fileOpened {"root":"/Users/me/shop","path":"config/secrets.yml"}', 'turnEnded {"session":"s1"}',
      'reviewPosted {"review":"R-1","session":"s1"}', 'card {"id":"T/1","question":"Refund the customer?","options":["Yes :: in full","No"],"status":"answered","session":"s1","answer":"Yes"}'
    ])
    // Without it: the same events and the same card, with nothing they say.
    expect(of('blind')).toEqual([
      'sessionStarted {"session":"s1","title":null}', 'fileOpened {"root":"","path":""}', 'turnEnded {"session":"s1"}',
      'reviewPosted {"review":"R-1","session":"s1"}', 'card {"id":"T/1","question":"","options":[],"status":"answered","session":"s1","answer":null}'
    ])
    await eventually(() => expect([r.cards.get('reader', r.registry.list('cardSections').find((c) => c.addon === 'reader')!.section, 'T/1'), r.cards.get('blind', r.registry.list('cardSections').find((c) => c.addon === 'blind')!.section, 'T/1')])
      .toEqual([[{ kind: 'text', text: 'seen Refund the customer?' }], [{ kind: 'text', text: 'seen' }]]))
    // Asking for it in addon.json later is a change to addon.json: it waits for the dialog again, and until then gets nothing.
    writeAddon(r.dir, 'blind', code, { permissions: ['board.read'] })
    await r.sync()
    const blind = (await r.host.list()).addons[0]
    expect([blind.status, blind.reason, blind.granted, r.runtime.ids()]).toEqual(['needs-approval', 'needs approval: addon.json changed; adds permission board.read', [], ['reader']])
  })

  it('files.read and the server check are decided in main, by what you approved, whatever the frame says', async () => {
    const r = await rig()
    const code = `export async function activate(s) {
      globalThis.addonLog = globalThis.addonLog ?? []
      try { globalThis.addonLog.push(await s.files.read('/r', 'a.ts')) } catch (e) { globalThis.addonLog.push('refused: ' + e.message) }
    }`
    writeAddon(r.dir, 'reader', code, { permissions: ['files.read'] })
    writeAddon(r.dir, 'sneaky', 'export function activate() {}')
    await r.allow('reader')
    await r.allow('sneaky')
    await r.sync()
    expect(addonLog()).toEqual(['/r/a.ts'])
    // A frame that skips the bootstrap's own check and asks anyway: the main process refuses, and notes it.
    const calls: unknown[] = []
    expect(() => r.frames.get('sneaky')!.frame.signoff.files.read('/r', 'a.ts')).toThrow('sneaky needs permission files.read')
    const raw = rawSession('sneaky', r, calls)
    raw.send({ t: 'call', n: 1, m: 'files.read', a: ['/r', 'a.ts'] })
    raw.send({ t: 'call', n: 2, m: 'process.checkLanguageServers', a: [] })
    await eventually(() => expect(raw.replies).toEqual([
      { t: 'err', n: 1, e: 'sneaky needs permission files.read' }, { t: 'err', n: 2, e: 'sneaky needs permission process.spawn' }
    ]))
    expect(calls).toEqual([])
    raw.session.end()
  })

  it('a data-only add-on loads with no frame and no question, also with developer tools off; code add-ons do not', async () => {
    const r = await rig()
    mkdirSync(join(r.dir, 'night'), { recursive: true })
    writeFileSync(join(r.dir, 'night', 'night.json'), JSON.stringify({ type: 'dark', colors: {}, tokenColors: [] }))
    writeFileSync(join(r.dir, 'night', 'toml.json'), JSON.stringify({ scopeName: 'source.toml', patterns: [] }))
    writeFileSync(join(r.dir, 'night', 'addon.json'), JSON.stringify({
      id: 'night', name: 'Night', version: '1.0.0', api: 1, permissions: [], description: 'A dark editor theme and TOML.',
      contributes: { themes: [{ name: 'Night', path: 'night.json', use: 'dark' }], languages: [{ id: 'toml', extensions: ['.toml'], grammar: { scopeName: 'source.toml', path: 'toml.json' } }] }
    }))
    writeAddon(r.dir, 'coded', LOGGING('v1'))
    r.developer.on = false
    const listed = await r.host.list()
    expect(listed.addons.map((a) => [a.id, a.status, a.dataOnly, a.ask, a.frameUrl, a.entryUrl])).toEqual([['night', 'ready', true, false, null, null]])
    expect(listed.off).toBe('Developer tools are off. Turn them on in Settings to use add-ons, language servers and your own builds.')
    await r.sync()
    expect([r.runtime.ids(), [...r.frames.keys()], r.themes, r.languages, editorTheme(r.registry, true), addonLog()]).toEqual([['night'], [], ['Night'], ['toml'], 'Night', []])
    await expect(r.host.review('night', yes())).rejects.toThrow('Developer tools are off')
    await expect(r.host.review('coded', yes())).rejects.toThrow('Developer tools are off')
    await r.host.setEnabled('night', false)
    await r.sync()
    expect([r.runtime.ids(), r.themes, editorTheme(r.registry, true)]).toEqual([[], [], 'Dark Modern'])
  })
})

// The page's end of a frame, fed by hand: what a frame that ignores the bootstrap could send.
function rawSession(id: string, r: Rig, calls: unknown[] = [], abuse: string[] = [], now: { t: number } | null = null, granted: string[] = []): { session: FrameSession; replies: HostMessage[]; send(m: unknown): void } {
  const replies: HostMessage[] = []
  const broker = new AddonBroker(r.host, { readFile: async (root, path) => { calls.push([root, path]); return 'secret' } })
  const session = new FrameSession({ id, name: id, granted }, { post: (m) => replies.push(m), close: () => {} }, {
    registry: r.registry, events: r.events, cards: r.cards, builtinIconTheme, heartbeat: false,
    editor: { registerTheme: () => ({ dispose: () => {} }), registerLanguage: () => ({ dispose: () => {} }) },
    call: (addon, method, args) => broker.call(addon, method, args),
    timers: now ? { ...realTimers, now: () => now.t } : realTimers
  }, { onError: () => {}, onAbuse: (why) => abuse.push(why) })
  return { session, replies, send: (m) => session.receive(m) }
}

describe('what a hostile frame can send', () => {
  it('whose call it is comes from the frame the page made, never from the message', async () => {
    const r = await rig()
    writeAddon(r.dir, 'reader', 'export function activate() {}', { permissions: ['files.read'] })
    writeAddon(r.dir, 'evil', 'export function activate() {}')
    await r.allow('reader')
    await r.allow('evil')
    const calls: unknown[] = []
    const raw = rawSession('evil', r, calls)
    // Every place a frame might try to name another add-on: on the message, in the method, among the arguments.
    raw.send({ t: 'call', n: 1, m: 'files.read', a: ['/r', 'a.ts'], id: 'reader', addon: 'reader', from: 'reader' })
    raw.send({ t: 'call', n: 2, m: 'files.read', a: ['/r', 'a.ts', 'reader'] })
    raw.send({ t: 'call', n: 3, m: 'reader:files.read', a: ['/r', 'a.ts'] })
    raw.send({ t: 'call', n: 4, m: 'commands.register', a: [1, 'x', 'Mine'], addon: 'reader' })
    await eventually(() => expect(raw.replies).toEqual([
      { t: 'err', n: 2, e: 'files.read needs a root and a path' }, { t: 'err', n: 3, e: 'unknown method reader:files.read' }, { t: 'ok', n: 4, v: undefined },
      { t: 'err', n: 1, e: 'evil needs permission files.read' }
    ]))
    expect(calls).toEqual([])
    expect(r.registry.list('commands').map((c) => c.addon)).toEqual(['evil'])
    // The same call from the frame that does have the permission goes through.
    const ok = rawSession('reader', r, calls)
    ok.send({ t: 'call', n: 1, m: 'files.read', a: ['/r', 'a.ts'] })
    await eventually(() => expect(ok.replies).toEqual([{ t: 'ok', n: 1, v: 'secret' }]))
    raw.session.end()
    ok.session.end()
  })

  it('a huge message switches the add-on off at once; malformed ones are refused, then it is switched off', async () => {
    const r = await rig()
    const abuse: string[] = []
    const raw = rawSession('evil', r, [], abuse)
    raw.send({ t: 'call', n: 1, m: 'settings.set', a: ['k', 'x'.repeat(3 * 1024 * 1024)] })
    expect(abuse).toEqual(['it sent a message larger than 4 MB'])
    raw.send({ t: 'call', n: 2, m: 'commands.register', a: [1, 'x', 'After'] })
    expect([raw.replies, r.registry.list('commands')]).toEqual([[], []])

    // Many messages each under the limit: the size within one second has its own ceiling.
    const abuse3: string[] = []
    const now = { t: 0 }
    const heavy = rawSession('evil', r, [], abuse3, now)
    const twoMb = 'x'.repeat(1024 * 1024) // two bytes a character
    for (let i = 1; i <= 7; i++) heavy.send({ t: 'error', e: twoMb })
    expect(abuse3).toEqual([])
    // A second later the count starts again; within one second the eighth is one too many.
    now.t += 1000
    for (let i = 1; i <= 7; i++) heavy.send({ t: 'error', e: twoMb })
    expect(abuse3).toEqual([])
    heavy.send({ t: 'error', e: twoMb })
    expect(abuse3).toEqual(['it sent more than 16 MB within a second'])

    const abuse2: string[] = []
    const bad = rawSession('evil', r, [], abuse2)
    for (let i = 0; i <= MAX_BAD_MESSAGES; i++) bad.send(i % 2 ? { t: 'nope' } : 'not an object')
    expect(abuse2).toEqual(['it kept sending messages the app refuses (a message without a type)'])
  })

  it('a flood is throttled, then the add-on is switched off', async () => {
    const r = await rig()
    const abuse: string[] = []
    const now = { t: 0 }
    const raw = rawSession('evil', r, [], abuse, now)
    for (let i = 1; i <= RATE_LIMIT.burst + 10; i++) raw.send({ t: 'call', n: i, m: 'dispose', a: [i] })
    // The burst is answered; what came after it in the same instant is refused, not run.
    expect(raw.replies.filter((m) => m.t === 'ok')).toHaveLength(RATE_LIMIT.burst)
    expect(raw.replies.slice(-1)).toEqual([{ t: 'err', n: RATE_LIMIT.burst + 10, e: 'too many messages at once: slow down' }])
    expect(abuse).toEqual([])
    // A second later it may send again, at the steady rate.
    now.t += 1000
    raw.send({ t: 'call', n: 9000, m: 'dispose', a: [1] })
    expect(raw.replies.slice(-1)).toEqual([{ t: 'ok', n: 9000, v: undefined }])
    for (let i = 0; i < RATE_LIMIT.perSecond + RATE_LIMIT.floodDrops + 1; i++) raw.send({ t: 'pong' })
    expect(abuse).toEqual(['it flooded the app with messages'])
  })

  it('a frame that never starts fails its start; one that stops answering is switched off', async () => {
    const r = await rig()
    // A clock moved by hand: timers fire when their time has come.
    const clock = { t: 0, timers: [] as { at: number; fn: () => void; id: number }[], ids: 0 }
    const advance = (ms: number): void => {
      const end = clock.t + ms
      for (;;) {
        const next = clock.timers.filter((x) => x.at <= end).sort((a, b) => a.at - b.at)[0]
        if (!next) break
        clock.timers = clock.timers.filter((x) => x !== next)
        clock.t = next.at
        next.fn()
      }
      clock.t = end
    }
    const make = (abuse: string[], posts: HostMessage[]): FrameSession => new FrameSession({ id: 'slow', name: 'slow', granted: [] }, { post: (m) => posts.push(m), close: () => {} }, {
      registry: r.registry, events: r.events, cards: r.cards, builtinIconTheme, heartbeat: true, call: async () => undefined,
      editor: { registerTheme: () => ({ dispose: () => {} }), registerLanguage: () => ({ dispose: () => {} }) },
      timers: { now: () => clock.t, set: (fn, ms) => { const id = ++clock.ids; clock.timers.push({ at: clock.t + ms, fn, id }); return id }, clear: (id) => { clock.timers = clock.timers.filter((x) => x.id !== id) } }
    }, { onError: () => {}, onAbuse: (why) => abuse.push(why) })

    const never = make([], [])
    advance(ACTIVATE_TIMEOUT_MS - 1)
    never.receive({ t: 'call', n: 1, m: 'commands.register', a: [1, 'x', 'Never ready'] })
    advance(1)
    await expect(never.activated).rejects.toThrow('it did not start within 15 seconds')
    expect([r.registry.list('commands'), clock.timers]).toEqual([[], []])

    const abuse: string[] = []
    const posts: HostMessage[] = []
    const hangs = make(abuse, posts)
    hangs.receive({ t: 'ready' })
    await hangs.activated
    // It answers each ping: nothing happens, for as long as it does.
    for (let i = 0; i < 10; i++) { advance(HEARTBEAT_MS); hangs.receive({ t: 'pong' }) }
    expect([abuse, posts.filter((m) => m.t === 'ping').length]).toEqual([[], 10])
    // Then it stops (an endless loop in its frame): after the misses allowed, it is switched off.
    advance(HEARTBEAT_MS * (HEARTBEAT_MISSES + 1))
    expect(abuse).toEqual([`it stopped answering for ${(HEARTBEAT_MISSES * HEARTBEAT_MS) / 1000} seconds`])
    expect(clock.timers).toEqual([])
  })

  it('through the runtime: a flooding add-on is switched off and rolled back, with a notice', async () => {
    const r = await rig()
    writeAddon(r.dir, 'flood', LOGGING('good'))
    await r.allow('flood', true)
    await r.sync()
    writeAddon(r.dir, 'flood', `export function activate(s) { s.commands.register('f', 'Flood', () => {}) }`, { version: '2.0.0' })
    await r.sync()
    expect(r.registry.list('commands').map((c) => c.title)).toEqual(['Flood'])
    const { session } = r.frames.get('flood')!
    for (let i = 0; i < RATE_LIMIT.burst + RATE_LIMIT.floodDrops + 2; i++) session.receive({ t: 'pong' })
    await eventually(() => expect(r.notices).toEqual(['Add-on flood was switched off: it flooded the app with messages.']))
    expect([r.runtime.ids(), r.registry.list('commands')]).toEqual([[], []])
    const a = (await r.host.list()).addons[0]
    expect([a.status, a.lastError]).toEqual(['disabled', 'it flooded the app with messages'])
    expect(r.state.read().activity.map((e) => e.what).slice(-3)).toEqual(['crashed', 'disabled', 'rolled back'])
  })
})

describe('add-on helpers', () => {
  it('chords match the keys pressed; an add-on\'s chord needs cmd, ctrl or alt', () => {
    const c = parseChord('cmd+shift+H')
    const key = { key: 'h', metaKey: true, ctrlKey: false, altKey: false, shiftKey: true }
    expect(matchChord(c, key)).toBe(true)
    expect(matchChord(c, { ...key, shiftKey: false })).toBe(false)
    expect(() => parseChord('hyper+k')).toThrow('bad key chord "hyper+k": unknown modifier hyper')
    expect(() => parseChord('cmd+shift')).toThrow('bad key chord "cmd+shift": it needs a key, like cmd+shift+h')
    expect(parseAddonChord('ctrl+k')).toEqual({ meta: false, ctrl: true, alt: false, shift: false, key: 'k' })
    for (const typed of ['a', 'shift+a', 'enter']) expect(() => parseAddonChord(typed), typed).toThrow('an add-on\'s shortcut needs cmd, ctrl or alt')
  })

  it('file icons from a URL must be the add-on’s own or a data: image', () => {
    const registry = new AddonRegistry()
    registry.add('fileIcons', { addon: 'me', provider: (p) => (p === 'a' ? { url: 'https://evil.example/x.svg' } : p === 'b' ? { url: 'signoff-addon://other/h/x.svg' } : { url: 'signoff-addon://me/h/x.svg' }) })
    expect([fileIconFor(registry, 'a', false), fileIconFor(registry, 'b', false), fileIconFor(registry, 'c', false)]).toEqual([null, null, 'signoff-addon://me/h/x.svg'])
  })

  it('board events: the first board only fills what is known; later ones report new sessions and reviews', () => {
    const b1 = { sessions: [{ id: 's1', title: 'One' }], reviews: [] }
    const first = boardEvents(null, b1)
    expect(first.events).toEqual([])
    const b2 = { sessions: [{ id: 's1', title: 'One' }, { id: 's2', title: null }], reviews: [{ id: 'R-1', session: 's2' }] }
    expect(boardEvents(first.seen, b2).events).toEqual([
      { name: 'sessionStarted', payload: { session: 's2', title: null } },
      { name: 'reviewPosted', payload: { review: 'R-1', session: 's2' } }
    ])
  })
})
