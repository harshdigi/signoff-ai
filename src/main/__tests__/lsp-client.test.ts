// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { describe, expect, it } from 'vitest'
import { LspClients, LspSession, serversIn, type LspTransport, type ServerOffer } from '../../renderer/src/ide/lsp-client'
import type { AddonInfo, AddonsState } from '../../shared/addon-api'

// SIGNOFF-59 step 4: the window's side of a language server, with a recording transport.
const offer: ServerOffer = { addonId: 'servers', spec: { id: 'ts', languages: ['typescript'], command: 'tsls', args: ['--stdio'] } }
function rig(sync: number | object = 2): { t: LspTransport; sent: unknown[][]; opens: number; stopNext: () => void } {
  const r = { sent: [] as unknown[][], opens: 0, dead: false }
  const t: LspTransport = {
    open: async () => { r.opens++; r.dead = false; return { key: `k${r.opens}`, capabilities: { textDocumentSync: sync, definitionProvider: true } } },
    request: async (key, method) => { if (r.dead) throw new Error(`language server ${key} is not running`); r.sent.push(['request', key, method]); return 'ok' },
    locations: async (key) => ({ hits: [{ root: '/r', path: 'a.ts', line: 1, text: key }], truncated: false }),
    notify: async (key, method, params) => { r.sent.push([key, method, params]) }
  }
  return { t, sent: r.sent, get opens() { return r.opens }, stopNext: () => { r.dead = true } }
}
const flush = (): Promise<void> => new Promise((r) => setTimeout(r, 0))

describe('LSP session', () => {
  it('starts with the first open document, and sends changes the way the server asks', async () => {
    const r = rig(2)
    const s = new LspSession(r.t, offer, '/r', (e) => { throw e })
    let text = 'a'
    s.open('file:///r/a.ts', 'typescript', () => text)
    await s.ensure()
    text = 'ab'
    s.change('file:///r/a.ts', [{ range: { start: { line: 0, character: 1 }, end: { line: 0, character: 1 } }, text: 'b' }])
    s.saved('file:///r/a.ts') // the server did not ask for saves
    s.close('file:///r/a.ts')
    await flush()
    expect(r.sent).toEqual([
      ['k1', 'textDocument/didOpen', { textDocument: { uri: 'file:///r/a.ts', languageId: 'typescript', version: 1, text: 'a' } }],
      ['k1', 'textDocument/didChange', { textDocument: { uri: 'file:///r/a.ts', version: 2 }, contentChanges: [{ range: { start: { line: 0, character: 1 }, end: { line: 0, character: 1 } }, text: 'b' }] }],
      ['k1', 'textDocument/didClose', { textDocument: { uri: 'file:///r/a.ts' } }]
    ])
  })

  it('a full-sync server gets the whole text; save with text when asked', async () => {
    const r = rig({ change: 1, save: { includeText: true } })
    const s = new LspSession(r.t, offer, '/r', (e) => { throw e })
    s.open('u', 'typescript', () => 'whole')
    await s.ensure()
    s.change('u', [])
    s.saved('u')
    await flush()
    expect(r.sent.slice(1)).toEqual([['k1', 'textDocument/didChange', { textDocument: { uri: 'u', version: 2 }, contentChanges: [{ text: 'whole' }] }], ['k1', 'textDocument/didSave', { textDocument: { uri: 'u' }, text: 'whole' }]])
  })

  it('after main stopped the server, the next call starts it again and re-opens the documents with their text then', async () => {
    const r = rig()
    const s = new LspSession(r.t, offer, '/r', (e) => { throw e })
    let text = 'v1'
    s.open('u', 'typescript', () => text)
    await s.ensure()
    r.stopNext()
    text = 'v2'
    s.change('u', [])
    expect(await s.request('textDocument/hover', {})).toBe('ok')
    await flush()
    expect(r.opens).toBe(2)
    expect(r.sent).toContainEqual(['k2', 'textDocument/didOpen', { textDocument: { uri: 'u', languageId: 'typescript', version: 2, text: 'v2' } }])
    expect(s.supports('definitionProvider')).toBe(true)
    expect(s.supports('hoverProvider')).toBe(false)
  })
})

describe('which server a file gets', () => {
  const addon = (id: string, status: AddonInfo['status'], servers: ServerOffer['spec'][]): AddonInfo => ({
    id, status, reason: null, hash: 'h', entryUrl: null, adds: [], settings: {}, crashes: 0, lastError: null, canUndo: false,
    manifest: { id, name: id, version: '1', api: 1, entry: 'main.js', permissions: ['process.spawn'], description: '', languageServers: servers }
  })
  const state = (safeMode: boolean): AddonsState => ({ safeMode, dir: '', activity: [], changes: [], addons: [addon('off', 'disabled', [offer.spec]), addon('servers', 'ready', [offer.spec])] })

  it('ready add-ons only, none in safe mode; one session per (server, root)', () => {
    expect(serversIn(state(true))).toEqual([])
    expect(serversIn(state(false))).toEqual([offer])
    const c = new LspClients(rig().t, () => {})
    c.setOffers(serversIn(state(false)))
    const a = c.sessionFor('/r', 'typescript')
    expect([a === c.sessionFor('/r', 'typescript'), a === c.sessionFor('/s', 'typescript'), c.sessionFor('/r', 'ruby')]).toEqual([true, false, null])
  })
})
