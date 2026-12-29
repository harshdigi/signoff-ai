// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import type { VisualKind } from './visual-kinds'

// What Claude may write in a visual block (SIGNOFF-61), checked before anything is drawn.
// - The body is JSON (mermaid: Mermaid text). Short keys, small arrays: it must still read as text in a terminal.
// - Strict: a key the block does not know is refused by name, so a typo is never dropped quietly.
// - Every problem names the field it is about (nodes[2].kind), so Claude can fix it from the message alone.
// - Sizes are capped: a block is an explanation, not a data dump.
// - Every part of a block (a box, an arrow, a row, a file…) may carry the same few facts (PartInfo): the app shows
//   them when the part is clicked. Nothing in them costs a model call.
// Pure: the window's drawing chunk and the tests use it. resources/visuals-reference.md tells Claude these shapes.
export type Problem = { path: string; message: string }
export const MAX_SOURCE = 20_000 // characters of one block
export const MAX_PROBLEMS = 6 // problems listed for one block

// Where a part stands. Each has its own colour, icon and word in the app (visuals/status.tsx).
export const STATUSES = ['live', 'branch', 'new', 'changed', 'removed', 'missing', 'planned', 'problem'] as const
export type Status = (typeof STATUSES)[number]
// detail: a few lines of Markdown. refs: file:line cites. changes: what is different after the change.
export type PartInfo = { detail?: string; refs?: string[]; status?: Status; tags?: string[]; changes?: string }
const INFO_KEYS = ['detail', 'refs', 'status', 'tags', 'changes'] as const

export const FLOW_KINDS = ['service', 'job', 'table', 'screen', 'external', 'decision'] as const
export type FlowKind = (typeof FLOW_KINDS)[number]
export type FlowNode = PartInfo & { id: string; label: string; kind?: FlowKind; ref?: string; note?: string; notes?: string[]; group?: string }
export type FlowEdge = PartInfo & { from: string; to: string; label?: string }
export type FlowSpec = {
  title?: string; sub?: string; dir?: 'right' | 'down'; groups?: { id: string; label: string }[]; compare?: { before: string; after: string }
  nodes: FlowNode[]; edges: FlowEdge[]; steps?: { at: string; say: string }[]
}

export type Span = [number, number]
export type WalkthroughSpec = { title?: string; sub?: string; file?: string; lines?: Span; expect?: string; code?: string; lang?: string; steps: (PartInfo & { lines: Span; say: string })[] }

export const MARKS = ['yes', 'no', 'partial', 'n/a'] as const
export type Mark = (typeof MARKS)[number]
export type CompareCell = PartInfo & { mark: Mark; text?: string }
export type CompareSpec = { title?: string; sub?: string; options: (PartInfo & { id: string; name: string; recommended?: boolean })[]; rows: (PartInfo & { criterion: string; values: Record<string, CompareCell> })[]; note?: string }

export const CHART_TYPES = ['bar', 'line', 'area', 'pie', 'stacked'] as const
export type ChartType = (typeof CHART_TYPES)[number]
export type ChartSpec = { type: ChartType; title?: string; sub?: string; x: string[]; series: (PartInfo & { name: string; values: number[] })[]; unit?: string; before?: string; after?: string; notes?: (PartInfo & { at: string })[] }

export type Stat = PartInfo & { label: string; value: number | string; unit?: string; was?: number; better?: 'lower' | 'higher' }
export type StatsSpec = Stat[]

export const TIMELINE_KINDS = ['done', 'now', 'next', 'problem'] as const
export type TimelineSpec = (PartInfo & { at: string; title: string; kind?: (typeof TIMELINE_KINDS)[number] })[]

export const STEP_STATES = ['done', 'doing', 'todo', 'blocked'] as const
export type StepsSpec = (PartInfo & { title: string; state: (typeof STEP_STATES)[number] })[]

export type ChangedFile = PartInfo & { path: string; added: number; removed: number; area?: string }
export type ChangemapSpec = { title?: string; sub?: string; from?: 'review'; files?: ChangedFile[] }

export const CALLOUT_KINDS = ['finding', 'warning', 'decision', 'note'] as const
export type CalloutSpec = Omit<PartInfo, 'detail'> & { kind: (typeof CALLOUT_KINDS)[number]; title: string; text: string }

export type MermaidSpec = { text: string }
// A free-form page the session wrote, shown in a sealed frame (visuals/LiveVisualFrame.tsx).
export type LiveSpec = { file: string; title?: string; sub?: string; height?: number }

export type Specs = {
  flow: FlowSpec; walkthrough: WalkthroughSpec; compare: CompareSpec; chart: ChartSpec; stats: StatsSpec; timeline: TimelineSpec
  steps: StepsSpec; changemap: ChangemapSpec; callout: CalloutSpec; mermaid: MermaidSpec; live: LiveSpec
}
export type Parsed<K extends VisualKind = VisualKind> = { ok: true; spec: Specs[K] } | { ok: false; problems: Problem[] }

// The caps. One place, so the guidance (resources/visuals-reference.md) and the tests quote the same numbers.
export const LIMITS = {
  title: 80, label: 60, note: 160, say: 280, text: 400, cell: 120, detail: 600, changes: 300, refs: 6, tags: 5,
  flowNodes: 30, flowEdges: 60, playSteps: 20, nodeNotes: 5, groups: 6,
  codeLines: 120, walkSteps: 20,
  options: 5, rows: 12,
  chartPoints: 40, chartSeries: 6, pieSlices: 6,
  stats: 8, timeline: 30, steps: 30, files: 60,
  liveHeight: [120, 720]
} as const

// ---- the reader: collects problems, hands back a usable value either way ------------------------------------------
type Obj = Record<string, unknown>
class Reader {
  problems: Problem[] = []
  bad(path: string, message: string): void {
    if (this.problems.length < MAX_PROBLEMS) this.problems.push({ path, message })
  }
  // An object with only these keys. null: not an object (reported).
  obj(v: unknown, path: string, keys: readonly string[]): Obj | null {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) {
      this.bad(path, `must be an object with ${keys.join(', ')}`)
      return null
    }
    for (const k of Object.keys(v)) if (!keys.includes(k)) this.bad(at(path, k), `unknown key; allowed: ${keys.join(', ')}`)
    return v as Obj
  }
  list(v: unknown, path: string, min: number, max: number): unknown[] {
    if (!Array.isArray(v)) {
      this.bad(path, 'must be a list')
      return []
    }
    if (v.length < min) this.bad(path, `needs at least ${min}`)
    if (v.length > max) this.bad(path, `has ${v.length}; at most ${max}`)
    return v.slice(0, max)
  }
  text(v: unknown, path: string, max: number): string {
    if (typeof v !== 'string' || !v.trim()) {
      this.bad(path, 'must be text')
      return ''
    }
    if (v.length > max) this.bad(path, `is ${v.length} characters; at most ${max}`)
    return v
  }
  maybeText(o: Obj, key: string, path: string, max: number): string | undefined {
    return o[key] === undefined ? undefined : this.text(o[key], at(path, key), max)
  }
  num(v: unknown, path: string, min = -Infinity): number {
    if (typeof v !== 'number' || !Number.isFinite(v)) {
      this.bad(path, 'must be a number')
      return 0
    }
    if (v < min) this.bad(path, `must be ${min} or more`)
    return v
  }
  oneOf<T extends string>(v: unknown, path: string, options: readonly T[]): T {
    if (typeof v !== 'string' || !options.includes(v as T)) {
      this.bad(path, `must be one of ${options.join(', ')}${typeof v === 'string' ? ` (got "${v.slice(0, 30)}")` : ''}`)
      return options[0]
    }
    return v as T
  }
  maybeOneOf<T extends string>(o: Obj, key: string, path: string, options: readonly T[]): T | undefined {
    return o[key] === undefined ? undefined : this.oneOf(o[key], at(path, key), options)
  }
  // [from, to]: whole numbers from 1, from not after to.
  span(v: unknown, path: string): Span {
    if (!Array.isArray(v) || v.length !== 2 || !v.every((n) => Number.isInteger(n) && n >= 1) || v[0] > v[1]) {
      this.bad(path, 'must be [first line, last line], counted from 1')
      return [1, 1]
    }
    return [v[0] as number, v[1] as number]
  }
  // The facts any part may carry.
  info(o: Obj, path: string): PartInfo {
    const words = (key: 'refs' | 'tags', max: number, each: (v: unknown, p: string) => string): string[] | undefined =>
      o[key] === undefined ? undefined : this.list(o[key], at(path, key), 1, max).map((v, i) => each(v, at(at(path, key), i)))
    return clean({
      detail: this.maybeText(o, 'detail', path, LIMITS.detail),
      refs: words('refs', LIMITS.refs, (v, p) => {
        const ref = this.text(v, p, 300)
        if (ref && !parseRef(ref)) this.bad(p, 'must be "path:line"')
        return ref
      }),
      status: this.maybeOneOf(o, 'status', path, STATUSES),
      tags: words('tags', LIMITS.tags, (v, p) => this.text(v, p, 24)),
      changes: this.maybeText(o, 'changes', path, LIMITS.changes)
    })
  }
}
const at = (path: string, key: string | number): string => (typeof key === 'number' ? `${path}[${key}]` : path ? `${path}.${key}` : key)
// Without the keys left undefined, so a spec compares equal to what was written.
const clean = <T extends object>(o: T): T => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T
const head = (r: Reader, o: Obj): { title?: string; sub?: string } => ({ title: r.maybeText(o, 'title', '', LIMITS.title), sub: r.maybeText(o, 'sub', '', LIMITS.note) })

// ---- one check per block -------------------------------------------------------------------------------------------
function flow(r: Reader, v: unknown): FlowSpec {
  const o = r.obj(v, '', ['title', 'sub', 'dir', 'groups', 'compare', 'nodes', 'edges', 'steps']) ?? {}
  const groupIds: string[] = []
  const groups = o.groups === undefined ? undefined : r.list(o.groups, 'groups', 1, LIMITS.groups).map((g, i) => {
    const group = r.obj(g, at('groups', i), ['id', 'label']) ?? {}
    const id = r.text(group.id, at(at('groups', i), 'id'), 40)
    groupIds.push(id)
    return { id, label: r.text(group.label, at(at('groups', i), 'label'), LIMITS.label) }
  })
  const ids = new Set<string>()
  const nodes = r.list(o.nodes, 'nodes', 1, LIMITS.flowNodes).map((n, i): FlowNode => {
    const p = at('nodes', i)
    const node = r.obj(n, p, ['id', 'label', 'kind', 'ref', 'note', 'notes', 'group', ...INFO_KEYS]) ?? {}
    const id = r.text(node.id, at(p, 'id'), 40)
    if (ids.has(id)) r.bad(at(p, 'id'), `"${id}" is used twice`)
    ids.add(id)
    if (node.ref !== undefined && !parseRef(String(node.ref))?.line) r.bad(at(p, 'ref'), 'must be "path:line"')
    if (node.group !== undefined && !groupIds.includes(String(node.group))) r.bad(at(p, 'group'), `no group has the id "${String(node.group).slice(0, 40)}"`)
    return clean({
      id, label: r.text(node.label, at(p, 'label'), LIMITS.label), kind: r.maybeOneOf(node, 'kind', p, FLOW_KINDS),
      ref: r.maybeText(node, 'ref', p, 300), note: r.maybeText(node, 'note', p, LIMITS.note),
      notes: node.notes === undefined ? undefined : r.list(node.notes, at(p, 'notes'), 1, LIMITS.nodeNotes).map((t, j) => r.text(t, at(at(p, 'notes'), j), 80)),
      group: r.maybeText(node, 'group', p, 40), ...r.info(node, p)
    })
  })
  const known = (id: unknown, path: string): string => {
    const s = r.text(id, path, 40)
    if (s && !ids.has(s)) r.bad(path, `no node has the id "${s}"`)
    return s
  }
  const edges = o.edges === undefined ? [] : r.list(o.edges, 'edges', 0, LIMITS.flowEdges).map((e, i) => {
    const p = at('edges', i)
    const edge = r.obj(e, p, ['from', 'to', 'label', ...INFO_KEYS]) ?? {}
    return clean({ from: known(edge.from, at(p, 'from')), to: known(edge.to, at(p, 'to')), label: r.maybeText(edge, 'label', p, 40), ...r.info(edge, p) })
  })
  const steps = o.steps === undefined ? undefined : r.list(o.steps, 'steps', 1, LIMITS.playSteps).map((s, i) => {
    const p = at('steps', i)
    const step = r.obj(s, p, ['at', 'say']) ?? {}
    return { at: known(step.at, at(p, 'at')), say: r.text(step.say, at(p, 'say'), LIMITS.say) }
  })
  // compare: the names of the two states ("Today", "After ABC-12"). Parts say where they stand with their status.
  const pair = o.compare === undefined ? undefined : r.obj(o.compare, 'compare', ['before', 'after']) ?? {}
  const compare = pair && { before: r.text(pair.before, 'compare.before', 30), after: r.text(pair.after, 'compare.after', 30) }
  return clean({ ...head(r, o), dir: r.maybeOneOf(o, 'dir', '', ['right', 'down'] as const), groups, compare, nodes, edges, steps })
}

function walkthrough(r: Reader, v: unknown): WalkthroughSpec {
  const o = r.obj(v, '', ['title', 'sub', 'file', 'lines', 'expect', 'code', 'lang', 'steps']) ?? {}
  const fromFile = o.file !== undefined
  if (fromFile === (o.code !== undefined)) r.bad(fromFile ? 'code' : 'file', 'give either file with lines, or code with lang (one of the two)')
  let range: Span | undefined
  let count = 0
  if (fromFile) {
    range = r.span(o.lines, 'lines')
    count = range[1] - range[0] + 1
    if (count > LIMITS.codeLines) r.bad('lines', `covers ${count} lines; at most ${LIMITS.codeLines}`)
    if (o.lang !== undefined && o.code === undefined) r.bad('lang', 'goes with code; a file is coloured by its name')
  } else {
    for (const k of ['lines', 'expect']) if (o[k] !== undefined) r.bad(k, 'goes with file, not with code')
    count = typeof o.code === 'string' ? o.code.replace(/\n$/, '').split('\n').length : 0
    if (count > LIMITS.codeLines) r.bad('code', `is ${count} lines; at most ${LIMITS.codeLines}`)
  }
  // A step's lines: file line numbers when a file is given, lines of the snippet (from 1) otherwise.
  const [first, last] = range ?? [1, Math.max(1, count)]
  const steps = r.list(o.steps, 'steps', 1, LIMITS.walkSteps).map((s, i) => {
    const p = at('steps', i)
    const step = r.obj(s, p, ['lines', 'say', ...INFO_KEYS]) ?? {}
    const lines = r.span(step.lines, at(p, 'lines'))
    if (lines[0] < first || lines[1] > last) r.bad(at(p, 'lines'), `must be inside ${first} to ${last}${fromFile ? ' (the lines shown)' : ' (the snippet)'}`)
    return clean({ lines, say: r.text(step.say, at(p, 'say'), LIMITS.say), ...r.info(step, p) })
  })
  return clean({
    ...head(r, o), file: fromFile ? r.text(o.file, 'file', 300) : undefined, lines: range, expect: r.maybeText(o, 'expect', '', 120),
    code: o.code === undefined ? undefined : r.text(o.code, 'code', MAX_SOURCE).replace(/\n$/, ''), lang: r.maybeText(o, 'lang', '', 30), steps
  })
}

function compare(r: Reader, v: unknown): CompareSpec {
  const o = r.obj(v, '', ['title', 'sub', 'options', 'rows', 'note']) ?? {}
  const ids: string[] = []
  const options = r.list(o.options, 'options', 2, LIMITS.options).map((x, i) => {
    const p = at('options', i)
    const opt = r.obj(x, p, ['id', 'name', 'recommended', ...INFO_KEYS]) ?? {}
    const id = r.text(opt.id, at(p, 'id'), 30)
    if (ids.includes(id)) r.bad(at(p, 'id'), `"${id}" is used twice`)
    ids.push(id)
    if (opt.recommended !== undefined && typeof opt.recommended !== 'boolean') r.bad(at(p, 'recommended'), 'must be true or false')
    return clean({ id, name: r.text(opt.name, at(p, 'name'), LIMITS.label), recommended: opt.recommended === true ? true : undefined, ...r.info(opt, p) })
  })
  if (options.filter((x) => x.recommended).length > 1) r.bad('options', 'only one option can be recommended')
  const rows = r.list(o.rows, 'rows', 1, LIMITS.rows).map((x, i) => {
    const p = at('rows', i)
    const row = r.obj(x, p, ['criterion', 'values', ...INFO_KEYS]) ?? {}
    const given = r.obj(row.values, at(p, 'values'), ids) ?? {}
    const values: Record<string, CompareCell> = {}
    for (const id of ids) {
      const vp = at(at(p, 'values'), id)
      const cell = given[id]
      if (cell === undefined) r.bad(vp, `missing; every option needs a value (use "n/a")`)
      // "yes" is short for { "mark": "yes" }.
      else if (typeof cell === 'string') values[id] = { mark: r.oneOf(cell, vp, MARKS) }
      else {
        const c = r.obj(cell, vp, ['mark', 'text', ...INFO_KEYS]) ?? {}
        values[id] = clean({ mark: r.oneOf(c.mark, at(vp, 'mark'), MARKS), text: r.maybeText(c, 'text', vp, LIMITS.cell), ...r.info(c, vp) })
      }
    }
    return clean({ criterion: r.text(row.criterion, at(p, 'criterion'), LIMITS.label), values, ...r.info(row, p) })
  })
  return clean({ ...head(r, o), options, rows, note: r.maybeText(o, 'note', '', LIMITS.text) })
}

function chart(r: Reader, v: unknown): ChartSpec {
  const o = r.obj(v, '', ['type', 'title', 'sub', 'x', 'series', 'unit', 'before', 'after', 'notes']) ?? {}
  const type = r.oneOf(o.type, 'type', CHART_TYPES)
  const pie = type === 'pie'
  const x = r.list(o.x, 'x', 1, pie ? LIMITS.pieSlices : LIMITS.chartPoints).map((label, i) => {
    if (typeof label === 'number' && Number.isFinite(label)) return String(label)
    return r.text(label, at('x', i), 40)
  })
  const names: string[] = []
  const series = r.list(o.series, 'series', 1, pie ? 1 : LIMITS.chartSeries).map((s, i) => {
    const p = at('series', i)
    const one = r.obj(s, p, ['name', 'values', ...INFO_KEYS]) ?? {}
    const name = r.text(one.name, at(p, 'name'), 40)
    if (names.includes(name)) r.bad(at(p, 'name'), `"${name}" is used twice`)
    names.push(name)
    const values = r.list(one.values, at(p, 'values'), 0, LIMITS.chartPoints).map((n, j) => r.num(n, at(at(p, 'values'), j), pie || type === 'stacked' ? 0 : -Infinity))
    if (Array.isArray(one.values) && one.values.length !== x.length && Array.isArray(o.x)) r.bad(at(p, 'values'), `has ${one.values.length} numbers for ${o.x.length} x labels`)
    return clean({ name, values, ...r.info(one, p) })
  })
  if (pie && series[0] && !series[0].values.some((n) => n > 0)) r.bad('series[0].values', 'a pie needs at least one number above 0')
  // before / after: two series to read as a pair (the change is shown). Both, or neither.
  const pair = (key: 'before' | 'after'): string | undefined => {
    if (o[key] === undefined) return undefined
    const name = r.text(o[key], key, 40)
    if (name && !names.includes(name)) r.bad(key, `no series is named "${name}"`)
    if (type !== 'bar') r.bad(key, 'only a bar chart pairs before and after')
    return name
  }
  const [before, after] = [pair('before'), pair('after')]
  if ((before === undefined) !== (after === undefined)) r.bad(before === undefined ? 'before' : 'after', 'before and after go together')
  else if (before !== undefined && before === after) r.bad('after', 'must be a different series from before')
  else if (before !== undefined && series.length !== 2) r.bad('series', 'a before and after chart has exactly those two series')
  // notes: what to say about one x label ("W5": the week the flag went on).
  const notes = o.notes === undefined ? undefined : r.list(o.notes, 'notes', 1, LIMITS.chartPoints).map((n, i) => {
    const p = at('notes', i)
    const note = r.obj(n, p, ['at', ...INFO_KEYS]) ?? {}
    const label = typeof note.at === 'number' ? String(note.at) : r.text(note.at, at(p, 'at'), 40)
    if (label && !x.includes(label)) r.bad(at(p, 'at'), `no x label is "${label}"`)
    return clean({ at: label, ...r.info(note, p) })
  })
  return clean({ type, ...head(r, o), x, series, unit: r.maybeText(o, 'unit', '', 12), before, after, notes })
}

function stats(r: Reader, v: unknown): StatsSpec {
  return r.list(v, '', 1, LIMITS.stats).map((s, i) => {
    const p = at('', i)
    const o = r.obj(s, p, ['label', 'value', 'unit', 'was', 'better', ...INFO_KEYS]) ?? {}
    let value: number | string = 0
    if (typeof o.value === 'number') value = r.num(o.value, at(p, 'value'))
    else if (typeof o.value === 'string') value = r.text(o.value, at(p, 'value'), 24)
    else r.bad(at(p, 'value'), 'must be a number or short text')
    if (o.was !== undefined && typeof value !== 'number') r.bad(at(p, 'was'), 'needs value to be a number')
    return clean({
      label: r.text(o.label, at(p, 'label'), LIMITS.label), value, unit: r.maybeText(o, 'unit', p, 12), was: o.was === undefined ? undefined : r.num(o.was, at(p, 'was')),
      better: r.maybeOneOf(o, 'better', p, ['lower', 'higher'] as const), ...r.info(o, p)
    })
  })
}

function timeline(r: Reader, v: unknown): TimelineSpec {
  return r.list(v, '', 1, LIMITS.timeline).map((e, i) => {
    const p = at('', i)
    const o = r.obj(e, p, ['at', 'title', 'kind', ...INFO_KEYS]) ?? {}
    return clean({ at: r.text(o.at, at(p, 'at'), 40), title: r.text(o.title, at(p, 'title'), LIMITS.title), kind: r.maybeOneOf(o, 'kind', p, TIMELINE_KINDS), ...r.info(o, p) })
  })
}

function steps(r: Reader, v: unknown): StepsSpec {
  return r.list(v, '', 1, LIMITS.steps).map((e, i) => {
    const p = at('', i)
    const o = r.obj(e, p, ['title', 'state', ...INFO_KEYS]) ?? {}
    return clean({ title: r.text(o.title, at(p, 'title'), LIMITS.title), state: r.oneOf(o.state, at(p, 'state'), STEP_STATES), ...r.info(o, p) })
  })
}

function changemap(r: Reader, v: unknown): ChangemapSpec {
  const o = r.obj(v, '', ['title', 'sub', 'from', 'files']) ?? {}
  if ((o.from === undefined) === (o.files === undefined)) r.bad(o.from === undefined ? 'files' : 'from', 'give either files, or "from": "review" (one of the two)')
  const files = o.files === undefined ? undefined : r.list(o.files, 'files', 1, LIMITS.files).map((f, i) => {
    const p = at('files', i)
    const file = r.obj(f, p, ['path', 'added', 'removed', 'area', ...INFO_KEYS]) ?? {}
    const count = (key: 'added' | 'removed'): number => {
      const n = r.num(file[key], at(p, key), 0)
      if (!Number.isInteger(n)) r.bad(at(p, key), 'must be a whole number')
      return n
    }
    return clean({ path: r.text(file.path, at(p, 'path'), 300), added: count('added'), removed: count('removed'), area: r.maybeText(file, 'area', p, 40), ...r.info(file, p) })
  })
  return clean({ ...head(r, o), from: r.maybeOneOf(o, 'from', '', ['review'] as const), files })
}

function callout(r: Reader, v: unknown): CalloutSpec {
  const o = r.obj(v, '', ['kind', 'title', 'text', 'refs', 'status', 'tags', 'changes']) ?? {}
  return clean({ kind: r.oneOf(o.kind, 'kind', CALLOUT_KINDS), title: r.text(o.title, 'title', LIMITS.title), text: r.text(o.text, 'text', LIMITS.text * 2), ...r.info(o, '') })
}

function live(r: Reader, v: unknown): LiveSpec {
  const o = r.obj(v, '', ['file', 'title', 'sub', 'height']) ?? {}
  const file = r.text(o.file, 'file', 300)
  if (file && !/\.html?$/i.test(file)) r.bad('file', 'must be an .html file the session wrote')
  const height = o.height === undefined ? undefined : r.num(o.height, 'height', LIMITS.liveHeight[0])
  if (height !== undefined && height > LIMITS.liveHeight[1]) r.bad('height', `must be ${LIMITS.liveHeight[1]} or less`)
  return clean({ file, ...head(r, o), height })
}

const CHECKS: { [K in Exclude<VisualKind, 'mermaid'>]: (r: Reader, v: unknown) => Specs[K] } = { flow, walkthrough, compare, chart, stats, timeline, steps, changemap, callout, live }

// A block's body, checked. Not ok: what is wrong, each with the field it is about ('' is the block as a whole).
export function parseBlock<K extends VisualKind>(kind: K, source: string): Parsed<K> {
  const fail = (message: string, path = ''): Parsed<K> => ({ ok: false, problems: [{ path, message }] })
  if (!source.trim()) return fail('the block is empty')
  if (source.length > MAX_SOURCE) return fail(`the block is ${source.length} characters; at most ${MAX_SOURCE}`)
  if (kind === 'mermaid') return { ok: true, spec: { text: source } as Specs[K] }
  let value: unknown
  try {
    value = JSON.parse(source)
  } catch (e) {
    return fail(`not valid JSON: ${e instanceof Error ? e.message : String(e)}`)
  }
  const r = new Reader()
  const spec = CHECKS[kind as Exclude<VisualKind, 'mermaid'>](r, value) as Specs[K]
  return r.problems.length ? { ok: false, problems: r.problems } : { ok: true, spec }
}

// "nodes[2].kind: must be one of …"; a problem with the whole block has no field in front.
export const problemText = (p: Problem): string => (p.path ? `${p.path}: ${p.message}` : p.message)

// ---- the parts of a block --------------------------------------------------------------------------------------------
// One clickable part: what kind of thing it is, what it is called, the facts it carries and every file:line it cites.
// - id: stable inside the block (a comment is pinned to it): n:<node id>, e:<edge number>, o:<option id>, f:<path>…
// - names: the words a cited line must have near it (a box's label); null: the cite stands for the file only.
export type Part = { id: string; what: string; label: string; info: PartInfo; cites: string[]; names: string | null }
const part = (id: string, what: string, label: string, o: PartInfo, more: { cites?: (string | undefined)[]; names?: string | null } = {}): Part =>
  ({ id, what, label, info: clean({ detail: o.detail, refs: o.refs, status: o.status, tags: o.tags, changes: o.changes }), cites: [...(more.cites ?? []).filter((c): c is string => !!c), ...(o.refs ?? [])], names: more.names ?? null })

export function partsOf<K extends VisualKind>(kind: K, spec: Specs[K]): Part[] {
  switch (kind) {
    case 'flow': {
      const s = spec as FlowSpec
      const label = (id: string): string => s.nodes.find((n) => n.id === id)?.label ?? id
      return [...s.nodes.map((n) => part(`n:${n.id}`, 'Box', n.label, { ...n, detail: n.detail ?? n.note }, { cites: [n.ref], names: n.label })),
        ...s.edges.map((e, i) => part(`e:${i}`, 'Arrow', e.label ? `${e.label}: ${label(e.from)} → ${label(e.to)}` : `${label(e.from)} → ${label(e.to)}`, e))]
    }
    case 'walkthrough': {
      const s = spec as WalkthroughSpec
      return s.steps.map((st, i) => part(`w:${i}`, 'Step', `Lines ${st.lines[0]}${st.lines[1] > st.lines[0] ? `–${st.lines[1]}` : ''}`, { ...st, detail: st.detail ?? st.say }, { cites: [s.file && `${s.file}:${st.lines[0]}`] }))
    }
    case 'compare': {
      const s = spec as CompareSpec
      return [...s.options.map((o) => part(`o:${o.id}`, 'Option', o.name, o)), ...s.rows.flatMap((row, i) => [part(`r:${i}`, 'Criterion', row.criterion, row),
        ...s.options.map((o) => part(`c:${i}:${o.id}`, 'Answer', `${row.criterion} · ${o.name}`, { ...row.values[o.id], detail: row.values[o.id].detail ?? row.values[o.id].text }))])]
    }
    case 'chart': {
      const s = spec as ChartSpec
      const amount = (n: number): string => `${n.toLocaleString('en-US', { maximumFractionDigits: 2 })}${s.unit ? ` ${s.unit}` : ''}`
      // A point's details start with its exact numbers; a note on that x label follows.
      return [...(s.type === 'pie' ? [] : s.series.map((x) => part(`s:${x.name}`, 'Series', x.name, x))), ...s.x.map((x, i) => {
        const note: PartInfo = s.notes?.find((n) => n.at === x) ?? {}
        return part(`x:${i}`, s.type === 'pie' ? 'Part' : 'Point', x, { ...note, detail: [s.series.map((se) => `- ${se.name}: **${amount(se.values[i])}**`).join('\n'), note.detail].filter(Boolean).join('\n\n') })
      })]
    }
    case 'stats': return (spec as StatsSpec).map((x, i) => part(`k:${i}`, 'Number', x.label, x))
    case 'timeline': return (spec as TimelineSpec).map((x, i) => part(`t:${i}`, 'Event', x.title, x))
    case 'steps': return (spec as StepsSpec).map((x, i) => part(`i:${i}`, 'Item', x.title, x))
    case 'changemap': return ((spec as ChangemapSpec).files ?? []).map((f) => part(`f:${f.path}`, 'File', f.path, { ...f, detail: f.detail ?? `${f.added} added, ${f.removed} removed` }, { cites: [f.path] }))
    // A callout already shows its text: it is worth a click only for its cites, its status or what changes.
    case 'callout': { const s = spec as CalloutSpec; return [part('self', 'Callout', s.title, s)] }
    default: return []
  }
}
// Whether clicking a part shows more than its name.
export const hasDetails = (p: Part): boolean => !!(p.info.detail || p.info.changes || p.cites.length || p.info.tags?.length)

// ---- file:line ------------------------------------------------------------------------------------------------------
// "app/models/x.rb:12" or "…:12-20". No line: the file as a whole (line null).
export type FileRef = { path: string; line: number | null; to: number | null }
export function parseRef(ref: string): FileRef | null {
  const m = /^(.+?)(?::(\d+)(?:-(\d+))?)?$/.exec(ref.trim())
  if (!m || !m[1].trim() || /[\n\r\0]/.test(m[1])) return null
  const line = m[2] ? Number(m[2]) : null
  if (line !== null && line < 1) return null
  return { path: m[1].trim(), line, to: m[3] ? Number(m[3]) : null }
}

// What the app found for one ref (main/visual-refs.ts). Only verified and unchecked name a file the app will open.
export type RefCheck =
  | { state: 'verified' | 'unchecked'; root: string; path: string; line: number; why: string }
  | { state: 'missing' | 'outside'; why: string }

// ---- added and removed lines of a review's files (changemap "from": "review") ---------------------------------------
export function diffCounts(diff: string): { added: number; removed: number } {
  let added = 0
  let removed = 0
  for (const l of diff.split('\n')) {
    if (l.startsWith('+++') || l.startsWith('---')) continue
    if (l.startsWith('+')) added++
    else if (l.startsWith('-')) removed++
  }
  return { added, removed }
}
