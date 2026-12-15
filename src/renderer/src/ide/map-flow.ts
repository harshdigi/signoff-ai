// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import type { ElkNode } from 'elkjs/lib/elk-api'
import type { ErView, Kind, MapEntity, MapLink, ZoomView } from './project-map-view'

// The Map β canvas (SIGNOFF-51) as a scene: what is drawn, and the ELK graph that places it. Pure, so tested.
// - A request reads left to right: entry points (endpoints, screens, jobs) → services → tables → outside clients.
//   ELK partitions keep those columns in that order.
// - Module level nests modules inside their area (compound nodes); the other levels are flat.
// - Ids: e<entity id>, t<table>, r<region key>, g<area>, more; edges l<link id>, m<entity>:<table>, f<table>.<column>, w<from>><to>.
// - The product view (product-view.ts) adds product and step nodes, and DOWN scenes: parents above their parts.
export type SceneNodeType = 'entity' | 'table' | 'region' | 'group' | 'more' | 'product' | 'step' | 'state'
export type SceneNode = { id: string; type: SceneNodeType; ref: string; parent: string | null; w: number; h: number; column: number | null }
// call: code refers to code; data: a model file to its table; er: a table's foreign key to another table;
// contain: a screen to a part it shows; link: two features that share data, backend or navigation (product view).
// Links are drawn but not laid out by ELK, so a screen's parts stay in one row below it.
// transition: a state machine's event from one state to another (map-run.ts), its label always shown.
export type EdgeStyle = 'call' | 'data' | 'er' | 'contain' | 'link' | 'transition'
// weight: summed references at the aggregated levels (drawn as thickness); 0 at the task level.
// badges: small marks on a transition (its side effects: webhook, job, notify).
export type SceneEdge = { id: string; from: string; to: string; style: EdgeStyle; label: string; weight: number; inferred: boolean; badges?: string[] }
// direction DOWN: top-down, and each group lays its own children out left to right (no edges cross into a group).
export type Scene = { nodes: SceneNode[]; edges: SceneEdge[]; direction?: 'RIGHT' | 'DOWN' }

export const COLUMN: Record<Kind, number> = { endpoint: 0, screen: 0, job: 0, service: 1, other: 1, table: 2, client: 3 }
const MORE_COLUMN = 4
export const ENTITY = { w: 240, h: 64 }
export const REGION = { w: 240, h: 88 }
export const MORE = { w: 170, h: 52 }
export const TABLE_W = 270
export const TABLE_ROWS = 8 // a table shows this many columns until opened
const TABLE_HEAD = 36
const TABLE_ROW = 20
const TABLE_FOOT = 24
export const tableHeight = (columns: number, open: boolean): number =>
  TABLE_HEAD + TABLE_ROW * (open ? columns : Math.min(columns, TABLE_ROWS)) + (columns > TABLE_ROWS ? TABLE_FOOT : 0)

// Task level: the task's entities, its tables (when the repo has a schema) and a "+N more" box.
// open: tables showing all their columns.
export function taskScene(o: { entities: MapEntity[]; links: MapLink[]; er: ErView | null; more: number; open: Set<string> }): Scene {
  const nodes: SceneNode[] = o.entities.map((e) => ({ id: `e${e.id}`, type: 'entity', ref: String(e.id), parent: null, ...ENTITY, column: COLUMN[e.kind] }))
  const edges: SceneEdge[] = o.links.map((l) => ({ id: `l${l.id}`, from: `e${l.from_id}`, to: `e${l.to_id}`, style: 'call', label: l.label, weight: 0, inferred: false }))
  for (const t of o.er?.tables ?? []) nodes.push({ id: `t${t.name}`, type: 'table', ref: t.name, parent: null, w: TABLE_W, h: tableHeight(t.columns.length, o.open.has(t.name)), column: COLUMN.table })
  const shown = new Set(o.er?.tables.map((t) => t.name))
  for (const m of o.er?.models ?? []) {
    if (!shown.has(m.table)) continue
    for (const e of o.entities.filter((x) => x.file === m.file)) {
      edges.push({ id: `m${e.id}:${m.table}`, from: `e${e.id}`, to: `t${m.table}`, style: 'data', label: m.basis === 'convention' ? 'model' : m.basis === 'sti' ? 'model (STI)' : 'model (table_name)', weight: 0, inferred: false })
    }
  }
  for (const r of o.er?.relations ?? []) {
    if (r.from === r.to) continue // a table pointing at itself (parent_id): shown on its column, not as a loop
    edges.push({ id: `f${r.from}.${r.column}`, from: `t${r.from}`, to: `t${r.to}`, style: 'er', label: r.column, weight: 0, inferred: r.kind === 'inferred' })
  }
  if (o.more > 0) nodes.push({ id: 'more', type: 'more', ref: String(o.more), parent: null, ...MORE, column: MORE_COLUMN })
  return { nodes, edges }
}

// Module, area and project levels, and a module zoomed into at Task (file boxes). Modules sit inside their area.
export function regionScene(v: ZoomView): Scene {
  const grain = v.boxes[0]?.kind
  const nodes: SceneNode[] = []
  if (grain === 'module') {
    for (const area of [...new Set(v.boxes.map((b) => b.area))]) nodes.push({ id: `g${area}`, type: 'group', ref: area, parent: null, w: 0, h: 0, column: null })
  }
  for (const b of v.boxes) {
    nodes.push({ id: `r${b.key}`, type: 'region', ref: b.key, parent: grain === 'module' ? `g${b.area}` : null, ...REGION, column: grain === 'file' ? COLUMN[b.fileKind ?? 'other'] : null })
  }
  if (v.more) nodes.push({ id: 'more', type: 'more', ref: String(v.more.count), parent: null, ...MORE, column: grain === 'file' ? MORE_COLUMN : null })
  const edges = v.links.map((l): SceneEdge => ({ id: `w${l.from}>${l.to}`, from: `r${l.from}`, to: `r${l.to}`, style: 'call', label: `${l.weight} refs`, weight: l.weight, inferred: false }))
  return { nodes, edges }
}

// What identifies a layout: every node's place in the tree, size and column, and every edge. Same key, same layout.
export const sceneKey = (s: Scene): string =>
  [s.direction ?? 'RIGHT', ...s.nodes.map((n) => `${n.id}:${n.parent ?? ''}:${n.w}x${n.h}:${n.column ?? ''}`), ...s.edges.map((e) => `${e.id}`)].join('|')

const GROUP_PADDING = '[top=36,left=16,bottom=16,right=16]'
// The ELK input. Columns become partitions only when every node has one and there are no groups.
export function elkGraph(s: Scene): ElkNode {
  const grouped = s.nodes.some((n) => n.type === 'group')
  const down = s.direction === 'DOWN'
  const partitioned = !grouped && s.nodes.length > 0 && s.nodes.every((n) => n.column !== null)
  const lane: Record<string, string> = down ? { 'elk.algorithm': 'layered', 'elk.direction': 'RIGHT', 'elk.layered.spacing.nodeNodeBetweenLayers': '50', 'elk.spacing.nodeNode': '16', 'elk.separateConnectedComponents': 'false' } : {}
  const elkNode = (n: SceneNode): ElkNode => ({
    id: n.id,
    ...(n.type === 'group' ? { layoutOptions: { 'elk.padding': GROUP_PADDING, ...lane }, children: s.nodes.filter((c) => c.parent === n.id).map(elkNode) }
      : { width: n.w, height: n.h, ...(partitioned ? { layoutOptions: { 'elk.partitioning.partition': String(n.column) } } : {}) })
  })
  return {
    id: 'root',
    layoutOptions: {
      'elk.algorithm': 'layered', 'elk.direction': down ? 'DOWN' : 'RIGHT', 'elk.edgeRouting': 'ORTHOGONAL',
      'elk.layered.spacing.nodeNodeBetweenLayers': '90', 'elk.spacing.nodeNode': '28', 'elk.spacing.edgeNode': '18', 'elk.spacing.edgeEdge': '10',
      'elk.layered.considerModelOrder.strategy': 'NODES_AND_EDGES',
      // Unlinked nodes stay in their kind's column instead of being packed as separate components.
      'elk.separateConnectedComponents': 'false',
      ...(partitioned ? { 'elk.partitioning.activate': 'true' } : {}),
      ...(grouped && !down ? { 'elk.hierarchyHandling': 'INCLUDE_CHILDREN' } : {})
    },
    children: s.nodes.filter((n) => n.parent === null).map(elkNode),
    // a transition's label gets room between the layers (ELK places a label node for it)
    edges: s.edges.filter((e) => e.style !== 'link').map((e) => ({ id: e.id, sources: [e.from], targets: [e.to], ...(e.style === 'transition' ? { labels: [labelBox(e.label)] } : {}) }))
  }
}

// A label's box as drawn: about 6.5 px a character on a 2-line wrap at most TRANSITION_LABEL_W.
export const TRANSITION_LABEL_W = 180
export const labelBox = (text: string): { text: string; width: number; height: number } => {
  const one = text.length * 6.5 + 12
  return { text, width: Math.min(one, TRANSITION_LABEL_W), height: one > TRANSITION_LABEL_W ? 34 : 20 }
}

export type Point = { x: number; y: number }
export type Rect = { x: number; y: number; w: number; h: number }
// rel: a node's place in its parent (how React Flow places a child); abs: on the whole canvas. edges: route points, absolute.
export type Layout = { rel: Record<string, Rect>; abs: Record<string, Rect>; edges: Record<string, Point[]> }

// ELK's result as places. ELK (0.9) gives an edge's points relative to the group holding both its ends, so each
// route is moved by that group's place on the canvas.
export function placeScene(s: Scene, laid: ElkNode): Layout {
  const rel: Layout['rel'] = {}
  const abs: Layout['abs'] = {}
  const walk = (n: ElkNode, ox: number, oy: number): void => {
    for (const c of n.children ?? []) {
      const r = { x: c.x ?? 0, y: c.y ?? 0, w: c.width ?? 0, h: c.height ?? 0 }
      rel[c.id] = r
      abs[c.id] = { ...r, x: ox + r.x, y: oy + r.y }
      walk(c, ox + r.x, oy + r.y)
    }
  }
  walk(laid, 0, 0)
  const parent = new Map(s.nodes.map((n) => [n.id, n.parent]))
  const chain = (id: string): string[] => {
    const out: string[] = []
    for (let p = parent.get(id) ?? null; p; p = parent.get(p) ?? null) out.push(p)
    return out
  }
  const edges: Layout['edges'] = {}
  for (const e of laid.edges ?? []) {
    const se = s.edges.find((x) => x.id === e.id)
    const sec = e.sections?.[0]
    if (!se || !sec) continue
    const above = new Set(chain(se.to))
    const holder = chain(se.from).find((p) => above.has(p))
    const o = holder ? abs[holder] : { x: 0, y: 0 }
    edges[e.id] = [sec.startPoint, ...(sec.bendPoints ?? []), sec.endPoint].map((p) => ({ x: p.x + o.x, y: p.y + o.y }))
  }
  return { rel, abs, edges }
}

// ---- saved layouts (product view) ------------------------------------------------------------------------------
// A layout as kept between opens: each node's place in its parent (with its size) and the edge routes that still fit.
export type SavedLayout = { nodes: Record<string, Rect>; edges: Record<string, Point[]> }
export const savedOf = (l: Layout): SavedLayout => ({ nodes: l.rel, edges: l.edges })
// Places on the canvas from places in parents.
function absOf(s: Scene, rel: Record<string, Rect>): Record<string, Rect> {
  const parent = new Map(s.nodes.map((n) => [n.id, n.parent]))
  const abs: Record<string, Rect> = {}
  const at = (id: string): Rect => {
    if (abs[id]) return abs[id]
    const r = rel[id]
    const p = parent.get(id)
    const o = p && rel[p] ? at(p) : { x: 0, y: 0 }
    return (abs[id] = { ...r, x: o.x + r.x, y: o.y + r.y })
  }
  for (const id of Object.keys(rel)) at(id)
  return abs
}
// A node and every node above it.
function withAncestors(s: Scene, id: string): string[] {
  const parent = new Map(s.nodes.map((n) => [n.id, n.parent]))
  const out: string[] = []
  for (let n: string | null | undefined = id; n; n = parent.get(n)) out.push(n)
  return out
}
// Every node of the scene saved: the saved layout as it was (no ELK). null: a node is new, so ELK runs.
export function restoreLayout(s: Scene, saved: SavedLayout): Layout | null {
  if (!s.nodes.length || !s.nodes.every((n) => saved.nodes[n.id])) return null
  const rel = Object.fromEntries(s.nodes.map((n) => [n.id, saved.nodes[n.id]]))
  return { rel, abs: absOf(s, rel), edges: Object.fromEntries(s.edges.filter((e) => saved.edges[e.id]).map((e) => [e.id, saved.edges[e.id]])) }
}
// ELK placed the scene; nodes saved before go back to their saved places, new ones keep ELK's.
// An edge keeps ELK's route when neither end (nor what holds it) moved; else its saved route when both ends are
// saved; else none (drawn as plain steps).
export function mergeLayout(s: Scene, elk: Layout, saved: SavedLayout): Layout {
  const rel = Object.fromEntries(s.nodes.filter((n) => elk.rel[n.id]).map((n) => [n.id, saved.nodes[n.id] ?? elk.rel[n.id]]))
  const moved = new Set(s.nodes.filter((n) => saved.nodes[n.id] && elk.rel[n.id] && (saved.nodes[n.id].x !== elk.rel[n.id].x || saved.nodes[n.id].y !== elk.rel[n.id].y)).map((n) => n.id))
  const edges: Layout['edges'] = {}
  for (const e of s.edges) {
    const ends = [...withAncestors(s, e.from), ...withAncestors(s, e.to)]
    if (elk.edges[e.id] && !ends.some((id) => moved.has(id))) edges[e.id] = elk.edges[e.id]
    else if (saved.edges[e.id] && ends.every((id) => saved.nodes[id])) edges[e.id] = saved.edges[e.id]
  }
  return { rel, abs: absOf(s, rel), edges }
}
// A node dragged to `to` (its place in its parent): routes touching it or anything inside it are dropped.
export function moveNode(s: Scene, l: Layout, id: string, to: Point): Layout {
  if (!l.rel[id]) return l
  const rel = { ...l.rel, [id]: { ...l.rel[id], x: to.x, y: to.y } }
  const edges = Object.fromEntries(Object.entries(l.edges).filter(([eid]) => {
    const e = s.edges.find((x) => x.id === eid)
    return !e || ![...withAncestors(s, e.from), ...withAncestors(s, e.to)].includes(id)
  }))
  return { rel, abs: absOf(s, rel), edges }
}

// A picked node, the nodes it links to and those edges. null: nothing picked, nothing dimmed.
export function sceneFocus(s: Scene, id: string | null): { nodes: Set<string>; edges: Set<string> } | null {
  if (!id) return null
  const touching = s.edges.filter((e) => e.from === id || e.to === id)
  return { nodes: new Set([id, ...touching.flatMap((e) => [e.from, e.to])]), edges: new Set(touching.map((e) => e.id)) }
}

// An ELK route as an SVG path, and the middle of its length (where its label goes).
export function routePath(points: Point[]): { d: string; mid: Point } {
  const d = points.map((p, i) => `${i ? 'L' : 'M'}${p.x},${p.y}`).join(' ')
  const lengths = points.slice(1).map((p, i) => Math.hypot(p.x - points[i].x, p.y - points[i].y))
  let left = lengths.reduce((a, b) => a + b, 0) / 2
  for (let i = 0; i < lengths.length; i++) {
    if (left <= lengths[i] && lengths[i] > 0) {
      const t = left / lengths[i]
      return { d, mid: { x: points[i].x + t * (points[i + 1].x - points[i].x), y: points[i].y + t * (points[i + 1].y - points[i].y) } }
    }
    left -= lengths[i]
  }
  return { d, mid: points[0] }
}
