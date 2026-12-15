// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import type { ProductModel, ProductNode } from '../shared/product-map'
import { askedFlowWalk, type WalkStep } from '../shared/product-walk'
import { matchScore } from '../shared/search-score'
import type { AskGrep } from './code-search'
import { columnUses, excerptsAround, modelOf, neighbourColumns, NEIGHBOUR_MACHINES, placesOwning, secondHop, SYMBOL_MAX_FILES, type CodeExcerpt, type Column } from './ask-hops'
import { headlessArgs } from './headless'
import {
  ask, citeHolds, inputHash, lineCache, NO_TOOLS, parseCite, READ_ONLY, savePart, storedPart, type CheckoutReader, type Runner, type Usage
} from './map-claude'
import type { Store } from './store'

// Map β search, "Ask Claude" (SIGNOFF-51): a concept question answered against the map and the checkout.
// - Picked locally first, no tokens: the places, flow-doc sections and code lines that name the question's words.
// - One run with no tools (Sonnet by default, Opus when asked); Claude answers from what it was sent.
// - It lists what it could not find (needsMoreCode); "dig deeper" is a second run with read-only tools.
// - Strict JSON: a malformed answer is rejected whole; a malformed item is dropped and counted.
// - Each cite is looked up: the file is in the checkout and the line (±2) holds the item's symbol.
// - Stored per project under search:<sha1 of model + question> (deep: …:deep); reused while the input (and HEAD) is the same.
export type SearchModel = 'sonnet' | 'opus'
export const SEARCH_MODELS: Record<SearchModel, string> = { sonnet: 'claude-sonnet-5-5', opus: 'claude-opus-5-5' }
export const searchPart = (question: string, model: SearchModel, deep = false): string =>
  `search:${inputHash(`${SEARCH_MODELS[model]}\n${normalizeQuestion(question)}`)}${deep ? ':deep' : ''}`
export const normalizeQuestion = (q: string): string => q.trim().toLowerCase().replace(/\s+/g, ' ')

// ---- the question's words -------------------------------------------------------------------------------------------
// Grammar words are dropped; vague words are dropped alone but kept in joins ("payment flow" -> payment_flow).
const GRAMMAR_WORDS = new Set('a an and are as at be between by can do does for from how i if in into is it its me of on or our show tell that the their then there this to vs was we what when where which who why will with'.split(' '))
const VAGUE_WORDS = new Set('flow flows process work works happen happens explain step steps logic code system'.split(' '))
// context: the vague words the question used; not searched for, but a file path holding one next to a term counts.
export function questionTerms(question: string): { terms: string[]; joins: string[]; context: string[] } {
  const words = normalizeQuestion(question).split(/[^a-z0-9_]+/).filter(Boolean)
  const terms = [...new Set(words.filter((w) => w.length >= 2 && !GRAMMAR_WORDS.has(w) && !VAGUE_WORDS.has(w)))]
  const context = [...new Set(words.filter((w) => VAGUE_WORDS.has(w)))]
  const joins: string[] = []
  words.forEach((w, i) => {
    const next = words[i + 1]
    if (next && !GRAMMAR_WORDS.has(w) && !GRAMMAR_WORDS.has(next)) joins.push(`${w}_${next}`, `${w}${next}`)
  })
  return { terms, joins: [...new Set(joins)], context }
}

// ---- local prefilter: places -----------------------------------------------------------------------------------------
export const TOP_PLACES = 30
const HIT_FILE_BONUS = 30 // a place whose file the code search or a matching doc section points at
export const OWNED_PLACES = 12 // places owning an excerpted file (ask-hops placesOwning), kept ahead of name matches so Claude can name them
// Places that name the question's terms, best first (the root and places shown again are left out).
export function rankPlaces(m: ProductModel, terms: string[], files: Set<string>): { id: string; score: number }[] {
  const best = (texts: (string | null | undefined)[], t: string): number => Math.max(0, ...texts.map((x) => (x ? matchScore(x, t) : 0)))
  return Object.values(m.nodes).filter((n) => n.id !== m.root && !n.ref).map((n) => {
    const own = [n.name, n.component, n.file ? n.file.split('/').pop() : null]
    const said = [n.purpose?.text ?? n.hint, ...n.flows.map((f) => f.action)]
    const score = terms.reduce((sum, t) => sum + Math.max(best(own, t), best(said, t) / 2), 0) + (n.file && files.has(n.file) ? HIT_FILE_BONUS : 0)
    return { id: n.id, score }
  }).filter((x) => x.score > 0).sort((a, b) => b.score - a.score || a.id.localeCompare(b.id))
}
// The top places plus their ancestors (for context), in map order.
export function keptPlaces(m: ProductModel, ranked: { id: string }[]): ProductNode[] {
  const keep = new Set<string>()
  for (const { id } of ranked.slice(0, TOP_PLACES)) for (let n: ProductNode | undefined = m.nodes[id]; n && n.id !== m.root; n = n.parent ? m.nodes[n.parent] : undefined) keep.add(n.id)
  return Object.values(m.nodes).filter((n) => keep.has(n.id) && !n.ref)
}

// ---- local prefilter: code lines -----------------------------------------------------------------------------------
export const CODE_HITS = 40
export const CODE_HITS_PER_FILE = 4
export const CODE_CONTEXT_LINES = 8
export const CODE_EXCERPT_BUDGET = 30_000 // characters of excerpt text
export const PROMPT_BUDGET = 45_000 // bytes of the whole prompt; the lowest-ranked first-hop excerpts go first
export const EXTRA_TERMS = 6
const escapeRegex = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
// What the checkout is searched for: each term starting a word, joins and identifiers from matched places and doc headings anywhere.
export function grepPatterns(terms: string[], joins: string[], identifiers: string[]): string[] {
  return [...terms.map((t) => `(^|[^a-z0-9])${escapeRegex(t)}`), ...[...joins, ...identifiers.slice(0, EXTRA_TERMS)].map(escapeRegex)]
}
// Identifiers (snake_case or CamelCase) holding one of the terms, in the names of matched places and doc headings.
export function identifiersIn(texts: string[], terms: string[]): string[] {
  const ids = texts.flatMap((t) => t.match(/\b(?:[a-z0-9]+_[a-z0-9_]+|[A-Z][a-z0-9]+[A-Z][A-Za-z0-9]+)\b/g) ?? [])
  return [...new Set(ids.filter((x) => x.length >= 5 && terms.some((t) => x.toLowerCase().includes(t))))]
}
export type { CodeExcerpt }
// Best lines first: terms on the line, then terms in the file and its path; a rare term (few files) weighs more.
// A path holding a term and one of the question's vague words ("flow in LMS" -> lms/flow_picker.rb) counts 3x.
// ±CODE_CONTEXT_LINES around each line, merged.
export async function codeExcerpts(hits: AskGrep['hits'], terms: string[], context: string[], read: (file: string) => Promise<string | null>): Promise<CodeExcerpt[]> {
  const on = (text: string): string[] => terms.filter((t) => matchScore(text, t) >= 60)
  const fileTerms = new Map<string, Set<string>>()
  for (const h of hits) for (const t of [...on(h.text), ...on(h.path)]) fileTerms.set(h.path, (fileTerms.get(h.path) ?? new Set()).add(t))
  const files = fileTerms.size
  const rarity = new Map(terms.map((t) => [t, Math.log(1 + files / Math.max(1, [...fileTerms.values()].filter((s) => s.has(t)).length))]))
  const weigh = (ts: Iterable<string>): number => [...ts].reduce((n, t) => n + (rarity.get(t) ?? 0), 0)
  const pathWeight = (p: string): number => weigh(on(p)) * (context.some((w) => p.toLowerCase().includes(w)) ? 3 : 1)
  const scored = hits.map((h) => ({ ...h, score: 3 * weigh(on(h.text)) + 2 * weigh(fileTerms.get(h.path) ?? []) + pathWeight(h.path) }))
    .sort((a, b) => b.score - a.score || a.path.localeCompare(b.path) || a.line - b.line)
  const picked: typeof scored = []
  const perFile = new Map<string, number>()
  for (const h of scored) {
    if (picked.length >= CODE_HITS) break
    if ((perFile.get(h.path) ?? 0) >= CODE_HITS_PER_FILE) continue
    perFile.set(h.path, (perFile.get(h.path) ?? 0) + 1)
    picked.push(h)
  }
  // files in the order of their best line
  return excerptsAround(picked, read, CODE_CONTEXT_LINES, CODE_EXCERPT_BUDGET)
}

// ---- the input -----------------------------------------------------------------------------------------------------
// codeSearch: the tool that found the code lines (git grep when ripgrep is not installed).
// related: definitions and uses of the names next to the code hits (second hop); columns: the touched models' columns.
export type AskInput = {
  question: string; searched: string[]; places: string[]; machines: string[]; docs: string[]; code: CodeExcerpt[]; related: CodeExcerpt[]
  columns: string[]; codeSearch: AskGrep['tool'] | null
}
// A matching flow-doc section; files: this repo's files its anchors point at.
export type AskDoc = { doc: string; heading: string; line: number; text: string; files: string[] }
export type AskSources = {
  docs: (terms: string[]) => AskDoc[]; grep: (patterns: string[]) => Promise<AskGrep>; read: (file: string) => Promise<string | null>
}
const oneLine = (s: string | null | undefined): string => (s ?? '').replace(/\s+/g, ' ').replace(/\|/g, '/').trim()
const machineLine = (x: NonNullable<ProductModel['machines']>[string]): string =>
  `${x.id} (${x.model}.${x.column}, ${x.file}:${x.line}): states ${x.states.map((s) => s.name).join(', ')}; events ${x.events.map((e) => e.name).join(', ')}`
const columnLine = (c: Column): string => `${c.table}.${c.column} ${c.type} (${c.file}:${c.line})`
export async function askInput(m: ProductModel, question: string, src: AskSources): Promise<AskInput> {
  const { terms, joins, context } = questionTerms(question)
  const docs = src.docs(terms)
  const named = rankPlaces(m, terms, new Set()).slice(0, TOP_PLACES).map((r) => m.nodes[r.id])
  const patterns = grepPatterns(terms, joins, identifiersIn([...named.map((n) => n.component ?? ''), ...docs.map((d) => d.heading)], terms))
  const grep = await src.grep(patterns)
  const code = await codeExcerpts(grep.hits, terms, context, src.read)
  const rareTerms = terms.filter((t) => new Set(grep.hits.filter((h) => matchScore(h.text, t) >= 60).map((h) => h.path)).size <= SYMBOL_MAX_FILES)
  const { symbols, related } = await secondHop(code, rareTerms, src.grep, src.read)
  const { columns, classes } = await neighbourColumns([...code, ...related], terms, symbols, src.read)
  related.push(...await columnUses(columns, [...code, ...related], src.grep, src.read))
  const owners = new Set<string>()
  for (const file of new Set([...code, ...related].map((c) => c.file))) {
    const text = file.endsWith('.rb') ? await src.read(file) : null
    for (const id of placesOwning(m, file, text ? modelOf(text).cls : null, terms)) owners.add(id)
  }
  for (const cls of classes) for (const id of placesOwning(m, '', cls, terms)) owners.add(id)
  const files = new Set([...code, ...related].map((c) => c.file).concat(docs.flatMap((d) => d.files)))
  const owned = [...owners].slice(0, OWNED_PLACES)
  const kept = keptPlaces(m, [...owned.map((id) => ({ id })), ...rankPlaces(m, terms, files).filter((r) => !owned.includes(r.id))])
  const machineIds = new Set(kept.map((n) => n.machine).filter(Boolean))
  const neighbours = Object.values(m.machines ?? {}).filter((x) => !machineIds.has(x.id) && classes.includes(x.model)).slice(0, NEIGHBOUR_MACHINES)
  const input: AskInput = {
    question: question.trim(),
    searched: [...patterns, ...symbols],
    places: kept.map((n) => [n.id, oneLine(n.name), n.file ? `${n.file}:${n.line}` : '', oneLine(n.purpose?.text ?? n.hint)].join(' | ')),
    machines: [...Object.values(m.machines ?? {}).filter((x) => machineIds.has(x.id)), ...neighbours].map(machineLine),
    docs: docs.map((d) => `--- ${d.doc}:${d.line} ${d.heading}\n${d.text}`),
    code,
    related,
    columns: columns.map(columnLine),
    codeSearch: grep.tool
  }
  // over budget: the lowest-ranked first-hop excerpts go first, then the second hop's
  while (Buffer.byteLength(askPrompt(input)) > PROMPT_BUDGET && (input.code.length || input.related.length)) {
    if (input.code.length) input.code = input.code.slice(0, -1)
    else input.related = input.related.slice(0, -1)
  }
  return input
}

const excerptBlock = (c: CodeExcerpt): string => `--- ${c.file}:${c.from}-${c.to}\n${c.text}`
// digDeeper: what the first run could not find; the run may then read the checkout.
export function askPrompt(i: AskInput, digDeeper: string[] | null = null): string {
  return [
    `Question about this codebase: "${i.question}"`,
    'Answer it for someone who does not read code.',
    digDeeper
      ? `You may use Read, Grep and Glob in this checkout; nothing else. A first pass could not find: ${digDeeper.join('; ')}. Look for those first.`
      : 'You have no tools: answer only from the PLACES, STATE MACHINES, COLUMNS, FLOW DOC SECTIONS, CODE and RELATED CODE below.',
    "The question's words may not be the code's words. Find what they map to in the code (columns, methods, classes,",
    `routes, states), say which words the code never names, and mark anything you did not ${digDeeper ? 'read in the code' : 'see below'} as inferred.`,
    'Name what decides the behaviour in code: the switch, column or method that the code branches on. Keep apart',
    '"reporting or labels" (a flag that is stored, shown or reported) from "what changes behaviour" (what the code checks',
    'to take one path or another). Say which is which. A column no shown line branches on is likely a stored label (inferred).',
    '',
    'PLACES on the map that match the question (id | name | file:line | hint). Use only these ids:',
    ...i.places,
    ...(i.machines.length ? ['', 'STATE MACHINES (id (model.column, file:line): states; events):', ...i.machines] : []),
    ...(i.docs.length ? ['', 'FLOW DOC SECTIONS (hand-written docs of how the product works; may be out of date):', ...i.docs] : []),
    ...(i.columns.length ? ['', 'COLUMNS of the models involved (table.column type (file:line)):', ...i.columns] : []),
    ...(i.code.length ? ['', `CODE (lines found by searching the checkout; each line is "number| code"):`, ...i.code.map(excerptBlock)] : []),
    ...(i.related.length ? ['', 'RELATED CODE (where the names in CODE are defined and used, and where the code branches on the COLUMNS):', ...i.related.map(excerptBlock)] : []),
    '',
    'Rules:',
    `- answer: 2 to 8 short plain-words points. basis "found" when you ${digDeeper ? 'read it in the code' : 'saw it in CODE'}, else "inferred".`,
    `- Every cite is file:line of a line ${digDeeper ? 'you read' : 'shown in CODE, RELATED CODE or COLUMNS'}; symbol is an identifier written within 2 lines of each cite.`,
    '- places: every map place this concerns (ids from PLACES only; name at least the ones whose files you cite), why in a few words.',
    '- flow: when the question asks how something goes, the ordered steps (label in plain words; condition: what must',
    '  hold to move to this step, or null; node: a PLACES id or null). Else null.',
    '- notInCode: each question word the code never names, with what it likely maps to ("PUP: not in code; likely X").',
    `- needsMoreCode: what you needed but ${digDeeper ? 'could not find' : 'CODE did not show'} ("where X is sent to the bank"); [] when nothing.`,
    'Reply with ONLY this JSON between <map> and </map>:',
    '{ "answer": [ { "text": "", "basis": "found", "cites": ["file:line"], "symbol": "" } ],',
    '  "places": [ { "id": "", "why": "", "cites": ["file:line"], "symbol": "" } ],',
    '  "flow": null or { "title": "", "steps": [ { "label": "", "condition": null, "node": null, "cites": ["file:line"], "symbol": "" } ] },',
    '  "notInCode": [ "" ], "needsMoreCode": [ "" ] }'
  ].join('\n')
}

// ---- the checked answer ---------------------------------------------------------------------------------------------
// checked: every cite holds (points, places); a step is unchecked only when all its cites fail.
export type AnswerPoint = { text: string; basis: 'found' | 'inferred'; cites: string[]; checked: boolean; failed: string[] }
export type AnswerPlace = { id: string; why: string; cites: string[]; checked: boolean; failed: string[] }
export type AnswerStep = { label: string; condition: string | null; node: string | null; cites: string[]; checked: boolean; failed: string[] }
export type AnswerFlow = { title: string; steps: AnswerStep[] }
// dropped: items left out (unknown place ids, malformed items); usage: the run that wrote it; sent: what it was given.
export type SentSize = { promptBytes: number; places: number; excerpts: number; docSections: number; codeSearch: AskGrep['tool'] | null }
export type SearchAnswer = {
  question: string; answer: AnswerPoint[]; places: AnswerPlace[]; flow: AnswerFlow | null; notInCode: string[]; needsMoreCode: string[]
  dropped: { unknownPlaces: number; malformed: number }; usage: Usage | null; writtenAt: string; model: SearchModel; deep: boolean; sent: SentSize
}
type Lines = (file: string) => Promise<string[] | null>

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null)
// Cites as given: strings that parse as file:line; anything else makes the item malformed.
const citesOf = (v: unknown): string[] | null => (Array.isArray(v) && v.every((c) => typeof c === 'string' && !!parseCite(c)) ? (v as string[]).map((c) => c.trim()) : null)
async function failing(cites: string[], symbol: string | null, lines: Lines): Promise<string[]> {
  const out: string[] = []
  for (const c of cites) if (!symbol || !(await citeHolds(c, [symbol], lines))) out.push(c)
  return out
}

export async function checkAnswer(raw: unknown, question: string, ids: Set<string>, lines: Lines): Promise<Omit<SearchAnswer, 'usage' | 'writtenAt' | 'model' | 'deep' | 'sent'>> {
  if (!isObj(raw) || !Array.isArray(raw.answer) || !Array.isArray(raw.places) || !Array.isArray(raw.notInCode) || !('flow' in raw) || (raw.flow !== null && !isObj(raw.flow)))
    throw new Error('Claude did not answer in the asked shape (answer, places, flow, notInCode)')
  const dropped = { unknownPlaces: 0, malformed: 0 }
  const answer: AnswerPoint[] = []
  for (const p of raw.answer) {
    const text = isObj(p) ? str(p.text) : null
    const cites = isObj(p) ? citesOf(p.cites) : null
    if (!isObj(p) || !text || !cites || (p.basis !== 'found' && p.basis !== 'inferred')) { dropped.malformed++; continue }
    const failed = await failing(cites, str(p.symbol), lines)
    answer.push({ text, basis: p.basis, cites, checked: cites.length > 0 && !failed.length, failed })
  }
  const places: AnswerPlace[] = []
  for (const p of raw.places) {
    const id = isObj(p) ? str(p.id) : null
    const cites = isObj(p) ? citesOf(p.cites) : null
    if (!isObj(p) || !id || !cites) { dropped.malformed++; continue }
    if (!ids.has(id)) { dropped.unknownPlaces++; continue }
    if (places.some((x) => x.id === id)) continue
    const failed = await failing(cites, str(p.symbol), lines)
    places.push({ id, why: str(p.why) ?? '', cites, checked: cites.length > 0 && !failed.length, failed })
  }
  let flow: AnswerFlow | null = null
  if (isObj(raw.flow)) {
    const title = str(raw.flow.title)
    if (!title || !Array.isArray(raw.flow.steps)) throw new Error('Claude answered a flow with no title or steps')
    const steps: AnswerStep[] = []
    for (const s of raw.flow.steps) {
      const label = isObj(s) ? str(s.label) : null
      const cites = isObj(s) ? citesOf(s.cites) : null
      if (!isObj(s) || !label || !cites || (s.condition !== null && s.condition !== undefined && typeof s.condition !== 'string')) { dropped.malformed++; continue }
      let node = str(s.node)
      if (node && !ids.has(node)) { dropped.unknownPlaces++; node = null }
      const failed = await failing(cites, str(s.symbol), lines)
      steps.push({ label, condition: str(s.condition), node, cites, checked: cites.length > failed.length, failed })
    }
    flow = steps.length ? { title, steps } : null
  }
  const notInCode = raw.notInCode.filter((t): t is string => !!str(t)).map((t) => t.trim())
  dropped.malformed += raw.notInCode.length - notInCode.length
  // needsMoreCode is optional: an answer without it needs nothing more
  const asked = Array.isArray(raw.needsMoreCode) ? raw.needsMoreCode : []
  const needsMoreCode = asked.filter((t): t is string => !!str(t)).map((t) => t.trim())
  dropped.malformed += asked.length - needsMoreCode.length
  return { question, answer, places, flow, notInCode, needsMoreCode, dropped }
}

// ---- one question ---------------------------------------------------------------------------------------------------
// fromStore: reused (no run). steps: the flow as walkthrough steps, for Run.
export type Asked = { answer: SearchAnswer; fromStore: boolean; steps: WalkStep[] }
const flowWalk = (m: ProductModel, f: AnswerFlow | null): WalkStep[] =>
  askedFlowWalk(m, (f?.steps ?? []).map((s) => ({ ...s, at: parseCite(s.cites.find((c) => !s.failed.includes(c)) ?? s.cites[0] ?? '') })))
export type AskOptions = { model: SearchModel; deep: boolean }
export const DEEP_PASS_BUDGET_USD = 0.3
// deep: needs the stored first answer (same model) and its needsMoreCode; read-only tools, no turn cap (see below).
export async function askMap(db: Store, project: string, m: ProductModel, input: AskInput, head: string, io: CheckoutReader, run: Runner, o: AskOptions): Promise<Asked> {
  const first = o.deep ? storedPart<SearchAnswer>(db, project, searchPart(input.question, o.model))?.body : null
  if (o.deep && !first?.needsMoreCode.length) throw new Error('Nothing to dig deeper for: ask the question first, and only when Claude says it needs more code.')
  const digDeeper = first?.needsMoreCode ?? null
  const prompt = askPrompt(input, digDeeper)
  const part = searchPart(input.question, o.model, o.deep)
  // the same question however it is typed (case, spaces) is the same input
  const hash = inputHash(`${askPrompt({ ...input, question: normalizeQuestion(input.question) }, digDeeper)}\nMODEL ${SEARCH_MODELS[o.model]}\nHEAD ${head}`)
  const kept = storedPart<SearchAnswer>(db, project, part)
  if (kept && kept.hash === hash) return { answer: kept.body, fromStore: true, steps: flowWalk(m, kept.body.flow) }
  // claude has no --max-turns flag (claude --help, 2.1.335); the deep run is capped by cost instead (--max-budget-usd, 2.1.341)
  const tools = o.deep ? { ...READ_ONLY, maxBudgetUsd: DEEP_PASS_BUDGET_USD } : { disallow: NO_TOOLS }
  const { value, usage } = await ask(db, project, part, headlessArgs(prompt, { ...tools, model: SEARCH_MODELS[o.model], output: 'json' }), run)
  const checked = await checkAnswer(value, input.question, new Set(Object.keys(m.nodes)), lineCache(io))
  const sent: SentSize = { promptBytes: Buffer.byteLength(prompt), places: input.places.length, excerpts: input.code.length + input.related.length, docSections: input.docs.length, codeSearch: input.codeSearch }
  const answer: SearchAnswer = { ...checked, usage, writtenAt: new Date().toISOString(), model: o.model, deep: o.deep, sent }
  savePart(db, project, part, hash, answer)
  return { answer, fromStore: false, steps: flowWalk(m, answer.flow) }
}
