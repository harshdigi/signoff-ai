// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { createHash } from 'crypto'
import type { Graph } from '../shared/graph'
import type { At, FlowStep, ProductFlow, ProductModel, ProductNode, StateMachine } from '../shared/product-map'
import type { WalkStep } from '../shared/product-walk'
import { blockEnd } from '../shared/rails-product'
import { headlessArgs } from './headless'
import type { Store } from './store'

// Claude on Map β (SIGNOFF-51): plain-words text for flows, and a map of repos no reader knows.
// - Claude gets facts plus the exact code lines and answers strict JSON; every item carries cites (file:line).
// - Each cite is checked: the file is in the checkout and the line (±2) holds the item's symbol. A failed cite keeps
//   the item, marked unchecked; an item with no cites, or an id we did not send, is dropped.
// - Stored per project and part, keyed by a hash of the exact input; reused while it matches (map_claude).
// - Every run's tokens and cost are recorded (map_ai_runs) and totalled for the ⋯ menu.
// - Repos no reader knows: pass 1 maps areas and entry points from the code graph (graphify, any language) and the
//   README, no tools; pass 2 maps one feature's flows and states, with read-only tools, when it is first opened.
export const CLAUDE_MODEL = 'claude-opus-5-5'
export const EXPLAIN_TIMEOUT_MS = 120_000
export const MAP_TIMEOUT_MS = 300_000
export const NO_TOOLS = ['Bash', 'Read', 'Edit', 'Write', 'MultiEdit', 'NotebookEdit', 'Glob', 'Grep', 'WebFetch', 'WebSearch', 'Task']
export const READ_ONLY = { allow: ['Read', 'Grep', 'Glob'], disallow: ['Bash', 'Edit', 'Write', 'MultiEdit', 'NotebookEdit', 'WebFetch', 'WebSearch', 'Task'] }
export type Runner = (args: string[]) => Promise<{ code: number; out: string }>
// The checkout as Claude's checks see it (tests pass a fake).
export type CheckoutReader = { read: (file: string) => Promise<string | null>; stat: (file: string) => Promise<{ size: number; mtimeMs: number } | null> }

// ---- one run ------------------------------------------------------------------------------------------------------
export type Usage = { input: number; output: number; costUsd: number | null }
// claude -p --output-format json: { result, usage: { input_tokens, cache_*_input_tokens, output_tokens }, total_cost_usd }.
export function parseRun(out: string): { reply: string; usage: Usage | null } {
  let v: { result?: unknown; is_error?: boolean; usage?: Record<string, unknown>; total_cost_usd?: unknown }
  try { v = JSON.parse(out) } catch { throw new Error(`Claude's run did not return JSON: ${out.slice(0, 200)}`) }
  if (typeof v.result !== 'string') throw new Error(`Claude's run returned no reply: ${out.slice(0, 200)}`)
  if (v.is_error) throw new Error(`Claude's run failed: ${v.result.slice(0, 200)}`)
  const n = (k: string): number => (typeof v.usage?.[k] === 'number' ? (v.usage[k] as number) : 0)
  const usage = v.usage ? { input: n('input_tokens') + n('cache_creation_input_tokens') + n('cache_read_input_tokens'), output: n('output_tokens'), costUsd: typeof v.total_cost_usd === 'number' ? v.total_cost_usd : null } : null
  return { reply: v.result, usage }
}
// The JSON between <map> and </map> in Claude's reply.
export function replyJson(reply: string): unknown {
  const m = /<map>([\s\S]*?)<\/map>/.exec(reply)
  if (!m) throw new Error(`Claude did not answer in the asked shape: ${reply.slice(0, 200)}`)
  return JSON.parse(m[1])
}

// ---- cites --------------------------------------------------------------------------------------------------------
export const CITE_SLACK = 2 // lines either side of a cite that may hold the symbol
export const parseCite = (c: string): At | null => {
  const m = /^(.+?):(\d+)(?:-\d+)?$/.exec(c.trim())
  return m ? { file: m[1].replace(/^\.\//, ''), line: Number(m[2]) } : null
}
// Whether a cite holds: the file is in the checkout and a line within CITE_SLACK holds one of the symbols.
export async function citeHolds(cite: string, symbols: string[], lines: (file: string) => Promise<string[] | null>): Promise<boolean> {
  const at = parseCite(cite)
  if (!at) return false
  const text = await lines(at.file)
  if (!text || at.line < 1 || at.line > text.length) return false
  const near = text.slice(Math.max(0, at.line - 1 - CITE_SLACK), at.line + CITE_SLACK).join('\n').toLowerCase()
  return symbols.some((s) => s.length >= 3 && near.includes(s.toLowerCase()))
}
// A file's lines, read once per check.
export function lineCache(io: CheckoutReader): (file: string) => Promise<string[] | null> {
  const seen = new Map<string, Promise<string[] | null>>()
  return (file) => {
    if (!seen.has(file)) seen.set(file, io.read(file).then((t) => (t === null ? null : t.split('\n')), () => null))
    return seen.get(file)!
  }
}
export type Cited = { text: string; cites: string[]; checked: boolean; failed: string[] }
// Items Claude wrote, checked: only ids we asked for; no cites: dropped; any failing cite: kept, unchecked.
export async function checkItems(raw: unknown, symbols: Record<string, string[]>, lines: (file: string) => Promise<string[] | null>): Promise<Record<string, Cited>> {
  const out: Record<string, Cited> = {}
  const items = (raw as { items?: unknown })?.items
  if (!Array.isArray(items)) throw new Error('Claude returned no items')
  for (const it of items as { id?: unknown; text?: unknown; cites?: unknown }[]) {
    if (typeof it.id !== 'string' || !(it.id in symbols) || typeof it.text !== 'string' || !it.text.trim()) continue
    const cites = Array.isArray(it.cites) ? it.cites.filter((c): c is string => typeof c === 'string') : []
    if (!cites.length) continue
    const failed: string[] = []
    for (const c of cites) if (!(await citeHolds(c, symbols[it.id], lines))) failed.push(c)
    out[it.id] = { text: it.text.trim(), cites, checked: !failed.length, failed }
  }
  return out
}

// ---- storage and usage --------------------------------------------------------------------------------------------
export const inputHash = (input: string): string => createHash('sha1').update(input).digest('hex')
export function storedPart<T>(db: Store, project: string, part: string): { hash: string; body: T; writtenAt: string } | null {
  const r = db.prepare('SELECT input_hash, body, written_at FROM map_claude WHERE project = ? AND part = ?').get(project, part) as { input_hash: string; body: string; written_at: string } | undefined
  return r ? { hash: r.input_hash, body: JSON.parse(r.body) as T, writtenAt: r.written_at } : null
}
export function savePart(db: Store, project: string, part: string, hash: string, body: unknown): void {
  db.prepare('INSERT OR REPLACE INTO map_claude (project, part, input_hash, body, written_at) VALUES (?, ?, ?, ?, ?)').run(project, part, hash, JSON.stringify(body), new Date().toISOString())
}
export function recordRun(db: Store, project: string, part: string, usage: Usage | null, ok: boolean): void {
  db.prepare('INSERT INTO map_ai_runs (project, part, input_tokens, output_tokens, cost_usd, ok, at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(project, part, usage?.input ?? null, usage?.output ?? null, usage?.costUsd ?? null, ok ? 1 : 0, new Date().toISOString())
}
// unknown: runs whose output had no usage (counted, not guessed).
export type UsageTotals = { runs: number; input: number; output: number; costUsd: number; unknown: number }
export function usageTotals(db: Store, project: string): UsageTotals {
  const r = db.prepare(`SELECT COUNT(*) AS runs, COALESCE(SUM(input_tokens), 0) AS input, COALESCE(SUM(output_tokens), 0) AS output,
    COALESCE(SUM(cost_usd), 0) AS cost, SUM(CASE WHEN input_tokens IS NULL THEN 1 ELSE 0 END) AS unknown FROM map_ai_runs WHERE project = ?`).get(project) as { runs: number; input: number; output: number; cost: number; unknown: number | null }
  return { runs: r.runs, input: r.input, output: r.output, costUsd: r.cost, unknown: r.unknown ?? 0 }
}

// One asked-for run: parse, record usage (also for a failed parse), hand back the reply's JSON and this run's usage.
export async function ask(db: Store, project: string, part: string, args: string[], run: Runner): Promise<{ value: unknown; usage: Usage | null }> {
  const r = await run(args)
  if (r.code !== 0) { recordRun(db, project, part, null, false); throw new Error(`Claude's run failed: ${r.out.slice(0, 200)}`) }
  const { reply, usage } = parseRun(r.out)
  try {
    const value = replyJson(reply)
    recordRun(db, project, part, usage, true)
    return { value, usage }
  } catch (e) {
    recordRun(db, project, part, usage, false)
    throw e
  }
}

// ---- explanations (a state machine, a walkthrough) -----------------------------------------------------------------
// One thing Claude should write: id, what it is, and the symbols its cites must show.
export type Wanted = { id: string; what: string; symbols: string[] }
export type CodeLines = { file: string; from: number; lines: string[] }
export type ExplainInput = { part: string; title: string; facts: string[]; code: CodeLines[]; wanted: Wanted[] }
export type Explanation = { items: Record<string, Cited>; writtenAt: string; fromStore: boolean }

export function explainPrompt(i: ExplainInput): string {
  return [
    `Explain "${i.title}" for someone who does not read code. Do not use any tools: everything you need is below.`,
    'FACTS (read from the code):',
    ...i.facts.map((f) => `- ${f}`),
    'CODE (each line starts with file:line):',
    ...i.code.flatMap((c) => [`--- ${c.file}`, ...c.lines.map((l, k) => `${c.file}:${c.from + k}: ${l}`)]),
    '',
    'WRITE one item per id below. Only these ids; do not add states, events or steps that are not listed.',
    ...i.wanted.map((w) => `- ${w.id}: ${w.what}`),
    'Each item: plain words, no code, short (a path label at most 12 words; a meaning one sentence; a story 2 to 4 sentences).',
    'Each item must carry cites: the file:line places in CODE above that show it.',
    'Reply with ONLY this JSON between <map> and </map>:',
    '{ "items": [ { "id": "...", "text": "...", "cites": ["file:line"] } ] }'
  ].join('\n')
}

// Facts and code for a state machine: its aasm block, and each trigger's condition lines ±3 (TRIGGERS_SENT at most).
export const TRIGGERS_SENT = 30
export const CONTEXT_LINES = 3
export async function machineInput(m: StateMachine, io: CheckoutReader): Promise<ExplainInput> {
  const lines = lineCache(io)
  const src = (await lines(m.file)) ?? []
  const code: CodeLines[] = []
  if (src.length) code.push({ file: m.file, from: m.line, lines: src.slice(m.line - 1, blockEnd(src, m.line - 1) + 1) })
  const triggers = m.triggers.filter((t) => !t.check).slice(0, TRIGGERS_SENT)
  const ranges = new Map<string, [number, number][]>()
  for (const t of triggers) {
    const at = [t.at, ...t.conditions.map((c) => c.at)]
    for (const a of at) ranges.set(a.file, [...(ranges.get(a.file) ?? []), [Math.max(1, a.line - CONTEXT_LINES), a.line + CONTEXT_LINES]])
  }
  for (const [file, rs] of [...ranges].sort((a, b) => a[0].localeCompare(b[0]))) {
    const text = await lines(file)
    if (!text) continue
    for (const [a, b] of merge(rs)) code.push({ file, from: a, lines: text.slice(a - 1, Math.min(b, text.length)) })
  }
  const facts = [
    `State machine ${m.id} on column ${m.column} (${m.file}:${m.line}).`,
    `States: ${m.states.map((s) => `${s.name}${s.initial ? ' (initial)' : ''}`).join(', ')}.`,
    ...m.events.flatMap((e) => e.transitions.map((t) => `Event ${e.name}: ${t.from.join('|') || 'any'} → ${t.to}${t.guard ? ` when ${t.guard}` : ''}${e.effects.length ? `; then ${e.effects.map((f) => f.text).join('; ')}` : ''}`)),
    ...triggers.map((t) => `Trigger ${t.event} at ${t.at.file}:${t.at.line} by ${t.caller.kind} ${t.caller.name}${t.caller.route ? ` (${t.caller.route})` : ''}${t.conditions.length ? ` when ${t.conditions.map((c) => c.text).join(' › ')}` : ''}`)
  ]
  const wanted: Wanted[] = [{ id: 'story', what: 'the story of this flow: what it is for, how it usually goes, how it can fail', symbols: m.events.map((e) => e.name) }]
  for (const s of m.states) wanted.push({ id: `state:${s.name}`, what: `what state ${s.name} means for the user`, symbols: [s.name] })
  for (const e of m.events) e.transitions.forEach((t, k) => {
    const words = triggers.filter((x) => x.event === e.name).flatMap((x) => x.conditions.flatMap((c) => c.text.match(/[A-Za-z_]\w{3,}/g) ?? []))
    wanted.push({ id: transitionId(e.name, k), what: `the path label for ${e.name} (${t.from.join('|') || 'any'} → ${t.to}): what has to happen for it`, symbols: [e.name, t.to, ...words] })
  })
  return { part: `explain:machine:${m.id}`, title: `${m.id} state machine`, facts, code, wanted }
}
export const transitionId = (event: string, k: number): string => `t:${event}:${k}`
const merge = (rs: [number, number][]): [number, number][] => {
  const out: [number, number][] = []
  for (const r of [...rs].sort((a, b) => a[0] - b[0])) {
    const last = out[out.length - 1]
    if (last && r[0] <= last[1] + 1) last[1] = Math.max(last[1], r[1])
    else out.push([...r])
  }
  return out
}

// Facts and code for a walkthrough: each step's line ±2.
export async function walkInput(feature: ProductNode, steps: WalkStep[], io: CheckoutReader): Promise<ExplainInput> {
  const lines = lineCache(io)
  const code: CodeLines[] = []
  for (const s of steps) {
    if (!s.at) continue
    const text = await lines(s.at.file)
    if (!text) continue
    const from = Math.max(1, s.at.line - 2)
    code.push({ file: s.at.file, from, lines: text.slice(from - 1, s.at.line + 2) })
  }
  return {
    part: `explain:walk:${feature.id}`, title: `How to use ${feature.name}`,
    facts: steps.map((s) => `${s.id} (${s.kind}): ${s.fact}${s.at ? ` at ${s.at.file}:${s.at.line}` : ''}`),
    code,
    wanted: steps.map((s) => ({ id: s.id, what: `the caption for this step: what the user does or sees (${s.kind === 'open' ? 'how to get there' : s.kind === 'part' ? 'what this part is for' : 'what this action does'})`, symbols: s.symbols }))
  }
}

// Stored while its input hash holds; else one run. stored: only read the store (no run).
export async function explain(db: Store, project: string, input: ExplainInput, io: CheckoutReader, run: Runner, o: { stored: boolean }): Promise<Explanation | null> {
  const prompt = explainPrompt(input)
  const hash = inputHash(prompt)
  const kept = storedPart<Record<string, Cited>>(db, project, input.part)
  if (kept && kept.hash === hash) return { items: kept.body, writtenAt: kept.writtenAt, fromStore: true }
  if (o.stored) return null
  const { value: raw } = await ask(db, project, input.part, headlessArgs(prompt, { disallow: NO_TOOLS, model: CLAUDE_MODEL, output: 'json' }), run)
  const items = await checkItems(raw, Object.fromEntries(input.wanted.map((w) => [w.id, w.symbols])), lineCache(io))
  savePart(db, project, input.part, hash, items)
  return { items, writtenAt: new Date().toISOString(), fromStore: false }
}

// ---- mapping a repo no reader knows -------------------------------------------------------------------------------
// The code graph as a short text: folders with their file counts, the files most referenced and those that reference
// others but are referenced by none (likely entry points), each with its main symbols and lines. Any language
// graphify reads. No graph: the file list alone (said in the text).
export const SKELETON_FILES = 60
type GNode = { id: string | number; source_file?: string; source_location?: string; label?: string; metadata?: { kind?: string } }
export function codeSkeleton(files: string[], graph: Graph | null): string[] {
  const folders = new Map<string, number>()
  for (const f of files) {
    const d = f.split('/').slice(0, Math.min(2, f.split('/').length - 1)).join('/') || '.'
    folders.set(d, (folders.get(d) ?? 0) + 1)
  }
  const out = ['FOLDERS (files):', ...[...folders].sort((a, b) => b[1] - a[1]).slice(0, 40).map(([d, n]) => `- ${d} (${n})`)]
  if (!graph) return [...out, 'No code graph: files only.', ...files.slice(0, 300).map((f) => `- ${f}`)]
  const nodes = graph.nodes as GNode[]
  const fileOf = new Map(nodes.map((n) => [String(n.id), n.source_file?.replace(/^\.\//, '') ?? null]))
  const into = new Map<string, number>()
  const outOf = new Map<string, number>()
  for (const e of graph.edges) {
    if (e.relation === 'contains') continue
    const a = fileOf.get(String(e.source))
    const b = fileOf.get(String(e.target))
    if (!a || !b || a === b) continue
    outOf.set(a, (outOf.get(a) ?? 0) + 1)
    into.set(b, (into.get(b) ?? 0) + 1)
  }
  const symbols = new Map<string, string[]>()
  for (const n of nodes) {
    const f = n.source_file?.replace(/^\.\//, '')
    if (!f || !n.label || n.metadata?.kind === 'file' || n.label === f) continue
    const line = /^L(\d+)/.exec(n.source_location ?? '')?.[1]
    if (line) symbols.set(f, [...(symbols.get(f) ?? []), `${n.label}@${line}`])
  }
  const known = new Set(files)
  const entries = [...outOf.keys()].filter((f) => known.has(f) && !into.get(f)).sort((a, b) => (outOf.get(b) ?? 0) - (outOf.get(a) ?? 0) || a.localeCompare(b)).slice(0, SKELETON_FILES / 2)
  const hubs = [...into.keys()].filter((f) => known.has(f) && !entries.includes(f)).sort((a, b) => (into.get(b) ?? 0) - (into.get(a) ?? 0) || a.localeCompare(b)).slice(0, SKELETON_FILES / 2)
  const line = (f: string): string => `- ${f} (uses ${outOf.get(f) ?? 0}, used by ${into.get(f) ?? 0}): ${(symbols.get(f) ?? []).slice(0, 8).join(', ')}`
  return [...out, 'LIKELY ENTRY POINTS (reference others, referenced by none):', ...entries.map(line), 'MOST USED FILES:', ...hubs.map(line)]
}

// Pass 1: areas and their features with entry points.
export type MappedFeature = { id: string; name: string; purpose: string; entry: string; cites: string[]; symbol: string; checked: boolean }
export type MappedArea = { id: string; name: string; purpose: string; cites: string[]; symbol: string; checked: boolean; features: MappedFeature[] }
export type AreasMap = { areas: MappedArea[]; graph: boolean }
export function areasPrompt(repo: string, readme: string | null, skeleton: string[]): string {
  return [
    `Map the product of the repo ${repo} for someone who does not read code: its areas, and in each area the features a user or caller reaches.`,
    'Do not use any tools: work from the code graph and README below. Do not map flows yet.',
    ...(readme ? ['README (start):', readme] : ['No README.']),
    ...skeleton,
    '',
    'Rules: ids are short kebab-case and unique; 2 to 8 areas; 1 to 8 features per area; every area and feature has',
    'cites (file:line from the lists above, the line of a symbol shown there) and symbol: an identifier written at that line.',
    'Reply with ONLY this JSON between <map> and </map>:',
    '{ "areas": [ { "id": "", "name": "", "purpose": "one sentence", "cites": ["file:line"], "symbol": "",',
    '  "features": [ { "id": "", "name": "", "purpose": "one sentence", "entry": "how it is reached (a route, a command, a screen)", "cites": ["file:line"], "symbol": "" } ] } ] }'
  ].join('\n')
}
// Checks pass 1: drops items without cites or ids, keeps failing ones unchecked.
export async function checkAreas(raw: unknown, lines: (file: string) => Promise<string[] | null>): Promise<MappedArea[]> {
  const areas = (raw as { areas?: unknown })?.areas
  if (!Array.isArray(areas)) throw new Error('Claude returned no areas')
  const out: MappedArea[] = []
  const ids = new Set<string>()
  const held = async (cites: string[], symbol: string): Promise<boolean> => {
    for (const c of cites) if (!(await citeHolds(c, [symbol], lines))) return false
    return true
  }
  for (const a of areas as Record<string, unknown>[]) {
    const base = await item(a)
    if (!base || ids.has(base.id)) continue
    ids.add(base.id)
    const features: MappedFeature[] = []
    for (const f of Array.isArray(a.features) ? (a.features as Record<string, unknown>[]) : []) {
      const fb = await item(f)
      if (!fb || ids.has(fb.id)) continue
      ids.add(fb.id)
      features.push({ ...fb, entry: typeof f.entry === 'string' ? f.entry : '', checked: await held(fb.cites, fb.symbol) })
    }
    out.push({ ...base, checked: await held(base.cites, base.symbol), features })
  }
  return out
}
async function item(v: Record<string, unknown>): Promise<{ id: string; name: string; purpose: string; cites: string[]; symbol: string } | null> {
  const cites = Array.isArray(v.cites) ? v.cites.filter((c): c is string => typeof c === 'string' && !!parseCite(c)) : []
  if (typeof v.id !== 'string' || !v.id || typeof v.name !== 'string' || !cites.length) return null
  return { id: v.id, name: v.name, purpose: typeof v.purpose === 'string' ? v.purpose : '', cites, symbol: typeof v.symbol === 'string' ? v.symbol : '' }
}

// Pass 2: one feature's flows and, when the code has one, its state machine.
export type MappedStep = { kind: FlowStep['kind']; label: string; cites: string[]; symbol: string; checked: boolean }
export type MappedFlow = { id: string; name: string; steps: MappedStep[] }
export type MappedStates = { model: string; column: string; cites: string[]; states: { name: string; initial: boolean; cites: string[]; checked: boolean }[]; transitions: { from: string[]; to: string; event: string; condition: string; cites: string[]; checked: boolean }[] }
export type FeatureMap = { flows: MappedFlow[]; states: MappedStates | null; files: string[]; stamp: string }
const STEP_KINDS: Record<string, FlowStep['kind']> = { entry: 'call', handler: 'handler', logic: 'handler', data: 'data', external: 'tool' }
export function featurePrompt(repo: string, area: MappedArea, f: MappedFeature, neighbours: string[]): string {
  return [
    `In the repo ${repo}, map the feature "${f.name}" (area ${area.name}): ${f.purpose}. Reached by: ${f.entry}. Starts at ${f.cites.join(', ')}.`,
    'You may use Read, Grep and Glob only; read what you need, nothing else. Keep it to this feature.',
    ...(neighbours.length ? ['From the code graph, files it touches:', ...neighbours] : []),
    '',
    'Map up to 6 flows: each an ordered list of steps from the entry point to the data or outside service it reaches.',
    'Step kinds: entry, handler, logic, data, external. When the feature has a status / state concept, map its states and',
    'transitions (event, the condition in plain words). Every step, state and transition has cites (file:line you read)',
    'and steps a symbol: an identifier written at that line.',
    'Reply with ONLY this JSON between <map> and </map>:',
    '{ "flows": [ { "id": "", "name": "plain words", "steps": [ { "kind": "entry", "label": "", "cites": ["file:line"], "symbol": "" } ] } ],',
    '  "states": null or { "model": "", "column": "", "cites": ["file:line"], "states": [ { "name": "", "initial": false, "cites": [] } ],',
    '    "transitions": [ { "from": [""], "to": "", "event": "", "condition": "plain words", "cites": [] } ] } }'
  ].join('\n')
}
export async function checkFeature(raw: unknown, lines: (file: string) => Promise<string[] | null>): Promise<Omit<FeatureMap, 'stamp'>> {
  const v = raw as { flows?: unknown; states?: unknown }
  if (!Array.isArray(v?.flows)) throw new Error('Claude returned no flows')
  const cited = (x: unknown): string[] => (Array.isArray(x) ? x.filter((c): c is string => typeof c === 'string' && !!parseCite(c)) : [])
  const all = async (cites: string[], symbols: string[]): Promise<boolean> => {
    for (const c of cites) if (!(await citeHolds(c, symbols, lines))) return false
    return true
  }
  const flows: MappedFlow[] = []
  for (const f of v.flows as Record<string, unknown>[]) {
    if (typeof f.id !== 'string' || typeof f.name !== 'string' || !Array.isArray(f.steps)) continue
    const steps: MappedStep[] = []
    for (const s of f.steps as Record<string, unknown>[]) {
      const cites = cited(s.cites)
      if (!cites.length || typeof s.label !== 'string') continue
      const symbol = typeof s.symbol === 'string' ? s.symbol : ''
      steps.push({ kind: STEP_KINDS[String(s.kind)] ?? 'handler', label: s.label, cites, symbol, checked: await all(cites, [symbol]) })
    }
    if (steps.length) flows.push({ id: f.id, name: f.name, steps })
  }
  let states: MappedStates | null = null
  const sv = v.states as Record<string, unknown> | null
  if (sv && Array.isArray(sv.states) && Array.isArray(sv.transitions)) {
    const ss: MappedStates['states'] = []
    for (const s of sv.states as Record<string, unknown>[]) {
      const cites = cited(s.cites)
      if (typeof s.name === 'string' && cites.length) ss.push({ name: s.name, initial: s.initial === true, cites, checked: await all(cites, [s.name]) })
    }
    const names = new Set(ss.map((s) => s.name))
    const ts: MappedStates['transitions'] = []
    for (const t of sv.transitions as Record<string, unknown>[]) {
      const cites = cited(t.cites)
      const from = Array.isArray(t.from) ? t.from.filter((x): x is string => typeof x === 'string' && names.has(x)) : []
      if (typeof t.to !== 'string' || !names.has(t.to) || !cites.length || typeof t.event !== 'string') continue
      ts.push({ from, to: t.to, event: t.event, condition: typeof t.condition === 'string' ? t.condition : '', cites, checked: await all(cites, [t.event, t.to]) })
    }
    if (ss.length) states = { model: String(sv.model ?? ''), column: String(sv.column ?? 'status'), cites: cited(sv.cites), states: ss, transitions: ts }
  }
  const files = [...new Set([...flows.flatMap((f) => f.steps.flatMap((s) => s.cites)), ...(states?.states.flatMap((s) => s.cites) ?? []), ...(states?.transitions.flatMap((t) => t.cites) ?? [])].map((c) => parseCite(c)!.file))].sort()
  return { flows, states, files }
}

// Files as size + time: what a stored feature map was made from. A file gone: "-".
export async function filesStamp(io: CheckoutReader, files: string[]): Promise<string> {
  const rows = await Promise.all([...new Set(files)].sort().map(async (f) => {
    const s = await io.stat(f)
    return s ? `${f}\t${s.size}\t${s.mtimeMs}` : `${f}\t-`
  }))
  return inputHash(rows.join('\n'))
}

export const AREAS_PART = 'map:areas'
export const featurePart = (id: string): string => `map:feature:${id}`
// Pass 1, unless stored with the same input. stale: stored, but its input changed (shown; Remap runs it again).
export async function mapAreas(db: Store, project: string, repo: string, prompt: string, graph: boolean, io: CheckoutReader, run: Runner, o: { force: boolean }): Promise<{ map: AreasMap; fromStore: boolean }> {
  const hash = inputHash(prompt)
  const kept = storedPart<AreasMap>(db, project, AREAS_PART)
  if (kept && kept.hash === hash && !o.force) return { map: kept.body, fromStore: true }
  const { value: raw } = await ask(db, project, AREAS_PART, headlessArgs(prompt, { disallow: NO_TOOLS, model: CLAUDE_MODEL, output: 'json' }), run)
  const map = { areas: await checkAreas(raw, lineCache(io)), graph }
  if (!map.areas.length) throw new Error(`Claude found no areas with cites in ${repo}`)
  savePart(db, project, AREAS_PART, hash, map)
  return { map, fromStore: false }
}
// Pass 2 for one feature: stored while its pass-1 entry and the files it read are unchanged.
export async function mapFeature(db: Store, project: string, repo: string, areas: AreasMap, id: string, neighbours: string[], io: CheckoutReader, run: Runner): Promise<FeatureMap> {
  const area = areas.areas.find((a) => a.features.some((f) => f.id === id))
  const f = area?.features.find((x) => x.id === id)
  if (!area || !f) throw new Error(`no feature ${id} in Claude's map`)
  const prompt = featurePrompt(repo, area, f, neighbours)
  const kept = storedPart<FeatureMap>(db, project, featurePart(id))
  if (kept && kept.hash === inputHash(prompt) && kept.body.stamp === (await filesStamp(io, kept.body.files))) return kept.body
  const { value: raw } = await ask(db, project, featurePart(id), headlessArgs(prompt, { ...READ_ONLY, model: CLAUDE_MODEL, output: 'json' }), run)
  const checked = await checkFeature(raw, lineCache(io))
  const files = [...new Set([...checked.files, ...f.cites.map((c) => parseCite(c)!.file)])].sort()
  const body: FeatureMap = { ...checked, files, stamp: await filesStamp(io, files) }
  savePart(db, project, featurePart(id), inputHash(prompt), body)
  return body
}
// Whether a stored feature map's files changed since.
export async function featureStale(io: CheckoutReader, f: FeatureMap): Promise<boolean> {
  return f.stamp !== (await filesStamp(io, f.files))
}

// A ProductModel from Claude's map: App → areas → features; mapped features carry flows and states.
export function claudeModel(areas: AreasMap, features: Record<string, { map: FeatureMap; stale: boolean }>, staleAreas: boolean): ProductModel {
  const at = (c: string): At => parseCite(c)!
  const nodes: Record<string, ProductNode> = {}
  const machines: Record<string, StateMachine> = {}
  const node = (id: string, name: string, cite: string | null, parent: string | null, o: Partial<ProductNode>): void => {
    const a = cite ? at(cite) : { file: '', line: 1 }
    nodes[id] = { id, name, nameFrom: 'component', nameAt: a, component: null, file: a.file, line: a.line, basis: 'verified', parent, children: [], ref: null, entry: null, flows: [], uses: [], navigates: [], purpose: null, hint: null, ...o }
    if (parent) nodes[parent].children.push(id)
  }
  node('app', 'App', null, null, {})
  for (const a of areas.areas) {
    node(`a:${a.id}`, a.name, a.cites[0], 'app', { hint: a.purpose, basis: a.checked ? 'verified' : 'inferred', claude: { checked: a.checked, mapped: null, stale: staleAreas } })
    for (const f of a.features) {
      const mapped = features[f.id]
      const flows: ProductFlow[] = (mapped?.map.flows ?? []).map((fl) => ({
        id: `${f.id}/${fl.id}`, action: fl.name, via: null, fns: [], calls: 0,
        steps: fl.steps.map((s): FlowStep => ({ kind: s.kind, label: s.label, at: at(s.cites[0]), basis: s.checked ? 'verified' : 'inferred', note: s.checked ? null : `unchecked cite: ${s.cites.join(', ')}` })),
        files: [...new Set(fl.steps.map((s) => at(s.cites[0]).file))]
      }))
      const st = mapped?.map.states
      if (st) {
        machines[f.id] = {
          id: f.id, model: st.model || f.name, name: null, column: st.column, file: at(st.cites[0] ?? st.states[0].cites[0]).file, line: at(st.cites[0] ?? st.states[0].cites[0]).line,
          states: st.states.map((s) => ({ name: s.name, initial: s.initial, at: at(s.cites[0]) })),
          events: [...new Set(st.transitions.map((t) => t.event))].map((ev) => {
            const ts = st.transitions.filter((t) => t.event === ev)
            return { name: ev, at: at(ts[0].cites[0]), effects: [], transitions: ts.map((t) => ({ from: t.from, to: t.to, guard: t.condition || null, at: at(t.cites[0]) })) }
          }),
          triggers: [], writes: []
        }
      }
      const checked = f.checked && (!mapped || [...mapped.map.flows.flatMap((x) => x.steps), ...(st?.states ?? []), ...(st?.transitions ?? [])].every((x) => x.checked))
      node(`f:${f.id}`, f.name, f.cites[0], `a:${a.id}`, {
        hint: f.purpose, flows, basis: checked ? 'verified' : 'inferred', entry: f.entry ? { text: f.entry, at: at(f.cites[0]) } : null,
        ...(st ? { machine: f.id } : {}), claude: { checked, mapped: !!mapped, stale: !!mapped?.stale || staleAreas }
      })
    }
  }
  return { reader: 'claude', root: 'app', nodes, skipped: [], notes: areas.graph ? [] : ['mapped without a code graph (graphify not installed or no graph yet): from the file list only'], machines }
}
// A Claude-mapped feature node's id in the map (f:<id>) → its id in Claude's map.
export const mappedFeatureId = (node: string): string | null => (node.startsWith('f:') ? node.slice(2) : null)
