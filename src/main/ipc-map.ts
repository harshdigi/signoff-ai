// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { basename, join } from '../shared/path'
import { BoundedMap } from '../shared/bounded-map'
import { app, ipcMain } from 'electron'
import { existsSync } from 'fs'
import { readdir, readFile, stat } from 'fs/promises'
import { fileLinks, GRAPH_FILE, graphFor, graphifyBin, neighbourhood, readGraph, refreshAsync, type Graph, type WeightedLink } from '../shared/graph'
import { anchorsOfRepo, nearFiles, placeFiles, taskMap, zoomView, type Zoom, type ZoomView } from '../shared/map-zoom'
import {
  addComment, areasOf, chosenRepo, growFromGraph, isCode, readMap, repoChoices, repoKey, requestChange, type Checkout, resolveThread, setStatus,
  type MapEntity, type ProjectMap, type RepoChoice, type Status
} from '../shared/project-map'
import { attachNotes, PRODUCT_READERS, type ProductModel } from '../shared/product-map'
import { flowFns, forWindow, layoutsOf, loadProductModel, notesUpdate, productNotes, resetLayout, saveLayout, storedModel, type CheckoutFiles, type MapNote } from './product-store'
import { attachDocAreas } from '../shared/rails-product'
import { walkthrough, type WalkStep } from '../shared/product-walk'
import {
  AREAS_PART, areasPrompt, claudeModel, codeSkeleton, explain, EXPLAIN_TIMEOUT_MS, featurePart, featureStale, inputHash, machineInput, MAP_TIMEOUT_MS, mapAreas, mapFeature,
  mappedFeatureId, storedPart, usageTotals, walkInput, type AreasMap, type Explanation, type FeatureMap, type Runner, type UsageTotals
} from './map-claude'
import { runHeadless } from './headless'
import { parseSchema, selectTables, tableNamed, tableOfModel, type ModelTable, type Relation, type Schema, type SchemaTable } from '../shared/rails-schema'
import { docSectionsFor, indexDocs, readDocsMeta, searchDocs } from './flows'
import { askInput, askMap, type AskOptions, type Asked } from './map-ask'
import { grepForAsk } from './code-search'
import type { Scope, Scoped } from './scopes'
import { getSettings } from './settings'
import type { Store } from './store'
import { gitAllowed, TRUST_FIRST, tryGit } from './workspace'

// The Map β tab (SIGNOFF-51, God mode beta).
// - One project graph per repo, built once at its main checkout; a worktree starts from a copy of it (graphFor). graphify update runs on the
//   first open of that graph in this app run and on Refresh; later opens, zooms and reloads read it as stored.
// - Opening it grows the stored map from the graph: the task's files plus one reference away.
// - ER tables (task level): from db/schema.rb at the checkout, for the task's models and table entities.
// - Task: the ticket's branch changes (Files changed "ticket" scope) plus files Claude recorded in the ticket's sessions;
//   a session with no ticket: its own changes ("session" scope).
// - Zoom levels (task, module, area, project) are worked out here; only the current view's boxes go to the window.
// - Product view (map:product, the tab's primary view): the app's screens, parts and flows, read from the checkout's
//   code by a product reader (src/shared/product-map.ts); the code graph is not read for it. The model is stored per
//   checkout and served again while its stamp holds (src/main/product-store.ts).
// - A session started in a folder that holds several repos maps one of them: the one picked in the tab, else the repo it
//   changed most. With none changed yet, the tab asks (MapPick) instead of failing.
// updated: graphify update ran for this open; false: the stored graph was read (it was updated earlier in this run).
export type GraphUse =
  | { state: 'used'; at: string; entities: number; links: number; more: number; updated: boolean }
  | { state: 'no-graphify' } | { state: 'no-graph' } | { state: 'failed'; detail: string }
export type MapView = {
  kind: 'map'; repo: string; top: string; repos: RepoChoice[]; map: ProjectMap; changed: string[]; areas: { module: string; files: number }[]
  sessions: { id: string; title: string | null; ticket: string | null; started_at: string }[]
  graph: GraphUse | null // null: read only, the graph was not asked (a reload after the board changed, or a zoom)
  er: ErView | null // null: not worked out at this level (only the task level draws tables)
  task: { files: string[]; ticket: string | null; total: number; page: number; more: number } // total / page / more: the task's entities
  mapped: { entities: number; modules: string[] } // the whole stored map, for coverage
  zoom: ZoomView; linksError: string | null; docsDir: string | null
}
// schema: db/schema.rb's path in the checkout; null when there is none (then nothing else is set).
// models: the shown models' tables; seeds: tables the task touches; more: related tables left out.
export type ErView = { schema: string | null; tables: SchemaTable[]; relations: Relation[]; models: ModelTable[]; seeds: string[]; more: number }
// open: grow the map from the graph, updating it first if this run has not; refresh: always update; read: neither.
export type OpenMode = 'open' | 'refresh' | 'read'
// The session's folder is not a repo and it changed none yet: the tab asks which repo to map.
export type MapPick = { kind: 'pick'; folder: string; repos: RepoChoice[] }
// The product view (Map β's primary view): the app as its users see it, read from the checkout's code.
// model null: no reader for this repo (reason says why). task: the files this session / ticket changed.
// stored: served from the store (no code read). layouts: saved node places per view (map-flow.ts SavedLayout).
// claude: a repo no reader knows. offer: not mapped yet (the tab offers "Map this project with Claude"); stale: Claude's
// map was made from files that changed since. usage: Claude's runs on this project's map so far.
export type ProductView = {
  kind: 'product'; repo: string; top: string; repos: RepoChoice[]; reader: string | null; model: ProductModel | null; reason: string | null
  task: { files: string[]; ticket: string | null }; notes: MapNote[]; stored: boolean; layouts: Record<string, unknown>
  claude: { offer: boolean; stale: boolean; graph: boolean } | null; usage: UsageTotals
}
// open: the stored model while its stamp holds; refresh: always read the code again.
export type ProductMode = 'open' | 'refresh'

export const TASK_ZOOM: Zoom = { level: 'task', focus: { kind: 'task' }, page: 0 }

export function registerMapIpc(db: Store, scopeOf: (session: string, scope: Scope) => Promise<Scoped>): void {
  // zoom: null opens on the task (TASK_ZOOM).
  ipcMain.handle('map:open', (_e, session: string, mode: OpenMode, wanted: string | null, zoom: Zoom | null) => timed(`open (${mode})`, () => openMap(db, scopeOf, session, mode, wanted, zoom)))
  ipcMain.handle('map:product', (_e, session: string, wanted: string | null, mode: ProductMode) => timed(`product (${mode})`, () => openProduct(db, scopeOf, session, wanted, mode)))
  ipcMain.handle('map:productNotes', (_e, project: string, checkout: string) => notesUpdate(db, { project, checkout }))
  ipcMain.handle('map:productFns', (_e, project: string, checkout: string, node: string, action: string) => flowFns(db, { project, checkout }, node, action))
  // Claude (map-claude.ts): explanations, walkthroughs and the map of a repo no reader knows. stored: read the store only.
  ipcMain.handle('map:explain', (_e, project: string, checkout: string, kind: 'machine' | 'walk', id: string, stored: boolean) => explainPart(db, { project, checkout }, kind, id, stored))
  ipcMain.handle('map:claudeMap', (_e, session: string, wanted: string | null, force: boolean) => timed('claude map', () => claudeMapAreas(db, scopeOf, session, wanted, force)))
  ipcMain.handle('map:claudeFeature', (_e, project: string, checkout: string, node: string) => timed('claude feature', () => claudeMapFeature(db, { project, checkout }, node)))
  ipcMain.handle('map:usage', (_e, project: string) => usageTotals(db, project))
  // Map β search: flow-doc sections holding the words (no tokens); Ask Claude (one read-only run, stored per question).
  ipcMain.handle('map:searchDocs', (_e, project: string, query: string) => docHits(db, project, query))
  ipcMain.handle('map:ask', (_e, project: string, checkout: string, question: string, o: AskOptions) => timed('claude ask', () => askPlace(db, { project, checkout }, question, o)))
  ipcMain.handle('map:layoutSave', (_e, project: string, view: string, layout: unknown) => saveLayout(db, project, view, layout))
  ipcMain.handle('map:layoutReset', (_e, project: string, view: string) => resetLayout(db, project, view))
  ipcMain.handle('map:request', (_e, property: number, value: string) => requestChange(db, property, value))
  ipcMain.handle('map:comment', (_e, c: { entity: number; text: string; parent?: number | null }) => addComment(db, { ...c, author: 'you' }))
  ipcMain.handle('map:resolve', (_e, thread: number, resolved: boolean) => resolveThread(db, thread, resolved))
  ipcMain.handle('map:status', (_e, entity: number, status: Status) => setStatus(db, entity, status))
}

// The checkout a session's map reads: its own repo, the one picked in the tab, or the one it changed most.
type Checkedout = { kind: 'checkout'; row: { cwd: string; ticket: string | null }; scope: Scoped; top: string; repo: string; repos: RepoChoice[]; changed: string[] }
async function sessionCheckout(db: Store, scopeOf: (session: string, scope: Scope) => Promise<Scoped>, session: string, wanted: string | null): Promise<Checkedout | MapPick> {
  const row = db.prepare('SELECT cwd, ticket FROM sessions WHERE id = ?').get(session) as { cwd: string | null; ticket: string | null } | undefined
  const cwd = row?.cwd
  if (!row || !cwd || !existsSync(cwd)) throw new Error('this session has no folder yet')
  if (!gitAllowed(db, cwd)) throw new Error(TRUST_FIRST) // an open folder not trusted yet: no git there (M5)
  const scope = await timed('scope', () => scopeOf(session, 'session'))
  const own = await tryGit(cwd, ['rev-parse', '--show-toplevel'])
  const changedIn = new Map<string, number>()
  for (const g of scope.groups) changedIn.set(g.root, (changedIn.get(g.root) ?? 0) + g.files.length)
  const nearby = own ? [] : (await readdir(cwd, { withFileTypes: true })).filter((d) => d.isDirectory() && existsSync(join(cwd, d.name, '.git'))).map((d) => join(cwd, d.name))
  const checkouts = await timed('checkouts', () => checkoutsOf(own ? [own] : [...changedIn.keys(), ...nearby]))
  const repos = repoChoices(own ? checkouts.find((c) => c.top === own) ?? { top: own, project: own } : null, changedIn, checkouts, row.ticket)
  const top = chosenRepo(repos, own, wanted)
  if (!top) return { kind: 'pick', folder: cwd, repos }
  const common = await tryGit(top, ['rev-parse', '--path-format=absolute', '--git-common-dir'])
  if (!common) throw new Error(`not a git repo: ${top}`)
  const repo = repoKey(top, common)
  return { kind: 'checkout', row: { cwd, ticket: row.ticket }, scope, top, repo, repos, changed: filesIn(scope, top) }
}

async function openMap(db: Store, scopeOf: (session: string, scope: Scope) => Promise<Scoped>, session: string, mode: OpenMode, wanted: string | null, zoom: Zoom | null): Promise<MapView | MapPick> {
  const co = await sessionCheckout(db, scopeOf, session, wanted)
  if (co.kind === 'pick') return co
  const { row, top, repo, repos, changed } = co
  const task = await timed('task', () => taskOf(db, session, row.ticket, repo, top, changed, scopeOf))
  const found = graphifyBin() ? await graphFor(repo, top) : null
  const at = found?.at ?? null
  const update = mode === 'refresh' || !!found?.seeded || !updatedThisRun.has(at ?? '')
  const graph = mode === 'read' ? null : await timed('graph', () => growMap(db, repo, at, session, task.files, update))
  let links: WeightedLink[] = []
  let linksError: string | null = null
  if (at && graph?.state !== 'failed') {
    try {
      links = await timed('links', () => graphLinks(at))
    } catch (e) {
      linksError = `code graph not read: ${(e as Error).message.split('\n')[0].slice(0, 200)}`
    }
  }
  const trackedFiles = await timed('files', () => trackedOf(top))
  const dir = getSettings(db).flowDocs
  const anchors = dir && existsSync(dir) ? await timed('docs', async () => anchorsOfRepo(indexDocs(dir).anchors, readDocsMeta(dir), repo)) : []
  const places = placeFiles([...new Set([...trackedFiles.filter(isCode), ...task.files])], anchors)
  const want = zoom ?? TASK_ZOOM
  const full = readMap(db, repo)
  const mine = taskMap(full, { task: task.files, near: nearFiles(links, task.files), sessions: task.sessions, page: want.level === 'task' && want.focus.kind === 'task' ? want.page : 0 })
  const ids = [...new Set(mine.map.entities.map((e) => e.session_id).filter((s): s is string => !!s))]
  const sessions = ids.length ? db.prepare(`SELECT id, title, ticket, started_at FROM sessions WHERE id IN (${ids.map(() => '?').join(',')})`).all(...ids) as MapView['sessions'] : []
  const taskLevel = want.level === 'task' && want.focus.kind === 'task'
  const er = taskLevel ? await timed('er', () => erOf(top, task.files, mine.map.entities)) : null
  return {
    kind: 'map', repo, top, repos, map: mine.map, changed, areas: areasOf(trackedFiles), sessions, graph, er,
    task: { files: task.files, ticket: row.ticket, total: mine.total, page: mine.page, more: mine.more },
    mapped: { entities: full.entities.length, modules: [...new Set(full.entities.map((e) => e.module))] },
    zoom: zoomView({ places, links, anchors, task: task.files, zoom: want }), linksError, docsDir: dir || null
  }
}

// The product view: the first reader that knows this repo reads its code, or its stored model while nothing changed;
// Claude's screen notes become purposes. A file listed by git but gone from disk is left out of the read (model.skipped).
async function openProduct(db: Store, scopeOf: (session: string, scope: Scope) => Promise<Scoped>, session: string, wanted: string | null, mode: ProductMode): Promise<ProductView | MapPick> {
  const co = await sessionCheckout(db, scopeOf, session, wanted)
  if (co.kind === 'pick') return co
  const { row, top, repo, repos, changed } = co
  const task = await timed('task', () => taskOf(db, session, row.ticket, repo, top, changed, scopeOf))
  const base = { kind: 'product' as const, repo, top, repos, task: { files: task.files, ticket: row.ticket }, stored: false, layouts: {}, claude: null, usage: usageTotals(db, repo) }
  const loaded = await timed('product model', () => loadProductModel(db, checkoutFiles(top), { project: repo, checkout: top }, PRODUCT_READERS, mode === 'refresh'))
  if (!loaded.reader) {
    // Not picked by hand: open the session's next project the product view can read, so the map is never stuck here.
    const readable = wanted ? null : await firstReadable(repos.filter((r) => r.top !== top))
    if (readable) return openProduct(db, scopeOf, session, readable, mode)
    // No reader: Claude's map of it when there is one, else the offer to make it.
    const mapped = await claudeModelFor(db, { project: repo, checkout: top })
    const { notes } = productNotes(db, repo)
    if (!mapped) return { ...base, reader: null, model: null, notes, reason: null, claude: { offer: true, stale: false, graph: !!(await graphOf(repo, top)) } }
    return { ...base, reader: 'claude', model: forWindow(mapped.model), notes, stored: true, layouts: layoutsOf(db, repo), reason: null, claude: { offer: false, stale: mapped.stale, graph: mapped.areas.graph } }
  }
  const { reader, model: read } = loaded
  if (!read.root) return { ...base, reader: reader.name, model: null, notes: [], reason: `The ${reader.name} reader found no app to start from: ${read.skipped.join('; ')}` }
  const { screens, notes } = productNotes(db, repo)
  return { ...base, reader: reader.name, model: forWindow(withDocAreas(db, repo, attachNotes(read, screens))), notes, stored: loaded.fromStore, layouts: layoutsOf(db, repo), reason: null }
}

// Rails features regrouped by the flow docs' areas when a docs folder is set (Settings › Flow docs).
function withDocAreas(db: Store, repo: string, m: ProductModel): ProductModel {
  if (m.reader !== 'rails') return m
  const dir = getSettings(db).flowDocs
  return dir && existsSync(dir) ? attachDocAreas(m, anchorsOfRepo(indexDocs(dir).anchors, readDocsMeta(dir), repo)) : m
}

// ---- Claude ---------------------------------------------------------------------------------------------------------
// Claude runs headless in the checkout with the user's own login; no tools unless a pass needs to read (read-only).
const runner = (cwd: string, timeoutMs: number): Runner => (args) => runHeadless(args, { cwd, timeoutMs })
// The code graph graphify keeps for this checkout, as stored (not updated here: the Code view updates it). null: none.
async function graphOf(repo: string, top: string): Promise<Graph | null> {
  if (!graphifyBin()) return null
  const found = await graphFor(repo, top).catch(() => null)
  if (!found) return null
  // an unreadable graph is mapped without, as when there is none (said in the model's notes)
  return readFile(join(found.at, GRAPH_FILE), 'utf8').then(readGraph, () => null)
}
async function readmeOf(top: string): Promise<string | null> {
  for (const f of ['README.md', 'README', 'readme.md', 'README.rst']) {
    const text = await readFile(join(top, f), 'utf8').catch(() => null)
    if (text !== null) return text.split('\n').slice(0, 80).join('\n')
  }
  return null
}
// The model behind explanations: the same one the window shows (stored code-read model with its flow-doc areas), or Claude's map.
async function modelFor(db: Store, at: { project: string; checkout: string }): Promise<ProductModel | null> {
  const read = storedModel(db, at)
  return read ? withDocAreas(db, at.project, read) : (await claudeModelFor(db, at))?.model ?? null
}
async function explainPart(db: Store, at: { project: string; checkout: string }, kind: 'machine' | 'walk', id: string, stored: boolean): Promise<{ explanation: Explanation | null; steps: WalkStep[]; usage: UsageTotals }> {
  const m = await modelFor(db, at)
  if (!m) throw new Error('No product model stored for this checkout yet: open the map first.')
  const io = checkoutFiles(at.checkout)
  let steps: WalkStep[] = []
  let input
  if (kind === 'machine') {
    const machine = m.machines?.[id]
    if (!machine) throw new Error(`No state machine ${id} in this map.`)
    input = await machineInput(machine, io)
  } else {
    const n = m.nodes[id]
    if (!n) throw new Error(`No place ${id} in this map.`)
    steps = walkthrough(m, id)
    if (!steps.length) return { explanation: null, steps, usage: usageTotals(db, at.project) }
    input = await walkInput(n, steps, io)
  }
  const explanation = await explain(db, at.project, input, io, runner(at.checkout, EXPLAIN_TIMEOUT_MS), { stored })
  return { explanation, steps, usage: usageTotals(db, at.project) }
}
// Flow-doc sections holding every word, each with the repo files its anchors point at. No docs folder: none.
export type DocHitView = { doc: string; heading: string; line: number; text: string; files: string[] }
function docHits(db: Store, repo: string, query: string): DocHitView[] {
  const dir = getSettings(db).flowDocs
  if (!dir || !existsSync(dir)) return []
  const meta = readDocsMeta(dir)
  return searchDocs(dir, query.split(/\s+/)).map((h) => ({ doc: h.doc, heading: h.heading, line: h.line, text: h.text, files: [...new Set(anchorsOfRepo(h.anchors, meta, repo).map((a) => a.file))] }))
}
// One question to Claude about the map the window shows (modelFor), stored per question, model and HEAD.
async function askPlace(db: Store, at: { project: string; checkout: string }, question: string, o: AskOptions): Promise<Asked & { usage: UsageTotals }> {
  if (!question.trim()) throw new Error('Ask a question first.')
  const m = await modelFor(db, at)
  if (!m) throw new Error('No product model stored for this checkout yet: open the map first.')
  const io = checkoutFiles(at.checkout)
  const head = await io.head()
  if (!head) throw new Error(`Could not read HEAD in ${at.checkout}`)
  const dir = getSettings(db).flowDocs
  const docs = dir && existsSync(dir) ? dir : null
  const meta = docs ? readDocsMeta(docs) : null
  const input = await askInput(m, question, {
    // no docs folder: no doc sections; anchors kept only for this repo's files
    docs: (terms) => (docs && meta ? docSectionsFor(docs, terms).map((d) => ({ doc: d.doc, heading: d.heading, line: d.line, text: d.text, files: anchorsOfRepo(d.anchors, meta, at.project).map((a) => a.file) })) : []),
    grep: (patterns) => grepForAsk(at.checkout, patterns),
    read: io.read
  })
  const asked = await askMap(db, at.project, m, input, head, io, runner(at.checkout, MAP_TIMEOUT_MS), o)
  return { ...asked, usage: usageTotals(db, at.project) }
}
// Claude's map of a repo no reader knows, from the store. stale: pass 1's input changed since (files added or gone).
async function claudeModelFor(db: Store, at: { project: string; checkout: string }): Promise<{ model: ProductModel; areas: AreasMap; stale: boolean } | null> {
  const areas = storedPart<AreasMap>(db, at.project, AREAS_PART)
  if (!areas) return null
  const io = checkoutFiles(at.checkout)
  const prompt = await areasInput(at.project, at.checkout)
  const features: Record<string, { map: FeatureMap; stale: boolean }> = {}
  for (const a of areas.body.areas) for (const f of a.features) {
    const kept = storedPart<FeatureMap>(db, at.project, featurePart(f.id))
    if (kept) features[f.id] = { map: kept.body, stale: await featureStale(io, kept.body) }
  }
  const stale = areas.hash !== inputHash(prompt)
  return { model: claudeModel(areas.body, features, stale), areas: areas.body, stale }
}
async function areasInput(repo: string, top: string): Promise<string> {
  const files = (await tryGit(top, ['ls-files']))?.split('\n').filter(Boolean) ?? []
  return areasPrompt(basename(repo), await readmeOf(top), codeSkeleton(files, await graphOf(repo, top)))
}
// Pass 1 (one call), then the product view as it now opens.
async function claudeMapAreas(db: Store, scopeOf: (session: string, scope: Scope) => Promise<Scoped>, session: string, wanted: string | null, force: boolean): Promise<ProductView | MapPick> {
  const co = await sessionCheckout(db, scopeOf, session, wanted)
  if (co.kind === 'pick') return co
  const graph = await graphOf(co.repo, co.top)
  await mapAreas(db, co.repo, basename(co.repo), await areasInput(co.repo, co.top), !!graph, checkoutFiles(co.top), runner(co.top, MAP_TIMEOUT_MS), { force })
  return openProduct(db, scopeOf, session, co.repo, 'open')
}
// Pass 2 for the feature on node f:<id> (one call unless stored and unchanged); the model as it now is.
async function claudeMapFeature(db: Store, at: { project: string; checkout: string }, node: string): Promise<ProductModel> {
  const id = mappedFeatureId(node)
  const areas = storedPart<AreasMap>(db, at.project, AREAS_PART)
  if (!id || !areas) throw new Error('This place was not mapped by Claude.')
  const feature = areas.body.areas.flatMap((a) => a.features).find((f) => f.id === id)
  const graph = await graphOf(at.project, at.checkout)
  const cited = [...new Set(feature?.cites.map((c) => c.split(':')[0]) ?? [])]
  const hood = graph ? neighbourhood(graph, at.checkout, cited) : null
  const neighbours = hood ? hood.links.slice(0, 30).map((l) => `- ${l.from} → ${l.to}: ${l.label}`) : []
  await mapFeature(db, at.project, basename(at.project), areas.body, id, neighbours, checkoutFiles(at.checkout), runner(at.checkout, MAP_TIMEOUT_MS))
  const mapped = await claudeModelFor(db, at)
  return forWindow(mapped!.model)
}

// A checkout's files as the product store reads them.
const checkoutFiles = (top: string): CheckoutFiles => ({
  list: async () => (await tryGit(top, ['ls-files', '--cached', '--others', '--exclude-standard']))?.split('\n').filter(Boolean) ?? null,
  head: async () => (await tryGit(top, ['rev-parse', 'HEAD']))?.trim() || null,
  stat: async (f) => stat(join(top, f)).then((s) => ({ size: s.size, mtimeMs: s.mtimeMs }), () => null),
  read: async (f) => readFile(join(top, f), 'utf8').catch(() => null)
})

// Dev builds log how long each step of map:open took (main process console).
async function timed<T>(label: string, run: () => Promise<T>): Promise<T> {
  if (app.isPackaged) return run()
  const t0 = performance.now()
  try {
    return await run()
  } finally {
    console.log(`[map:open] ${label}: ${Math.round(performance.now() - t0)} ms`)
  }
}

const filesIn = (scope: Scoped, top: string): string[] =>
  scope.groups.find((g) => g.root === top)?.files.filter((f) => f.status !== 'deleted').map((f) => f.path) ?? []

// The task's files. With a ticket: the branch's changes plus files Claude recorded (accepted) in any session on that
// ticket. Without one: this session's own changes.
async function taskOf(db: Store, session: string, ticket: string | null, repo: string, top: string, changed: string[], scopeOf: (session: string, scope: Scope) => Promise<Scoped>): Promise<{ files: string[]; sessions: string[] }> {
  if (!ticket) return { files: changed, sessions: [session] }
  const branch = filesIn(await scopeOf(session, 'ticket'), top)
  const sessions = (db.prepare('SELECT id FROM sessions WHERE ticket = ?').all(ticket) as { id: string }[]).map((s) => s.id)
  const recorded = (db.prepare(`SELECT DISTINCT file FROM map_entities WHERE repo = ? AND source = 'claude' AND status = 'accepted' AND session_id IN (${sessions.map(() => '?').join(',')})`)
    .all(repo, ...sessions) as { file: string }[]).map((r) => r.file)
  return { files: [...new Set([...branch, ...recorded])].sort(), sessions }
}

// The first project (in the session's order) a product reader recognises; null: none. Each costs one git ls-files.
async function firstReadable(choices: RepoChoice[]): Promise<string | null> {
  for (const c of choices) {
    const listed = await tryGit(c.top, ['ls-files', '--cached', '--others', '--exclude-standard'])
    if (listed !== null && PRODUCT_READERS.some((r) => r.detect(listed.split('\n').filter(Boolean)))) return c.project
  }
  return null
}

// Each checkout with the project (main checkout) it belongs to. A folder git cannot read is left out.
async function checkoutsOf(tops: string[]): Promise<Checkout[]> {
  const found = await Promise.all([...new Set(tops)].map(async (top) => {
    const common = await tryGit(top, ['rev-parse', '--path-format=absolute', '--git-common-dir'])
    return common ? { top, project: repoKey(top, common) } : null
  }))
  return found.filter((c): c is Checkout => c !== null)
}

// Per-repo caches below keep the repos used last; one dropped is read again when next asked.
const KEEP_MAP_REPOS = 6

// The graph's file-to-file references, re-read only when graph.json changed.
const linkCache = new BoundedMap<string, { stamp: number; links: WeightedLink[] }>(KEEP_MAP_REPOS)
async function graphLinks(at: string): Promise<WeightedLink[]> {
  const stamp = (await stat(join(at, GRAPH_FILE))).mtimeMs
  const hit = linkCache.get(at)
  if (hit && hit.stamp === stamp) return hit.links
  const links = fileLinks(readGraph(await readFile(join(at, GRAPH_FILE), 'utf8')), at)
  linkCache.set(at, { stamp, links })
  return links
}

// Graph folders graphify updated in this app run: later opens read them as stored (Refresh still updates).
const updatedThisRun = new Set<string>()

// Update the project graph when asked, then grow the stored map from the task's files.
async function growMap(db: Store, repo: string, at: string | null, session: string, task: string[], update: boolean): Promise<GraphUse> {
  const bin = graphifyBin()
  if (!bin) return { state: 'no-graphify' }
  if (!at) return { state: 'no-graph' }
  try {
    if (update) {
      await refreshAsync(at, bin)
      updatedThisRun.add(at)
    }
    const hood = neighbourhood(readGraph(await readFile(join(at, GRAPH_FILE), 'utf8')), at, task)
    return { state: 'used', at, ...growFromGraph(db, repo, session, hood), more: hood.more, updated: update }
  } catch (e) {
    return { state: 'failed', detail: (e as Error).message.split('\n')[0].slice(0, 200) }
  }
}

// The checkout's tracked files, re-listed only when git's index file changed (adds, removes, checkouts touch it).
// With no index path (git failed), listed every time.
const trackedCache = new BoundedMap<string, { stamp: number; files: string[] }>(KEEP_MAP_REPOS)
async function trackedOf(top: string): Promise<string[]> {
  const index = await tryGit(top, ['rev-parse', '--path-format=absolute', '--git-path', 'index'])
  const stamp = index ? await stat(index).then((s) => s.mtimeMs, () => null) : null
  const hit = trackedCache.get(top)
  if (hit && stamp !== null && hit.stamp === stamp) return hit.files
  const tracked = await tryGit(top, ['ls-files'])
  if (tracked === null) throw new Error(`git ls-files failed in ${top}`)
  const files = tracked.split('\n').filter(Boolean)
  if (stamp !== null) trackedCache.set(top, { stamp, files })
  return files
}

// The task's tables: models among the task's files and the shown entities' files, plus entities of kind table named
// like a table; then the tables they relate to (selectTables). Parsed schema.rb kept until the file changes.
const schemaCache = new BoundedMap<string, { stamp: number; schema: Schema }>(KEEP_MAP_REPOS)
async function erOf(top: string, taskFiles: string[], entities: MapEntity[]): Promise<ErView> {
  const path = join(top, 'db', 'schema.rb')
  if (!existsSync(path)) return { schema: null, tables: [], relations: [], models: [], seeds: [], more: 0 }
  const stamp = (await stat(path)).mtimeMs
  let schema = schemaCache.get(path)?.stamp === stamp ? schemaCache.get(path)!.schema : null
  if (!schema) {
    schema = parseSchema(await readFile(path, 'utf8'))
    schemaCache.set(path, { stamp, schema })
  }
  const names = new Set(schema.tables.map((t) => t.name))
  const modelFiles = [...new Set([...taskFiles, ...entities.map((e) => e.file)])].filter((f) => f.startsWith('app/models/'))
  const models: ModelTable[] = []
  for (const file of modelFiles) {
    const source = await readFile(join(top, file), 'utf8').catch(() => null) // a file deleted since: not a model now
    const m = source === null ? null : tableOfModel(file, source, names)
    if (m) models.push(m)
  }
  const named = entities.filter((e) => e.kind === 'table').map((e) => tableNamed(e.name, names)).filter((t): t is string => !!t)
  const picked = selectTables(schema, [...models.map((m) => m.table), ...named])
  return { schema: path, ...picked, models }
}
