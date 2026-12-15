// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import type { Scene, SceneEdge, SceneNode } from './map-flow'
import type { At, MachineTrigger, ProductZoom, StateMachine } from './product-view'

// Map β business flows and Run (SIGNOFF-51), kept out of the components so they can be tested.
// - A state machine drawn left to right: the initial state left, end states right, success above failures.
// - Each state's role comes from its name and whether it is an end state (no way out).
// - Run: pick a path (initial → an end state) or a feature's walkthrough; a token moves one step every RUN_STEP_MS.
// Types mirror src/main/map-claude.ts (Cited, Explanation) and src/shared/product-walk.ts (WalkStep).
export type Cited = { text: string; cites: string[]; checked: boolean; failed: string[] }
export type Explanation = { items: Record<string, Cited>; writtenAt: string; fromStore: boolean }
export type WalkView = { level: 'app' } | { level: 'screen' | 'feature'; node: string }
export type WalkStep = { id: string; kind: 'open' | 'part' | 'action'; node: string; view: WalkView; fact: string; at: At | null; symbols: string[] }
export type Explained = { explanation: Explanation | null; steps: WalkStep[] }

// ---- roles ------------------------------------------------------------------------------------------------------
export type StateRole = 'initial' | 'progress' | 'success' | 'failure' | 'cancelled' | 'ended'
const SUCCESS = /success|succeed|paid|complete|settled|approved|active|cleared|done|processed|captured|verified|accepted|live|credited/
const FAILURE = /fail|reject|declin|error|denied|blocked|invalid|revers|return|chargeback|disput/
const CANCELLED = /cancel|expir|void|abandon|revok|closed|timed_out|timeout|withdrawn|paused|stopped|deleted|archived/
// Where a state can go: the states its events lead to (from: [] means any state).
export function exitsOf(m: StateMachine): Map<string, Set<string>> {
  const out = new Map(m.states.map((s) => [s.name, new Set<string>()]))
  for (const e of m.events) for (const t of e.transitions) for (const f of t.from.length ? t.from : m.states.map((s) => s.name)) if (f !== t.to) out.get(f)?.add(t.to)
  return out
}
export function stateRole(m: StateMachine, name: string, exits = exitsOf(m)): StateRole {
  if (m.states.find((s) => s.name === name)?.initial) return 'initial'
  const n = name.toLowerCase()
  const end = !exits.get(name)?.size
  if (FAILURE.test(n)) return 'failure'
  if (CANCELLED.test(n)) return 'cancelled'
  if (SUCCESS.test(n) && end) return 'success'
  return end ? 'ended' : 'progress'
}
export const ROLE_NAME: Record<StateRole, string> = { initial: 'start', progress: 'in progress', success: 'success', failure: 'failure', cancelled: 'cancelled / expired', ended: 'end' }
const ROLE_ORDER: Record<StateRole, number> = { initial: 0, success: 1, progress: 2, ended: 3, cancelled: 4, failure: 5 }

// ---- the scene --------------------------------------------------------------------------------------------------
export const STATE = { w: 168, h: 48 }
export const stateId = (name: string): string => `st:${name}`
export const transitionKey = (event: string, k: number): string => `t:${event}:${k}`
// Ids: st:<state>; edges tr:<event>:<k>:<from>. edges: what each edge stands for (its event, transition index, label).
export type MachineScene = Scene & { roles: Record<string, StateRole>; edges2: Record<string, { event: string; k: number; from: string; to: string; label: string; ai: Cited | null }> }
export function machineScene(m: StateMachine, ex: Explanation | null): MachineScene {
  const exits = exitsOf(m)
  const roles: Record<string, StateRole> = Object.fromEntries(m.states.map((s) => [s.name, stateRole(m, s.name, exits)]))
  // columns: steps from the initial state; end states one column right of the deepest; unreached states after the start
  const depth = new Map<string, number>()
  const start = m.states.find((s) => s.initial)?.name ?? m.states[0]?.name
  const queue = start ? [start] : []
  if (start) depth.set(start, 0)
  while (queue.length) {
    const s = queue.shift()!
    for (const t of exits.get(s) ?? []) if (!depth.has(t)) { depth.set(t, depth.get(s)! + 1); queue.push(t) }
  }
  const deepest = Math.max(0, ...[...depth].filter(([s]) => exits.get(s)?.size).map(([, d]) => d))
  const column = (s: string): number => (!exits.get(s)?.size && s !== start ? deepest + 1 : depth.get(s) ?? 1)
  const nodes: SceneNode[] = [...m.states].sort((a, b) => ROLE_ORDER[roles[a.name]] - ROLE_ORDER[roles[b.name]]).map((s) => ({ id: stateId(s.name), type: 'state', ref: s.name, parent: null, ...STATE, column: column(s.name) }))
  const edges: SceneEdge[] = []
  const edges2: MachineScene['edges2'] = {}
  const known = new Set(m.states.map((s) => s.name))
  for (const e of m.events) e.transitions.forEach((t, k) => {
    const ai = ex?.items[transitionKey(e.name, k)] ?? null
    const label = ai?.text ?? (t.guard ? `${humanEvent(e.name)} · ${t.guard}` : humanEvent(e.name))
    const badges = [...new Set(e.effects.map((f) => f.kind).filter((x) => x !== 'call'))]
    for (const from of t.from.length ? t.from : m.states.map((s) => s.name).filter((s) => exits.get(s)?.size)) {
      if (from === t.to || !known.has(from) || !known.has(t.to)) continue
      const id = `tr:${e.name}:${k}:${from}`
      edges.push({ id, from: stateId(from), to: stateId(t.to), style: 'transition', label, weight: 0, inferred: !!ai && !ai.checked, badges })
      edges2[id] = { event: e.name, k, from, to: t.to, label, ai }
    }
  })
  return { nodes, edges, direction: 'RIGHT', roles, edges2 }
}
const humanEvent = (e: string): string => e.replace(/_/g, ' ')

// ---- paths ------------------------------------------------------------------------------------------------------
// A walk from the initial state to an end state, one edge per step.
export type MachinePath = { id: string; name: string; end: string; role: StateRole; edges: string[] }
export const PATHS_KEPT = 12
// Simple paths (no state twice) from the initial state to each end state: per end state the shortest, plus other
// ways there up to PATHS_KEPT in all. Named by where they end; the shortest way to the first success is the happy path.
export function machinePaths(s: MachineScene): MachinePath[] {
  const start = Object.entries(s.roles).find(([, r]) => r === 'initial')?.[0]
  if (!start) return []
  const out = new Map<string, string[][]>()
  const walk = (at: string, seen: Set<string>, edges: string[]): void => {
    const next = s.edges.filter((e) => e.from === stateId(at))
    if (!next.length && edges.length) { out.set(at, [...(out.get(at) ?? []), edges]); return }
    for (const e of next) {
      const to = s.edges2[e.id].to
      if (seen.has(to) || edges.length > 12) continue
      walk(to, new Set(seen).add(to), [...edges, e.id])
    }
  }
  walk(start, new Set([start]), [])
  const ends = [...out.keys()].sort((a, b) => ROLE_ORDER[s.roles[a]] - ROLE_ORDER[s.roles[b]] || a.localeCompare(b))
  const paths: MachinePath[] = []
  const happy = ends.find((e) => s.roles[e] === 'success')
  for (const end of ends) {
    const ways = out.get(end)!.sort((a, b) => a.length - b.length)
    ways.forEach((edges, i) => {
      const name = end === happy && i === 0 ? `Happy path → ${humanEvent(end)}` : `${humanEvent(end)[0].toUpperCase()}${humanEvent(end).slice(1)}${i ? ` (way ${i + 1})` : ''}`
      paths.push({ id: `${end}:${i}`, name, end, role: s.roles[end], edges })
    })
  }
  // shortest ways first so every end state keeps one before the cap
  const firsts = paths.filter((p) => p.id.endsWith(':0'))
  return [...firsts, ...paths.filter((p) => !p.id.endsWith(':0'))].slice(0, Math.max(PATHS_KEPT, firsts.length))
}

// ---- run --------------------------------------------------------------------------------------------------------
export const RUN_STEP_MS = 1500
export type RunSpeed = 1 | 2
export type RunState = { at: number; playing: boolean; speed: RunSpeed }
export type RunAction = 'play' | 'pause' | 'step' | 'back' | 'restart' | 'tick' | 'speed'
export const RUN_START: RunState = { at: 0, playing: false, speed: 1 }
// One control press or timer tick over `length` steps. Play at the end starts over; a tick at the end stops.
export function runStep(s: RunState, a: RunAction, length: number): RunState {
  const last = Math.max(0, length - 1)
  if (a === 'play') return { ...s, playing: true, at: s.at >= last ? 0 : s.at }
  if (a === 'pause') return { ...s, playing: false }
  if (a === 'restart') return { ...s, at: 0 }
  if (a === 'back') return { ...s, playing: false, at: Math.max(0, s.at - 1) }
  if (a === 'speed') return { ...s, speed: s.speed === 1 ? 2 : 1 }
  if (a === 'step') return { ...s, playing: false, at: Math.min(last, s.at + 1) }
  return s.at >= last ? { ...s, playing: false } : { ...s, at: s.at + 1 }
}
export const runDelay = (s: RunState): number => RUN_STEP_MS / s.speed
// How a step is shown: with reduced motion the token is placed, not moved, and nothing pulses.
export const runMotion = (reduced: boolean): { glide: boolean; pulse: boolean } => ({ glide: !reduced, pulse: !reduced })

// A caption for one step of a machine path: the condition in plain words, who fires it, what follows.
export type Caption = { title: string; text: string; who: string[]; effects: string[]; ai: Cited | null; at: At | null }
const CALLER_WORD: Record<MachineTrigger['caller']['kind'], string> = { controller: 'API', webhook: 'webhook', job: 'job', service: 'service', model: 'model', rake: 'rake / console', other: 'code' }
export function machineCaption(m: StateMachine, s: MachineScene, edge: string): Caption {
  const e = s.edges2[edge]
  const ev = m.events.find((x) => x.name === e.event)!
  const t = ev.transitions[e.k]
  const fired = m.triggers.filter((x) => x.event === e.event && !x.check)
  const who = fired.slice(0, 3).map((x) => `${CALLER_WORD[x.caller.kind]}: ${x.caller.route ?? x.caller.name}${x.conditions.length ? ` (when ${x.conditions[x.conditions.length - 1].text})` : ''}`)
  if (fired.length > 3) who.push(`+${fired.length - 3} more`)
  return {
    title: `${humanEvent(e.from)} → ${humanEvent(e.to)}`,
    text: e.ai?.text ?? (t.guard ? `${humanEvent(e.event)} (${t.guard})` : humanEvent(e.event)),
    who, effects: ev.effects.map((f) => `${f.kind === 'call' ? '' : `${f.kind}: `}${f.text}`), ai: e.ai, at: t.at
  }
}
// A walkthrough step's caption: Claude's when written, else the fact.
export function walkCaption(st: WalkStep, ex: Explanation | null): Caption {
  const ai = ex?.items[st.id] ?? null
  return { title: st.kind === 'open' ? 'Go to' : st.kind === 'part' ? 'Look at' : 'Do', text: ai?.text ?? st.fact, who: [], effects: [], ai, at: st.at }
}
// The product view a walkthrough step is shown in.
export const walkZoom = (v: WalkView): ProductZoom => (v.level === 'app' ? { level: 'app' } : { level: v.level, node: v.node })
