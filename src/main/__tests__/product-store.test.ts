// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { mkdtempSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { describe, expect, it, vi, type Mock } from 'vitest'
import { openStore, type Store } from '../store'
import {
  flowFns, forWindow, layoutsOf, loadProductModel, mapVersion, notesUpdate, readerStamp, resetLayout, saveLayout, stampOf, type CheckoutFiles
} from '../product-store'
import type { ProductModel, ProductReader } from '../../shared/product-map'

// SIGNOFF-51: Map β's product model kept per checkout, served again while the code is unchanged.
const tmpStore = (): Store => openStore(join(mkdtempSync(join(tmpdir(), 'product-store-')), 'board.db'))
const AT = { project: '/code/app', checkout: '/code/app-wt' }

// A checkout in memory: files with text, size and mtime; read is a spy so a test can see whether code was read.
type Files = Record<string, { text: string; mtimeMs: number }>
type FakeCheckout = CheckoutFiles & { files: Files; setHead: (h: string) => void; read: Mock<(f: string) => Promise<string | null>> }
function checkout(files: Files, head: string | null = 'abc123'): FakeCheckout {
  let commit = head
  const io = {
    files,
    setHead: (h: string): void => { commit = h },
    list: async (): Promise<string[]> => Object.keys(io.files),
    head: async (): Promise<string | null> => commit,
    stat: async (f: string): Promise<{ size: number; mtimeMs: number } | null> => (io.files[f] ? { size: io.files[f].text.length, mtimeMs: io.files[f].mtimeMs } : null),
    read: vi.fn(async (f: string): Promise<string | null> => io.files[f]?.text ?? null)
  }
  return io
}
// A reader that makes one node per .tsx file, each with one flow whose functions are the file's words.
const reader: ProductReader = {
  name: 'test-reader',
  detect: (files) => files.some((f) => f.endsWith('.tsx')),
  wanted: (f) => f.endsWith('.tsx'),
  read: (sources): ProductModel => {
    const files = [...sources.keys()].sort()
    const nodes = Object.fromEntries(files.map((file, i) => [file, {
      id: file, name: file, nameFrom: 'component' as const, nameAt: { file, line: 1 }, component: file, file, line: 1, basis: 'verified' as const,
      parent: i === 0 ? null : files[0], children: i === 0 ? files.slice(1) : [], ref: null, entry: null, uses: [], navigates: [], purpose: null, hint: null,
      flows: [{ id: `${file}:x.get`, action: 'x.get', via: null, steps: [], files: [file], calls: 1,
        fns: sources.get(file)!.split(' ').map((name, d) => ({ name, at: { file: 'src/main/x.ts', line: d + 1 }, depth: d, from: null, reaches: [] })).slice(0, 1) }]
    }]))
    return { reader: 'test-reader', root: files[0] ?? '', nodes, skipped: [], notes: [] }
  }
}

describe('the stamp', () => {
  it('stays for unchanged files; moves on a commit, an edited file, or a file gone from disk', async () => {
    const io = checkout({ 'a.tsx': { text: 'one', mtimeMs: 1 }, 'b.tsx': { text: 'two', mtimeMs: 2 } })
    const first = await readerStamp(io, ['a.tsx', 'b.tsx'])
    expect(await readerStamp(io, ['b.tsx', 'a.tsx'])).toBe(first)
    io.setHead('def456')
    const committed = await readerStamp(io, ['a.tsx', 'b.tsx'])
    io.files['a.tsx'] = { text: 'one!', mtimeMs: 3 }
    const edited = await readerStamp(io, ['a.tsx', 'b.tsx'])
    expect(new Set([first, committed, edited]).size).toBe(3)
    expect(stampOf('h', [{ path: 'a.tsx', size: 1, mtimeMs: 1 }])).not.toBe(stampOf('h', [{ path: 'a.tsx', gone: true }]))
    expect(stampOf(null, [])).toMatch(/^no-commit:/)
  })
})

describe('the stored model', () => {
  it('first open reads and stores; the next open serves it without reading a file; a change or Refresh rebuilds', async () => {
    const db = tmpStore()
    const io = checkout({ 'a.tsx': { text: 'openA', mtimeMs: 1 }, 'b.tsx': { text: 'openB', mtimeMs: 1 }, 'README.md': { text: 'x', mtimeMs: 1 } })
    const first = await loadProductModel(db, io, AT, [reader], false)
    expect([first.reader?.name, 'fromStore' in first && first.fromStore, io.read.mock.calls.map((c) => c[0]).sort()]).toEqual(['test-reader', false, ['a.tsx', 'b.tsx']])
    io.read.mockClear()
    const again = await loadProductModel(db, io, AT, [reader], false)
    expect(['fromStore' in again && again.fromStore, io.read.mock.calls.length]).toEqual([true, 0])
    expect('model' in again && again.model).toEqual('model' in first && first.model)
    io.files['b.tsx'] = { text: 'openB2', mtimeMs: 2 }
    const changed = await loadProductModel(db, io, AT, [reader], false)
    expect(['fromStore' in changed && changed.fromStore, io.read.mock.calls.length]).toEqual([false, 2])
    io.read.mockClear()
    const refreshed = await loadProductModel(db, io, AT, [reader], true)
    expect(['fromStore' in refreshed && refreshed.fromStore, io.read.mock.calls.length]).toEqual([false, 2])
  })
  it('each checkout has its own model; no reader: the listed files, nothing stored', async () => {
    const db = tmpStore()
    await loadProductModel(db, checkout({ 'a.tsx': { text: 'x', mtimeMs: 1 } }), AT, [reader], false)
    const other = checkout({ 'a.tsx': { text: 'x', mtimeMs: 1 } })
    expect('fromStore' in (await loadProductModel(db, other, { ...AT, checkout: '/code/app' }, [reader], false)) && other.read.mock.calls.length).toBe(1)
    expect(await loadProductModel(db, checkout({ 'x.rb': { text: '', mtimeMs: 1 } }), AT, [reader], false)).toEqual({ reader: null, files: ['x.rb'] })
  })
})

describe('what the window gets', () => {
  it('flows without their function lists (the count stays); one flow\'s functions on demand', async () => {
    const db = tmpStore()
    const loaded = await loadProductModel(db, checkout({ 'a.tsx': { text: 'openA', mtimeMs: 1 } }), AT, [reader], false)
    const sent = forWindow('model' in loaded ? loaded.model : ({} as ProductModel))
    expect(sent.nodes['a.tsx'].flows.map((f) => [f.fns, f.calls])).toEqual([[[], 1]])
    expect(flowFns(db, AT, 'a.tsx', 'x.get')!.map((f) => f.name)).toEqual(['openA'])
    expect([flowFns(db, AT, 'a.tsx', 'nope'), flowFns(db, { ...AT, checkout: '/elsewhere' }, 'a.tsx', 'x.get')]).toEqual([null, null])
    expect(JSON.stringify(sent).length).toBeLessThan(JSON.stringify('model' in loaded && loaded.model).length)
  })
})

describe('notes only', () => {
  it("a map change re-reads Claude's notes from the stored model, not the code", async () => {
    const db = tmpStore()
    const io = checkout({ 'a.tsx': { text: 'openA', mtimeMs: 1 }, 'b.tsx': { text: 'openB', mtimeMs: 1 } })
    await loadProductModel(db, io, AT, [reader], false)
    io.read.mockClear()
    expect(notesUpdate(db, AT)!.purposes['b.tsx']).toBe(null)
    const before = mapVersion(db)
    db.prepare("INSERT INTO map_entities (repo, module, kind, name, file, about, source, created_at) VALUES (?, 'app', 'screen', 'b.tsx', 'b.tsx', 'The second screen', 'claude', 't')").run(AT.project)
    const u = notesUpdate(db, AT)!
    expect([u.purposes['b.tsx'], u.purposes['a.tsx'], io.read.mock.calls.length]).toEqual([{ text: 'The second screen', entity: 1 }, null, 0])
    expect(mapVersion(db)).toBeGreaterThan(before)
    expect(notesUpdate(db, { ...AT, checkout: '/never-read' })).toBe(null)
  })
  it('the map version moves on map writes only', () => {
    const db = tmpStore()
    const v0 = mapVersion(db)
    db.prepare("INSERT INTO sessions (id, state, started_at, updated_at) VALUES ('s1', 'working', 't', 't')").run()
    expect(mapVersion(db)).toBe(v0)
    db.prepare("INSERT INTO map_entities (repo, module, kind, name, file, source, created_at) VALUES ('/r', 'app', 'screen', 'X', 'x.tsx', 'claude', 't')").run()
    db.prepare("UPDATE map_entities SET status = 'dismissed'").run()
    db.prepare("INSERT INTO map_comments (entity_id, author, text, created_at) VALUES (1, 'you', 'hm', 't')").run()
    // an upsert (as setProperty writes) moves it too instead of failing on the version row
    const upsert = db.prepare("INSERT INTO map_properties (entity_id, key, label, value, updated_at) VALUES (1, 'k', 'K', ?, 't') ON CONFLICT(entity_id, key) DO UPDATE SET value = excluded.value")
    upsert.run('a')
    upsert.run('b')
    expect(mapVersion(db)).toBe(v0 + 5)
  })
})

describe('layouts', () => {
  it('saved per project and view, replaced on save, cleared by reset', () => {
    const db = tmpStore()
    const l = { nodes: { 'p:a': { x: 1, y: 2, w: 3, h: 4 } }, edges: {} }
    saveLayout(db, AT.project, 'app', l)
    saveLayout(db, AT.project, 'screen|s', { ...l, nodes: {} })
    saveLayout(db, '/other', 'app', { nodes: {}, edges: {} })
    saveLayout(db, AT.project, 'app', { ...l, nodes: { 'p:a': { x: 9, y: 9, w: 3, h: 4 } } })
    expect(layoutsOf(db, AT.project)).toEqual({ app: { nodes: { 'p:a': { x: 9, y: 9, w: 3, h: 4 } }, edges: {} }, 'screen|s': { nodes: {}, edges: {} } })
    resetLayout(db, AT.project, 'app')
    expect(Object.keys(layoutsOf(db, AT.project))).toEqual(['screen|s'])
    expect(Object.keys(layoutsOf(db, '/other'))).toEqual(['app'])
  })
})
