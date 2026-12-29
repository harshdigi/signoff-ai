// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { execFileSync } from 'child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { describe, expect, it, vi } from 'vitest'
import { openStore, type Store } from '../store'
import { askInput, askMap, askPrompt, checkAnswer, codeExcerpts, CODE_EXCERPT_BUDGET, DEEP_PASS_BUDGET_USD, CODE_HITS, CODE_HITS_PER_FILE, questionTerms, searchPart, TOP_PLACES, type AskSources, type SearchAnswer } from '../map-ask'
import { grepForAsk } from '../code-search'
import { lineCache, NO_TOOLS, storedPart, usageTotals, type CheckoutReader, type Runner } from '../map-claude'
import { searchDocs } from '../flows'
import type { ProductModel, ProductNode } from '../../shared/product-map'
import { askedFlowScene, highlightIn, localSearch, matchScore } from '../../renderer/src/ide/map-search'
import type { ProductModel as ViewModel } from '../../renderer/src/ide/product-view'

// SIGNOFF-51: Map β search. Local search over the map; Ask Claude checked, stored per question, usage recorded. Fake runner only.
const tmpStore = (): Store => openStore(join(mkdtempSync(join(tmpdir(), 'map-ask-')), 'board.db'))
const P = '/code/shop'
const node = (id: string, name: string, parent: string | null, file: string, o: Partial<ProductNode> = {}): ProductNode => ({
  id, name, nameFrom: 'component', nameAt: { file, line: 1 }, component: null, file, line: 1, basis: 'verified', parent, children: [], ref: null, entry: null,
  flows: [], uses: [], navigates: [], purpose: null, hint: null, ...o
})
const MODEL: ProductModel = {
  reader: 'rails', root: 'app', skipped: [], notes: [],
  nodes: {
    app: node('app', 'App', null, '', { children: ['lms', 'biz'] }),
    lms: node('lms', 'LMS', 'app', 'app/controllers/lms_controller.rb', { children: ['restock'], hint: 'weekly restockings' }),
    restock: node('restock', 'Restocking', 'lms', 'app/models/restocking.rb', { machine: 'Restocking', flows: [{ id: 'f1', action: 'POST /api/lms/restockings', via: null, steps: [], files: [], fns: [], calls: 0 }] }),
    biz: node('biz', 'Businesses', 'app', 'app/models/business.rb', { component: 'BusinessesController' })
  },
  machines: {
    Restocking: {
      id: 'Restocking', model: 'Restocking', name: null, column: 'status', file: 'app/models/restocking.rb', line: 3,
      states: [{ name: 'created', initial: true, at: { file: 'app/models/restocking.rb', line: 4 } }, { name: 'settled', initial: false, at: { file: 'app/models/restocking.rb', line: 5 } }],
      events: [{ name: 'settle', at: { file: 'app/models/restocking.rb', line: 6 }, transitions: [{ from: ['created'], to: 'settled', guard: null, at: { file: 'app/models/restocking.rb', line: 7 } }], effects: [] }],
      triggers: [], writes: []
    }
  }
}
const FILES: Record<string, string> = {
  'app/models/business.rb': 'class Business\n  enum tpl_model: { direct: 0, partner: 1 }\n  belongs_to :merchant\nend\n',
  'app/models/restocking.rb': 'class Restocking\n  include AASM\n  aasm column: :status do\n    state :created, initial: true\n    state :settled\n    event :settle do\n      transitions from: :created, to: :settled\n    end\n  end\nend\n'
}
const io: CheckoutReader = { read: async (f) => FILES[f] ?? null, stat: async (f) => (FILES[f] ? { size: FILES[f].length, mtimeMs: 1 } : null) }
const reply = (body: unknown, usage = { input_tokens: 1000, cache_read_input_tokens: 200, output_tokens: 300 }, cost = 0.12): string =>
  JSON.stringify({ type: 'result', is_error: false, result: `<map>${JSON.stringify(body)}</map>`, usage, total_cost_usd: cost })
const fakeRunner = (...outs: string[]): Runner & { calls: string[][] } => {
  const calls: string[][] = []
  const run = vi.fn(async (args: string[]) => { calls.push(args); return { code: 0, out: outs[Math.min(calls.length - 1, outs.length - 1)] } })
  return Object.assign(run, { calls })
}
const ANSWER = {
  answer: [
    { text: 'TPL is the business column tpl_model.', basis: 'found', cites: ['app/models/business.rb:2'], symbol: 'tpl_model' },
    { text: 'A restocking settles after the bank confirms.', basis: 'inferred', cites: ['app/models/business.rb:4'], symbol: 'settle' }
  ],
  places: [
    { id: 'biz', why: 'holds tpl_model', cites: ['app/models/business.rb:2'], symbol: 'tpl_model' },
    { id: 'ghost', why: 'not on the map', cites: ['app/models/business.rb:2'], symbol: 'tpl_model' }
  ],
  flow: { title: 'LMS restocking', steps: [
    { label: 'Business picks a TPL model', condition: null, node: 'biz', cites: ['app/models/business.rb:2'], symbol: 'tpl_model' },
    { label: 'Restocking settles', condition: 'bank says paid', node: 'restock', cites: ['app/models/restocking.rb:7', 'nope.rb:1'], symbol: 'settled' },
    { label: 'PUP is told', condition: 'settled', node: 'nowhere', cites: ['nope.rb:3'], symbol: 'pup' }
  ] },
  notInCode: ['PUP: not in code; likely the partner bank (inferred)']
}

describe('local search', () => {
  const m = MODEL as unknown as ViewModel
  it('scores exact over prefix over word start over inside over scattered words', () => {
    expect(['restocking', 'restockings', 'lms restocking', 'xrestockingx', 'restocking of lms'].map((t) => matchScore(t, 'restocking'))).toEqual([100, 80, 60, 40, 80])
    expect([matchScore('lms weekly restocking', 'lms restock'), matchScore('LMS for restocking', 'lms restocking'), matchScore('x', 'lms')]).toEqual([20, 20, 0])
  })
  it('matches places, files, routes, states and doc sections; picking goes to the view the place is drawn in', () => {
    const hits = localSearch(m, 'restock', [{ doc: 'lms/restock.md', heading: 'Restock flow', line: 3, text: 'Restock flow', files: ['app/models/restocking.rb'] }])
    expect(hits.map((h) => [h.kind, h.label, h.target])).toEqual([
      ['place', 'Restocking', { zoom: { level: 'feature', node: 'restock' }, pick: null }],
      ['file', 'app/models/restocking.rb', { zoom: { level: 'feature', node: 'restock' }, pick: null }],
      ['doc', 'Restock flow', { zoom: { level: 'feature', node: 'restock' }, pick: null }],
      ['route', 'POST /api/lms/restockings', { zoom: { level: 'flow', node: 'restock', flow: 'POST /api/lms/restockings' }, pick: null }]
    ])
    expect(localSearch(m, 'settled', []).map((h) => [h.kind, h.label, h.target])).toEqual([['state', 'settled', { zoom: { level: 'feature', node: 'restock' }, pick: 'st:settled' }]])
    expect(localSearch(m, 'businessescontroller', []).map((h) => [h.kind, h.target])).toEqual([['file', { zoom: { level: 'app' }, pick: 'p:biz' }]])
    expect(localSearch(m, 'r', [])).toEqual([])
  })
  it('flow docs: heading matches first, then a line holding every word, with the section anchors', () => {
    const dir = mkdtempSync(join(tmpdir(), 'docs-'))
    mkdirSync(join(dir, 'lms'))
    writeFileSync(join(dir, 'lms', 'tpl.md'), '# TPL model\nSee `app/models/business.rb:2`.\n## Settlement\nThe TPL pays out after settlement.\n')
    expect(searchDocs(dir, ['tpl']).map((h) => [h.doc, h.heading, h.line, h.text, h.anchors.map((a) => a.file)])).toEqual([
      ['lms/tpl.md', 'TPL model', 1, 'TPL model', ['app/models/business.rb']],
      ['lms/tpl.md', 'Settlement', 4, 'The TPL pays out after settlement.', []]
    ])
  })
})

// Sources with no docs and a grep that finds nothing, unless given.
const sources = (o: Partial<AskSources> = {}): AskSources => ({ docs: () => [], grep: async () => ({ tool: 'git grep', hits: [], truncated: false }), read: io.read, ...o })
const argOf = (args: string[], flag: string): string | null => (args.includes(flag) ? args[args.indexOf(flag) + 1] : null)
const SONNET = { model: 'sonnet' as const, deep: false }

describe('Ask Claude: what is sent', () => {
  it('the question words: grammar and vague words dropped, adjacent words joined', () => {
    expect(questionTerms('TPL and PUP flow in LMS')).toEqual({ terms: ['tpl', 'pup', 'lms'], joins: ['pup_flow', 'pupflow'], context: ['flow'] })
  })
  it('prefilter: keeps the top places that name the question (plus their ancestors) and drops unrelated ones', async () => {
    const nodes: Record<string, ProductNode> = { app: node('app', 'App', null, '', { children: ['lms', 'other'] }), lms: node('lms', 'LMS', 'app', 'app/lms.rb') }
    for (let i = 0; i < TOP_PLACES + 10; i++) nodes[`r${i}`] = node(`r${i}`, `Restocking step ${i}`, 'lms', `app/r${i}.rb`)
    nodes.other = node('other', 'Payroll', 'app', 'app/payroll.rb')
    const m: ProductModel = { ...MODEL, nodes, machines: {} }
    const input = await askInput(m, 'restocking in LMS', sources())
    const ids = input.places.map((p) => p.split(' | ')[0])
    expect(ids).toContain('lms')
    expect(ids).not.toContain('other')
    expect(ids.filter((id) => id.startsWith('r')).length).toBe(TOP_PLACES - 1) // lms itself ranks among the top
  })
  it("the prompt holds the matching places, only their machines, doc sections and code excerpts; it gives no tools", async () => {
    const grep = vi.fn(async () => ({ tool: 'rg' as const, hits: [{ path: 'app/models/business.rb', line: 2, text: '  enum tpl_model: { direct: 0, partner: 1 }' }], truncated: false }))
    const input = await askInput(MODEL, '  TPL and PUP flow in LMS ', sources({
      grep, docs: (terms) => (terms.includes('tpl') ? [{ doc: 'lms/tpl.md', heading: 'TPL model', line: 1, text: 'TPL is a business setting.', files: ['app/models/business.rb'] }] : [])
    }))
    const prompt = askPrompt(input)
    expect(prompt).toContain('Question about this codebase: "TPL and PUP flow in LMS"')
    expect(prompt).toContain('You have no tools')
    expect(prompt).toContain('lms | LMS | app/controllers/lms_controller.rb:1 | weekly restockings')
    expect(prompt).toContain('biz | Businesses | app/models/business.rb:1 | ') // its file is in the code excerpts
    expect(prompt).toContain('Restocking (Restocking.status, app/models/restocking.rb:3)') // its place's route names lms
    expect(prompt).toContain('--- lms/tpl.md:1 TPL model\nTPL is a business setting.')
    expect(prompt).toContain('--- app/models/business.rb:1-5\n1| class Business\n2|   enum tpl_model: { direct: 0, partner: 1 }')
    expect(prompt).not.toContain('app | App')
    expect(grep.mock.calls[0]).toEqual([['(^|[^a-z0-9])tpl', '(^|[^a-z0-9])pup', '(^|[^a-z0-9])lms', 'pup_flow', 'pupflow']])
    expect([input.codeSearch, input.code.length, input.docs.length]).toEqual(['rg', 1, 1])
  })
  it('code excerpts: at most CODE_HITS lines, CODE_HITS_PER_FILE per file, within the byte budget, best files first', async () => {
    const files: Record<string, string> = {}
    const hits: { path: string; line: number; text: string }[] = []
    for (let f = 0; f < 30; f++) {
      files[`app/f${f}.rb`] = Array.from({ length: 400 }, (_, i) => `line ${i + 1} ${'x'.repeat(150)} tpl`).join('\n')
      for (let l = 20; l <= 380; l += 40) hits.push({ path: `app/f${f}.rb`, line: l, text: f === 7 ? 'tpl pup' : 'tpl' })
    }
    const out = await codeExcerpts(hits, ['tpl', 'pup'], [], async (f) => files[f] ?? null)
    const bytes = out.reduce((n, c) => n + c.text.length, 0)
    expect(out[0].file).toBe('app/f7.rb')
    expect(out.filter((c) => c.file === 'app/f7.rb').length).toBe(CODE_HITS_PER_FILE)
    expect(new Set(out.map((c) => c.file)).size).toBeLessThanOrEqual(CODE_HITS / CODE_HITS_PER_FILE)
    expect(bytes).toBeLessThanOrEqual(CODE_EXCERPT_BUDGET)
    expect(out[0].text.split('\n')[0]).toMatch(/^12\| line 12 x+/) // ±8 lines around line 20
  })
  it('code search (git grep, no ripgrep) leaves out specs, tests, vendor, node_modules and log', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ask-grep-'))
    const put = (f: string, t: string): void => { mkdirSync(join(dir, f, '..'), { recursive: true }); writeFileSync(join(dir, f), t) }
    for (const f of ['app/models/tpl.rb', 'spec/models/tpl_spec.rb', 'app/models/tpl_spec.rb', 'test/tpl_test.rb', 'vendor/gems/tpl.rb', 'node_modules/x/tpl.js', 'log/tpl.log', 'web/tpl.test.ts']) put(f, 'TPL here\n')
    put('app/models/other.rb', 'no match; atsp is not a word start\n')
    execFileSync('git', ['init', '-q'], { cwd: dir })
    execFileSync('git', ['add', '-A'], { cwd: dir }) // git grep reads tracked files only
    const found = await grepForAsk(dir, ['(^|[^a-z0-9])tpl'], null)
    expect([found.tool, found.hits.map((h) => `${h.path}:${h.line}`)]).toEqual(['git grep', ['app/models/tpl.rb:1']])
  })
})

describe('Ask Claude: the run', () => {
  it('rejects a malformed answer; drops malformed items and unknown place ids, counted', async () => {
    const lines = lineCache(io)
    const ids = new Set(Object.keys(MODEL.nodes))
    await expect(checkAnswer({ answer: [] }, 'q', ids, lines)).rejects.toThrow(/asked shape/)
    await expect(checkAnswer({ answer: [], places: [], notInCode: [], flow: { steps: [] } }, 'q', ids, lines)).rejects.toThrow(/no title/)
    const a = await checkAnswer({ answer: [{ text: 'x', basis: 'maybe', cites: [] }, { text: 'y', basis: 'found', cites: ['no-line'] }], places: [{ id: 'ghost', cites: [] }, 'biz'], flow: null, notInCode: ['ok', 3], needsMoreCode: ['where PUP is paid', 4] }, 'q', ids, lines)
    expect([a.answer, a.places, a.notInCode, a.needsMoreCode, a.dropped]).toEqual([[], [], ['ok'], ['where PUP is paid'], { unknownPlaces: 1, malformed: 5 }])
  })
  it('checks cites: points and places need every cite to hold; a flow step is unchecked only when all fail', async () => {
    const a = await checkAnswer(ANSWER, 'q', new Set(Object.keys(MODEL.nodes)), lineCache(io))
    expect(a.answer.map((p) => [p.basis, p.checked, p.failed])).toEqual([['found', true, []], ['inferred', false, ['app/models/business.rb:4']]])
    expect(a.places.map((p) => [p.id, p.checked])).toEqual([['biz', true]])
    expect(a.flow!.steps.map((s) => [s.node, s.checked, s.failed])).toEqual([['biz', true, []], ['restock', true, ['nope.rb:1']], [null, false, ['nope.rb:3']]])
    expect([a.dropped, a.needsMoreCode]).toEqual([{ unknownPlaces: 2, malformed: 0 }, []])
  })
  it('one run with no tools on Sonnet, stored by question, model and HEAD: asked again, zero runs; Opus is its own answer', async () => {
    const db = tmpStore()
    const run = fakeRunner(reply(ANSWER))
    const input = await askInput(MODEL, 'TPL and PUP flow in LMS', sources())
    const first = await askMap(db, P, MODEL, input, 'abc', io, run, SONNET)
    const again = await askMap(db, P, MODEL, await askInput(MODEL, 'tpl  and pup FLOW in lms', sources()), 'abc', io, run, SONNET)
    expect([first.fromStore, again.fromStore, run.calls.length]).toEqual([false, true, 1])
    expect(again.answer).toEqual(first.answer)
    expect(first.answer.usage).toEqual({ input: 1200, output: 300, costUsd: 0.12 })
    expect([first.answer.model, first.answer.deep, first.answer.sent.places, first.answer.sent.codeSearch]).toEqual(['sonnet', false, input.places.length, 'git grep'])
    const args = run.calls[0]
    expect([argOf(args, '--allowedTools'), argOf(args, '--disallowedTools'), argOf(args, '--model'), argOf(args, '--output-format')]).toEqual([null, NO_TOOLS.join(','), 'claude-sonnet-5-5', 'json'])
    expect(storedPart(db, P, searchPart('TPL and PUP flow in LMS', 'sonnet'))?.body).toEqual(first.answer)
    expect(usageTotals(db, P)).toEqual({ runs: 1, input: 1200, output: 300, costUsd: 0.12, unknown: 0 })
    const opus = await askMap(db, P, MODEL, input, 'abc', io, run, { model: 'opus', deep: false })
    expect([opus.fromStore, run.calls.length, argOf(run.calls[1], '--model'), searchPart('q', 'opus') === searchPart('q', 'sonnet')]).toEqual([false, 2, 'claude-opus-5-5', false])
    await askMap(db, P, MODEL, input, 'def', io, run, SONNET)
    expect([run.calls.length, usageTotals(db, P).runs]).toEqual([3, 3])
  })
  it('digging deeper: only after an answer that needs more code; read-only tools, stored apart', async () => {
    const db = tmpStore()
    const input = await askInput(MODEL, 'TPL and PUP flow in LMS', sources())
    const deep = { model: 'sonnet' as const, deep: true }
    await expect(askMap(db, P, MODEL, input, 'abc', io, fakeRunner(reply(ANSWER)), deep)).rejects.toThrow(/Nothing to dig deeper/)
    const run = fakeRunner(reply({ ...ANSWER, needsMoreCode: ['where PUP payouts start'] }), reply(ANSWER))
    await askMap(db, P, MODEL, input, 'abc', io, run, SONNET)
    const dug = await askMap(db, P, MODEL, input, 'abc', io, run, deep)
    const args = run.calls[1]
    expect([argOf(args, '--allowedTools'), argOf(args, '--disallowedTools'), argOf(args, '--model')]).toEqual(['Read,Grep,Glob', 'Bash,Edit,Write,MultiEdit,NotebookEdit,WebFetch,WebSearch,Task', 'claude-sonnet-5-5'])
    expect(args.includes('--max-turns')).toBe(false) // claude 2.1.335 has no such flag
    expect(argOf(args, '--max-budget-usd')).toBe(String(DEEP_PASS_BUDGET_USD))
    expect(argOf(run.calls[0], '--max-budget-usd')).toBe(null) // the first pass has no tools, so no cap
    expect(args[args.indexOf('-p') + 1]).toContain('A first pass could not find: where PUP payouts start.')
    expect([dug.answer.deep, storedPart(db, P, searchPart('TPL and PUP flow in LMS', 'sonnet', true))?.body]).toEqual([true, dug.answer])
    expect(storedPart<SearchAnswer>(db, P, searchPart('TPL and PUP flow in LMS', 'sonnet'))?.body.needsMoreCode).toEqual(['where PUP payouts start'])
  })
  it("a malformed reply is recorded as a failed run and nothing is stored", async () => {
    const db = tmpStore()
    await expect(askMap(db, P, MODEL, await askInput(MODEL, 'q?', sources()), 'abc', io, fakeRunner(reply({ nope: 1 })), SONNET)).rejects.toThrow(/asked shape/)
    expect([usageTotals(db, P).runs, storedPart(db, P, searchPart('q?', 'sonnet'))]).toEqual([1, null])
  })
  it('the synthesized flow becomes Run steps and a chain with conditions on its edges; its places light on the map', async () => {
    const { steps, answer } = await askMap(tmpStore(), P, MODEL, await askInput(MODEL, 'q', sources()), 'abc', io, fakeRunner(reply(ANSWER)), SONNET)
    expect(steps.map((s) => [s.id, s.kind, s.node, s.view, s.fact, s.at])).toEqual([
      ['w0', 'action', 'biz', { level: 'app' }, 'Business picks a TPL model', { file: 'app/models/business.rb', line: 2 }],
      ['w1', 'action', 'restock', { level: 'screen', node: 'lms' }, 'Restocking settles (when bank says paid)', { file: 'app/models/restocking.rb', line: 7 }],
      ['w2', 'action', '', { level: 'app' }, 'PUP is told (when settled) · unchecked', { file: 'nope.rb', line: 3 }]
    ])
    const chain = askedFlowScene(answer.flow!)
    expect(chain.nodes.map((n) => `${n.id}@${n.column}`)).toEqual(['a:0@0', 'a:1@1', 'a:2@2'])
    expect(chain.edges.map((e) => [e.id, e.label, e.style, e.inferred])).toEqual([['a:0>a:1', 'bank says paid', 'transition', false], ['a:1>a:2', 'settled', 'transition', true]])
    expect(Object.values(chain.steps).map((s) => s.basis)).toEqual(['verified', 'verified', 'inferred'])
    const app = { nodes: [{ id: 'p:app', type: 'product', ref: 'app' }, { id: 'p:lms', type: 'product', ref: 'lms' }, { id: 'p:biz', type: 'product', ref: 'biz' }], edges: [] } as never
    expect([...highlightIn(MODEL as unknown as ViewModel, app, ['restock'])]).toEqual(['p:lms'])
  })
})
