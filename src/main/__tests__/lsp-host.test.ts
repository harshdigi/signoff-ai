// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { spawn, type ChildProcessWithoutNullStreams } from 'child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { pathToFileURL } from 'url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { commandOnPath, LspHost, MAX_EXITS, serverFor, spotsOf, type ServerRef } from '../lsp-host'
import { chmodSync } from 'fs'
import { serveAddonFile } from '../addon-scheme'
import { folderHash } from '../addon-manifest'
import { sha256File, type AddonApproval } from '../addon-approvals'
import type { AddonInfo, AddonsState } from '../../shared/addon-api'
import type { LspEvent } from '../../shared/lsp'

// SIGNOFF-59 step 4: the language-server host, against a tiny fake server (fixtures/fake-lsp.mjs).
const FAKE = join(__dirname, 'fixtures', 'fake-lsp.mjs')
const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
// program: what you approved, by absolute path (addon-approvals.ts). The tests start the fake server instead.
const ref: ServerRef = { addonId: 'servers', hash: 'h1', spec: { id: 'fake', languages: ['ruby'], command: 'fake-lsp', args: ['--stdio'] }, program: { path: '/approved/bin/fake-lsp', args: ['--stdio'] } }
let dir = ''
let roots: string[] = []
let host: LspHost | null = null
let events: LspEvent[] = []
let procs: ChildProcessWithoutNullStreams[] = []
let env: Record<string, string> = {}

const makeHost = (idleMs = 60_000): LspHost => {
  host = new LspHost({
    onEvent: (e) => events.push(e), idleMs, stopWaitMs: 2000,
    spawn: (_program, root) => {
      const p = spawn(process.execPath, [FAKE], { cwd: root, stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, ...env } })
      procs.push(p)
      return p
    }
  })
  return host
}
const exited = (p: ChildProcessWithoutNullStreams): boolean => p.exitCode !== null || p.signalCode !== null

beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'lsp-host-')))
  roots = [join(dir, 'a'), join(dir, 'b')]
  for (const r of roots) { mkdirSync(join(r, 'lib'), { recursive: true }); writeFileSync(join(r, 'lib/a.rb'), 'class A\n  def go; end\nend\n') }
  events = []
  procs = []
  env = {}
})
afterEach(async () => {
  host?.killAll()
  host = null
  await wait(50)
  rmSync(dir, { recursive: true, force: true })
})

describe('language-server host', () => {
  it('starts a server on demand, once per root', async () => {
    const h = makeHost()
    expect(h.running()).toEqual([])
    const [one, again] = await Promise.all([h.open(ref, roots[0]), h.open(ref, roots[0])])
    expect(one).toEqual(again)
    expect(one.capabilities).toMatchObject({ definitionProvider: true, hoverProvider: true })
    await h.open(ref, roots[1])
    expect([procs.length, h.running()]).toEqual([2, [LspHost.keyOf(ref, roots[0]), LspHost.keyOf(ref, roots[1])]])
  })

  it('round-trips messages: diagnostics, definitions as places in the roots, hover, and the server’s own requests answered', async () => {
    const h = makeHost()
    const { key } = await h.open(ref, roots[0])
    const uri = pathToFileURL(join(roots[0], 'lib/a.rb')).href
    h.notify(key, 'textDocument/didOpen', { textDocument: { uri, languageId: 'ruby', version: 1, text: 'abc' } })
    const position = { textDocument: { uri }, position: { line: 0, character: 6 } }
    expect(await h.locations(key, 'textDocument/definition', position, roots)).toEqual({ hits: [{ root: roots[0], path: 'lib/a.rb', line: 2, text: 'def go; end' }], truncated: false })
    expect(await h.request(key, 'textDocument/hover', position)).toEqual({ contents: { kind: 'markdown', value: 'hover 0 config [null]' } })
    await wait(100)
    expect(events).toContainEqual({ key, type: 'diagnostics', uri, diagnostics: [{ range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } }, severity: 1, message: 'opened 3' }] })
  })

  it('lets through only the methods the window may use', async () => {
    const h = makeHost()
    const { key } = await h.open(ref, roots[0])
    await expect(h.request(key, 'workspace/executeCommand', {})).rejects.toThrow('LSP request workspace/executeCommand is not allowed')
    await expect(h.locations(key, 'textDocument/hover', {}, roots)).rejects.toThrow('LSP request textDocument/hover is not allowed')
    expect(() => h.notify(key, 'exit', {})).toThrow('LSP notification exit is not allowed')
    await expect(h.request('nope', 'textDocument/hover', {})).rejects.toThrow('language server nope is not running')
  })

  it('stops a server after its idle time, and the next open starts a fresh one', async () => {
    const h = makeHost(300)
    const { key } = await h.open(ref, roots[0])
    await wait(900)
    expect([h.running(), exited(procs[0])]).toEqual([[], true])
    expect(events).toContainEqual({ key, type: 'stopped', reason: 'idle' })
    await h.open(ref, roots[0])
    expect(procs.length).toBe(2)
  })

  it('stops every server on quit', async () => {
    const h = makeHost()
    await h.open(ref, roots[0])
    await h.open(ref, roots[1])
    h.killAll()
    await wait(300)
    expect([h.running(), procs.every(exited)]).toEqual([[], true])
  })

  it('a server that keeps dying is not started again until its add-on changes', async () => {
    env = { FAKE_LSP_CRASH: '1' }
    const h = makeHost()
    for (let i = 0; i < MAX_EXITS; i++) await expect(h.open(ref, roots[0])).rejects.toThrow('fake-lsp --stdio stopped before it was ready (exit 3)')
    await expect(h.open(ref, roots[0])).rejects.toThrow(`fake-lsp --stdio stopped on its own ${MAX_EXITS} times`)
    expect(procs.length).toBe(MAX_EXITS)
    env = {}
    await expect(h.open({ ...ref, hash: 'h2' }, roots[0])).resolves.toMatchObject({ key: LspHost.keyOf(ref, roots[0]) })
  })

  it('a missing program says so', async () => {
    host = new LspHost({ onEvent: () => {} })
    await expect(host.open({ ...ref, spec: { ...ref.spec, command: 'surely-not-a-command-xyz' }, program: { path: join(dir, 'surely-not-a-command-xyz'), args: [] } }, roots[0])).rejects.toThrow('surely-not-a-command-xyz is not installed or not on your PATH')
  })
})

describe('who may run a server', () => {
  const info = (over: Partial<AddonInfo>): AddonInfo => ({
    id: 'servers', status: 'ready', reason: null, hash: 'h1', entryUrl: 'signoff-addon://servers/h1/main.js', adds: [], settings: {}, crashes: 0, lastError: null, canUndo: false,
    manifest: { id: 'servers', name: 'S', version: '1', api: 1, entry: 'main.js', permissions: ['process.spawn'], description: '', languageServers: [ref.spec] }, ...over
  })
  const state = (a: AddonInfo, safeMode = false): AddonsState => ({ safeMode, dir: '', addons: [a], activity: [], changes: [] })
  // The program on disk, and the approval of exactly that file for this add-on at hash h1.
  const approved = (): { bin: string; approval: AddonApproval } => {
    const bin = join(dir, 'bin')
    mkdirSync(bin)
    writeFileSync(join(bin, 'fake-lsp'), '#!/bin/sh\n')
    chmodSync(join(bin, 'fake-lsp'), 0o755)
    const program = { server: 'fake', command: 'fake-lsp', path: join(bin, 'fake-lsp'), args: ['--stdio'], sha256: sha256File(join(bin, 'fake-lsp')), addonHash: 'h1' }
    return { bin, approval: { hashes: ['h1'], manifestKey: 'k', permissions: ['process.spawn'], programs: [program], trustChanges: false, at: '' } }
  }

  it('a ready add-on with process.spawn and that server: the approved path is what starts', () => {
    const { bin, approval } = approved()
    expect(serverFor(state(info({})), 'servers', 'fake', approval, bin)).toEqual({ ...ref, program: { path: join(bin, 'fake-lsp'), args: ['--stdio'] } })
  })

  it('refuses safe mode, a missing or not-ready add-on, no process.spawn, an unknown server, a program not approved', () => {
    const { bin, approval } = approved()
    expect(() => serverFor(state(info({}), true), 'servers', 'fake', approval, bin)).toThrow('add-ons are off (safe mode)')
    expect(() => serverFor(state(info({})), 'other', 'fake', approval, bin)).toThrow('no add-on other')
    expect(() => serverFor(state(info({ status: 'needs-approval' })), 'servers', 'fake', approval, bin)).toThrow('add-on servers is needs-approval')
    const noSpawn = info({})
    noSpawn.manifest = { ...noSpawn.manifest!, permissions: [] }
    expect(() => serverFor(state(noSpawn), 'servers', 'fake', approval, bin)).toThrow('servers needs permission process.spawn')
    // addon.json asks for it, but you never approved it.
    expect(() => serverFor(state(info({})), 'servers', 'fake', { ...approval, permissions: [] }, bin)).toThrow('servers needs permission process.spawn')
    expect(() => serverFor(state(info({})), 'servers', 'fake', undefined, bin)).toThrow('servers needs permission process.spawn')
    expect(() => serverFor(state(info({})), 'servers', 'tsserver', approval, bin)).toThrow('add-on servers declares no language server tsserver')
    expect(() => serverFor(state(info({})), 'servers', 'fake', { ...approval, programs: [] }, bin)).toThrow('fake-lsp --stdio is not approved. Review the add-on in Add-ons to allow it.')
  })
})

describe('LSP places', () => {
  it('Location, Location[] and LocationLink[]; outside the roots or unreadable left out', () => {
    const r = realpathSync(mkdtempSync(join(tmpdir(), 'spots-')))
    mkdirSync(join(r, 'x'))
    writeFileSync(join(r, 'x/a.ts'), 'one\n  two\n')
    const u = pathToFileURL(join(r, 'x/a.ts')).href
    expect(spotsOf({ uri: u, range: { start: { line: 1 } } }, [r]).hits).toEqual([{ root: r, path: 'x/a.ts', line: 2, text: 'two' }])
    expect(spotsOf([{ targetUri: u, targetSelectionRange: { start: { line: 0 } } }, { uri: 'file:///etc/hosts', range: { start: { line: 0 } } }, { uri: pathToFileURL(join(r, 'gone.ts')).href, range: { start: { line: 0 } } }], [r]).hits)
      .toEqual([{ root: r, path: 'x/a.ts', line: 1, text: 'one' }])
    expect(spotsOf(null, [r])).toEqual({ hits: [], truncated: false })
    rmSync(r, { recursive: true, force: true })
  })
})

describe('is a server installed', () => {
  it('finds a command on PATH only, runnable files only; a path is taken as given', () => {
    const bin = join(dir, 'bin')
    mkdirSync(bin)
    writeFileSync(join(bin, 'srv'), '#!/bin/sh\n')
    chmodSync(join(bin, 'srv'), 0o755)
    writeFileSync(join(bin, 'plain'), 'x')
    expect([commandOnPath('srv', `/nowhere:${bin}`), commandOnPath('plain', bin), commandOnPath('srv', '/nowhere'), commandOnPath(join(bin, 'srv'), ''), commandOnPath('bin/srv', bin)])
      .toEqual([join(bin, 'srv'), null, null, join(bin, 'srv'), null])
  })

  it('icon theme fonts are served from an add-on folder', async () => {
    mkdirSync(join(dir, 'icons'))
    writeFileSync(join(dir, 'icons', 'addon.json'), '{}')
    writeFileSync(join(dir, 'icons', 'f.woff'), 'w')
    const r = serveAddonFile(dir, `signoff-addon://icons/${folderHash(join(dir, 'icons'))}/f.woff`, { developerOn: true, bootstrap: '' })
    expect([r.status, r.headers.get('content-type'), await r.text()]).toEqual([200, 'font/woff', 'w'])
  })
})
