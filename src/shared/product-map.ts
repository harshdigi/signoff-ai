// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2

// Product map (SIGNOFF-51, Map β's primary view): the app as its users see it, read from the code.
// - A reader turns a repo's sources into a ProductModel: Electron + React here, Rails in rails-product.ts; any other
//   repo is mapped by Claude (src/main/map-claude.ts) into the same shape.
// - Containment: which component renders which (imports + JSX use), rooted at App.
// - Names: a tab list's label when the place a child shows in is one of its tabs; else the component name in words.
//   Two parts of one place never share a name: the file or component is added ("Teams (Sidebar)").
// - Flows: window.api calls → preload → channel → ipcMain handler → tables and outside commands it reaches.
// - Navigation: calls that switch a tab or view to a key another place shows under (always inferred).
// - Pure: main reads the files and calls this. verified: found at file:line; inferred: a guess, said as such.
// - A light scanner, not a TypeScript parser: it expects formatted code (top-level code at column 0).
import { railsReader, type StateMachine } from './rails-product'
export type { StateMachine } from './rails-product'

export type At = { file: string; line: number }
export type Basis = 'verified' | 'inferred'
export type NameFrom = 'tab' | 'component' | 'slot'
export type StepKind = 'call' | 'channel' | 'handler' | 'data' | 'tool'
export type FlowStep = { kind: StepKind; label: string; at: At | null; basis: Basis; note: string | null }
// action: the window.api path ("map.open"); via: the hook it is called through, when not called in the component.
// A function the handler reaches: from: the function that calls it (null: the handler); reaches: tables / tools in it.
export type FnCall = { name: string; at: At; depth: number; from: string | null; reaches: string[] }
// calls: how many functions were traced (fns may be left out of what the window gets; calls says whether there are any).
export type ProductFlow = { id: string; action: string; via: string | null; steps: FlowStep[]; files: string[]; fns: FnCall[]; calls: number }
// A switch to another place: to is that place's node id; how is the call as written.
export type NavLink = { to: string; at: At; how: string }
// ref: this node is a component already shown elsewhere in the tree (its parts and flows are on that node).
// entry: the JSX condition it shows under, as written (always inferred: read, not run).
export type ProductNode = {
  id: string; name: string; nameFrom: NameFrom; nameAt: At
  component: string | null; file: string; line: number; basis: Basis
  parent: string | null; children: string[]; ref: string | null
  entry: { text: string; at: At } | null
  flows: ProductFlow[]; uses: string[]; navigates: NavLink[]
  purpose: { text: string; entity: number } | null
  // hint: the rest of its tab's title ("Teams: team setups and routines" → "team setups and routines")
  hint: string | null
  // machine: the state machine this feature draws (model.machines). claude: mapped by Claude; checked: every cite
  // held; mapped: a feature whose flows were mapped (false: not yet, mapped on open). Absent on code-read nodes.
  machine?: string
  claude?: { checked: boolean; mapped: boolean | null; stale: boolean }
}
// notes: what the reader changed to keep the map readable (renamed duplicates).
// machines: state machines read from the code (Rails AASM) or mapped by Claude, by id.
export type ProductModel = { reader: string; root: string; nodes: Record<string, ProductNode>; skipped: string[]; notes: string[]; machines?: Record<string, StateMachine> }
export type ProductReader = {
  name: string
  detect: (files: string[]) => boolean
  wanted: (file: string) => boolean // the files read() needs
  read: (sources: Map<string, string>) => ProductModel
}

// ---- small helpers ----------------------------------------------------------------------------------------------
const lineAt = (src: string, pos: number): number => {
  let n = 1
  for (let i = 0; i < pos && i < src.length; i++) if (src.charCodeAt(i) === 10) n++
  return n
}
const dirOf = (file: string): string => file.split('/').slice(0, -1).join('/')
function joinPath(dir: string, rel: string): string {
  const out = dir ? dir.split('/') : []
  for (const p of rel.split('/')) {
    if (p === '..') out.pop()
    else if (p !== '.' && p) out.push(p)
  }
  return out.join('/')
}
// A relative import to a file among the sources: as written, then .tsx, .ts, /index.tsx, /index.ts. null: not one of them.
export function resolveImport(from: string, spec: string, files: Set<string>): string | null {
  if (!spec.startsWith('.')) return null
  const base = joinPath(dirOf(from), spec)
  return [base, `${base}.tsx`, `${base}.ts`, `${base}/index.tsx`, `${base}/index.ts`].find((f) => files.has(f)) ?? null
}

// "ProjectMap" → "Project map"; a trailing View or Page is dropped ("SessionPage" → "Session", "TestsView" → "Tests").
export function humanise(name: string): string {
  const words = name.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2').split(' ')
  if (words.length > 1 && /^(View|Page)$/.test(words[words.length - 1])) words.pop()
  return words.map((w, i) => (i === 0 ? w : /^[A-Z]{2,}$/.test(w) ? w : w.toLowerCase())).join(' ')
}

// Imports: local name → the file and the name it has there ('default' for a default import).
export type Imported = { file: string; name: string }
export function importsOf(file: string, src: string, files: Set<string>): Map<string, Imported> {
  const out = new Map<string, Imported>()
  const re = /^import\s+(?:type\s+)?([\s\S]*?)\s+from\s+'([^']+)'/gm
  for (let m = re.exec(src); m; m = re.exec(src)) {
    const target = resolveImport(file, m[2], files)
    if (!target) continue
    const clause = m[1]
    const def = /^([A-Za-z_$][\w$]*)/.exec(clause)
    if (def) out.set(def[1], { file: target, name: 'default' })
    const named = /\{([\s\S]*)\}/.exec(clause)
    for (const part of named ? named[1].split(',') : []) {
      const p = part.replace(/^\s*type\s+/, '').trim()
      if (!p) continue
      const [orig, local] = p.split(/\s+as\s+/)
      out.set((local ?? orig).trim(), { file: target, name: orig.trim() })
    }
  }
  return out
}

// Top-level declarations: a line at column 0 declaring a function or const; it runs until the next line at column 0
// that is not blank or a closing bracket.
export type Decl = { name: string; start: number; end: number; line: number; exported: boolean }
export function declsOf(src: string): { decls: Decl[]; defaultName: string | null } {
  const lines = src.split('\n')
  const offsets: number[] = []
  let o = 0
  for (const l of lines) { offsets.push(o); o += l.length + 1 }
  const decls: Decl[] = []
  let defaultName: string | null = null
  const head = /^(export\s+)?(default\s+)?(?:async\s+)?(?:function\*?\s+([A-Za-z_$][\w$]*)|(?:const|let)\s+([A-Za-z_$][\w$]*)\s*(?::[^=]+)?=)/
  for (let i = 0; i < lines.length; i++) {
    const m = head.exec(lines[i])
    const bare = /^export\s+default\s+([A-Za-z_$][\w$]*)\s*;?\s*$/.exec(lines[i])
    if (bare) { defaultName = bare[1]; continue }
    if (!m) continue
    const name = m[3] ?? m[4]
    if (m[2]) defaultName = name
    let j = i + 1
    while (j < lines.length && (lines[j] === '' || /^[\s})\]]/.test(lines[j]))) j++
    decls.push({ name, start: offsets[i], end: j < lines.length ? offsets[j] : src.length, line: i + 1, exported: !!m[1] })
    i = j - 1
  }
  return { decls, defaultName }
}
// A component's name: PascalCase with a lower-case letter (MapCanvas, Ends; not MODELS).
const isComponentName = (n: string): boolean => /^[A-Z]/.test(n) && /[a-z]/.test(n)

// ---- JSX scan ---------------------------------------------------------------------------------------------------
// ruledOut: in an else branch ("a ? … : <X />"), the keys the branches before it test ("view === 'x'").
export type Cond = { text: string; line: number; ruledOut: string[] }
// A component used in JSX. owners: the component elements around it, outermost first, each with the attribute it
// is passed in ('children' for its children) and how many conditions were already around it; conds: every condition
// around it in its function.
export type Owner = { name: string; pos: number; attr: string; condsAt: number }
export type JsxUse = { name: string; pos: number; line: number; owners: Owner[]; conds: Cond[] }
// A prop rendered as is ({chat}), with the conditions around it.
export type JsxSlot = { name: string; pos: number; line: number; conds: Cond[] }
// An attribute's {…} value on a component element: what is passed to that component.
export type JsxAttr = { name: string; attr: string; start: number; end: number }
type Ctx = { owners: Owner[]; conds: Cond[] }

const IDENT = /[A-Za-z0-9_$]/
const REGEX_BEFORE = new Set(['(', ',', '=', ':', '[', '!', '&', '|', '?', '{', '}', ';', '+', '-', '*', '%', '<', '>', '~', '^', ''])
const JSX_WORDS = new Set(['return', 'yield', 'await', 'default', 'case'])

export function scanJsx(src: string): { uses: JsxUse[]; slots: JsxSlot[]; attrs: JsxAttr[] } {
  const uses: JsxUse[] = []
  const slots: JsxSlot[] = []
  const attrs: JsxAttr[] = []
  const n = src.length
  const skipString = (i: number): number => {
    const q = src[i]
    for (i++; i < n && src[i] !== q; i++) if (src[i] === '\\') i++
    return i + 1
  }
  const skipRegex = (i: number): number => {
    let cls = false
    for (i++; i < n; i++) {
      const c = src[i]
      if (c === '\\') { i++; continue }
      if (c === '\n') return i
      if (cls) { if (c === ']') cls = false; continue }
      if (c === '[') cls = true
      else if (c === '/') break
    }
    for (i++; i < n && /[a-z]/.test(src[i]); i++);
    return i
  }
  // A condition's text: the container's source up to the element, JSX inside it dropped, cut to its last clause.
  const condOf = (from: number, to: number, spans: [number, number][]): Cond => {
    let t = ''
    let at = from
    for (const [a, b] of spans) if (a >= from && b <= to) { t += src.slice(at, a) + '…'; at = b }
    t += src.slice(at, to)
    const text = lastClause(t)
    return { text, line: lineAt(src, from), ruledOut: text.startsWith('not (') ? [...t.matchAll(/===\s*'([\w-]+)'/g)].map((m) => m[1]) : [] }
  }

  // JS code from i. stop: return after the } that closes this container. spans: JSX found in this container.
  const js = (start: number, stop: boolean, ctx: Ctx, container: number | null): number => {
    let depth = 0
    let last = ''
    let word = ''
    const spans: [number, number][] = []
    let i = start
    while (i < n) {
      const c = src[i]
      if (c === '/' && src[i + 1] === '/') { while (i < n && src[i] !== '\n') i++; continue }
      if (c === '/' && src[i + 1] === '*') { const e = src.indexOf('*/', i + 2); i = e < 0 ? n : e + 2; continue }
      if (c === '"' || c === "'") { i = skipString(i); last = 'a'; word = ''; continue }
      if (c === '`') {
        for (i++; i < n && src[i] !== '`';) {
          if (src[i] === '\\') { i += 2; continue }
          if (src[i] === '$' && src[i + 1] === '{') { i = js(i + 2, true, ctx, null); continue }
          i++
        }
        i++; last = 'a'; word = ''; continue
      }
      if (/\s/.test(c)) { i++; continue }
      if (c === '/' && (REGEX_BEFORE.has(last) || JSX_WORDS.has(word))) { i = skipRegex(i); last = 'a'; word = ''; continue }
      if (c === '<' && (!IDENT.test(last) || JSX_WORDS.has(word)) && last !== ')' && last !== ']' && last !== '.' && /[A-Za-z>]/.test(src[i + 1] ?? '')) {
        const conds = container !== null ? [...ctx.conds, condOf(container, i, spans)].filter((x) => x.text) : ctx.conds
        const end = element(i, { owners: ctx.owners, conds })
        if (end > i) { spans.push([i, end]); i = end; last = 'a'; word = ''; continue }
      }
      if (c === '{') depth++
      if (c === '}') {
        if (depth === 0 && stop) return i + 1
        depth--
      }
      if (IDENT.test(c)) {
        let j = i
        while (j < n && IDENT.test(src[j])) j++
        word = src.slice(i, j)
        last = 'a'
        i = j
        continue
      }
      last = c
      word = ''
      i++
    }
    return n
  }

  // A JSX element at i ("<"). Returns the index after it, or i when this "<" is not JSX after all (a generic).
  const element = (i: number, ctx: Ctx): number => {
    const start = i
    const m = /^<([A-Za-z_$][\w$.:-]*)?/.exec(src.slice(i, i + 200))
    const name = m?.[1] ?? ''
    i += 1 + name.length
    if (name && !/[\s/>{]/.test(src[i] ?? '')) return start
    const component = /^[A-Z]/.test(name) && !name.includes('.')
    const use: JsxUse | null = component ? { name, pos: start, line: lineAt(src, start), owners: ctx.owners, conds: ctx.conds } : null
    if (use) uses.push(use)
    const inner = (attr: string): Ctx => (use ? { owners: [...ctx.owners, { name, pos: start, attr, condsAt: ctx.conds.length }], conds: ctx.conds } : ctx)
    let hidden: Cond | null = null
    // attributes
    while (i < n) {
      while (/\s/.test(src[i] ?? '')) i++
      if (src[i] === '/' && src[i + 1] === '>') return i + 2
      if (src[i] === '>') { i++; break }
      if (src[i] === '{') { i = js(i + 1, true, ctx, null); continue }
      const a = /^[\w$:.-]+/.exec(src.slice(i, i + 100))
      if (!a) return start
      const attr = a[0]
      i += attr.length
      while (/\s/.test(src[i] ?? '')) i++
      if (src[i] !== '=') continue
      i++
      while (/\s/.test(src[i] ?? '')) i++
      if (src[i] === '"' || src[i] === "'") { i = skipString(i); continue }
      if (src[i] === '{') {
        const from = i + 1
        i = js(from, true, inner(attr), from)
        if (use) attrs.push({ name, attr, start: from, end: i })
        if (attr === 'hidden') hidden = { text: `hidden={${src.slice(from, i - 1).trim()}}`, line: lineAt(src, from), ruledOut: [] }
        continue
      }
      return start
    }
    const kids = inner('children')
    const childCtx: Ctx = hidden ? { ...kids, conds: [...kids.conds, hidden] } : kids
    // children
    while (i < n) {
      if (src[i] === '<' && src[i + 1] === '/') {
        const e = src.indexOf('>', i)
        return e < 0 ? n : e + 1
      }
      if (src[i] === '<') {
        const e = element(i, childCtx)
        i = e > i ? e : i + 1
        continue
      }
      if (src[i] === '{') {
        const from = i + 1
        const body = /^\s*([A-Za-z_$][\w$]*)\s*\}/.exec(src.slice(from, from + 80))
        if (body) slots.push({ name: body[1], pos: from, line: lineAt(src, from), conds: childCtx.conds })
        i = js(from, true, childCtx, from)
        continue
      }
      i++
    }
    return n
  }

  js(0, false, { owners: [], conds: [] }, null)
  return { uses, slots, attrs }
}

// A condition's last clause: "a ? … : view === 'x' ?" → "view === 'x'"; "tab === 'tests' && (s ?" → "tab === 'tests' && s".
export function lastClause(raw: string): string {
  let t = raw.replace(/\s+/g, ' ').trim()
  const elseBranch = /:\s*\(?\s*$/.test(t) && !/\?\s*\(?\s*$/.test(t)
  for (;;) {
    const before = t
    t = t.replace(/(\(|&&|\|\||\?|:|,|=>|\breturn)\s*$/, '').trim()
    if (t === before) break
  }
  // drop parentheses left open by the cut
  let open = 0
  let out = ''
  for (const ch of t) {
    if (ch === '(') open++
    if (ch === ')') { if (!open) continue; open-- }
    out += ch
  }
  for (; open > 0; open--) out = out.replace(/\((?=[^(]*$)/, '')
  // the last ternary clause, split on ? and : outside brackets and strings
  let depth = 0
  let q: string | null = null
  const seps: { at: number; ch: string }[] = []
  for (let i = 0; i < out.length; i++) {
    const ch = out[i]
    if (q) { if (ch === q) q = null; continue }
    if (ch === "'" || ch === '"' || ch === '`') q = ch
    else if ('([{'.includes(ch)) depth++
    else if (')]}'.includes(ch)) depth--
    else if (depth === 0 && (ch === '?' || ch === ':') && out[i + 1] !== '.' && out[i + 1] !== '?' && out[i - 1] !== '?') seps.push({ at: i, ch })
  }
  const clauseAt = (k: number): string => out.slice(k > 0 ? seps[k - 1].at + 1 : 0, k < seps.length ? seps[k].at : out.length).trim()
  const span = (x: string): boolean => /^\(?\s*…\s*\)?$/.test(x)
  let clause = clauseAt(seps.length)
  // an else branch ("a ? … : <it>"): the condition before its "?", negated
  if (elseBranch && span(clause) && seps.length && seps[seps.length - 1].ch === '?') clause = `not (${clauseAt(seps.length - 1)})`
  const each = /^(.+?)\.map\(/.exec(clause)
  return span(clause) ? '' : each ? `each of ${each[1]}` : clause
}

// Tab lists: arrays of tuples that start with a key and hold a label ([['chat', 'Chat', …], …]).
// The label is the tuple's first string that starts with a capital, cut at ": " or " ("; hint: the text after ": ".
export type TabLabel = { key: string; label: string; line: number; hint: string | null }
export function tabListsOf(src: string): Map<string, TabLabel> {
  const out = new Map<string, TabLabel>()
  const re = /\[\s*'([a-z][\w-]*)'\s*,\s*'([^']*)'(?:\s*,\s*'([^']*)')?/g
  for (let m = re.exec(src); m; m = re.exec(src)) {
    const label = [m[2], m[3]].find((x) => x && /^[A-Z]/.test(x))
    if (!label || out.has(m[1])) continue
    const colon = label.indexOf(': ')
    out.set(m[1], { key: m[1], label: label.split(/: | \(/)[0].trim(), line: lineAt(src, m.index), hint: colon < 0 ? null : label.slice(colon + 2).trim() })
  }
  // one tuple alone is not a list
  return out.size >= 2 ? out : new Map()
}
// The keys a condition shows its element under: "tab === 'map'", "hidden={tab !== 'map'}" → map. "x !== 'run'" and
// "not (view === 'run')" name no key; an else branch is the one key its chain did not test, if just one is left.
export type CondKey = { variable: string; key: string }
export function keysOf(cond: Cond, keys: string[]): CondKey[] {
  const flip = cond.text.startsWith('hidden=') !== cond.text.startsWith('not (')
  const re = /([\w$]+)\s*([!=]==)\s*'([\w-]+)'/g
  const out: CondKey[] = []
  for (let m = re.exec(cond.text); m; m = re.exec(cond.text)) if ((m[2] === '===') !== flip) out.push({ variable: m[1], key: m[3] })
  if (out.length || !cond.ruledOut.length) return out
  const left = keys.filter((k) => !cond.ruledOut.includes(k))
  const variable = /([\w$]+)\s*===/.exec(cond.text)?.[1]
  return left.length === 1 && variable ? [{ variable, key: left[0] }] : []
}
// The tab a condition names. null: none of the list's keys.
export function tabOf(cond: Cond, tabs: Map<string, TabLabel>): TabLabel | null {
  const found = keysOf(cond, [...tabs.keys()]).map((k) => tabs.get(k.key)).filter((t): t is TabLabel => !!t)
  return found[found.length - 1] ?? null
}

// ---- preload and main -------------------------------------------------------------------------------------------
// The preload's api: "map.open" → its channel, how it is called, and the line.
export type ApiEntry = { path: string; channel: string; kind: 'invoke' | 'send' | 'event'; line: number }
export function preloadApi(src: string): Map<string, ApiEntry> {
  const out = new Map<string, ApiEntry>()
  const stack: string[] = []
  const lines = src.split('\n')
  let inApi = false
  lines.forEach((l, idx) => {
    if (!inApi) {
      if (/^const api = \{\s*$/.test(l)) inApi = true
      return
    }
    const code = l.replace(/'[^']*'|"[^"]*"|`[^`]*`/g, "''").replace(/\/\/.*$/, '')
    const ns = /^\s*(\w+):\s*\{\s*$/.exec(code)
    const add = (path: string[], m: RegExpExecArray): void => {
      out.set(path.join('.'), { path: path.join('.'), channel: m[3], kind: (m[2] as 'invoke' | 'send' | undefined) ?? 'event', line: idx + 1 })
    }
    const ENTRY = /(\w+):[^\n]*?(?:ipcRenderer\.(invoke|send)|subscribe(?:<[^>]*>)?)\(\s*'([^']+)'/
    // a namespace on one line: thing: { get: () => ipcRenderer.invoke('thing:get') },
    const oneLine = /^\s*(\w+):\s*\{(.*)\}\s*,?\s*$/.exec(l)
    if (oneLine && !/=>/.test(l.slice(0, l.indexOf('{')))) {
      const re = new RegExp(ENTRY.source.replace('[^\\n]*?', "[^,'\\n]*?"), 'g')
      for (let m = re.exec(oneLine[2]); m; m = re.exec(oneLine[2])) add([...stack.filter(Boolean), oneLine[1], m[1]], m)
      return
    }
    const entry = new RegExp(`^\\s*${ENTRY.source}`).exec(l)
    if (entry) add([...stack.filter(Boolean), entry[1]], entry)
    if (ns) { stack.push(ns[1]); return }
    const opens = (code.match(/\{/g) ?? []).length
    const closes = (code.match(/\}/g) ?? []).length
    for (let k = 0; k < opens - closes; k++) stack.push('')
    for (let k = 0; k < closes - opens; k++) {
      if (!stack.length) { inApi = false; break }
      stack.pop()
    }
  })
  return out
}

// ipcMain.handle / ipcMain.on sites: channel → file, line and the handler's text (up to its closing parenthesis).
export type HandlerSite = { channel: string; file: string; line: number; text: string }
export function handlersOf(file: string, src: string): HandlerSite[] {
  const out: HandlerSite[] = []
  const re = /ipcMain\.(?:handle|on)\(\s*'([^']+)'\s*,/g
  for (let m = re.exec(src); m; m = re.exec(src)) {
    let depth = 1
    let i = m.index + m[0].length
    for (; i < src.length && depth > 0; i++) {
      if (src[i] === '(') depth++
      if (src[i] === ')') depth--
    }
    out.push({ channel: m[1], file, line: lineAt(src, m.index), text: src.slice(m.index + m[0].length, i - 1) })
  }
  return out
}

const NOT_CALLS = new Set(['if', 'for', 'while', 'switch', 'catch', 'function', 'return', 'typeof', 'await', 'async', 'new', 'super', 'import', 'require', 'Promise', 'Error', 'String', 'Number', 'Boolean', 'Array', 'Object', 'Set', 'Map', 'JSON', 'Date', 'Math'])
// Functions called by name in some code (not methods: a call after "." is left out).
export function callsIn(code: string): string[] {
  const out: string[] = []
  const re = /(?<![.\w$])([A-Za-z_$][\w$]*)\s*(?:<[^<>()]*>)?\(/g
  for (let m = re.exec(code); m; m = re.exec(code)) if (!NOT_CALLS.has(m[1])) out.push(m[1])
  return out
}

// Tables a piece of code queries: FROM / INTO / UPDATE / JOIN <table>, in capitals as SQL is written here.
export function tablesIn(code: string): { table: string; offset: number }[] {
  const out: { table: string; offset: number }[] = []
  const re = /\b(?:FROM|INTO|UPDATE|JOIN)\s+([a-z_][a-z0-9_]*)\b/g
  for (let m = re.exec(code); m; m = re.exec(code)) out.push({ table: m[1], offset: m.index })
  return out
}
// Outside commands: a call whose first argument is one of these programs as a literal, or a command: '<program>'.
export const TOOLS = ['git', 'graphify', 'tmux', 'claude', 'gh'] as const
export function toolsIn(code: string): { tool: string; offset: number }[] {
  const out: { tool: string; offset: number }[] = []
  const re = new RegExp(`(?:\\b[\\w$]+\\(\\s*|\\bcommand:\\s*)['"\`](${TOOLS.join('|')})['"\`]`, 'g')
  for (let m = re.exec(code); m; m = re.exec(code)) out.push({ tool: m[1], offset: m.index })
  return out
}
// A function named after a tool runs it (tryGit, graphifyBin): inferred, the command itself is a variable there.
const toolNamed = (fn: string): string | null => {
  const words = fn.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase().split(/[\s_]+/)
  return TOOLS.find((t) => words.includes(t)) ?? null
}

const stripComments = (code: string): string => code.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' ')).replace(/\/\/[^\n]*/g, (c) => ' '.repeat(c.length))

// The main side, indexed once: each module's functions and imports, and the handler sites.
type Module = { file: string; src: string; decls: Map<string, Decl>; imports: Map<string, Imported> }
export type MainIndex = { modules: Map<string, Module>; handlers: Map<string, HandlerSite> }
export function indexMain(sources: Map<string, string>, isMain: (f: string) => boolean): MainIndex {
  const files = new Set(sources.keys())
  const modules = new Map<string, Module>()
  const handlers = new Map<string, HandlerSite>()
  for (const [file, src] of sources) {
    if (!isMain(file)) continue
    const clean = stripComments(src)
    modules.set(file, { file, src: clean, decls: new Map(declsOf(clean).decls.map((d) => [d.name, d])), imports: importsOf(file, src, files) })
    for (const h of handlersOf(file, clean)) if (!handlers.has(h.channel)) handlers.set(h.channel, h)
  }
  return { modules, handlers }
}

const VISIT_DEPTH = 3 // the handler's functions and three calls further
const VISIT_MAX = 80 // functions read per handler, at most
// From a handler: the function it runs, the functions and the tables and tools reached within VISIT_DEPTH calls.
export function traceHandler(ix: MainIndex, site: HandlerSite): { fn: { name: string; at: At } | null; data: FlowStep[]; tools: FlowStep[]; fns: FnCall[] } {
  const find = (mod: Module, name: string): { mod: Module; decl: Decl } | null => {
    const own = mod.decls.get(name)
    if (own) return { mod, decl: own }
    const imp = mod.imports.get(name)
    const target = imp && ix.modules.get(imp.file)
    const decl = target && target.decls.get(imp!.name === 'default' ? name : imp!.name)
    return target && decl ? { mod: target, decl } : null
  }
  const home = ix.modules.get(site.file)!
  const first = callsIn(site.text).map((c) => find(home, c)).filter((x): x is NonNullable<typeof x> => !!x)
  // An expression handler ((_e, x) => openMap(…)) names its function: the last one called, the innermost in
  // timed(…, () => openMap(…)). A block handler ({ … }) is inline: every function it calls is followed.
  const block = /=>\s*\{/.test(site.text.split('\n')[0])
  const named = !block && first.length ? first[first.length - 1] : null
  const fn = named ? { name: named.decl.name, at: { file: named.mod.file, line: named.decl.line } } : null
  const data = new Map<string, FlowStep>()
  const tools = new Map<string, FlowStep>()
  const seen = new Set<string>()
  const fns: FnCall[] = []
  // returns the tables and tools found in this code
  const scan = (mod: Module, code: string, base: number): string[] => {
    const found: string[] = []
    for (const t of tablesIn(code)) {
      found.push(t.table)
      if (!data.has(t.table)) data.set(t.table, { kind: 'data', label: t.table, at: { file: mod.file, line: lineAt(mod.src, base + t.offset) }, basis: 'verified', note: null })
    }
    for (const t of toolsIn(code)) {
      found.push(t.tool)
      if (tools.get(t.tool)?.basis !== 'verified') tools.set(t.tool, { kind: 'tool', label: t.tool, at: { file: mod.file, line: lineAt(mod.src, base + t.offset) }, basis: 'verified', note: null })
    }
    return [...new Set(found)]
  }
  scan(home, site.text, home.src.indexOf(site.text))
  type Visit = { mod: Module; decl: Decl; from: string | null }
  let level: Visit[] = first.map((f) => ({ ...f, from: null }))
  for (let depth = 0; depth <= VISIT_DEPTH && level.length; depth++) {
    const next: Visit[] = []
    for (const f of level) {
      const key = `${f.mod.file}#${f.decl.name}`
      if (seen.has(key) || seen.size >= VISIT_MAX) continue
      seen.add(key)
      const body = f.mod.src.slice(f.decl.start, f.decl.end)
      const reaches = scan(f.mod, body, f.decl.start)
      const named = toolNamed(f.decl.name)
      if (named && !tools.has(named)) tools.set(named, { kind: 'tool', label: named, at: { file: f.mod.file, line: f.decl.line }, basis: 'inferred', note: `from the name ${f.decl.name}; the command is not a literal there` })
      if (named && !reaches.includes(named)) reaches.push(named)
      fns.push({ name: f.decl.name, at: { file: f.mod.file, line: f.decl.line }, depth, from: f.from, reaches })
      if (depth < VISIT_DEPTH) for (const c of callsIn(body)) { const r = find(f.mod, c); if (r) next.push({ ...r, from: f.decl.name }) }
    }
    level = next
  }
  return { fn, data: [...data.values()], tools: [...tools.values()], fns }
}

// One window.api call traced to the data it touches.
export function traceCall(action: string, at: At, via: string | null, api: Map<string, ApiEntry>, preloadFile: string, ix: MainIndex): ProductFlow {
  const steps: FlowStep[] = [{ kind: 'call', label: `window.api.${action}`, at, basis: 'verified', note: via ? `through ${via}` : null }]
  const entry = api.get(action)
  if (!entry) {
    steps.push({ kind: 'channel', label: 'not in the preload', at: null, basis: 'inferred', note: `window.api.${action} was not found in ${preloadFile}` })
    return { id: `${at.file}:${action}`, action, via, steps, files: [at.file], fns: [], calls: 0 }
  }
  steps.push({ kind: 'channel', label: entry.channel, at: { file: preloadFile, line: entry.line }, basis: 'verified', note: entry.kind === 'event' ? 'main sends it; the window listens' : null })
  const files = new Set([at.file, preloadFile])
  const site = ix.handlers.get(entry.channel)
  let fns: FnCall[] = []
  if (entry.kind === 'event') {
    // where main sends it: a send…('<channel>' call, else any other mention that is not its own handler
    const sendRe = new RegExp(`send\\w*\\(\\s*'${entry.channel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}'`)
    const mention = (m: Module): number => { const s = sendRe.exec(m.src); return s ? s.index : m.src.replace(`ipcMain.handle('${entry.channel}'`, '').indexOf(`'${entry.channel}'`) }
    const sender = [...ix.modules.values()].find((m) => sendRe.test(m.src)) ?? [...ix.modules.values()].find((m) => mention(m) >= 0)
    if (sender) {
      const line = lineAt(sender.src, mention(sender))
      steps.push({ kind: 'handler', label: `sent from ${sender.file.split('/').pop()}`, at: { file: sender.file, line }, basis: 'verified', note: null })
      files.add(sender.file)
    }
  } else if (!site) {
    steps.push({ kind: 'handler', label: 'no handler found', at: null, basis: 'inferred', note: `no ipcMain.handle('${entry.channel}') in the main sources` })
  } else {
    const t = traceHandler(ix, site)
    steps.push({ kind: 'handler', label: t.fn?.name ?? 'inline handler', at: t.fn?.at ?? { file: site.file, line: site.line }, basis: 'verified', note: `registered at ${site.file}:${site.line}` })
    steps.push(...t.data, ...t.tools)
    fns = t.fns
    files.add(site.file)
    if (t.fn) files.add(t.fn.at.file)
  }
  return { id: `${at.file}:${action}`, action, via, steps, files: [...files], fns, calls: fns.length }
}

// ---- the Electron + React reader --------------------------------------------------------------------------------
const SHARED_AT = 3 // rendered by this many components or more: a shared widget (Icon, Menu), listed, not drawn
const ROOT_NAME = 'App'

type Comp = { key: string; file: string; name: string; decl: Decl }
// slotConds: how many of conds are the slot's own (the rest are around the element where it is passed in)
type Edge = { parent: string; child: string; conds: { cond: Cond; file: string }[]; at: At; slotConds: number }

export type ElectronLayout = { renderer: string; preload: string; main: string[] }
export const ELECTRON: ElectronLayout = { renderer: 'src/renderer/', preload: 'src/preload/index.ts', main: ['src/main/', 'src/shared/'] }
const isTest = (f: string): boolean => /(^|\/)__tests__\/|\.test\.tsx?$/.test(f)

export const electronReactReader: ProductReader = {
  name: 'electron-react',
  detect: (files) => files.includes(ELECTRON.preload) && files.some((f) => f.startsWith(ELECTRON.renderer) && f.endsWith(`/${ROOT_NAME}.tsx`)),
  wanted: (f) => !isTest(f) && ((f.startsWith(ELECTRON.renderer) && /\.tsx?$/.test(f)) || f === ELECTRON.preload || (ELECTRON.main.some((p) => f.startsWith(p)) && f.endsWith('.ts'))),
  read: (sources) => readElectronReact(sources, ELECTRON)
}
export const PRODUCT_READERS: ProductReader[] = [electronReactReader, railsReader]

export function readElectronReact(sources: Map<string, string>, layout: ElectronLayout): ProductModel {
  const files = new Set(sources.keys())
  const skipped: string[] = []
  const rendererFiles = [...files].filter((f) => f.startsWith(layout.renderer) && /\.tsx?$/.test(f) && !isTest(f)).sort()
  const comps = new Map<string, Comp>()
  const defaults = new Map<string, string>()
  const perFile = new Map<string, { imports: Map<string, Imported>; decls: Decl[]; uses: JsxUse[]; slots: JsxSlot[]; attrs: JsxAttr[]; tabs: Map<string, TabLabel>; src: string }>()
  for (const file of rendererFiles) {
    const src = sources.get(file)!
    const { decls, defaultName } = declsOf(src)
    if (defaultName) defaults.set(file, defaultName)
    for (const d of decls) if (isComponentName(d.name)) comps.set(`${file}#${d.name}`, { key: `${file}#${d.name}`, file, name: d.name, decl: d })
    let scanned: { uses: JsxUse[]; slots: JsxSlot[]; attrs: JsxAttr[] } = { uses: [], slots: [], attrs: [] }
    if (file.endsWith('.tsx')) {
      try { scanned = scanJsx(src) } catch (e) { skipped.push(`${file}: ${(e as Error).message}`) }
    }
    perFile.set(file, { imports: importsOf(file, src, files), decls, ...scanned, tabs: tabListsOf(src), src })
  }
  const keyOf = (file: string, name: string): string | null => {
    const f = perFile.get(file)!
    const imp = f.imports.get(name)
    if (imp) {
      const target = imp.name === 'default' ? defaults.get(imp.file) : imp.name
      return target && comps.has(`${imp.file}#${target}`) ? `${imp.file}#${target}` : null
    }
    return comps.has(`${file}#${name}`) ? `${file}#${name}` : null
  }
  const within = (file: string, pos: number): Comp | null => {
    const d = perFile.get(file)!.decls.find((x) => pos >= x.start && pos < x.end && isComponentName(x.name))
    return d ? comps.get(`${file}#${d.name}`) ?? null : null
  }

  // Who renders whom, before slots: for shared widgets.
  const renderers = new Map<string, Set<string>>()
  for (const [file, f] of perFile) for (const u of f.uses) {
    const k = keyOf(file, u.name)
    const host = within(file, u.pos)
    if (k && host && k !== host.key) renderers.set(k, (renderers.get(k) ?? new Set()).add(host.key))
  }
  const shared = (k: string): boolean => (renderers.get(k)?.size ?? 0) >= SHARED_AT

  // Edges: a component passed in a prop the owner renders as is ({chat}) shows in the owner's slot; else in the
  // component whose code holds it.
  const slotOf = (owner: string, attr: string): JsxSlot | null => {
    const c = comps.get(owner)!
    return perFile.get(c.file)!.slots.find((s) => s.name === attr && s.pos >= c.decl.start && s.pos < c.decl.end) ?? null
  }
  const edges: Edge[] = []
  for (const [file, f] of perFile) for (const u of f.uses) {
    const child = keyOf(file, u.name)
    const host = within(file, u.pos)
    if (!child || !host || child === host.key) continue
    const all = u.conds.map((cond) => ({ cond, file }))
    // the nearest owner element from this repo that is not a shared widget; others are see-through
    const owner = [...u.owners].reverse().map((o) => ({ o, key: keyOf(file, o.name) })).find((x) => x.key && x.key !== host.key && !shared(x.key))
    const slot = owner ? slotOf(owner.key!, owner.o.attr) : null
    if (owner && slot) {
      const ownerFile = comps.get(owner.key!)!.file
      edges.push({ parent: `${owner.key}@${slot.name}`, child, conds: [...slot.conds.map((cond) => ({ cond, file: ownerFile })), ...all.slice(owner.o.condsAt)], at: { file, line: u.line }, slotConds: slot.conds.length })
    } else edges.push({ parent: host.key, child, conds: all, at: { file, line: u.line }, slotConds: 0 })
  }
  // A slot holding one component is that component; one holding several is a node of its own.
  const slotKids = new Map<string, Edge[]>()
  for (const e of edges) if (e.parent.includes('@')) slotKids.set(e.parent, [...(slotKids.get(e.parent) ?? []), e])
  const childrenOf = (key: string): Edge[] => {
    if (key.includes('@')) return dedupe(slotKids.get(key) ?? [])
    const direct = edges.filter((e) => e.parent === key)
    const c = comps.get(key)
    const viaSlots: Edge[] = []
    if (c) {
      for (const s of perFile.get(c.file)!.slots.filter((x) => x.pos >= c.decl.start && x.pos < c.decl.end)) {
        const kids = dedupe(slotKids.get(`${key}@${s.name}`) ?? [])
        if (kids.length === 1) viaSlots.push(kids[0])
        else if (kids.length > 1) viaSlots.push({ parent: key, child: `${key}@${s.name}`, conds: s.conds.map((cond) => ({ cond, file: c.file })), at: { file: c.file, line: s.line }, slotConds: 0 })
      }
    }
    return dedupe([...direct, ...viaSlots]).sort((a, b) => a.at.file.localeCompare(b.at.file) || a.at.line - b.at.line)
  }

  // Name: the innermost condition that names a tab of its file's tab list; else the component or prop in words.
  // Under a slot node, only the conditions around the element count (the slot's own name the slot).
  type Naming = { name: string; from: NameFrom; at: At; hint: string | null }
  const nameOf = (key: string, via: Edge | null, underSlot: boolean): Naming => {
    for (const { cond, file } of (via?.conds ?? []).slice(underSlot ? via!.slotConds : 0).reverse()) {
      const tab = tabOf(cond, perFile.get(file)?.tabs ?? new Map())
      if (tab) return { name: tab.label, from: 'tab', at: { file, line: tab.line }, hint: tab.hint }
    }
    if (key.includes('@')) {
      const [owner, attr] = key.split('@')
      return { name: humanise(attr[0].toUpperCase() + attr.slice(1)), from: 'slot', at: { file: comps.get(owner)!.file, line: via?.at.line ?? 1 }, hint: null }
    }
    const c = comps.get(key)!
    return { name: humanise(c.name), from: 'component', at: { file: c.file, line: c.decl.line }, hint: null }
  }

  // Flows of a component: its own window.api calls, then those in hooks it calls from this repo.
  const preloadSrc = sources.get(layout.preload) ?? ''
  if (!preloadSrc) skipped.push(`${layout.preload}: not found, so no flows`)
  const api = preloadApi(preloadSrc)
  const ix = indexMain(sources, (f) => layout.main.some((p) => f.startsWith(p)) && !isTest(f))
  const flowsOf = (c: Comp): ProductFlow[] => {
    const f = perFile.get(c.file)!
    const body = f.src.slice(c.decl.start, c.decl.end)
    const calls: { action: string; at: At; via: string | null }[] = []
    const apiRe = /window\.api\.([\w$]+(?:\.[\w$]+)*)\s*\(/g
    for (let m = apiRe.exec(body); m; m = apiRe.exec(body)) calls.push({ action: m[1], at: { file: c.file, line: lineAt(f.src, c.decl.start + m.index) }, via: null })
    for (const hook of new Set(callsIn(body).filter((x) => /^use[A-Z]/.test(x)))) {
      const imp = f.imports.get(hook)
      const hf = imp && perFile.get(imp.file)
      if (!hf) continue
      for (let m = apiRe.exec(hf.src); m; m = apiRe.exec(hf.src)) calls.push({ action: m[1], at: { file: imp!.file, line: lineAt(hf.src, m.index) }, via: hook })
    }
    const seen = new Set<string>()
    return calls.filter((x) => !seen.has(x.action) && seen.add(x.action)).map((x) => traceCall(x.action, x.at, x.via, api, layout.preload, ix))
  }

  // The tree, breadth first from App: each component's parts and flows once; later places refer to it.
  const nodes: Record<string, ProductNode> = {}
  const rootComp = [...comps.values()].find((c) => c.name === ROOT_NAME && defaults.get(c.file) === ROOT_NAME)
  if (!rootComp) return { reader: 'electron-react', root: '', nodes, skipped: [...skipped, `no ${ROOT_NAME} component in ${layout.renderer}`], notes: [] }
  // The keys each place shows under ("tab" = "chat"): where navigation calls land.
  const shownUnder = new Map<string, CondKey[]>()
  const make = (key: string, id: string, parent: string | null, via: Edge | null, underSlot: boolean): ProductNode => {
    const nm = nameOf(key, via, underSlot)
    const [ownerKey, slotName] = key.split('@')
    const c = comps.get(ownerKey)!
    const conds = via?.conds ?? []
    const last = conds[conds.length - 1]
    shownUnder.set(id, conds.flatMap(({ cond, file }) => keysOf(cond, [...(perFile.get(file)?.tabs.keys() ?? [])])))
    return nodes[id] = {
      id, name: nm.name, nameFrom: nm.from, nameAt: nm.at, component: slotName ? null : c.name,
      file: c.file, line: slotName ? (via?.at.line ?? c.decl.line) : c.decl.line, basis: 'verified', parent, children: [], ref: null,
      entry: last ? { text: conds.map((x) => x.cond.text).join(' · '), at: { file: last.file, line: last.cond.line } } : null,
      flows: [], uses: [], navigates: [], purpose: null, hint: nm.hint
    }
  }
  const root = make(rootComp.key, rootComp.key, null, null, false)
  const expanded = new Map<string, string>([[rootComp.key, root.id]]) // component key → the node showing its parts
  const keyById = new Map<string, string>([[root.id, rootComp.key]])
  const queue: string[] = [root.id]
  while (queue.length) {
    const id = queue.shift()!
    const key = keyById.get(id)!
    const node = nodes[id]
    const c = key.includes('@') ? null : comps.get(key)!
    if (c) node.flows = flowsOf(c)
    for (const e of childrenOf(key)) {
      if (!e.child.includes('@') && shared(e.child)) {
        const n = comps.get(e.child)!.name
        if (!node.uses.includes(n)) node.uses.push(n)
        continue
      }
      const first = !expanded.has(e.child)
      const childId = first ? e.child : `${id}>${e.child}`
      if (nodes[childId]) continue
      const child = make(e.child, childId, id, e, key.includes('@'))
      node.children.push(childId)
      keyById.set(childId, e.child)
      if (first) { expanded.set(e.child, childId); queue.push(childId) } else child.ref = expanded.get(e.child)!
    }
    // Tabs in this component's tab list that nothing was found under: kept as leaves, so every tab is on the map.
    if (!c) continue
    const f = perFile.get(c.file)!
    const word = (s: string): string => s.toLowerCase().split(/\W+/)[0]
    const named = new Set(node.children.map((k) => word(nodes[k].name)))
    const inUse = node.children.some((k) => nodes[k].nameFrom === 'tab' && nodes[k].nameAt.file === c.file)
    for (const t of inUse ? f.tabs.values() : []) {
      const off = lineOffset(f.src, t.line)
      if (off < c.decl.start || off >= c.decl.end || named.has(word(t.label))) continue
      const tid = `${id}#tab:${t.key}`
      nodes[tid] = { id: tid, name: t.label, nameFrom: 'tab', nameAt: { file: c.file, line: t.line }, component: null, file: c.file, line: t.line, basis: 'inferred', parent: id, children: [], ref: null, entry: null, flows: [], uses: [], navigates: [], purpose: null, hint: t.hint }
      node.children.push(tid)
    }
  }
  const notes = distinctNames(nodes)
  const navs = navigationCalls(perFile, rendererFiles)
  for (const nav of navs) {
    // passed to a component in an attribute (openChat={() => setTab('chat')}): that component switches
    const attr = perFile.get(nav.at.file)!.attrs.filter((a) => nav.pos >= a.start && nav.pos < a.end).sort((a, b) => (a.end - a.start) - (b.end - b.start))[0]
    const passedTo = attr ? keyOf(nav.at.file, attr.name) : null
    const source = passedTo && !shared(passedTo) ? passedTo : within(nav.at.file, nav.pos)?.key
    const from = source ? expanded.get(source) : undefined
    const to = Object.keys(nodes).find((id) => !nodes[id].ref && shownUnder.get(id)?.some((k) => k.variable === nav.variable && k.key === nav.key))
    if (!from || !to || to === from || nodes[from].navigates.some((x) => x.to === to)) continue
    nodes[from].navigates.push({ to, at: nav.at, how: nav.how })
  }
  return { reader: 'electron-react', root: root.id, nodes, skipped, notes }
}
// Two parts of one place with one name: each gets its file (or component) added. Returns what was renamed.
function distinctNames(nodes: Record<string, ProductNode>): string[] {
  const notes: string[] = []
  for (const n of Object.values(nodes)) {
    const byName = new Map<string, ProductNode[]>()
    for (const c of n.children.map((k) => nodes[k])) byName.set(c.name, [...(byName.get(c.name) ?? []), c])
    for (const [name, same] of byName) {
      if (new Set(same.map((x) => x.ref ?? x.id)).size < 2) continue
      const base = (x: ProductNode): string => x.file.split('/').pop()!.replace(/\.tsx?$/, '')
      const byFile = new Set(same.map(base)).size === same.length
      for (const x of same) x.name = `${name} (${byFile ? base(x) : x.component ?? base(x)})`
      notes.push(`"${name}" named ${same.length} parts of ${n.name}: shown as ${same.map((x) => x.name).join(', ')}`)
    }
  }
  return notes
}

const lineOffset = (src: string, line: number): number => {
  let o = 0
  for (let l = 1; l < line; l++) { const e = src.indexOf('\n', o); if (e < 0) return src.length; o = e + 1 }
  return o
}
// ---- navigation ------------------------------------------------------------------------------------------------
// A call that switches what shows, as written. variable / key: the condition it satisfies ("tab" === "chat").
export type NavCall = { variable: string; key: string; at: At; pos: number; how: string }
// The patterns in this repo: setTab('chat') / setView('skills'); openTab({ kind: 'doc' }); and window events whose
// listener does one of those (openDoc(…) dispatches 'open-doc', App's listener opens { kind: 'doc' }).
const SETTER = /\bset([A-Z][\w$]*)\(\s*'([\w-]+)'\s*\)/g
const OPENER = /\b(?:open|go|show)[\w$]*\(\s*\{\s*kind:\s*'([\w-]+)'/g
const DISPATCH = /dispatchEvent\(\s*new CustomEvent(?:<[^>]*>)?\(\s*'([\w:-]+)'/g
const LISTEN = /addEventListener\(\s*'([\w:-]+)'\s*,\s*([\w$]+)\s*\)/g
export function navCallsIn(code: string): { variable: string; key: string; offset: number; how: string }[] {
  const out: { variable: string; key: string; offset: number; how: string }[] = []
  for (const m of code.matchAll(SETTER)) out.push({ variable: m[1][0].toLowerCase() + m[1].slice(1), key: m[2], offset: m.index, how: m[0] })
  for (const m of code.matchAll(OPENER)) out.push({ variable: 'kind', key: m[1], offset: m.index, how: `${m[0]} … })` })
  return out
}
type NavFile = { src: string; decls: Decl[]; imports: Map<string, Imported> }
export function navigationCalls(perFile: Map<string, NavFile>, files: string[]): NavCall[] {
  // events → the switches their listeners make
  const onEvent = new Map<string, { variable: string; key: string }[]>()
  for (const file of files) {
    const src = perFile.get(file)!.src
    for (const m of src.matchAll(LISTEN)) {
      const decl = src.lastIndexOf(`const ${m[2]} =`, m.index)
      if (decl >= 0) onEvent.set(m[1], [...(onEvent.get(m[1]) ?? []), ...navCallsIn(src.slice(decl, m.index))])
    }
  }
  const out: NavCall[] = []
  const add = (file: string, offset: number, how: string, keys: { variable: string; key: string }[]): void => {
    const src = perFile.get(file)!.src
    for (const k of keys) out.push({ ...k, at: { file, line: lineAt(src, offset) }, pos: offset, how })
  }
  // helpers that dispatch an event (export const openDoc = … dispatchEvent(new CustomEvent('open-doc' …)
  const helpers = new Map<string, string>()
  for (const file of files) {
    const f = perFile.get(file)!
    for (const m of f.src.matchAll(DISPATCH)) {
      const d = f.decls.find((x) => m.index >= x.start && m.index < x.end)
      if (d && !isComponentName(d.name)) helpers.set(`${file}#${d.name}`, m[1])
      else add(file, m.index, `dispatch '${m[1]}'`, onEvent.get(m[1]) ?? [])
    }
  }
  for (const file of files) {
    const f = perFile.get(file)!
    for (const m of navCallsIn(f.src)) add(file, m.offset, m.how, [m])
    for (const [local, imp] of f.imports) {
      const event = helpers.get(`${imp.file}#${imp.name}`)
      if (!event) continue
      for (const m of f.src.matchAll(new RegExp(`(?<![.\\w$])${local}\\(`, 'g'))) add(file, m.index, `${local}(…) → '${event}'`, onEvent.get(event) ?? [])
    }
  }
  return out
}

// One edge per child (the first place it is rendered), keeping every condition seen for it.
function dedupe(es: Edge[]): Edge[] {
  const by = new Map<string, Edge>()
  for (const e of es) if (!by.has(e.child)) by.set(e.child, e)
  return [...by.values()]
}

// ---- Claude's notes ---------------------------------------------------------------------------------------------
// signoff map add --kind screen on a component's file: its notes become that node's purpose (Claude's words).
// Several components in one file: the one named like the entity; else the file's first node.
export type ScreenNote = { id: number; name: string; file: string; about: string }
export function attachNotes(m: ProductModel, notes: ScreenNote[]): ProductModel {
  const nodes = { ...m.nodes }
  for (const note of notes) {
    const onFile = Object.values(nodes).filter((n) => n.file === note.file && !n.ref && n.component)
    const target = onFile.find((n) => n.component === note.name || n.name === note.name) ?? onFile[0]
    if (target) nodes[target.id] = { ...target, purpose: { text: note.about, entity: note.id } }
  }
  return { ...m, nodes }
}
