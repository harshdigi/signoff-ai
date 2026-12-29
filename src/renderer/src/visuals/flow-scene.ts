// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import type { FlowNode, FlowSpec } from '../../../shared/visual-blocks'
import type { ElkNode } from 'elkjs/lib/elk-api'
import { elkGraph, type Layout, type Scene } from '../ide/map-flow'

// A flow block as a scene for the Map's layout code (ide/map-flow.ts elkGraph, placeScene). Pure, so tested.
export const NODE_W = 232
export const MAX_HEIGHT = 520
export const MIN_ZOOM = 0.9 // a flow is laid out left to right only when it fits the width at this size
export const FIT_FLOOR = 0.75 // a flow a little too wide shrinks this far; past that it is panned
const PAD = 18
const NODE_H = 46
const LINE_H = 17
export const LABEL_LINE = 22 // characters of a label that fit one line of a box
export const RULE_LINE = 36 // characters of a rule (a note in the box) that fit one line
// A box is as tall as what it shows: its label (two lines when long), then a note and a file:line when it has them.
// Its rules (notes) are listed inside it, one line each.
export const nodeHeight = (n: FlowNode): number => NODE_H + (n.label.length > LABEL_LINE ? LINE_H : 0) + (n.note ? LINE_H : 0) + (n.notes ? n.notes.reduce((h, rule) => h + Math.ceil(rule.length / RULE_LINE) * 16, 9) : 0) + (n.ref ? LINE_H + 2 : 0)

export type Dir = 'right' | 'down'
// Room between layers: enough for an arrow and its label. Tighter than the Map's, which shows a whole project.
const LAYER_GAP: Record<Dir, number> = { right: 64, down: 40 }

// How many boxes the longest path through the flow passes (a loop is followed once).
export function layersOf(spec: FlowSpec): number {
  const next = new Map<string, string[]>()
  for (const e of spec.edges) next.set(e.from, [...(next.get(e.from) ?? []), e.to])
  const depth = new Map<string, number>()
  const walk = (id: string, seen: Set<string>): number => {
    if (seen.has(id)) return 0
    if (depth.has(id)) return depth.get(id)!
    const d = 1 + Math.max(0, ...(next.get(id) ?? []).map((to) => walk(to, new Set(seen).add(id))))
    depth.set(id, d)
    return d
  }
  return Math.max(0, ...spec.nodes.map((n) => walk(n.id, new Set())))
}

// Left to right when the longest path fits the width at a readable size; otherwise top to bottom.
// The block's own "dir" wins.
export function flowDir(spec: FlowSpec, width: number): Dir {
  if (spec.dir) return spec.dir
  const layers = layersOf(spec)
  return (layers * NODE_W + (layers - 1) * LAYER_GAP.right) * MIN_ZOOM <= width - 2 * PAD ? 'right' : 'down'
}

// Groups (lanes) are boxes around their nodes: g:<group id>.
export const groupNode = (id: string): string => `g:${id}`
export function flowScene(spec: FlowSpec, dir: Dir): Scene {
  return {
    direction: dir === 'down' ? 'DOWN' : 'RIGHT',
    nodes: [
      ...(spec.groups ?? []).filter((g) => spec.nodes.some((n) => n.group === g.id)).map((g) => ({ id: groupNode(g.id), type: 'group' as const, ref: g.id, parent: null, w: 0, h: 0, column: null })),
      ...spec.nodes.map((n) => ({ id: n.id, type: 'entity' as const, ref: n.id, parent: n.group ? groupNode(n.group) : null, w: NODE_W, h: nodeHeight(n), column: null }))
    ],
    // A labelled edge is laid out as the Map lays out a transition: ELK keeps room for its label.
    edges: spec.edges.map((e, i) => ({ id: `e${i}`, from: e.from, to: e.to, style: e.label ? 'transition' : 'call', label: e.label ?? '', weight: 0, inferred: false }))
  }
}
// The Map's ELK graph for the scene, with the flow's own spacing. Groups are laid out with their nodes in one pass,
// in either direction, so an arrow may cross from one group into another.
const GROUP_PAD = '[top=34,left=14,bottom=14,right=14]'
export function flowGraph(scene: Scene, dir: Dir): ElkNode {
  const graph = elkGraph(scene)
  const grouped = scene.nodes.some((n) => n.type === 'group')
  return {
    ...graph,
    layoutOptions: { ...graph.layoutOptions, 'elk.layered.spacing.nodeNodeBetweenLayers': String(LAYER_GAP[dir]), 'elk.spacing.nodeNode': '22', 'elk.layered.spacing.edgeNodeBetweenLayers': '16', ...(grouped ? { 'elk.hierarchyHandling': 'INCLUDE_CHILDREN' } : {}) },
    children: graph.children?.map((c) => (c.children ? { ...c, layoutOptions: { 'elk.padding': GROUP_PAD } } : c))
  }
}

// Where ELK put each arrow's label (its middle), by edge id. ELK keeps labels clear of the boxes; the middle of the
// route does not. Only for a flow without groups: inside groups ELK's label places are relative to a group.
export function labelPlaces(scene: Scene, laid: ElkNode): Record<string, { x: number; y: number }> {
  if (scene.nodes.some((n) => n.type === 'group')) return {}
  return Object.fromEntries((laid.edges ?? []).flatMap((e) => {
    const l = e.labels?.[0]
    return l && l.x !== undefined && l.y !== undefined ? [[e.id, { x: l.x + (l.width ?? 0) / 2, y: l.y + (l.height ?? 0) / 2 }]] : []
  }))
}

// The edge a step arrives by: from the step before to this one, when the flow has that edge. null: none drawn.
export function stepEdge(spec: FlowSpec, index: number): string | null {
  const steps = spec.steps ?? []
  if (index < 1 || !steps[index]) return null
  const i = spec.edges.findIndex((e) => e.from === steps[index - 1].at && e.to === steps[index].at)
  return i < 0 ? null : `e${i}`
}

// Which steps stop at each box (step numbers from 1).
export function stepsAt(spec: FlowSpec): Map<string, number[]> {
  const at = new Map<string, number[]>()
  for (const [i, s] of (spec.steps ?? []).entries()) at.set(s.at, [...(at.get(s.at) ?? []), i + 1])
  return at
}

// How the laid-out flow sits in its box: scaled down to the width (never under FIT_FLOOR, never up), as tall as it
// needs up to the tallest it may be. What does not fit starts at its top-left and is panned.
export type Fit = { zoom: number; x: number; y: number; height: number }
// tallest: the most height it may take (more when the card is expanded).
export function fitFlow(layout: Layout, width: number, tallest = MAX_HEIGHT): Fit {
  const boxes = Object.values(layout.abs)
  if (!boxes.length || width <= 0) return { zoom: 1, x: 0, y: 0, height: 120 }
  const [x0, y0] = [Math.min(...boxes.map((b) => b.x)), Math.min(...boxes.map((b) => b.y))]
  const [w, h] = [Math.max(...boxes.map((b) => b.x + b.w)) - x0, Math.max(...boxes.map((b) => b.y + b.h)) - y0]
  const zoom = Math.max(FIT_FLOOR, Math.min(1, (width - 2 * PAD) / w))
  const height = Math.min(tallest, Math.ceil(h * zoom + 2 * PAD))
  const centred = (room: number, size: number): number => (size <= room - 2 * PAD ? (room - size) / 2 : PAD)
  return { zoom, x: centred(width, w * zoom) - x0 * zoom, y: centred(height, h * zoom) - y0 * zoom, height }
}
