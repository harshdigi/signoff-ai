// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2

// "How to use it" (SIGNOFF-51, Map β Run): a feature's walkthrough built from the product model, for any reader.
// - First the way in: each place above the feature, then the feature (with the condition it shows under).
// - Then its parts in the order they are drawn, each followed by its main action (its first flow).
// - view: the product view where the step's node is drawn; node: the product node lit at that step.
// - Facts only; Claude writes the captions later (map-claude.ts), cited and checked.
import type { At, ProductModel, ProductNode } from './product-map'

export type WalkView = { level: 'app' } | { level: 'screen' | 'feature'; node: string }
export type WalkStep = { id: string; kind: 'open' | 'part' | 'action'; node: string; view: WalkView; fact: string; at: At | null; symbols: string[] }
export const WALK_PARTS = 8 // parts walked through, at most

const canonicalOf = (m: ProductModel, id: string): ProductNode => {
  const n = m.nodes[id]
  return n?.ref ? m.nodes[n.ref] ?? n : n
}
// The view a place is drawn in: its parent's Screen, or App when its parent is the root.
const viewAbove = (m: ProductModel, n: ProductNode): WalkView => (!n.parent || n.parent === m.root ? { level: 'app' } : { level: 'screen', node: n.parent })
// Words a cited line should hold for this place: its component and its name's longer words.
const symbolsOf = (n: ProductNode): string[] => [...new Set([n.component, ...n.name.split(/[^\w]+/).filter((w) => w.length >= 4)].filter((x): x is string => !!x))]

export function walkthrough(m: ProductModel, feature: string): WalkStep[] {
  const target = m.nodes[feature]
  if (!target) return []
  const path: ProductNode[] = []
  for (let n: ProductNode | undefined = target; n && n.id !== m.root; n = n.parent ? m.nodes[n.parent] : undefined) path.unshift(n)
  const steps: WalkStep[] = []
  const add = (s: Omit<WalkStep, 'id'>): void => { steps.push({ ...s, id: `w${steps.length}` }) }
  for (const n of path) {
    const entry = n.entry ? ` (shows when ${n.entry.text})` : ''
    add({ kind: 'open', node: n.id, view: viewAbove(m, n), fact: `open ${n.name}${entry}`, at: n.entry?.at ?? n.nameAt, symbols: [...symbolsOf(n), ...(n.entry ? n.entry.text.match(/[A-Za-z_]\w{3,}/g) ?? [] : [])] })
  }
  const c = canonicalOf(m, feature)
  for (const pid of c.children.slice(0, WALK_PARTS)) {
    const p = canonicalOf(m, pid)
    if (!p) continue
    const view: WalkView = { level: 'feature', node: c.id }
    add({ kind: 'part', node: pid, view, fact: `${m.nodes[pid].name}: a part of ${c.name}${p.purpose ? ` (${p.purpose.text})` : p.hint ? ` (${p.hint})` : ''}`, at: { file: p.file, line: p.line }, symbols: symbolsOf(p) })
    const flow = p.flows[0]
    const call = flow?.steps.find((s) => s.at)
    if (flow && call) add({ kind: 'action', node: pid, view, fact: `${m.nodes[pid].name} → ${flow.action}: ${flow.steps.map((s) => s.label).join(' → ')}`, at: call.at, symbols: [...new Set([...(flow.action.match(/[A-Za-z_]\w{3,}/g) ?? []), ...(call.label.match(/[A-Za-z_]\w{3,}/g) ?? [])])] })
  }
  // a feature with no parts: its own flows are the actions
  if (!c.children.length) {
    for (const flow of c.flows.slice(0, WALK_PARTS)) {
      const call = flow.steps.find((s) => s.at)
      if (call) add({ kind: 'action', node: c.id, view: viewAbove(m, target), fact: `${flow.action}: ${flow.steps.map((s) => s.label).join(' → ')}`, at: call.at, symbols: [...new Set(flow.action.match(/[A-Za-z_]\w{3,}/g) ?? [])] })
    }
  }
  return steps
}

// A flow Claude put together for a search question (src/main/map-ask.ts), as Run steps: one action per step, lit on
// its map place when it has one (node '' when not); shown in the view that place is drawn in, else App.
export type AskedStep = { label: string; condition: string | null; node: string | null; at: At | null; checked: boolean }
export function askedFlowWalk(m: ProductModel, steps: AskedStep[]): WalkStep[] {
  return steps.map((s, i) => {
    const n = s.node ? m.nodes[s.node] : undefined
    return {
      id: `w${i}`, kind: 'action', node: n?.id ?? '', view: n ? viewAbove(m, n) : { level: 'app' },
      fact: `${s.label}${s.condition ? ` (when ${s.condition})` : ''}${s.checked ? '' : ' · unchecked'}`, at: s.at,
      symbols: [...new Set(s.label.match(/[A-Za-z_]\w{3,}/g) ?? [])]
    }
  })
}
