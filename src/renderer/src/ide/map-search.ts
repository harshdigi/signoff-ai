// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { matchScore } from '../../../shared/search-score'
import type { Scene, SceneEdge, SceneNode } from './map-flow'
import type { WalkStep } from './map-run'
import { canonical, pathOf, STEP, up, type At, type FlowStep, type ProductModel, type ProductZoom, type UsageTotals } from './product-view'

// Map β search (SIGNOFF-51), kept out of the component so it can be tested.
// - Local: the loaded map's place names, files, flow actions (routes), state machine states and events, and flow-doc
//   sections (from main). No tokens. Picking a hit opens the view the place is drawn in and selects it.
// - Ask Claude: one stored run per question (src/main/map-ask.ts); its places are highlighted, its flow drawn as a chain.
// Types mirror src/main/map-ask.ts and DocHitView in src/main/ipc-map.ts; citeAt mirrors parseCite (map-claude.ts).
export type DocHit = { doc: string; heading: string; line: number; text: string; files: string[] }
export type AnswerPoint = { text: string; basis: 'found' | 'inferred'; cites: string[]; checked: boolean; failed: string[] }
export type AnswerPlace = { id: string; why: string; cites: string[]; checked: boolean; failed: string[] }
export type AnswerStep = { label: string; condition: string | null; node: string | null; cites: string[]; checked: boolean; failed: string[] }
export type AnswerFlow = { title: string; steps: AnswerStep[] }
export type SentSize = { promptBytes: number; places: number; excerpts: number; docSections: number; codeSearch: 'rg' | 'git grep' | null }
export type SearchAnswer = {
  question: string; answer: AnswerPoint[]; places: AnswerPlace[]; flow: AnswerFlow | null; notInCode: string[]; needsMoreCode: string[]
  dropped: { unknownPlaces: number; malformed: number }; usage: { input: number; output: number; costUsd: number | null } | null; writtenAt: string
  model: SearchModel; deep: boolean; sent: SentSize
}
export type SearchModel = 'sonnet' | 'opus'
const MODEL_LABEL: Record<SearchModel, string> = { sonnet: 'Sonnet 5.5', opus: 'Opus 5.5' }
export type Asked = { answer: SearchAnswer; fromStore: boolean; steps: WalkStep[]; usage: UsageTotals }

// ---- local search -------------------------------------------------------------------------------------------------
export type HitKind = 'place' | 'route' | 'state' | 'file' | 'doc'
// target: where picking it goes (null: no place on the map for it).
export type SearchHit = { kind: HitKind; label: string; detail: string; score: number; target: { zoom: ProductZoom; pick: string | null } | null }
export const HITS_SHOWN = 30
export const MIN_QUERY = 2
const KIND_BONUS: Record<HitKind, number> = { place: 5, route: 4, state: 3, file: 2, doc: 1 }
export { matchScore }
// The view a place is drawn in, with it selected; a state machine feature opens on its states.
export function placeTarget(m: ProductModel, id: string): { zoom: ProductZoom; pick: string | null } {
  const c = canonical(m, id)
  if (c.machine) return { zoom: { level: 'feature', node: c.id }, pick: null }
  return { zoom: up(m, c.id), pick: `p:${c.id}` }
}
export function localSearch(m: ProductModel, query: string, docs: DocHit[]): SearchHit[] {
  const q = query.trim()
  if (q.length < MIN_QUERY) return []
  const best = new Map<string, SearchHit>()
  const add = (key: string, h: Omit<SearchHit, 'score'>, score: number): void => {
    if (!score) return
    const s = score + KIND_BONUS[h.kind]
    if ((best.get(key)?.score ?? -1) < s) best.set(key, { ...h, score: s })
  }
  const places = Object.values(m.nodes).filter((n) => n.id !== m.root && !n.ref)
  for (const n of places) {
    const where = pathOf(m, n.id).filter((p) => p.id !== m.root).slice(0, -1).map((p) => p.name).join(' › ')
    add(`place:${n.id}`, { kind: 'place', label: n.name, detail: where || 'App', target: placeTarget(m, n.id) }, matchScore(n.name, q))
    const file = n.file ? Math.max(matchScore(n.file.split('/').pop()!, q), matchScore(n.file, q)) : 0
    add(`file:${n.id}`, { kind: 'file', label: n.component ?? n.file, detail: `${n.file}:${n.line}`, target: placeTarget(m, n.id) }, Math.max(file, n.component ? matchScore(n.component, q) : 0))
    for (const flow of n.flows)
      add(`route:${n.id}|${flow.action}`, { kind: 'route', label: flow.action, detail: n.name, target: { zoom: { level: 'flow', node: n.id, flow: flow.action }, pick: null } }, matchScore(flow.action, q))
  }
  for (const x of Object.values(m.machines ?? {})) {
    const owner = places.find((n) => n.machine === x.id)
    const at = owner ? { level: 'feature' as const, node: owner.id } : null
    for (const s of x.states) add(`state:${x.id}:${s.name}`, { kind: 'state', label: s.name, detail: `state of ${x.id}`, target: at && { zoom: at, pick: `st:${s.name}` } }, matchScore(s.name, q))
    for (const e of x.events) add(`event:${x.id}:${e.name}`, { kind: 'state', label: e.name, detail: `event of ${x.id}`, target: at && { zoom: at, pick: null } }, matchScore(e.name, q))
  }
  for (const d of docs) {
    const owner = places.find((n) => d.files.includes(n.file))
    add(`doc:${d.doc}:${d.line}`, { kind: 'doc', label: d.heading || d.doc, detail: `${d.doc}:${d.line}${d.heading === d.text ? '' : ` · ${d.text}`}`, target: owner ? placeTarget(m, owner.id) : null }, Math.max(matchScore(d.heading, q), matchScore(d.text, q), 20))
  }
  return [...best.values()].sort((a, b) => b.score - a.score || a.label.length - b.label.length || a.label.localeCompare(b.label)).slice(0, HITS_SHOWN)
}

// ---- Claude's answer on the map -----------------------------------------------------------------------------------
// Scene nodes to light: a drawn place that is one of the answer's places, or holds one.
export function highlightIn(m: ProductModel, scene: Scene, places: string[]): Set<string> {
  const lit = new Set<string>()
  for (const id of places) for (const p of pathOf(m, id)) if (p.id !== m.root) { lit.add(p.id); lit.add(canonical(m, p.id).id) }
  return new Set(scene.nodes.filter((n) => n.type === 'product' && (lit.has(n.ref) || lit.has(canonical(m, n.ref)?.id))).map((n) => n.id))
}
// The asked flow as a chain left to right: one step node per step, the condition on the edge into it.
export const askedStepId = (i: number): string => `a:${i}`
export type AskedScene = Scene & { steps: Record<string, FlowStep> }
export function askedFlowScene(f: AnswerFlow): AskedScene {
  const nodes: SceneNode[] = []
  const edges: SceneEdge[] = []
  const steps: Record<string, FlowStep> = {}
  f.steps.forEach((s, i) => {
    const id = askedStepId(i)
    nodes.push({ id, type: 'step', ref: id, parent: null, ...STEP, column: i })
    steps[id] = { kind: s.node ? 'call' : 'handler', label: s.label, at: citeAt(s.cites.find((c) => !s.failed.includes(c)) ?? s.cites[0]), basis: s.checked ? 'verified' : 'inferred', note: s.checked ? null : `unchecked: no cite held (${s.cites.join(', ') || 'none given'})` }
    if (i > 0) edges.push({ id: `${askedStepId(i - 1)}>${id}`, from: askedStepId(i - 1), to: id, style: 'transition', label: s.condition ?? 'then', weight: 0, inferred: !s.checked })
  })
  return { nodes, edges, direction: 'RIGHT', steps }
}
export const citeAt = (c: string | undefined): At | null => {
  const x = c ? /^(.+?):(\d+)/.exec(c.trim()) : null
  return x ? { file: x[1].replace(/^\.\//, ''), line: Number(x[2]) } : null
}
// "Claude · checked" or "Claude · 2 unchecked", over points, places and steps.
export function checkedLine(a: SearchAnswer): string {
  const all = [...a.answer, ...a.places, ...(a.flow?.steps ?? [])]
  const unchecked = all.filter((x) => !x.checked).length
  return `Claude · ${unchecked ? `${unchecked} of ${all.length} unchecked` : 'checked'}`
}
export function runLine(a: SearchAnswer, fromStore: boolean): string {
  const u = a.usage
  const spent = u ? `${u.input.toLocaleString()} in + ${u.output.toLocaleString()} out tokens${u.costUsd !== null ? `, $${u.costUsd.toFixed(2)} (USD)` : ''}` : 'usage not reported'
  return `${fromStore ? 'stored answer · its run used' : 'this run used'} ${spent} · ${MODEL_LABEL[a.model]}${a.deep ? ', read the code' : ', no tools'}`
}
// What the run was sent: prompt size, places, code excerpts (and the search tool), doc sections.
export function sentLine(a: SearchAnswer): string {
  const s = a.sent
  return `sent ${(s.promptBytes / 1024).toFixed(1)} KB: ${s.places} places, ${s.excerpts} code excerpts${s.codeSearch ? ` (${s.codeSearch})` : ''}, ${s.docSections} doc sections`
}
