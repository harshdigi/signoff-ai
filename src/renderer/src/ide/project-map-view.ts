// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
// The Map β tab's logic (SIGNOFF-51), kept out of the component so it can be tested.
// Types mirror src/shared/project-map.ts and src/main/ipc-map.ts (the renderer can't import main-process code).
export type Kind = 'endpoint' | 'service' | 'table' | 'job' | 'client' | 'screen' | 'other'
export type MapEntity = {
  id: number; repo: string; module: string; kind: Kind; name: string; file: string; line: number | null; about: string | null
  source: 'graph' | 'claude'; verified: boolean; session_id: string | null; created_at: string
  status: 'accepted' | 'suggested' | 'dismissed'; reason: string | null
}
export type MapLink = { id: number; from_id: number; to_id: number; label: string; source: 'graph' | 'claude'; session_id: string | null; created_at: string }
export type MapProperty = {
  id: number; entity_id: number; key: string; label: string; value: string; options: string[]; bind: string | null
  session_id: string | null; updated_at: string; pending: string | null
}
export type MapTrace = { id: number; repo: string; title: string; steps: { entity: number; label: string }[]; session_id: string | null; created_at: string }
export type MapComment = { id: number; entity_id: number; author: string; text: string; parent_id: number | null; resolved: boolean; created_at: string }
export type ProjectMap = { repo: string; entities: MapEntity[]; links: MapLink[]; properties: MapProperty[]; traces: MapTrace[]; comments: MapComment[] }
export type GraphUse =
  | { state: 'used'; at: string; entities: number; links: number; more: number; updated: boolean }
  | { state: 'no-graphify' } | { state: 'no-graph' } | { state: 'failed'; detail: string }
export type RepoChoice = { top: string; project: string; changed: number; checkouts: number; ticketMatch: boolean }
// Zoom levels: mirror src/shared/map-zoom.ts.
export const LEVELS = ['task', 'module', 'area', 'project'] as const
export type Level = (typeof LEVELS)[number]
export type Focus = { kind: 'task' } | { kind: 'area'; name: string } | { kind: 'module'; name: string }
export type Zoom = { level: Level; focus: Focus; page: number }
export type Basis = 'docs' | 'inferred' | 'folder'
export type BoxKind = 'file' | 'module' | 'area'
export type ZoomBox = {
  key: string; kind: BoxKind; label: string; area: string; module: string | null
  files: number; taskFiles: string[]; here: boolean; fileKind: Kind | null
  basis: Record<Basis, number>; topFiles: { file: string; refs: number }[]; docs: { doc: string; anchors: number }[]
  links: { key: string; label: string; weight: number; out: boolean }[]
}
export type WeightedLink = { from: string; to: string; weight: number }
export type ZoomView = {
  zoom: Zoom; boxes: ZoomBox[]; links: WeightedLink[]; total: number; more: { count: number; page: number } | null
  crumbs: { area: string | null; module: string | null }; documented: boolean
}
// ER tables: mirror src/shared/rails-schema.ts and ErView in src/main/ipc-map.ts.
export type Column = { name: string; type: string; pk: boolean; fk: string | null; nullable: boolean }
export type SchemaTable = { name: string; pk: { name: string; type: string } | null; columns: Column[] }
export type Relation = { from: string; column: string; to: string; kind: 'foreign_key' | 'references' | 'inferred' }
export type ModelTable = { file: string; table: string; basis: 'table_name' | 'sti' | 'convention' }
export type ErView = { schema: string | null; tables: SchemaTable[]; relations: Relation[]; models: ModelTable[]; seeds: string[]; more: number }
export type MapView = {
  kind: 'map'; repo: string; top: string; repos: RepoChoice[]; map: ProjectMap; changed: string[]; areas: { module: string; files: number }[]
  sessions: { id: string; title: string | null; ticket: string | null; started_at: string }[]; graph: GraphUse | null; er: ErView | null
  task: { files: string[]; ticket: string | null; total: number; page: number; more: number }
  mapped: { entities: number; modules: string[] }
  zoom: ZoomView; linksError: string | null; docsDir: string | null
}
export type MapPick = { kind: 'pick'; folder: string; repos: RepoChoice[] }

export const KIND_TAG: Record<Kind, string> = { endpoint: 'API', service: 'SVC', table: 'DB', job: 'JOB', client: 'EXT', screen: 'UI', other: '···' }
export const KIND_NAME: Record<Kind, string> = { endpoint: 'Endpoint', service: 'Service', table: 'Table', job: 'Job', client: 'Client', screen: 'Screen', other: 'Other' }

// How the map grew: each session that added entities, in the order it first added one.
export type GrowthStep = { session: string; title: string; added: number; at: string }
export function growth(v: MapView): GrowthStep[] {
  const by = new Map<string, { added: number; at: string }>()
  for (const e of v.map.entities) {
    if (!e.session_id) continue
    const g = by.get(e.session_id)
    by.set(e.session_id, { added: (g?.added ?? 0) + 1, at: g && g.at < e.created_at ? g.at : e.created_at })
  }
  const title = (id: string): string => {
    const s = v.sessions.find((x) => x.id === id)
    return s?.title || s?.ticket || id.slice(0, 8)
  }
  return [...by].map(([session, g]) => ({ session, title: title(session), ...g })).sort((a, b) => a.at.localeCompare(b.at))
}

// The map as it was once growth step `upto` had added its part (null: as it is now).
// Entities and links with no session are always shown; a trace only when all its steps are.
export function asOf(m: ProjectMap, steps: GrowthStep[], upto: number | null): ProjectMap {
  if (upto === null) return m
  const known = new Set(steps.slice(0, upto + 1).map((s) => s.session))
  const keep = (session: string | null): boolean => !session || known.has(session)
  const entities = m.entities.filter((e) => keep(e.session_id))
  const ids = new Set(entities.map((e) => e.id))
  return {
    repo: m.repo, entities,
    links: m.links.filter((l) => ids.has(l.from_id) && ids.has(l.to_id) && keep(l.session_id)),
    properties: m.properties.filter((p) => ids.has(p.entity_id)),
    traces: m.traces.filter((t) => keep(t.session_id) && t.steps.every((s) => ids.has(s.entity))),
    comments: m.comments.filter((c) => ids.has(c.entity_id))
  }
}

// Coverage: areas (code folders, by the module rule) that have at least one entity on the whole stored map, and the
// ones that have none. The canvas shows only the task's part, so this comes from v.mapped.
export function coverage(v: MapView): { mapped: number; total: number; entities: number; unmapped: { module: string; files: number }[] } {
  const mods = new Set(v.mapped.modules)
  const unmapped = v.areas.filter((a) => !mods.has(a.module))
  return { mapped: v.areas.length - unmapped.length, total: v.areas.length, entities: v.mapped.entities, unmapped }
}

// new: this session added it; changed: this session changed its file. New wins over changed.
export function markOf(e: MapEntity, session: string, changed: Set<string>): 'new' | 'changed' | null {
  return e.session_id === session ? 'new' : changed.has(e.file) ? 'changed' : null
}

export const callsOf = (links: MapLink[], id: number): MapLink[] => links.filter((l) => l.from_id === id)
export const calledBy = (links: MapLink[], id: number): MapLink[] => links.filter((l) => l.to_id === id)

// A trace's hops, numbered from 1, with each step's entity.
export function hops(t: MapTrace, entities: MapEntity[]): { n: number; entity: MapEntity; label: string }[] {
  const byId = new Map(entities.map((e) => [e.id, e]))
  return t.steps.flatMap((s, i) => {
    const e = byId.get(s.entity)
    return e ? [{ n: i + 1, entity: e, label: s.label }] : []
  })
}

// Trace focus: its entities, and the links between consecutive hops (either direction).
export function traceFocus(steps: { entity: MapEntity }[], links: MapLink[]): { entities: Set<number>; links: Set<number> } {
  const pairs = new Set(steps.slice(1).flatMap((s, i) => [`${steps[i].entity.id}>${s.entity.id}`, `${s.entity.id}>${steps[i].entity.id}`]))
  return { entities: new Set(steps.map((s) => s.entity.id)), links: new Set(links.filter((l) => pairs.has(`${l.from_id}>${l.to_id}`)).map((l) => l.id)) }
}

export const at = (e: MapEntity): string => `${e.file}${e.line ? `:${e.line}` : ''}`

// The places the Code tab shows: the entity's own line, then each property's bound line (each once).
export function codePlaces(e: MapEntity, props: MapProperty[]): string[] {
  return [...new Set([`${e.file}:${e.line ?? 1}`, ...props.map((p) => p.bind).filter((b): b is string => !!b)])]
}

const quote = (s: string): string => `"${s.replace(/(["\\$`])/g, '\\$1')}"`

// What the chat gets when you change a property: a request to Claude, never a code edit made here.
export function changeRequest(e: MapEntity, p: MapProperty, value: string): string {
  const where = p.bind ? `at ${p.bind}` : `where ${e.name} sets it (no line is recorded for it)`
  const cmd = `signoff map prop --entity ${e.id} --key ${p.key} --label ${quote(p.label)} --value ${quote(value)}${p.options.length ? ` --options ${quote(p.options.join(','))}` : ''}${p.bind ? ` --bind ${p.bind}` : ''}`
  return `Map β: please change "${p.label}" on ${e.name} from ${p.value} to ${value}, ${where}. Propose the change as usual. Once it is applied, update the map with:\n${cmd}`
}

// What the chat gets for "Send to Claude" on a comment thread.
export function threadMessage(e: MapEntity, thread: MapComment[]): string {
  return [`Map β comment thread on ${e.name} (${at(e)}):`, ...thread.map((c) => `- ${c.author === 'you' ? 'Me' : c.author}: ${c.text}`),
    'Answer in the chat. If it asks for a change, propose it as usual.'].join('\n')
}

// ---- zoom levels ------------------------------------------------------------------------------------------------
export const LEVEL_NAME: Record<Level, string> = { task: 'Task', module: 'Module', area: 'Area', project: 'Project' }

// What a region box says about how its area was found: from flow docs, inferred from its module, or by folder.
export function basisNote(b: ZoomBox): string {
  if (b.basis.docs && !b.basis.inferred && !b.basis.folder) return 'from flow docs'
  if (!b.basis.docs && !b.basis.inferred) return 'by folder · not documented'
  return [b.basis.docs && `${b.basis.docs} from docs`, b.basis.inferred && `${b.basis.inferred} inferred`, b.basis.folder && `${b.basis.folder} by folder`].filter(Boolean).join(' · ')
}

// The chat message for "Where else could this fit?": Claude searches and records candidates as suggestions.
export function fitMessage(what: string, files: string[]): string {
  return [`Map β: where else could ${what} fit? Search the code for other places that do the same job or should share this change`,
    '(siblings, other callers, other flows). Do not change code.', ...(files.length ? ['Its files:', ...files.slice(0, 10).map((f) => `- ${f}`)] : []),
    'Record each candidate as a suggestion; the user accepts or dismisses it in the Map tab:',
    '  signoff map add --name <name> --kind endpoint|service|table|job|client|screen|other --file <path> --line <n> --suggested --reason "<why it fits>"'].join('\n')
}

// Link thickness from its weight (references between two regions): 1 to 5 px.
export const linkWidth = (weight: number, max: number): number => 1 + Math.round(4 * Math.min(1, weight / Math.max(1, max)))

// Zooming in on a box (double-click): mirrors zoomInto in src/shared/map-zoom.ts (the renderer can't import it).
export function zoomInto(level: Level, b: { kind: BoxKind; key: string }): Zoom | null {
  if (b.kind === 'area') return { level: level === 'project' ? 'area' : 'module', focus: { kind: 'area', name: b.key }, page: 0 }
  if (b.kind === 'module') return { level: 'task', focus: { kind: 'module', name: b.key }, page: 0 }
  return null
}
// One level out or in: mirrors zoomOut / zoomIn in src/shared/map-zoom.ts. area: the current view's area crumb.
export function zoomStep(z: Zoom, out: boolean, area: string | null): Zoom | null {
  const i = LEVELS.indexOf(z.level) + (out ? 1 : -1)
  if (i < 0 || i >= LEVELS.length) return null
  const level = LEVELS[i]
  const focus: Focus = out && z.focus.kind === 'module' && level !== 'module' ? (area ? { kind: 'area', name: area } : { kind: 'task' }) : z.focus
  return { level, focus, page: 0 }
}
// A file's module: mirrors folderModule in src/shared/map-zoom.ts (its first MODULE_DEPTH folders; a root file: ".").
export const folderModule = (file: string): string => {
  const dirs = file.split('/').slice(0, -1)
  return dirs.length ? dirs.slice(0, 3).join('/') : '.'
}
export const zoomKey = (z: Zoom): string => `${z.level}|${z.focus.kind}:${z.focus.kind === 'task' ? '' : z.focus.name}|${z.page}`

// Semantic zoom: a pinch or wheel gesture that ends past a threshold, moving that way, changes the level.
// - Out below ZOOM_OUT_BELOW (Task → Module → Area → Project); in above ZOOM_IN_ABOVE (not past Task).
// - Only the gesture's direction counts, so a fitted view that starts below the threshold does not jump again.
export const ZOOM_OUT_BELOW = 0.35
export const ZOOM_IN_ABOVE = 2
export function semanticStep(level: Level, from: number, to: number): 'out' | 'in' | null {
  return pinchStep(from, to, { out: level !== 'project', in: level !== 'task' })
}
// The same for any set of levels: can says whether there is a level out / in from here.
export function pinchStep(from: number, to: number, can: { out: boolean; in: boolean }): 'out' | 'in' | null {
  if (to < from && to < ZOOM_OUT_BELOW && can.out) return 'out'
  if (to > from && to > ZOOM_IN_ABOVE && can.in) return 'in'
  return null
}
// The region under a point (the view's centre when zooming in): the box holding it, else the nearest box.
export function regionAt(boxes: { key: string; x: number; y: number; w: number; h: number }[], p: { x: number; y: number }): string | null {
  const inside = boxes.find((b) => p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h)
  if (inside) return inside.key
  const dist = (b: (typeof boxes)[number]): number => Math.hypot(b.x + b.w / 2 - p.x, b.y + b.h / 2 - p.y)
  return boxes.length ? boxes.reduce((a, b) => (dist(b) < dist(a) ? b : a)).key : null
}

// Board changes reload the map only while it shows; one missed while hidden reloads it once when it shows again.
export type ReloadGate = { visible: boolean; missed: boolean }
export function boardChanged(g: ReloadGate): { gate: ReloadGate; reload: boolean } {
  return g.visible ? { gate: g, reload: true } : { gate: { ...g, missed: true }, reload: false }
}
export function shownAgain(g: ReloadGate, visible: boolean): { gate: ReloadGate; reload: boolean } {
  return { gate: { visible, missed: visible ? false : g.missed }, reload: visible && g.missed }
}
