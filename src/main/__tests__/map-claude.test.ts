// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { mkdtempSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { describe, expect, it, vi } from 'vitest'
import { openStore, type Store } from '../store'
import {
  AREAS_PART, checkItems, citeHolds, claudeModel, codeSkeleton, explain, explainPrompt, featurePart, featureStale, lineCache, machineInput, mapAreas, mapFeature,
  parseRun, storedPart, usageTotals, walkInput, type CheckoutReader, type Runner
} from '../map-claude'
import { readMachines } from '../../shared/rails-product'
import { walkthrough } from '../../shared/product-walk'
import type { ProductModel, ProductNode } from '../../shared/product-map'

// SIGNOFF-51: Claude on Map β: strict JSON, every cite checked, stored by input hash, usage totalled. Fake runner only.
const tmpStore = (): Store => openStore(join(mkdtempSync(join(tmpdir(), 'map-claude-')), 'board.db'))
const P = '/code/shop'
type Files = Record<string, { text: string; mtimeMs: number }>
const checkout = (files: Files): CheckoutReader & { files: Files } => ({
  files,
  read: async (f) => files[f]?.text ?? null,
  stat: async (f) => (files[f] ? { size: files[f].text.length, mtimeMs: files[f].mtimeMs } : null)
})
// claude -p --output-format json as the fake runner returns it, the reply wrapped in <map>.
const reply = (body: unknown, usage = { input_tokens: 100, cache_read_input_tokens: 20, output_tokens: 30 }, cost = 0.01): string =>
  JSON.stringify({ type: 'result', is_error: false, result: `Here:\n<map>${JSON.stringify(body)}</map>`, usage, total_cost_usd: cost })
const fakeRunner = (...outs: string[]): Runner & { calls: string[][] } => {
  const calls: string[][] = []
  const run = vi.fn(async (args: string[]) => { calls.push(args); return { code: 0, out: outs[Math.min(calls.length - 1, outs.length - 1)] } })
  return Object.assign(run, { calls })
}

const CONCERN = `module OrderStateMachine
  included do
    aasm column: :status do
      state :created, initial: true
      state :paid
      event :pay do
        after_commit { send_webhook_if_required }
        transitions from: :created, to: :paid
      end
    end
  end
end
`
const SERVICE = `class SettleService
  def call
    # bank answer
    if answer.paid == 'Y'
      order.pay!
    end
  end
end
`
const FILES: Files = {
  'app/models/concerns/order_state_machine.rb': { text: CONCERN, mtimeMs: 1 },
  'app/models/order.rb': { text: 'class Order\n  include OrderStateMachine\nend\n', mtimeMs: 1 },
  'app/services/settle_service.rb': { text: SERVICE, mtimeMs: 1 }
}
const machine = (): ReturnType<typeof readMachines>['machines'][number] => readMachines(new Map(Object.entries(FILES).map(([f, v]) => [f, v.text]))).machines[0]

describe('a run', () => {
  it('reads the reply and its usage from the JSON output (cache reads count as input)', () => {
    expect(parseRun(reply({ items: [] }))).toEqual({ reply: 'Here:\n<map>{"items":[]}</map>', usage: { input: 120, output: 30, costUsd: 0.01 } })
    expect(() => parseRun('plain text')).toThrow(/did not return JSON/)
    expect(() => parseRun(JSON.stringify({ is_error: true, result: 'rate limited' }))).toThrow(/rate limited/)
  })
})

describe('cites', () => {
  const lines = lineCache(checkout(FILES))
  it('holds when the file exists and the symbol is within two lines; fails on a wrong line, a missing file or a bad cite', async () => {
    expect(await Promise.all([
      citeHolds('app/services/settle_service.rb:5', ['pay'], lines),
      citeHolds('app/services/settle_service.rb:3', ['pay'], lines), // two lines above order.pay!
      citeHolds('app/services/settle_service.rb:1', ['pay'], lines),
      citeHolds('app/services/nope.rb:5', ['pay'], lines),
      citeHolds('settle_service.rb', ['pay'], lines),
      citeHolds('app/services/settle_service.rb:99', ['pay'], lines)
    ])).toEqual([true, true, false, false, false, false])
  })
  it('items: good ones checked, a bad cite kept unchecked, no cites dropped, ids not asked for dropped', async () => {
    const raw = { items: [
      { id: 'story', text: 'An order is paid when the bank says so.', cites: ['app/services/settle_service.rb:5'] },
      { id: 'state:paid', text: 'Money arrived.', cites: ['app/services/settle_service.rb:1'] },
      { id: 'state:created', text: 'Waiting.', cites: [] },
      { id: 'state:refunded', text: 'Invented.', cites: ['app/models/concerns/order_state_machine.rb:5'] }
    ] }
    expect(await checkItems(raw, { story: ['pay'], 'state:paid': ['paid'], 'state:created': ['created'] }, lines)).toEqual({
      story: { text: 'An order is paid when the bank says so.', cites: ['app/services/settle_service.rb:5'], checked: true, failed: [] },
      'state:paid': { text: 'Money arrived.', cites: ['app/services/settle_service.rb:1'], checked: false, failed: ['app/services/settle_service.rb:1'] }
    })
  })
})

describe('explanations', () => {
  it("a machine's prompt holds its aasm block and each trigger's condition lines ±3, with file:line on every line", async () => {
    const input = await machineInput(machine(), checkout(FILES))
    const prompt = explainPrompt(input)
    expect([input.part, input.wanted.map((w) => w.id)]).toEqual(['explain:machine:Order', ['story', 'state:created', 'state:paid', 't:pay:0']])
    expect(input.wanted[3].symbols).toEqual(['pay', 'paid', 'answer', 'paid'])
    expect(prompt).toContain('app/models/concerns/order_state_machine.rb:3:     aasm column: :status do')
    expect(prompt).toContain("app/services/settle_service.rb:4:     if answer.paid == 'Y'")
    expect(prompt).toContain('Trigger pay at app/services/settle_service.rb:5 by service SettleService#call when if answer.paid == \'Y\'')
  })
  it('is stored by the hash of its input: the same input is not asked again; a changed input is; usage is totalled', async () => {
    const db = tmpStore()
    const io = checkout({ ...FILES })
    const body = { items: [{ id: 't:pay:0', text: "Bank callback says PAID=Y", cites: ['app/services/settle_service.rb:5'] }] }
    const run = fakeRunner(reply(body))
    const first = await explain(db, P, await machineInput(machine(), io), io, run, { stored: false })
    const again = await explain(db, P, await machineInput(machine(), io), io, run, { stored: false })
    expect([first!.fromStore, again!.fromStore, run.calls.length, again!.items['t:pay:0'].checked]).toEqual([false, true, 1, true])
    expect(run.calls[0].slice(run.calls[0].indexOf('--output-format'), run.calls[0].indexOf('--output-format') + 2)).toEqual(['--output-format', 'json'])
    expect(run.calls[0]).toContain('claude-opus-5-5')
    // only stored: no run when the input changed
    io.files['app/services/settle_service.rb'] = { text: SERVICE.replace("'Y'", "'YES'"), mtimeMs: 2 }
    expect(await explain(db, P, await machineInput(machine(), io), io, run, { stored: true })).toBeNull()
    await explain(db, P, await machineInput(machine(), io), io, run, { stored: false })
    expect([run.calls.length, usageTotals(db, P)]).toEqual([2, { runs: 2, input: 240, output: 60, costUsd: 0.02, unknown: 0 }])
  })
  it('a failed run is recorded with no usage and nothing is stored', async () => {
    const db = tmpStore()
    const io = checkout(FILES)
    const run: Runner = async () => ({ code: 1, out: 'not logged in' })
    await expect(explain(db, P, await machineInput(machine(), io), io, run, { stored: false })).rejects.toThrow(/not logged in/)
    expect([usageTotals(db, P), storedPart(db, P, 'explain:machine:Order')]).toEqual([{ runs: 1, input: 0, output: 0, costUsd: 0, unknown: 1 }, null])
  })
})

describe('walkthrough', () => {
  const n = (id: string, name: string, parent: string | null, children: string[], o: Partial<ProductNode> = {}): ProductNode => ({
    id, name, nameFrom: 'component', nameAt: { file: `src/${name}.tsx`, line: 1 }, component: name.replace(/\W/g, ''), file: `src/${name}.tsx`, line: 1, basis: 'verified',
    parent, children, ref: null, entry: null, flows: [], uses: [], navigates: [], purpose: null, hint: null, ...o
  })
  const M: ProductModel = { reader: 'electron-react', root: 'app', skipped: [], notes: [], nodes: {
    app: n('app', 'App', null, ['session']),
    session: n('session', 'Session', 'app', ['map']),
    map: n('map', 'Map β', 'session', ['canvas', 'chat'], { nameFrom: 'tab', entry: { text: "godMode && tab === 'map'", at: { file: 'src/Session.tsx', line: 40 } } }),
    canvas: n('canvas', 'Map canvas', 'map', [], { flows: [{ id: 'f', action: 'map.open', via: null, steps: [{ kind: 'call', label: 'window.api.map.open', at: { file: 'src/Map canvas.tsx', line: 9 }, basis: 'verified', note: null }], files: [], fns: [], calls: 0 }] }),
    chat: n('chat', 'Chat bar', 'map', [])
  } }
  it('the way in (each place above, with its condition), then the parts in order with their main action; each with its view', () => {
    expect(walkthrough(M, 'map').map((s) => [s.id, s.kind, s.node, s.view, s.fact])).toEqual([
      ['w0', 'open', 'session', { level: 'app' }, 'open Session'],
      ['w1', 'open', 'map', { level: 'screen', node: 'session' }, "open Map β (shows when godMode && tab === 'map')"],
      ['w2', 'part', 'canvas', { level: 'feature', node: 'map' }, 'Map canvas: a part of Map β'],
      ['w3', 'action', 'canvas', { level: 'feature', node: 'map' }, 'Map canvas → map.open: window.api.map.open'],
      ['w4', 'part', 'chat', { level: 'feature', node: 'map' }, 'Chat bar: a part of Map β']
    ])
  })
  it("its prompt asks one caption per step and checks them against the step's own words", async () => {
    const steps = walkthrough(M, 'map')
    const io = checkout({ 'src/Session.tsx': { text: Array.from({ length: 45 }, (_, i) => (i === 39 ? "{godMode && tab === 'map' && <MapBeta />}" : '')).join('\n'), mtimeMs: 1 } })
    const input = await walkInput(M.nodes.map, steps, io)
    expect([input.part, input.wanted.map((w) => w.id), input.wanted[1].symbols]).toEqual(['explain:walk:map', ['w0', 'w1', 'w2', 'w3', 'w4'], ['Map', 'godMode']])
    // each step's line ±2: Session's own line 1, and the line Map β shows under
    expect(input.code).toEqual([{ file: 'src/Session.tsx', from: 1, lines: ['', '', ''] }, { file: 'src/Session.tsx', from: 38, lines: ['', '', "{godMode && tab === 'map' && <MapBeta />}", '', ''] }])
  })
})

describe('mapping a repo no reader knows', () => {
  const GO: Files = {
    'cmd/server/main.go': { text: 'package main\n\nfunc main() {\n\trouter := http.NewServeMux()\n\trouter.HandleFunc("/orders", orders.Create)\n}\n', mtimeMs: 1 },
    'orders/create.go': { text: 'package orders\n\nfunc Create(w http.ResponseWriter, r *http.Request) {\n\to := Order{Status: "pending"}\n\tdb.Save(&o)\n}\n', mtimeMs: 1 },
    'orders/status.go': { text: 'package orders\n\nconst (\n\tPending = "pending"\n\tPaid = "paid"\n)\n\nfunc (o *Order) MarkPaid() { o.Status = Paid }\n', mtimeMs: 1 }
  }
  const graph = {
    nodes: [
      { id: 'main', source_file: 'cmd/server/main.go', label: 'main()', source_location: 'L3' },
      { id: 'create', source_file: 'orders/create.go', label: 'Create()', source_location: 'L3' },
      { id: 'markpaid', source_file: 'orders/status.go', label: 'MarkPaid()', source_location: 'L8' }
    ],
    edges: [{ source: 'main', target: 'create', relation: 'calls' }, { source: 'create', target: 'markpaid', relation: 'calls' }]
  }
  const AREAS = { areas: [
    { id: 'orders', name: 'Orders', purpose: 'Taking orders', cites: ['orders/create.go:3'], symbol: 'Create', features: [
      { id: 'create-order', name: 'Create an order', purpose: 'A client posts an order', entry: 'POST /orders', cites: ['cmd/server/main.go:5'], symbol: 'HandleFunc' },
      { id: 'no-cites', name: 'Invented', purpose: '', entry: '', cites: [], symbol: '' }
    ] },
    { id: 'billing', name: 'Billing', purpose: 'Charging', cites: ['orders/status.go:1'], symbol: 'Invoice', features: [] }
  ] }
  const FEATURE = {
    flows: [{ id: 'post', name: 'Post an order', steps: [
      { kind: 'entry', label: 'POST /orders', cites: ['cmd/server/main.go:5'], symbol: 'HandleFunc' },
      { kind: 'handler', label: 'orders.Create', cites: ['orders/create.go:3'], symbol: 'Create' },
      { kind: 'data', label: 'saves the order', cites: ['orders/create.go:5'], symbol: 'Save' },
      { kind: 'external', label: 'no cites', cites: [] }
    ] }],
    states: { model: 'Order', column: 'Status', cites: ['orders/status.go:3'], states: [
      { name: 'pending', initial: true, cites: ['orders/status.go:4'] }, { name: 'paid', initial: false, cites: ['orders/status.go:5'] }, { name: 'ghost', cites: [] }
    ], transitions: [{ from: ['pending'], to: 'paid', event: 'MarkPaid', condition: 'the order is paid', cites: ['orders/status.go:8'] }, { from: ['pending'], to: 'ghost', event: 'x', cites: ['orders/status.go:8'] }] }
  }
  it('the skeleton comes from the code graph (any language): entry points and most used files with symbols and lines', () => {
    expect(codeSkeleton(Object.keys(GO), graph)).toEqual([
      'FOLDERS (files):', '- orders (2)', '- cmd/server (1)',
      'LIKELY ENTRY POINTS (reference others, referenced by none):', '- cmd/server/main.go (uses 1, used by 0): main()@3',
      'MOST USED FILES:', '- orders/create.go (uses 1, used by 1): Create()@3', '- orders/status.go (uses 0, used by 1): MarkPaid()@8'
    ])
    expect(codeSkeleton(['a.py'], null).slice(-2)).toEqual(['No code graph: files only.', '- a.py'])
  })
  it('pass 1 asks once with no tools, checks every cite, drops what has none, and is reused while its input holds', async () => {
    const db = tmpStore()
    const io = checkout(GO)
    const run = fakeRunner(reply(AREAS))
    const one = await mapAreas(db, P, 'shop', 'PROMPT-1', true, io, run, { force: false })
    expect(one.map.areas.map((a) => [a.id, a.checked, a.features.map((f) => [f.id, f.checked])])).toEqual([['orders', true, [['create-order', true]]], ['billing', false, []]])
    expect(run.calls[0]).toContain('--disallowedTools')
    expect(run.calls[0][run.calls[0].indexOf('--disallowedTools') + 1]).toContain('Read')
    expect((await mapAreas(db, P, 'shop', 'PROMPT-1', true, io, run, { force: false })).fromStore).toBe(true)
    await mapAreas(db, P, 'shop', 'PROMPT-2', true, io, run, { force: false })
    expect(run.calls.length).toBe(2)
  })
  it('pass 2 maps one feature with read-only tools, keeps only cited items, and redoes it only when its files change', async () => {
    const db = tmpStore()
    const io = checkout({ ...GO })
    const areas = (await mapAreas(db, P, 'shop', 'PROMPT-1', true, io, fakeRunner(reply(AREAS)), { force: false })).map
    const run = fakeRunner(reply(FEATURE))
    const f = await mapFeature(db, P, 'shop', areas, 'create-order', [], io, run)
    expect(run.calls[0][run.calls[0].indexOf('--allowedTools') + 1]).toBe('Read,Grep,Glob')
    expect(run.calls[0][run.calls[0].indexOf('--disallowedTools') + 1]).toContain('Bash')
    expect([f.flows[0].steps.map((s) => [s.kind, s.label, s.checked]), f.states!.states.map((s) => s.name), f.states!.transitions.map((t) => [t.event, t.checked]), f.files]).toEqual([
      [['call', 'POST /orders', true], ['handler', 'orders.Create', true], ['data', 'saves the order', true]], ['pending', 'paid'], [['MarkPaid', true]], ['cmd/server/main.go', 'orders/create.go', 'orders/status.go']
    ])
    await mapFeature(db, P, 'shop', areas, 'create-order', [], io, run)
    expect([run.calls.length, await featureStale(io, f)]).toEqual([1, false])
    io.files['orders/status.go'] = { ...io.files['orders/status.go'], mtimeMs: 5 }
    expect(await featureStale(io, f)).toBe(true)
    await mapFeature(db, P, 'shop', areas, 'create-order', [], io, run)
    expect(run.calls.length).toBe(2)
    expect(storedPart(db, P, featurePart('create-order'))).not.toBeNull()
    expect(storedPart(db, P, AREAS_PART)).not.toBeNull()
  })
  it("the model: App → areas → features, with flows, a state machine and Claude's marks", async () => {
    const db = tmpStore()
    const io = checkout(GO)
    const areas = (await mapAreas(db, P, 'shop', 'P', false, io, fakeRunner(reply(AREAS)), { force: false })).map
    const f = await mapFeature(db, P, 'shop', areas, 'create-order', [], io, fakeRunner(reply(FEATURE)))
    const m = claudeModel(areas, { 'create-order': { map: f, stale: false } }, false)
    expect([m.reader, m.nodes.app.children, m.nodes['a:orders'].children, m.nodes['f:create-order'].claude, m.nodes['a:billing'].claude, m.nodes['f:create-order'].machine]).toEqual([
      'claude', ['a:orders', 'a:billing'], ['f:create-order'], { checked: true, mapped: true, stale: false }, { checked: false, mapped: null, stale: false }, 'create-order'
    ])
    expect([m.nodes['f:create-order'].flows[0].steps.map((s) => `${s.kind}:${s.label}@${s.at!.file}:${s.at!.line}`), m.machines!['create-order'].events]).toEqual([
      ['call:POST /orders@cmd/server/main.go:5', 'handler:orders.Create@orders/create.go:3', 'data:saves the order@orders/create.go:5'],
      [{ name: 'MarkPaid', at: { file: 'orders/status.go', line: 8 }, effects: [], transitions: [{ from: ['pending'], to: 'paid', guard: 'the order is paid', at: { file: 'orders/status.go', line: 8 } }] }]
    ])
    expect(m.notes).toEqual(['mapped without a code graph (graphify not installed or no graph yet): from the file list only'])
  })
})
