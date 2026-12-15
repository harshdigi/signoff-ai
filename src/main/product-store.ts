// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { createHash } from 'crypto'
import { attachNotes, type FnCall, type ProductModel, type ProductReader, type ScreenNote } from '../shared/product-map'
import { readMap } from '../shared/project-map'
import type { Store } from './store'

// Map β's product model kept per checkout (SIGNOFF-51), so an open reads no code when nothing changed.
// - Stamp: HEAD + each reader file's path, size and mtime (from git ls-files). Same stamp: the stored model is served.
// - Refresh (force) always rebuilds. A rebuild reads every reader file: the reader's passes span all files, so
//   re-reading only changed ones would need per-file results it does not keep apart.
// - Stored without Claude's notes: they change on their own and are attached on every open (productNotes).
// - The window gets flows without their function lists (forWindow); flowFns fetches one flow's on demand.

// The checkout as the store sees it: git and the file system behind one small interface (tests pass a fake).
export type CheckoutFiles = {
  list: () => Promise<string[] | null> // git ls-files (tracked + untracked, not ignored); null: git failed
  head: () => Promise<string | null> // HEAD's commit; null: no commit yet
  stat: (file: string) => Promise<{ size: number; mtimeMs: number } | null> // null: listed, gone from disk
  read: (file: string) => Promise<string | null>
}
export type Placed = { project: string; checkout: string }

// One line per file, sorted: the same files at the same size and time give the same stamp. A file gone from disk is "-".
// No commit yet: the head part is "no-commit".
export type StampFile = { path: string; size: number; mtimeMs: number } | { path: string; gone: true }
export function stampOf(head: string | null, files: StampFile[]): string {
  const lines = files.map((f) => ('gone' in f ? `${f.path}\t-` : `${f.path}\t${f.size}\t${f.mtimeMs}`)).sort()
  return `${head ?? 'no-commit'}:${createHash('sha1').update(lines.join('\n')).digest('hex')}`
}
export async function readerStamp(io: CheckoutFiles, files: string[]): Promise<string> {
  const stats = await Promise.all(files.map(async (path): Promise<StampFile> => {
    const s = await io.stat(path)
    return s ? { path, size: s.size, mtimeMs: s.mtimeMs } : { path, gone: true }
  }))
  return stampOf(await io.head(), stats)
}

// fromStore: served as stored, no file read. reader null: no reader knows this checkout (files: what git listed).
export type Loaded =
  | { reader: null; files: string[] }
  | { reader: ProductReader; model: ProductModel; fromStore: boolean }
export async function loadProductModel(db: Store, io: CheckoutFiles, at: Placed, readers: ProductReader[], force: boolean): Promise<Loaded> {
  const files = await io.list()
  if (files === null) throw new Error(`git ls-files failed in ${at.checkout}`)
  const reader = readers.find((r) => r.detect(files))
  if (!reader) return { reader: null, files }
  const wanted = files.filter(reader.wanted)
  const stamp = await readerStamp(io, wanted)
  if (!force) {
    const row = db.prepare('SELECT stamp, model FROM product_models WHERE project = ? AND checkout = ? AND reader = ?').get(at.project, at.checkout, reader.name) as { stamp: string; model: string } | undefined
    if (row?.stamp === stamp) return { reader, model: JSON.parse(row.model) as ProductModel, fromStore: true }
  }
  const gone: string[] = []
  const sources = new Map<string, string>()
  await Promise.all(wanted.map(async (f) => {
    const text = await io.read(f)
    if (text === null) gone.push(f)
    else sources.set(f, text)
  }))
  const read = reader.read(sources)
  const model: ProductModel = { ...read, skipped: [...read.skipped, ...gone.sort().map((f) => `${f}: listed by git, not on disk`)] }
  // a model with no root is not stored: the next open tries again
  if (model.root) {
    db.prepare('INSERT OR REPLACE INTO product_models (project, checkout, reader, stamp, model, built_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(at.project, at.checkout, reader.name, stamp, JSON.stringify(model), new Date().toISOString())
  }
  return { reader, model, fromStore: false }
}

// The stored model of a checkout; null: none stored yet.
export function storedModel(db: Store, at: Placed): ProductModel | null {
  const row = db.prepare('SELECT model FROM product_models WHERE project = ? AND checkout = ?').get(at.project, at.checkout) as { model: string } | undefined
  return row ? JSON.parse(row.model) as ProductModel : null
}

// ---- what goes to the window ------------------------------------------------------------------------------------
// Flows keep their step count of called functions (calls); the lists themselves stay in the store.
export const forWindow = (m: ProductModel): ProductModel => ({
  ...m, nodes: Object.fromEntries(Object.entries(m.nodes).map(([id, n]) => [id, { ...n, flows: n.flows.map((f) => ({ ...f, fns: [] })) }]))
})
// One flow's called functions, from the stored model. null: no stored model, or no such flow.
export function flowFns(db: Store, at: Placed, node: string, action: string): FnCall[] | null {
  return storedModel(db, at)?.nodes[node]?.flows.find((f) => f.action === action)?.fns ?? null
}

// ---- Claude's notes -----------------------------------------------------------------------------------------------
// What sessions recorded on the map about a file: shown on the product node of that file.
export type MapNote = { file: string; entity: number; name: string; comments: { author: string; text: string; resolved: boolean }[]; properties: { label: string; value: string; pending: string | null }[] }
// The map tables' notes for a project: screen notes (purposes) and the comments / properties per file.
export function productNotes(db: Store, project: string): { screens: ScreenNote[]; notes: MapNote[] } {
  const map = readMap(db, project)
  const screens = map.entities.filter((e) => e.kind === 'screen' && e.status === 'accepted' && e.about).map((e) => ({ id: e.id, name: e.name, file: e.file, about: e.about! }))
  const notes: MapNote[] = map.entities.map((e) => ({
    file: e.file, entity: e.id, name: e.name,
    comments: map.comments.filter((c) => c.entity_id === e.id).map((c) => ({ author: c.author, text: c.text, resolved: c.resolved })),
    properties: map.properties.filter((p) => p.entity_id === e.id).map((p) => ({ label: p.label, value: p.value, pending: p.pending }))
  })).filter((n) => n.comments.length || n.properties.length)
  return { screens, notes }
}
// Notes only (a map change): each node's purpose from the stored model, no code read. null: no stored model.
export type NotesUpdate = { purposes: Record<string, { text: string; entity: number } | null>; notes: MapNote[] }
export function notesUpdate(db: Store, at: Placed): NotesUpdate | null {
  const stored = storedModel(db, at)
  if (!stored) return null
  const { screens, notes } = productNotes(db, at.project)
  const withNotes = attachNotes(stored, screens)
  return { purposes: Object.fromEntries(Object.values(withNotes.nodes).map((n) => [n.id, n.purpose])), notes }
}
// Moves on every write to the map tables (migration 33's triggers). 0: the row is not there (no map write yet).
export const mapVersion = (db: Store): number => (db.prepare('SELECT n FROM map_version WHERE id = 1').get() as { n: number } | undefined)?.n ?? 0

// ---- layouts ------------------------------------------------------------------------------------------------------
// Saved places per project and view: JSON as the window sent it (map-flow.ts SavedLayout).
export function layoutsOf(db: Store, project: string): Record<string, unknown> {
  const rows = db.prepare('SELECT view, layout FROM product_layouts WHERE project = ?').all(project) as { view: string; layout: string }[]
  return Object.fromEntries(rows.map((r) => [r.view, JSON.parse(r.layout) as unknown]))
}
export function saveLayout(db: Store, project: string, view: string, layout: unknown): void {
  db.prepare('INSERT OR REPLACE INTO product_layouts (project, view, layout, updated_at) VALUES (?, ?, ?, ?)').run(project, view, JSON.stringify(layout), new Date().toISOString())
}
export function resetLayout(db: Store, project: string, view: string): void {
  db.prepare('DELETE FROM product_layouts WHERE project = ? AND view = ?').run(project, view)
}
