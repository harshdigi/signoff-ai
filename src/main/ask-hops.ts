// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import type { ProductModel } from '../shared/product-map'
import type { AskGrep } from './code-search'

// Ask Claude's second look at the checkout, no tokens (Map β search, SIGNOFF-51).
// - The question's words are often not the code's words: the first code search finds the literal words,
//   this module follows the names written next to them (second hop), the columns of the models involved
//   (neighbours) and the map places that own each file.
// - Every step is bounded by the named constants below.
export type CodeExcerpt = { file: string; from: number; to: number; text: string; hits: number[] }
type Read = (file: string) => Promise<string | null>
type Hit = AskGrep['hits'][number]
const CODE_LINE_CHARS = 200

// ±context lines around each line, merged where they touch; files in the order given; within the byte budget.
export async function excerptsAround(picked: Hit[], read: Read, context: number, budget: number): Promise<CodeExcerpt[]> {
  const windows = new Map<string, { from: number; to: number; hits: number[] }[]>()
  for (const h of picked) {
    const ws = windows.get(h.path) ?? []
    ws.push({ from: Math.max(1, h.line - context), to: h.line + context, hits: [h.line] })
    windows.set(h.path, ws)
  }
  const out: CodeExcerpt[] = []
  let used = 0
  for (const [file, ws] of windows) {
    const lines = (await read(file))?.split('\n')
    if (!lines) continue
    const merged = ws.sort((a, b) => a.from - b.from).reduce<typeof ws>((acc, w) => {
      const last = acc[acc.length - 1]
      if (last && w.from <= last.to + 1) { last.to = Math.max(last.to, w.to); last.hits.push(...w.hits) } else acc.push({ ...w, hits: [...w.hits] })
      return acc
    }, [])
    for (const w of merged) {
      const to = Math.min(w.to, lines.length)
      const text = lines.slice(w.from - 1, to).map((l, i) => `${w.from + i}| ${l.slice(0, CODE_LINE_CHARS)}`).join('\n')
      if (used + text.length > budget) continue
      used += text.length
      out.push({ file, from: w.from, to, text, hits: w.hits.sort((a, b) => a - b) })
    }
  }
  return out
}

// ---- second hop: names written next to the first hits ------------------------------------------------------------
export const SYMBOL_NEAR_LINES = 2 // lines around a hit whose names count
export const SYMBOL_CANDIDATES = 16 // names searched for
export const SECOND_HOP_SYMBOLS = 8 // names kept after dropping the too common ones
export const SYMBOL_MAX_FILES = 25 // a name in more files than this is plumbing, not a domain name
export const SECOND_HOP_LINES = 15
export const SECOND_HOP_PER_FILE = 3
export const SECOND_HOP_PER_SYMBOL = 4
export const SECOND_HOP_CONTEXT_LINES = 4
export const SECOND_HOP_BUDGET = 12_000 // characters of excerpt text
// Framework and plumbing names that never decide domain behaviour.
const PLUMBING = new Set(('frozen_string_literal belongs_to has_many has_one has_and_belongs_to_many attr_reader attr_accessor attr_writer before_action after_action ' +
  'before_save after_save after_commit after_create before_create before_validation validates_presence_of update_all find_by where_not ' +
  'skips_model_validations active_record application_record activerecord applicationrecord class_name foreign_key primary_key dependent_destroy ' +
  'default_scope present_blank to_s to_h to_i to_sym log_info log_error create_table add_column add_index remove_column change_column').split(' '))
const ONE_OFF = /^db\/(migrate|data)\//
const BRANCH = /\b(if|unless|elsif|when|case|while)\b|\?\s.*\s:\s/
const IDENT = /\b(?:[A-Za-z][A-Za-z0-9]*_[A-Za-z0-9_]*[A-Za-z0-9]|[A-Z][a-z0-9]+(?:[A-Z][a-z0-9]+)+)\b/g
const snakeOf = (s: string): string => s.replace(/([a-z\d])([A-Z])/g, '$1_$2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1_$2').toLowerCase()
export const wordsOf = (s: string): string[] => snakeOf(s).split(/[^a-z0-9]+/).filter(Boolean)
const isPlumbing = (s: string): boolean => {
  const k = snakeOf(s)
  return s.length < 6 || PLUMBING.has(k) || /(^|_)(id|ids|at|on)$/.test(k) || /^(t|self|rubocop)_/.test(k)
}

// Names on or near the hit lines of the first excerpts, best first: on a hit line, on a line that branches (if, unless,
// case), holding a rare question word (one the first search found in few files), in several excerpted files.
// Migrations and data fixes are left out: their names are one-off.
export function domainSymbols(code: CodeExcerpt[], rareTerms: string[]): string[] {
  const score = new Map<string, number>()
  const files = new Map<string, Set<string>>()
  for (const c of code.filter((x) => !ONE_OFF.test(x.file))) {
    const lines = c.text.split('\n')
    lines.forEach((l, i) => {
      const n = c.from + i
      const near = Math.min(...c.hits.map((h) => Math.abs(h - n)))
      if (near > SYMBOL_NEAR_LINES) return
      const code = l.replace(/^\d+\| /, '').replace(/#\s*rubocop:.*$/, '')
      for (const s of new Set(code.match(IDENT) ?? [])) {
        if (isPlumbing(s)) continue
        const named = rareTerms.some((t) => wordsOf(s).includes(t)) ? 3 : 0
        score.set(s, (score.get(s) ?? 0) + (near === 0 ? 2 : 1) + named + (BRANCH.test(code) ? 3 : 0))
        files.set(s, (files.get(s) ?? new Set()).add(c.file))
      }
    })
  }
  return [...score].map(([s, n]) => ({ s, n: n + (files.get(s)!.size - 1) * 2 }))
    .sort((a, b) => b.n - a.n || a.s.localeCompare(b.s)).map((x) => x.s).slice(0, SYMBOL_CANDIDATES)
}
const escapeRegex = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
// The whole name, not part of a longer one (grep ignores case, so Foo and FOO match too).
export const symbolPattern = (s: string): string => `(^|[^a-z0-9_])${escapeRegex(s)}([^a-z0-9_]|$)`
const holds = (text: string, s: string): boolean => new RegExp(symbolPattern(s), 'i').test(text)

// Where a name is defined: def, scope, attribute, enum, a column (schema or annotation), a constant, a class.
export function definesSymbol(text: string, s: string): boolean {
  const n = escapeRegex(s)
  return new RegExp(`^\\s*(?:def\\s+(?:self\\.)?${n}[?!]?(?![\\w])|(?:scope|attribute|enum|alias_attribute|store_accessor)\\s+:${n}\\b|` +
    `t\\.\\w+\\s+"${n}"|#\\s+${n}\\s+:\\w|add_column\\s+:\\w+,\\s*:${n}\\b|${n}\\s*=[^=]|(?:class|module)\\s+(?:\\w+::)*${n}\\b)`, 'i').test(text)
}
// Model, schema and service code says what a name does; migrations and data fixes say when it was added.
const pathWeight = (p: string): number =>
  /(^|\/)app\/models\//.test(p) || p === 'db/schema.rb' ? 3 : /(^|\/)app\/(services|constants|workers|jobs)\//.test(p) ? 2 : ONE_OFF.test(p) ? 0.5 : 1

// Definitions and uses of the first hop's names, outside what the first excerpts already show.
// grep: one search for every candidate; names in too many files are dropped before picking lines.
export async function secondHop(code: CodeExcerpt[], rareTerms: string[], grep: (patterns: string[]) => Promise<AskGrep>, read: Read): Promise<{ symbols: string[]; related: CodeExcerpt[] }> {
  const candidates = domainSymbols(code, rareTerms)
  if (!candidates.length) return { symbols: [], related: [] }
  const found = await grep(candidates.map(symbolPattern))
  const filesOf = new Map(candidates.map((s) => [s, new Set(found.hits.filter((h) => holds(h.text, s)).map((h) => h.path))]))
  const symbols = candidates.filter((s) => filesOf.get(s)!.size > 0 && filesOf.get(s)!.size <= SYMBOL_MAX_FILES).slice(0, SECOND_HOP_SYMBOLS)
  const shown = (h: Hit): boolean => code.some((c) => c.file === h.path && h.line >= c.from && h.line <= c.to)
  const scored = found.hits.filter((h) => !shown(h)).flatMap((h) => {
    const rank = symbols.findIndex((s) => holds(h.text, s))
    if (rank < 0) return []
    const s = symbols[rank]
    const score = (definesSymbol(h.text, s) ? 6 : 0) + pathWeight(h.path) + (SECOND_HOP_SYMBOLS - rank) / SECOND_HOP_SYMBOLS
    return [{ ...h, s, score }]
  }).sort((a, b) => b.score - a.score || a.path.localeCompare(b.path) || a.line - b.line)
  const picked: Hit[] = []
  const perFile = new Map<string, number>()
  const perSymbol = new Map<string, number>()
  for (const h of scored) {
    if (picked.length >= SECOND_HOP_LINES) break
    if ((perFile.get(h.path) ?? 0) >= SECOND_HOP_PER_FILE || (perSymbol.get(h.s) ?? 0) >= SECOND_HOP_PER_SYMBOL) continue
    perFile.set(h.path, (perFile.get(h.path) ?? 0) + 1)
    perSymbol.set(h.s, (perSymbol.get(h.s) ?? 0) + 1)
    picked.push(h)
  }
  return { symbols, related: await excerptsAround(picked, read, SECOND_HOP_CONTEXT_LINES, SECOND_HOP_BUDGET) }
}

// ---- neighbours: the columns of the models the excerpts touch -----------------------------------------------------
export const NEIGHBOUR_TABLES = 6
export const NEIGHBOUR_COLUMNS_PER_TABLE = 8
export const NEIGHBOUR_MACHINES = 4
// Words too common in column names to tie a column to the question.
const COMMON_COLUMN_WORDS = new Set('id at by on type status name data metadata config value is has the of'.split(' '))
export type Column = { table: string; column: string; type: string; file: string; line: number }

// create_table blocks of a Rails db/schema.rb.
export function schemaColumns(text: string, file: string): Column[] {
  const out: Column[] = []
  let table: string | null = null
  text.split('\n').forEach((l, i) => {
    const open = /^\s*create_table\s+"([^"]+)"/.exec(l)
    if (open) { table = open[1]; return }
    if (table && /^\s*end\s*$/.test(l)) { table = null; return }
    const col = table ? /^\s*t\.(\w+)\s+"([^"]+)"/.exec(l) : null
    if (col && col[1] !== 'index') out.push({ table: table!, column: col[2], type: col[1], file, line: i + 1 })
  })
  return out
}
// The annotation block of a model file ("# Table name: x" then "#  column  :type").
export function annotationColumns(text: string, file: string): Column[] {
  const lines = text.split('\n')
  const at = lines.findIndex((l) => /^#\s*Table name:\s*\w+/.test(l))
  if (at < 0) return []
  const table = /Table name:\s*(\w+)/.exec(lines[at])![1]
  const out: Column[] = []
  for (let i = at + 1; i < lines.length && lines[i].startsWith('#'); i++) {
    const m = /^#\s+(\w+)\s+:(\w+)/.exec(lines[i])
    if (m) out.push({ table, column: m[1], type: m[2], file, line: i + 1 })
  }
  return out
}
const MODEL_FILE = /(^|\/)app\/models\/(?:concerns\/)?[\w/]+\.rb$/
// Class and table a model file defines: the annotation's table, the first class.
export function modelOf(text: string): { cls: string | null; table: string | null } {
  return { cls: /^\s*class\s+(?:\w+::)*(\w+)/m.exec(text)?.[1] ?? null, table: /^#\s*Table name:\s*(\w+)/m.exec(text)?.[1] ?? null }
}
// "terminals" -> "Terminal", "businesses" -> "Business", "payment_sessions" -> "PaymentSession" (plain English plurals only).
export const classOfTable = (t: string): string => t.replace(/ies$/, 'y').replace(/(ss|x|ch|sh)es$/, '$1').replace(/([^s])s$/, '$1')
  .split('_').map((w) => w[0].toUpperCase() + w.slice(1)).join('')

// Tables touched: model files among the excerpts, the schema table around a hit, a table holding a column named
// like a second-hop name. Columns kept: named like the question or a second-hop name, then the boolean switches.
export async function neighbourColumns(excerpts: CodeExcerpt[], terms: string[], symbols: string[], read: Read): Promise<{ columns: Column[]; classes: string[] }> {
  const schemaText = await read('db/schema.rb')
  const all: Column[] = schemaText ? schemaColumns(schemaText, 'db/schema.rb') : []
  const tables: string[] = []
  const classes: string[] = []
  const touch = (t: string | null): void => { if (t && !tables.includes(t)) tables.push(t) }
  for (const file of new Set(excerpts.map((e) => e.file))) {
    if (!MODEL_FILE.test(file)) continue
    const text = await read(file)
    if (!text) continue
    const { cls, table } = modelOf(text)
    if (cls && !classes.includes(cls)) classes.push(cls)
    touch(table)
    if (!schemaText) all.push(...annotationColumns(text, file))
  }
  for (const e of excerpts.filter((x) => x.file === 'db/schema.rb')) for (const h of e.hits) touch(all.filter((c) => c.line <= h).pop()?.table ?? null)
  for (const s of symbols) for (const c of all.filter((x) => x.column === s.toLowerCase())) touch(c.table)
  const wanted = new Set([...terms, ...symbols.flatMap(wordsOf)].filter((w) => !COMMON_COLUMN_WORDS.has(w)))
  const columns: Column[] = []
  for (const t of tables.slice(0, NEIGHBOUR_TABLES)) {
    const own = all.filter((c) => c.table === t)
    const named = own.filter((c) => symbols.some((s) => s.toLowerCase() === c.column) || wordsOf(c.column).some((w) => wanted.has(w)))
    const switches = own.filter((c) => c.type === 'boolean' && !named.includes(c))
    columns.push(...[...named, ...switches].slice(0, NEIGHBOUR_COLUMNS_PER_TABLE))
    const cls = classOfTable(t)
    if (!classes.includes(cls)) classes.push(cls)
  }
  return { columns, classes }
}

// Where the code branches on the neighbour switches (boolean columns): the lines that make a column change behaviour.
// A column no line branches on stays a stored value (a label, a report field). Columns branched on most go first.
export const COLUMN_USE_COLUMNS = 3
export const COLUMN_USE_LINES = 8
export const COLUMN_USE_PER_COLUMN = 4
export const COLUMN_USE_CONTEXT_LINES = 3
export const COLUMN_USE_BUDGET = 6_000 // characters of excerpt text
export async function columnUses(columns: Column[], shown: CodeExcerpt[], grep: (patterns: string[]) => Promise<AskGrep>, read: Read): Promise<CodeExcerpt[]> {
  const names = [...new Set(columns.filter((c) => c.type === 'boolean').map((c) => c.column))]
  if (!names.length) return []
  const found = await grep(names.map(symbolPattern))
  const inShown = (h: Hit): boolean => shown.some((c) => c.file === h.path && h.line >= c.from && h.line <= c.to)
  const branching = found.hits.filter((h) => !ONE_OFF.test(h.path) && !inShown(h)).flatMap((h) => {
    const column = names.find((n) => holds(h.text, n))
    // a reader method (def direct_shipping?) or a branch; schema and annotation lines are already in COLUMNS
    const reader = !!column && new RegExp(`^\\s*def\\s+${escapeRegex(column)}[?!]?(?![\\w])`).test(h.text)
    return column && (BRANCH.test(h.text) || reader) ? [{ ...h, column, score: (reader ? 6 : 0) + pathWeight(h.path) }] : []
  })
  const count = (n: string): number => branching.filter((h) => h.column === n).length
  const top = names.filter((n) => count(n) > 0).sort((a, b) => count(b) - count(a) || a.localeCompare(b)).slice(0, COLUMN_USE_COLUMNS)
  const picked: Hit[] = []
  for (const n of top) picked.push(...branching.filter((h) => h.column === n).sort((a, b) => b.score - a.score || a.path.localeCompare(b.path) || a.line - b.line).slice(0, COLUMN_USE_PER_COLUMN))
  return excerptsAround(picked.slice(0, COLUMN_USE_LINES), read, COLUMN_USE_CONTEXT_LINES, COLUMN_USE_BUDGET)
}

// ---- which map place owns a file ------------------------------------------------------------------------------------
export const OWNED_PLACES_PER_FILE = 2
// Folder names that say nothing about the domain.
const LAYER_DIRS = new Set('app controllers services models concerns api internal admin public external lib packs db v1 v2'.split(' '))
const stemOf = (f: string): string => (f.split('/').pop() ?? '').replace(/\.[^.]+$/, '').replace(/_(controller|service|resolver|builder|serializer|job|worker|form)$/, '')
// A place drawn from the file itself, a state machine in it or of its model class, else a controller named like it
// (same name, or the file's name starting with it), sharing the most folders and question words.
export function placesOwning(m: ProductModel, file: string, cls: string | null, terms: string[]): string[] {
  const nodes = Object.values(m.nodes).filter((n) => !n.ref && n.id !== m.root)
  const direct = nodes.filter((n) => n.file === file).map((n) => n.id)
  const machines = Object.values(m.machines ?? {}).filter((x) => x.file === file || (cls && x.model === cls)).map((x) => x.id)
  const drawn = nodes.filter((n) => n.machine && machines.includes(n.machine)).map((n) => n.id)
  const own = [...new Set([...direct, ...drawn])]
  if (own.length) return own.slice(0, OWNED_PLACES_PER_FILE)
  const stem = cls ? snakeOf(cls) : stemOf(file)
  const dirs = file.split('/').slice(0, -1).filter((d) => !LAYER_DIRS.has(d))
  const named = nodes.filter((n) => n.file.endsWith('_controller.rb')).map((n) => {
    const s = stemOf(n.file)
    const like = s === stem || stem.startsWith(`${s}_`) || s === `${stem}s` || s === `${stem}es`
    const parts = n.file.split('/')
    return { id: n.id, like, score: dirs.filter((d) => parts.includes(d)).length + terms.filter((t) => parts.includes(t)).length }
  }).filter((x) => x.like).sort((a, b) => b.score - a.score || a.id.localeCompare(b.id))
  return named.slice(0, OWNED_PLACES_PER_FILE).map((x) => x.id)
}
