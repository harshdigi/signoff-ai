// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2

// ER tables for Map β (SIGNOFF-51): a Rails repo's db/schema.rb, read as text (never run).
// - Tables with their columns, primary key and foreign keys.
// - Relations: add_foreign_key, t.references / t.belongs_to, and <singular>_id columns naming a table (inferred).
// - A task's tables: its model files' tables, map entities of kind table, then the tables those relate to.

export type Column = { name: string; type: string; pk: boolean; fk: string | null; nullable: boolean }
export type SchemaTable = { name: string; pk: { name: string; type: string } | null; columns: Column[] }
// from holds the column; many rows of from point at one row of to.
export type RelationKind = 'foreign_key' | 'references' | 'inferred'
export type Relation = { from: string; column: string; to: string; kind: RelationKind }
export type Schema = { tables: SchemaTable[]; relations: Relation[] }

// ---- Rails inflections (ActiveSupport's English rules, last-defined first) --------------------------------------
type Rule = [RegExp, string]
const IRREGULAR: [string, string][] = [['person', 'people'], ['man', 'men'], ['child', 'children'], ['sex', 'sexes'], ['move', 'moves'], ['zombie', 'zombies']]
const UNCOUNTABLE = new Set(['equipment', 'information', 'rice', 'money', 'species', 'series', 'fish', 'sheep', 'jeans', 'police'])
const PLURAL: Rule[] = [
  [/(quiz)$/i, '$1zes'], [/^(oxen)$/i, '$1'], [/^(ox)$/i, '$1en'], [/^(m|l)ice$/i, '$1ice'], [/^(m|l)ouse$/i, '$1ice'],
  [/(matr|vert|ind)(?:ix|ex)$/i, '$1ices'], [/(x|ch|ss|sh)$/i, '$1es'], [/([^aeiouy]|qu)y$/i, '$1ies'], [/(hive)$/i, '$1s'],
  [/(?:([^f])fe|([lr])f)$/i, '$1$2ves'], [/sis$/i, 'ses'], [/([ti])a$/i, '$1a'], [/([ti])um$/i, '$1a'], [/(buffal|tomat)o$/i, '$1oes'],
  [/(bu)s$/i, '$1ses'], [/(alias|status)$/i, '$1es'], [/(octop|vir)i$/i, '$1i'], [/(octop|vir)us$/i, '$1i'], [/^(ax|test)is$/i, '$1es'],
  [/s$/i, 's'], [/$/, 's']
]
const SINGULAR: Rule[] = [
  [/(database)s$/i, '$1'], [/(quiz)zes$/i, '$1'], [/(matr)ices$/i, '$1ix'], [/(vert|ind)ices$/i, '$1ex'], [/^(ox)en/i, '$1'],
  [/(alias|status)(es)?$/i, '$1'], [/(octop|vir)(us|i)$/i, '$1us'], [/^(a)x[ie]s$/i, '$1xis'], [/(cris|test)(is|es)$/i, '$1is'],
  [/(shoe)s$/i, '$1'], [/(o)es$/i, '$1'], [/(bus)(es)?$/i, '$1'], [/^(m|l)ice$/i, '$1ouse'], [/(x|ch|ss|sh)es$/i, '$1'],
  [/(m)ovies$/i, '$1ovie'], [/(s)eries$/i, '$1eries'], [/([^aeiouy]|qu)ies$/i, '$1y'], [/([lr])ves$/i, '$1f'], [/(tive)s$/i, '$1'],
  [/(hive)s$/i, '$1'], [/([^f])ves$/i, '$1fe'], [/(^analy)(sis|ses)$/i, '$1sis'],
  [/((a)naly|(b)a|(d)iagno|(p)arenthe|(p)rogno|(s)ynop|(t)he)(sis|ses)$/i, '$1sis'], [/([ti])a$/i, '$1um'], [/(n)ews$/i, '$1ews'],
  [/(ss)$/i, '$1'], [/s$/i, '']
]
function inflect(word: string, rules: Rule[], irregular: [string, string][]): string {
  if (UNCOUNTABLE.has(word.toLowerCase())) return word
  for (const [from, to] of irregular) if (word.toLowerCase().endsWith(from) && (word.length === from.length || word[word.length - from.length - 1] === '_')) return word.slice(0, -from.length) + to
  const rule = rules.find(([re]) => re.test(word))
  return rule ? word.replace(rule[0], rule[1]) : word
}
export const pluralize = (word: string): string => inflect(word, PLURAL, IRREGULAR)
export const singularize = (word: string): string => inflect(word, SINGULAR, IRREGULAR.map(([s, p]) => [p, s]))
// "LmsOrder" -> "lms_order", "Lms::Order" -> "lms/order"
export const underscore = (name: string): string =>
  name.replace(/::/g, '/').replace(/([A-Z]+)([A-Z][a-z])/g, '$1_$2').replace(/([a-z\d])([A-Z])/g, '$1_$2').toLowerCase()

// ---- schema.rb --------------------------------------------------------------------------------------------------
const NAME = `["':]?([\\w.]+)["']?` // "name", 'name' or :name
const CREATE = new RegExp(`^\\s*create_table\\s+${NAME}(.*?)\\s+do\\s*\\|\\s*\\w+\\s*\\|`)
const COLUMN = new RegExp(`^\\s*\\w+\\.(\\w+)\\s+${NAME}(.*)$`)
const FOREIGN_KEY = new RegExp(`^\\s*add_foreign_key\\s+${NAME}\\s*,\\s*${NAME}(.*)$`)
const opt = (rest: string, key: string): string | null => new RegExp(`\\b${key}:\\s*["':]?([\\w.]+)`).exec(rest)?.[1] ?? null
const NOT_COLUMNS = new Set(['index', 'check_constraint', 'exclusion_constraint', 'unique_constraint'])

export function parseSchema(text: string): Schema {
  const tables: SchemaTable[] = []
  const declared: Relation[] = []
  let table: SchemaTable | null = null
  for (const line of text.split('\n')) {
    const create = CREATE.exec(line)
    if (create) {
      const [, name, rest] = create
      const id = opt(rest, 'id')
      const composite = /primary_key:\s*\[([^\]]*)\]/.exec(rest)?.[1]
      const pkName = composite ? composite.replace(/["':\s]/g, '').split(',').join(', ') : opt(rest, 'primary_key') ?? 'id'
      table = { name, pk: id === 'false' && !composite ? null : { name: pkName, type: id && id !== 'false' ? id : 'bigint' }, columns: [] }
      if (table.pk && !composite) table.columns.push({ name: table.pk.name, type: table.pk.type, pk: true, fk: null, nullable: false })
      tables.push(table)
      continue
    }
    const fk = FOREIGN_KEY.exec(line)
    if (fk) {
      const [, from, to, rest] = fk
      declared.push({ from, column: opt(rest, 'column') ?? `${singularize(to)}_id`, to, kind: 'foreign_key' })
      continue
    }
    if (!table) continue
    if (/^\s*end\s*$/.test(line)) { table = null; continue }
    if (/^\s*\w+\.timestamps\b/.test(line)) {
      for (const c of ['created_at', 'updated_at']) table.columns.push({ name: c, type: 'datetime', pk: false, fk: null, nullable: false })
      continue
    }
    const col = COLUMN.exec(line)
    if (!col || NOT_COLUMNS.has(col[1])) continue
    const [, type, name, rest] = col
    const nullable = !/\bnull:\s*false\b/.test(rest)
    if (type === 'references' || type === 'belongs_to') {
      table.columns.push({ name: `${name}_id`, type: opt(rest, 'type') ?? 'bigint', pk: false, fk: null, nullable })
      if (/\bpolymorphic:\s*true\b/.test(rest)) table.columns.push({ name: `${name}_type`, type: 'string', pk: false, fk: null, nullable })
      else declared.push({ from: table.name, column: `${name}_id`, to: opt(rest, 'to_table') ?? pluralize(name), kind: 'references' })
      continue
    }
    if (table.columns.some((c) => c.name === name)) continue // the primary key, also listed as a column
    table.columns.push({ name, type, pk: false, fk: null, nullable })
  }
  return { tables, relations: relationsOf(tables, declared) }
}

// Declared relations to known tables (a foreign key wins over a reference on the same column), then <singular>_id
// columns that name a known table, unless <singular>_type is there too (polymorphic: the table varies by row).
function relationsOf(tables: SchemaTable[], declared: Relation[]): Relation[] {
  const byName = new Map(tables.map((t) => [t.name, t]))
  const out = new Map<string, Relation>()
  for (const r of [...declared.filter((d) => d.kind === 'foreign_key'), ...declared.filter((d) => d.kind === 'references')]) {
    const key = `${r.from}.${r.column}`
    if (byName.has(r.from) && byName.has(r.to) && !out.has(key)) out.set(key, r)
  }
  for (const t of tables) {
    const names = new Set(t.columns.map((c) => c.name))
    for (const c of t.columns) {
      const stem = /^(\w+)_id$/.exec(c.name)?.[1]
      if (c.pk || !stem || names.has(`${stem}_type`) || out.has(`${t.name}.${c.name}`)) continue
      const to = pluralize(stem)
      if (byName.has(to)) out.set(`${t.name}.${c.name}`, { from: t.name, column: c.name, to, kind: 'inferred' })
    }
  }
  const relations = [...out.values()]
  for (const r of relations) {
    const col = byName.get(r.from)!.columns.find((c) => c.name === r.column)
    if (col) col.fk = r.to
  }
  return relations
}

// ---- which tables a task shows ----------------------------------------------------------------------------------
// A model file's table, by Rails conventions, only when that table is in the schema:
// - self.table_name = "x" (table_name); a subclass of another model: its parent's table (sti);
// - else the namespaced name ("app/models/lms/order.rb" -> lms_orders), then the plain one (orders) (convention).
export type ModelTable = { file: string; table: string; basis: 'table_name' | 'sti' | 'convention' }
const BASE_CLASSES = /^(::)?(ApplicationRecord|ActiveRecord::Base)$/
export function tableOfModel(file: string, source: string, tables: Set<string>): ModelTable | null {
  const rel = /^app\/models\/(.+)\.rb$/.exec(file)?.[1]
  if (!rel || rel.startsWith('concerns/')) return null
  const named = /self\.table_name\s*=\s*["':]([\w.]+)/.exec(source)?.[1]
  if (named) return tables.has(named) ? { file, table: named, basis: 'table_name' } : null
  const parent = /^\s*class\s+[\w:]+\s*<\s*([\w:]+)/m.exec(source)?.[1]
  if (parent && !BASE_CLASSES.test(parent)) {
    const sti = pluralize(underscore(parent.split('::').pop()!))
    if (tables.has(sti)) return { file, table: sti, basis: 'sti' }
  }
  const parts = rel.split('/')
  const plain = pluralize(parts[parts.length - 1])
  const spaced = parts.length > 1 ? pluralize(parts.join('_')) : null
  const table = [spaced, plain].find((t): t is string => !!t && tables.has(t))
  return table ? { file, table, basis: 'convention' } : null
}

// A map entity's table by its name: "orders", "Order", "LmsOrder" or "order.rb".
export function tableNamed(name: string, tables: Set<string>): string | null {
  const stem = name.replace(/\.rb$/, '')
  return [stem, pluralize(underscore(stem))].find((t) => tables.has(t)) ?? null
}

// Seeds (in the schema), then tables one relation away in either direction: declared relations first, then inferred,
// then by name; at most RELATED_TABLES of them, the rest counted in more. Relations: those between shown tables.
export const RELATED_TABLES = 12
export function selectTables(schema: Schema, seeds: string[]): { tables: SchemaTable[]; relations: Relation[]; seeds: string[]; more: number } {
  const byName = new Map(schema.tables.map((t) => [t.name, t]))
  const own = [...new Set(seeds)].filter((s) => byName.has(s)).sort()
  const mine = new Set(own)
  const near = new Map<string, number>() // table -> 0 declared, 1 inferred (lowest wins)
  for (const r of schema.relations) {
    const other = mine.has(r.from) && !mine.has(r.to) ? r.to : mine.has(r.to) && !mine.has(r.from) ? r.from : null
    if (other) near.set(other, Math.min(near.get(other) ?? 1, r.kind === 'inferred' ? 1 : 0))
  }
  const ranked = [...near].sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0])).map(([t]) => t)
  const shown = new Set([...own, ...ranked.slice(0, RELATED_TABLES)])
  return {
    tables: [...shown].map((t) => byName.get(t)!), seeds: own, more: Math.max(0, ranked.length - RELATED_TABLES),
    relations: schema.relations.filter((r) => shown.has(r.from) && shown.has(r.to))
  }
}
