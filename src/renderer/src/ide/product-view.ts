// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import type { SavedLayout, Scene, SceneEdge, SceneNode } from './map-flow'
import type { MapPick, RepoChoice } from './project-map-view'

// Map β's product view (SIGNOFF-51), kept out of the component so it can be tested.
// - Zoom levels: App (the app's main areas) → Screen (one area and its parts) → Feature (one feature, its parts and
//   the flows of everything inside it, grouped by part) → Flow (one action traced from the part to the data it
//   touches) → Functions (what the handler calls, from the reader's trace).
// - App and Screen also draw links between features: shared tables, shared channels / handlers, navigation.
// - Opens on the feature this session changed most (see openingFocus); else on App.
// Types mirror src/shared/product-map.ts and ProductView in src/main/ipc-map.ts (the renderer can't import them).
export type At = { file: string; line: number }
export type Basis = 'verified' | 'inferred'
export type StepKind = 'call' | 'channel' | 'handler' | 'data' | 'tool'
export type FlowStep = { kind: StepKind; label: string; at: At | null; basis: Basis; note: string | null }
export type FnCall = { name: string; at: At; depth: number; from: string | null; reaches: string[] }
// fns arrive empty; the Functions level fetches them (window.api.map.productFns). calls: how many there are.
export type ProductFlow = { id: string; action: string; via: string | null; steps: FlowStep[]; files: string[]; fns: FnCall[]; calls: number }
export type NavLink = { to: string; at: At; how: string }
export type ProductNode = {
  id: string; name: string; nameFrom: 'tab' | 'component' | 'slot'; nameAt: At
  component: string | null; file: string; line: number; basis: Basis
  parent: string | null; children: string[]; ref: string | null
  entry: { text: string; at: At } | null
  flows: ProductFlow[]; uses: string[]; navigates: NavLink[]
  purpose: { text: string; entity: number } | null
  hint: string | null
  machine?: string
  claude?: { checked: boolean; mapped: boolean | null; stale: boolean }
}
// State machines (src/shared/rails-product.ts): read from Rails AASM, or mapped by Claude.
export type MachineEffect = { when: string; kind: 'webhook' | 'job' | 'notify' | 'call'; text: string; at: At }
export type MachineTransition = { from: string[]; to: string; guard: string | null; at: At }
export type MachineEvent = { name: string; at: At; transitions: MachineTransition[]; effects: MachineEffect[] }
export type CallerKind = 'controller' | 'webhook' | 'job' | 'service' | 'model' | 'rake' | 'other'
export type MachineTrigger = {
  event: string; call: string; at: At; check: boolean; basis: Basis
  caller: { kind: CallerKind; name: string; route: string | null }; conditions: { text: string; at: At }[]
}
export type StateMachine = {
  id: string; model: string; name: string | null; column: string; file: string; line: number
  states: { name: string; initial: boolean; at: At }[]; events: MachineEvent[]; triggers: MachineTrigger[]; writes: { text: string; at: At; caller: string }[]
}
export type ProductModel = { reader: string; root: string; nodes: Record<string, ProductNode>; skipped: string[]; notes: string[]; machines?: Record<string, StateMachine> }
// Claude's usage on this project's map (src/main/map-claude.ts UsageTotals).
export type UsageTotals = { runs: number; input: number; output: number; costUsd: number; unknown: number }
export type MapNote = { file: string; entity: number; name: string; comments: { author: string; text: string; resolved: boolean }[]; properties: { label: string; value: string; pending: string | null }[] }
// stored: served from the store, no code read. layouts: saved places per view (zoomName), map-flow.ts SavedLayout.
export type ProductPayload = {
  kind: 'product'; repo: string; top: string; repos: RepoChoice[]; reader: string | null; model: ProductModel | null; reason: string | null
  task: { files: string[]; ticket: string | null }; notes: MapNote[]; stored: boolean; layouts: Record<string, SavedLayout>
  claude: { offer: boolean; stale: boolean; graph: boolean } | null; usage: UsageTotals
}
// After a map change: purposes and notes from main (src/main/product-store.ts notesUpdate).
export type NotesUpdate = { purposes: Record<string, { text: string; entity: number } | null>; notes: MapNote[] }
// The payload with new notes: each node's purpose replaced, everything read from the code kept.
export function withNotes(p: ProductPayload, u: NotesUpdate): ProductPayload {
  if (!p.model) return { ...p, notes: u.notes }
  const nodes = Object.fromEntries(Object.entries(p.model.nodes).map(([id, n]) => [id, id in u.purposes ? { ...n, purpose: u.purposes[id] } : n]))
  return { ...p, notes: u.notes, model: { ...p.model, nodes } }
}
// The model with one flow's called functions filled in (fetched for the Functions level).
export function withFns(m: ProductModel, node: string, action: string, fns: FnCall[]): ProductModel {
  const n = m.nodes[node]
  if (!n) return m
  return { ...m, nodes: { ...m.nodes, [node]: { ...n, flows: n.flows.map((f) => (f.action === action ? { ...f, fns } : f)) } } }
}
export type ProductAnswer = ProductPayload | MapPick

export const PRODUCT_LEVELS = ['app', 'screen', 'feature', 'flow', 'calls'] as const
export type ProductLevel = (typeof PRODUCT_LEVELS)[number]
export const PRODUCT_LEVEL_NAME: Record<ProductLevel, string> = { app: 'App', screen: 'Screen', feature: 'Feature', flow: 'Flow', calls: 'Functions' }
// flow: the action ("map.open") of a flow on node.
export type ProductZoom = { level: 'app' } | { level: 'screen' | 'feature'; node: string } | { level: 'flow' | 'calls'; node: string; flow: string }
export const zoomName = (z: ProductZoom): string => (z.level === 'app' ? 'app' : z.level === 'flow' || z.level === 'calls' ? `${z.level}|${z.node}|${z.flow}` : `${z.level}|${z.node}`)

// ---- the tree ---------------------------------------------------------------------------------------------------
// The node that holds a place's parts and flows (a place that shows a component again refers to its first place).
export const canonical = (m: ProductModel, id: string): ProductNode => {
  const n = m.nodes[id]
  return n?.ref ? m.nodes[n.ref] ?? n : n
}
export function pathOf(m: ProductModel, id: string): ProductNode[] {
  const out: ProductNode[] = []
  for (let n: ProductNode | undefined = m.nodes[id]; n; n = n.parent ? m.nodes[n.parent] : undefined) out.unshift(n)
  return out
}
export const partsOf = (m: ProductModel, id: string): ProductNode[] => canonical(m, id).children.map((c) => m.nodes[c]).filter(Boolean)
export function siblingsOf(m: ProductModel, id: string): ProductNode[] {
  const p = m.nodes[id]?.parent
  return p ? m.nodes[p].children.filter((c) => c !== id).map((c) => m.nodes[c]) : []
}
export const flowKey = (node: string, action: string): string => `${node}|${action}`

// A feature's flows are everything inside it: its own and every descendant's, each channel once (the first place
// that calls it keeps it). owner: the node that makes the call; part: the feature's part it sits under (the
// feature itself for its own). A place shown again (ref) counts with its first place's subtree.
export type OwnedFlow = { flow: ProductFlow; owner: ProductNode; part: ProductNode }
const channelOf = (f: ProductFlow): string => f.steps.find((s) => s.kind === 'channel' && s.at)?.label ?? `api ${f.action}`
export function subtreeFlows(m: ProductModel, id: string): OwnedFlow[] {
  const top = canonical(m, id)
  const out: OwnedFlow[] = []
  const channels = new Set<string>()
  const visited = new Set<string>()
  const walk = (n: ProductNode, part: ProductNode): void => {
    const c = canonical(m, n.id)
    if (!c || visited.has(c.id)) return
    visited.add(c.id)
    for (const flow of c.flows) if (!channels.has(channelOf(flow))) { channels.add(channelOf(flow)); out.push({ flow, owner: c, part }) }
    for (const k of c.children) if (m.nodes[k]) walk(m.nodes[k], c.id === top.id ? m.nodes[k] : part)
  }
  if (top) walk(top, top)
  return out
}
// The flows a Feature shows: the subtree's, those touching a changed file first, at most FLOWS_SHOWN (the rest are
// listed in the sidebar); then grouped by part, in the order the parts are drawn.
export const FLOWS_SHOWN = 12
export function featureFlows(m: ProductModel, id: string, changed: Set<string>): { shown: OwnedFlow[]; more: OwnedFlow[] } {
  const all = subtreeFlows(m, id)
  const touches = (o: OwnedFlow): number => Number(o.flow.files.some((x) => changed.has(x)))
  const ranked = all.map((o, i) => ({ o, i })).sort((a, b) => touches(b.o) - touches(a.o) || a.i - b.i)
  const order = new Map([canonical(m, id)?.id, ...partsOf(m, id).map((p) => p.id)].map((k, i) => [k, i]))
  const shown = ranked.slice(0, FLOWS_SHOWN).sort((a, b) => (order.get(a.o.part.id) ?? 0) - (order.get(b.o.part.id) ?? 0) || a.i - b.i).map((x) => x.o)
  return { shown, more: ranked.slice(FLOWS_SHOWN).map((x) => x.o) }
}
// The subtree's flows by part, for the sidebar ("What it does behind the scenes").
export function flowsByPart(m: ProductModel, id: string): { part: ProductNode; flows: OwnedFlow[] }[] {
  const groups = new Map<string, { part: ProductNode; flows: OwnedFlow[] }>()
  for (const o of subtreeFlows(m, id)) {
    const g = groups.get(o.part.id) ?? { part: o.part, flows: [] }
    g.flows.push(o)
    groups.set(o.part.id, g)
  }
  return [...groups.values()]
}

// ---- links between features -------------------------------------------------------------------------------------
// What a feature's subtree touches: tables, tools, channels, handlers (name@file:line), and the places it opens.
export type Reach = { tables: Set<string>; tools: Set<string>; channels: Set<string>; handlers: Set<string>; opens: { to: string; how: string; at: At }[] }
export function reachOf(m: ProductModel, id: string): Reach {
  const r: Reach = { tables: new Set(), tools: new Set(), channels: new Set(), handlers: new Set(), opens: [] }
  for (const { flow } of subtreeFlows(m, id)) {
    // a broadcast event (main sends it to every window, like board:changed) says nothing about two features
    const broadcast = flow.steps.some((s) => s.kind === 'channel' && s.note === BROADCAST)
    for (const s of flow.steps) {
      if (s.kind === 'data') r.tables.add(s.label)
      if (s.kind === 'tool') r.tools.add(s.label)
      if (broadcast) continue
      if (s.kind === 'channel' && s.at) r.channels.add(s.label)
      if (s.kind === 'handler' && s.at) r.handlers.add(`${s.label}@${s.at.file}:${s.at.line}`)
    }
  }
  for (const n of subtreeNodes(m, id)) r.opens.push(...n.navigates)
  return r
}
// Every node inside a feature, itself included, each first place once.
export function subtreeNodes(m: ProductModel, id: string): ProductNode[] {
  const out: ProductNode[] = []
  const seen = new Set<string>()
  const walk = (n: ProductNode | undefined): void => {
    const c = n && canonical(m, n.id)
    if (!c || seen.has(c.id)) return
    seen.add(c.id)
    out.push(c)
    for (const k of c.children) walk(m.nodes[k])
  }
  walk(m.nodes[id])
  return out
}
// The reader's note on an event channel (src/shared/product-map.ts traceCall).
export const BROADCAST = 'main sends it; the window listens'
// Facts most of the compared features share (at least COMMON_SHARE of them, and at least COMMON_MIN): tables, channels,
// handlers. They link everything, so they are left out of links and shown once on the parent.
// - Counted over the features that touch any of these: places with no flows (a toolbar) do not dilute it.
// - COMMON_MIN: with two or three features, any shared fact would count, which would drop every link.
// Keys: table:<name>, channel:<name>, handler:<name@at>.
export const COMMON_MIN = 3
// COMMON_SHARE: 40%. On Session, sessions (6/12), settings and chat:tail (5/12) link almost every pair and say nothing.
export const COMMON_SHARE = 0.4
export function commonFacts(m: ProductModel, ids: string[]): Set<string> {
  const count = new Map<string, number>()
  let touching = 0
  for (const id of ids) {
    const r = reachOf(m, id)
    if (r.tables.size || r.channels.size || r.handlers.size) touching++
    for (const k of [...[...r.tables].map((t) => `table:${t}`), ...[...r.channels].map((c) => `channel:${c}`), ...[...r.handlers].map((h) => `handler:${h}`)]) count.set(k, (count.get(k) ?? 0) + 1)
  }
  return new Set([...count].filter(([, n]) => n >= touching * COMMON_SHARE && n >= COMMON_MIN).map(([k]) => k))
}
// A common fact in words: "sessions", "chat:tail", "openMap".
export const factLabel = (k: string): string => k.slice(k.indexOf(':') + 1).split('@')[0]
// One link per pair of features. why: every shared thing that is not common, navigation first (always kept);
// weight: how many.
export type LinkWhy = { kind: 'opens' | 'data' | 'backend'; label: string; at: At | null }
export type FeatureLink = { a: string; b: string; why: LinkWhy[]; weight: number; inferred: boolean }
export function featureLinks(m: ProductModel, ids: string[], common: Set<string>): FeatureLink[] {
  const reach = new Map(ids.map((id) => [id, reachOf(m, id)]))
  const inside = new Map(ids.map((id) => [id, new Set(subtreeNodes(m, id).map((n) => n.id))]))
  const out: FeatureLink[] = []
  for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) {
    const [a, b] = [ids[i], ids[j]]
    const [ra, rb] = [reach.get(a)!, reach.get(b)!]
    // one inside the other (a screen and its own part): not a link between features
    if (inside.get(a)!.has(canonical(m, b).id) || inside.get(b)!.has(canonical(m, a).id)) continue
    const why: LinkWhy[] = []
    const opens = (from: Reach, to: string, toName: string): void => {
      for (const o of from.opens) if (inside.get(to)!.has(o.to) && !why.some((w) => w.kind === 'opens' && w.label.endsWith(toName))) why.push({ kind: 'opens', label: `opens ${toName}`, at: o.at })
    }
    opens(ra, b, m.nodes[b].name)
    opens(rb, a, m.nodes[a].name)
    for (const t of ra.tables) if (rb.tables.has(t) && !common.has(`table:${t}`)) why.push({ kind: 'data', label: t, at: null })
    for (const c of ra.channels) if (rb.channels.has(c) && !common.has(`channel:${c}`)) why.push({ kind: 'backend', label: c, at: null })
    const sharedChannels = why.filter((w) => w.kind === 'backend').length
    // a handler reached through different channels is shared backend too
    if (!sharedChannels) for (const h of ra.handlers) if (rb.handlers.has(h) && !common.has(`handler:${h}`)) why.push({ kind: 'backend', label: h.split('@')[0], at: null })
    if (why.length) out.push({ a, b, why, weight: why.length, inferred: why.every((w) => w.kind === 'opens') })
  }
  return out
}
// At most `per` links per feature, the strongest first (ties: the order found); the rest are returned apart.
export const LINKS_PER_FEATURE = 2
export function capLinks(links: FeatureLink[], per: number): { kept: FeatureLink[]; extra: FeatureLink[] } {
  const used = new Map<string, number>()
  const kept: FeatureLink[] = []
  const extra: FeatureLink[] = []
  for (const l of links.map((x, i) => ({ x, i })).sort((a, b) => b.x.weight - a.x.weight || a.i - b.i).map((y) => y.x)) {
    if ((used.get(l.a) ?? 0) < per && (used.get(l.b) ?? 0) < per) {
      kept.push(l)
      used.set(l.a, (used.get(l.a) ?? 0) + 1)
      used.set(l.b, (used.get(l.b) ?? 0) + 1)
    } else extra.push(l)
  }
  return { kept, extra }
}
// A link's label: the top three reasons, the rest counted.
export function linkLabel(l: FeatureLink): string {
  const top = l.why.slice(0, 3).map((w) => w.label)
  return `${top.join(' · ')}${l.why.length > 3 ? ` +${l.why.length - 3}` : ''}`
}
// Outside a screen: the features around it (siblings of it and of each place above it), for links across areas.
export function aroundOf(m: ProductModel, id: string): string[] {
  const out: string[] = []
  for (let n = m.nodes[id]; n?.parent; n = m.nodes[n.parent]) out.push(...siblingsOf(m, n.id).map((s) => s.id))
  return out
}
export const findFlow = (m: ProductModel, node: string, action: string): ProductFlow | null => canonical(m, node)?.flows.find((f) => f.action === action) ?? null

// ---- opening focus ----------------------------------------------------------------------------------------------
// The feature the session is working on. Every node on a changed file is "here".
// - First choice: a tab (a place users open, like Map β) whose subtree holds the most changed nodes and changed
//   main-side handler files; a tie goes to the deeper tab, then by name.
// - No tab holds a change: the node with the most changed files among its own, its parts' and its flows' handlers.
// - Nothing changed (or only the root): App.
export function openingFocus(m: ProductModel, changedFiles: string[]): { here: string[]; zoom: ProductZoom } {
  const changed = new Set(changedFiles)
  const here = Object.values(m.nodes).filter((n) => !n.ref && n.component && changed.has(n.file)).map((n) => n.id)
  const handlers = (n: ProductNode): string[] => n.flows.flatMap((f) => f.steps.filter((s) => s.kind === 'handler' && s.at).map((s) => s.at!.file))
  const inSubtree = (id: string): number => {
    const files = new Set<string>()
    let nodes = 0
    const walk = (n: ProductNode): void => {
      if (n.ref) return
      if (n.component && changed.has(n.file)) nodes++
      for (const f of handlers(n)) if (changed.has(f)) files.add(f)
      for (const c of n.children) walk(m.nodes[c])
    }
    walk(m.nodes[id])
    return nodes + files.size
  }
  const own = (n: ProductNode): number => {
    const files = new Set([n.file, ...partsOf(m, n.id).map((p) => canonical(m, p.id).file), ...handlers(n)])
    return [...files].filter((f) => changed.has(f)).length
  }
  const best = (ids: string[], score: (n: ProductNode) => number): ProductNode | null => ids.map((id) => ({ n: m.nodes[id], s: score(m.nodes[id]), d: pathOf(m, id).length }))
    .filter((x) => x.s > 0).sort((a, b) => b.s - a.s || b.d - a.d || a.n.name.localeCompare(b.n.name))[0]?.n ?? null
  const tabs = Object.values(m.nodes).filter((n) => n.nameFrom === 'tab' && !n.ref).map((n) => n.id)
  const top = best(tabs, (n) => inSubtree(n.id)) ?? best(here.filter((id) => id !== m.root), own)
  return { here, zoom: top ? { level: 'feature', node: top.id } : { level: 'app' } }
}

// ---- zoom -------------------------------------------------------------------------------------------------------
export const focusNode = (z: ProductZoom, m: ProductModel): string => (z.level === 'app' ? m.root : z.node)
export const up = (m: ProductModel, id: string): ProductZoom => {
  const p = m.nodes[id]?.parent
  return !p || p === m.root ? { level: 'app' } : { level: 'screen', node: p }
}
// What a picked scene node stands for: a product node, or a step of a flow (its owner and action).
export type ProductPick = { kind: 'node'; id: string } | { kind: 'step'; owner: string; action: string; step: number } | null
// One level out, or in on the picked node. null: nowhere further.
// - Out: Functions → Flow → Feature (the flow's part) → Screen of its parent → … → App.
// - In: a place becomes the focus (Screen when it holds screens of its own, else Feature); a step opens its Flow;
//   a feature with no parts opens its first flow; a Flow opens the functions its handler calls.
export function productStep(m: ProductModel, z: ProductZoom, dir: 'in' | 'out', pick: ProductPick): ProductZoom | null {
  if (dir === 'out') {
    if (z.level === 'app') return null
    if (z.level === 'calls') return { level: 'flow', node: z.node, flow: z.flow }
    return z.level === 'flow' ? { level: 'feature', node: z.node } : up(m, z.node)
  }
  if (z.level === 'calls') return null
  if (z.level === 'flow') return findFlow(m, z.node, z.flow)?.calls ? { level: 'calls', node: z.node, flow: z.flow } : null
  if (pick?.kind === 'step') return { level: 'flow', node: pick.owner, flow: pick.action }
  const n = pick ? canonical(m, pick.id) : null
  if (!n || n.id === focusNode(z, m)) {
    if (z.level === 'app') return null
    if (z.level === 'screen') return { level: 'feature', node: focusNode(z, m) }
    return leafFlow(m, focusNode(z, m))
  }
  const deep = n.children.some((c) => m.nodes[c].children.length || canonical(m, c).children.length)
  if (z.level === 'app' || (z.level === 'screen' && !partsOf(m, z.node).some((p) => canonical(m, p.id).id === n.id))) return deep ? { level: 'screen', node: n.id } : { level: 'feature', node: n.id }
  return { level: 'feature', node: n.id }
}
// A feature with no parts of its own: in goes to its first flow. null: it has parts, or no flows.
function leafFlow(m: ProductModel, id: string): ProductZoom | null {
  if (partsOf(m, id).length) return null
  const first = subtreeFlows(m, id)[0]
  return first ? { level: 'flow', node: first.owner.id, flow: first.flow.action } : null
}
// The level switch: the same place seen at another level. null: that level has nothing here.
export function levelZoom(m: ProductModel, z: ProductZoom, level: ProductLevel, opening: ProductZoom): ProductZoom | null {
  const node = z.level === 'app' ? (opening.level === 'app' ? null : opening.node) : z.node
  if (level === 'app') return { level: 'app' }
  if (!node) return null
  if (level === 'screen') return z.level === 'screen' ? z : up(m, node).level === 'app' ? { level: 'screen', node } : up(m, node)
  if (level === 'feature') return { level: 'feature', node }
  if (z.level === 'flow' || z.level === 'calls') return level === z.level ? z : findFlow(m, z.node, z.flow)?.calls || level === 'flow' ? { level, node: z.node, flow: z.flow } : null
  const first = featureFlows(m, node, new Set()).shown[0]
  if (!first || (level === 'calls' && !first.flow.calls)) return null
  return { level, node: first.owner.id, flow: first.flow.action }
}

// ---- words ------------------------------------------------------------------------------------------------------
// The chat bar's context: the place and the parts above it, from the screen down ("Map β › Map canvas").
export function productContext(m: ProductModel, id: string, step: FlowStep | null): string {
  const names = pathOf(m, id).filter((n) => n.id !== m.root).map((n) => n.name)
  const where = `${names.slice(-3).join(' › ')} (${canonical(m, id).file})`
  return step ? `${where}, flow step ${step.kind} ${step.label}${step.at ? ` at ${step.at.file}:${step.at.line}` : ''}` : where
}
// A flow in one line: action → channel → handler → tables · tools.
export function flowLine(f: ProductFlow): string {
  const of = (k: StepKind): string[] => f.steps.filter((s) => s.kind === k).map((s) => s.label)
  const data = [...of('data'), ...of('tool')]
  return [f.action, ...of('channel'), ...of('handler'), ...(data.length ? [data.join(', ')] : [])].join(' → ')
}
// The node's line under its name: Claude's note, else its tab's hint, else how much is in it (flows: the subtree's).
export function purposeLine(m: ProductModel, n: ProductNode): string {
  const c = canonical(m, n.id)
  if (c.purpose) return c.purpose.text
  if (n.hint ?? c.hint) return (n.hint ?? c.hint)!
  const parts = c.children.length
  const flows = subtreeFlows(m, c.id).length
  return [parts && `${parts} part${parts === 1 ? '' : 's'}`, flows && `${flows} flow${flows === 1 ? '' : 's'}`].filter(Boolean).join(' · ') || (c.component ? c.component : 'tab')
}
// The places to show for "Show code": where it is defined, where it is rendered, and where its flows run.
export function codePlacesOf(m: ProductModel, id: string): At[] {
  const n = m.nodes[id]
  const c = canonical(m, id)
  const out: At[] = [{ file: c.file, line: c.line }]
  if (n.entry) out.push(n.entry.at)
  for (const f of c.flows) for (const s of f.steps) if (s.at && s.kind !== 'data') out.push(s.at)
  const seen = new Set<string>()
  return out.filter((a) => !seen.has(`${a.file}:${a.line}`) && !!seen.add(`${a.file}:${a.line}`))
}

// ---- the scene --------------------------------------------------------------------------------------------------
export const PRODUCT = { w: 220, h: 70 }
export const PRODUCT_CHIPS_H = 92 // a place with chips (its tables and tools) at App and Screen
export const STEP = { w: 200, h: 54 }
export const LANE = 'g:lane'
export const AROUND_SHOWN = 4 // features outside a screen drawn for links across areas, the most linked first
// Ids: p:<node id>, s:<flow index>:<step> (data / tools compacted at Feature), f:<function index>, g:lane:<part id>,
// x:<a>~<b> (a link between features).
// steps: what each step node stands for; part: the feature's part it is grouped under. links: by edge id.
export type ProductScene = Scene & {
  focus: string; steps: Record<string, { owner: string; part: string; action: string; step: number; s: FlowStep }>; parts: Record<string, string>
  links: Record<string, FeatureLink>; around: string[]; chips: Record<string, FlowStep[]>
  // extra: links past the per-feature cap (Screen), listed in the sidebar; common: facts left out of links (labels)
  extra: FeatureLink[]; common: string[]
}
const STEP_COLUMN: Record<StepKind, number> = { call: 0, channel: 1, handler: 2, data: 3, tool: 3 }
export const laneOf = (part: string): string => `${LANE}:${part}`

export function productScene(m: ProductModel, z: ProductZoom, changed: Set<string>): ProductScene {
  const focus = focusNode(z, m)
  const nodes: SceneNode[] = []
  const edges: SceneEdge[] = []
  const out: ProductScene = { nodes, edges, direction: 'DOWN', focus, steps: {}, parts: {}, links: {}, around: [], chips: {}, extra: [], common: [] }
  const product = (id: string, column: number | null = null, h = PRODUCT.h): void => { nodes.push({ id: `p:${id}`, type: 'product', ref: id, parent: null, w: PRODUCT.w, h, column }) }
  const edge = (from: string, to: string, style: SceneEdge['style'], label = ''): void => { edges.push({ id: `${from}>${to}`, from, to, style, label, weight: 0, inferred: false }) }
  const stepNode = (id: string, s: FlowStep, owner: string, part: string, action: string, i: number, column: number | null, parent: string | null): void => {
    nodes.push({ id, type: 'step', ref: id.slice(2), parent, ...STEP, column })
    out.steps[id] = { owner, part, action, step: i, s }
    out.parts[id] = owner
  }
  if (z.level === 'flow' || z.level === 'calls') {
    out.direction = 'RIGHT'
    const flow = findFlow(m, z.node, z.flow)
    product(z.node, 0)
    if (!flow) return out
    let prev = `p:${z.node}`
    let handler: string | null = null
    const calls = z.level === 'calls'
    const deepest = Math.max(0, ...flow.fns.map((f) => f.depth))
    flow.steps.forEach((s, i) => {
      const id = `s:0:${i}`
      // at Functions the tables and tools sit right of the deepest function
      const column = 1 + STEP_COLUMN[s.kind] + (calls && (s.kind === 'data' || s.kind === 'tool') ? deepest + 1 : 0)
      stepNode(id, s, z.node, z.node, flow.action, i, column, null)
      if (s.kind === 'data' || s.kind === 'tool') {
        // hang it off the first function it was found in (Functions), else the handler
        const fn = calls ? flow.fns.findIndex((f) => f.reaches.includes(s.label)) : -1
        const from = fn >= 0 ? `f:${fn}` : handler
        if (from) edge(from, id, s.kind === 'data' ? 'data' : 'call')
      } else { edge(prev, id, 'call'); prev = id }
      if (s.kind === 'handler') handler = id
    })
    if (calls) {
      const hi = flow.steps.findIndex((s) => s.kind === 'handler')
      flow.fns.forEach((f, j) => {
        const id = `f:${j}`
        nodes.push({ id, type: 'step', ref: id, parent: null, ...STEP, column: 1 + STEP_COLUMN.handler + 1 + f.depth })
        out.steps[id] = { owner: z.node, part: z.node, action: flow.action, step: hi, s: { kind: 'handler', label: f.name, at: f.at, basis: 'verified', note: f.from ? `called by ${f.from}` : 'called by the handler' } }
        out.parts[id] = z.node
        const caller = f.from === null ? -1 : flow.fns.findIndex((x, k) => k < j && x.name === f.from)
        const from = caller >= 0 ? `f:${caller}` : handler
        if (from) edge(from, id, 'call')
      })
    }
    return out
  }
  const level = z.level
  const parts = m.nodes[focus] ? partsOf(m, focus) : []
  const withChips = level === 'app' || level === 'screen'
  const place = (id: string): void => {
    const chips = withChips ? chipsOf(m, id) : []
    if (chips.length) out.chips[`p:${id}`] = chips
    product(id, null, chips.length ? PRODUCT_CHIPS_H : PRODUCT.h)
  }
  place(focus)
  for (const c of parts) {
    place(c.id)
    edge(`p:${focus}`, `p:${c.id}`, 'contain')
  }
  if (withChips) {
    const ids = parts.map((p) => p.id)
    // common: judged among the parts this level compares; the features around use the same cut
    const common = commonFacts(m, ids)
    out.common = [...common].map(factLabel)
    // across areas (Screen): the features around this screen that link to its parts, the most linked first
    if (level === 'screen') {
      const around = aroundOf(m, focus).filter((id) => !ids.includes(id))
      const strength = new Map<string, number>()
      for (const l of featureLinks(m, [...ids, ...around], common)) {
        const other = ids.includes(l.a) && !ids.includes(l.b) ? l.b : ids.includes(l.b) && !ids.includes(l.a) ? l.a : null
        if (other) strength.set(other, (strength.get(other) ?? 0) + l.weight)
      }
      out.around = [...strength.entries()].sort((a, b) => b[1] - a[1]).slice(0, AROUND_SHOWN).map(([id]) => id)
      for (const id of out.around) place(id)
    }
    const found = featureLinks(m, [...ids, ...out.around], common).filter((l) => !(out.around.includes(l.a) && out.around.includes(l.b)))
    const { kept, extra } = level === 'screen' ? capLinks(found, LINKS_PER_FEATURE) : { kept: found, extra: [] }
    out.extra = extra
    // a feature around the screen whose links were all capped away is not drawn
    out.around = out.around.filter((id) => kept.some((l) => l.a === id || l.b === id))
    const drawn = (n: SceneNode): boolean => n.type !== 'product' || n.ref === focus || ids.includes(n.ref) || out.around.includes(n.ref)
    for (const n of nodes) if (!drawn(n)) delete out.chips[n.id]
    nodes.splice(0, nodes.length, ...nodes.filter(drawn))
    for (const l of kept) {
      const id = `x:${l.a}~${l.b}`
      out.links[id] = l
      edges.push({ id, from: `p:${l.a}`, to: `p:${l.b}`, style: 'link', label: linkLabel(l), weight: l.weight, inferred: l.inferred })
    }
  }
  if (level === 'feature') {
    const { shown } = featureFlows(m, focus, changed)
    const lanes = new Set<string>()
    shown.forEach(({ flow, owner, part }, f) => {
      const lane = laneOf(part.id)
      if (!lanes.has(lane)) {
        lanes.add(lane)
        nodes.push({ id: lane, type: 'group', ref: `${part.name} · behind the scenes`, parent: null, w: 0, h: 0, column: null })
        edge(`p:${part.id}`, lane, 'contain')
      }
      let prev: string | null = null
      let handler: string | null = null
      compactSteps(flow).forEach(({ s, i }) => {
        const id = `s:${f}:${i}`
        stepNode(id, s, owner.id, part.id, flow.action, i, null, lane)
        if (s.kind === 'data' || s.kind === 'tool') { if (handler) edge(handler, id, s.kind === 'data' ? 'data' : 'call') }
        else { if (prev) edge(prev, id, 'call'); prev = id }
        if (s.kind === 'handler') handler = id
      })
    })
  }
  return out
}
// A place's own data and tools (its subtree's), as small chips: tables first.
export const CHIPS_SHOWN = 4
export function chipsOf(m: ProductModel, id: string): FlowStep[] {
  const r = reachOf(m, id)
  return [...[...r.tables].map((label): FlowStep => ({ kind: 'data', label, at: null, basis: 'verified', note: null })), ...[...r.tools].map((label): FlowStep => ({ kind: 'tool', label, at: null, basis: 'verified', note: null }))]
}
// At Feature level a flow's tables are one step and its tools another, so each flow stays one short row.
// i: the index of the first step it stands for (data / tools: the first table / tool).
export function compactSteps(f: ProductFlow): { s: FlowStep; i: number }[] {
  const out: { s: FlowStep; i: number }[] = []
  f.steps.forEach((s, i) => { if (s.kind !== 'data' && s.kind !== 'tool') out.push({ s, i }) })
  for (const kind of ['data', 'tool'] as const) {
    const all = f.steps.map((s, i) => ({ s, i })).filter((x) => x.s.kind === kind)
    if (!all.length) continue
    const label = all.length > 3 ? `${all.slice(0, 3).map((x) => x.s.label).join(', ')} +${all.length - 3}` : all.map((x) => x.s.label).join(', ')
    out.push({ s: { kind, label, at: all[0].s.at, basis: all.every((x) => x.s.basis === 'verified') ? 'verified' : 'inferred', note: all.length > 1 ? `${all.length} ${kind === 'data' ? 'tables' : 'tools'}` : all[0].s.note }, i: all[0].i })
  }
  return out
}
// A picked part lights the flows grouped under it (and those it calls itself); a picked step lights its whole flow.
export function productFocus(s: ProductScene, picked: string | null): { nodes: Set<string>; edges: Set<string> } | null {
  if (!picked) return null
  const owner = picked.startsWith('p:') ? picked.slice(2) : null
  const flow = s.steps[picked] && picked.startsWith('s:') ? picked.split(':')[1] : null
  const lit = new Set<string>([picked])
  for (const [id, st] of Object.entries(s.steps)) if ((owner && (st.owner === owner || st.part === owner)) || (flow !== null && id.startsWith('s:') && id.split(':')[1] === flow)) lit.add(id)
  if (owner && s.nodes.some((n) => n.id === laneOf(owner))) lit.add(laneOf(owner))
  for (const e of s.edges) if (e.from === picked || e.to === picked) { lit.add(e.from); lit.add(e.to) }
  const edges = new Set(s.edges.filter((e) => (lit.has(e.from) && lit.has(e.to)) && (e.from === picked || e.to === picked || !!s.steps[e.from])).map((e) => e.id))
  return { nodes: lit, edges }
}
export function pickOf(s: ProductScene, id: string | null): ProductPick {
  if (!id) return null
  if (id.startsWith('p:')) return { kind: 'node', id: id.slice(2) }
  const st = s.steps[id]
  return st ? { kind: 'step', owner: st.owner, action: st.action, step: st.step } : null
}
