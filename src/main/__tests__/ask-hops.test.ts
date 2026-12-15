// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { describe, expect, it } from 'vitest'
import {
  annotationColumns, columnUses, COLUMN_USE_LINES, domainSymbols, neighbourColumns, NEIGHBOUR_COLUMNS_PER_TABLE, placesOwning, schemaColumns, secondHop,
  SECOND_HOP_BUDGET, SECOND_HOP_LINES, SECOND_HOP_PER_FILE, symbolPattern, type CodeExcerpt
} from '../ask-hops'
import { askInput, askPrompt, PROMPT_BUDGET, type AskSources } from '../map-ask'
import type { AskGrep } from '../code-search'
import type { ProductModel, ProductNode } from '../../shared/product-map'

// Ask Claude's second look (no tokens): second hop, neighbour columns, column branches, owning places. A fake checkout and grep.
const FILES: Record<string, string> = {
  'app/models/business.rb': '# == Schema Information\n#\n# Table name: businesses\n#\n#  id         :uuid\n#  tpl_model  :boolean\n#  is_platform :boolean\n#  name       :string\n#\nclass Business < ApplicationRecord\n  has_many :terminals\n  scope :non_tpl_model, -> { where(tpl_model: false) }\nend\n',
  'app/models/terminal.rb': '# Table name: terminals\n#\n#  direct_shipping :boolean\n#\nclass Terminal < ApplicationRecord\n  def uses_platform_courier\n    metadata.dig("lms")\n  end\nend\n',
  'app/models/payment.rb': 'class Payment < ApplicationRecord\n  def direct_shipping?\n    terminal&.direct_shipping\n  end\n\n  def post_ledger?\n    return false if direct_shipping?\n    true\n  end\nend\n',
  'app/services/lms/flow_picker.rb': 'module Lms\n  class FlowPicker\n    def resolve\n      return :not_in_stock_flow unless payment.terminal.uses_platform_courier\n      :in_fund_flow\n    end\n  end\nend\n',
  'app/services/reports/regulatory.rb': 'class Regulatory\n  def rows\n    Business.non_tpl_model.map(&:id)\n  end\nend\n',
  'db/schema.rb': 'ActiveRecord::Schema[7.2].define do\n  create_table "businesses", force: :cascade do |t|\n    t.string "name"\n    t.boolean "tpl_model", default: false\n    t.boolean "is_platform"\n    t.string "shipping_mode"\n    t.index ["name"]\n  end\n\n  create_table "terminals", force: :cascade do |t|\n    t.boolean "direct_shipping", default: false\n    t.string "gateway"\n  end\nend\n'
}
const read = async (f: string): Promise<string | null> => FILES[f] ?? null
// A grep over FILES: each pattern a case-blind regex, every matching line.
const grep = async (patterns: string[]): Promise<AskGrep> => ({
  tool: 'rg', truncated: false,
  hits: Object.entries(FILES).flatMap(([path, text]) => text.split('\n').flatMap((l, i) => (patterns.some((p) => new RegExp(p, 'i').test(l)) ? [{ path, line: i + 1, text: l }] : [])))
})
const excerpt = (file: string, from: number, to: number, hits: number[]): CodeExcerpt =>
  ({ file, from, to, hits, text: FILES[file].split('\n').slice(from - 1, to).map((l, i) => `${from + i}| ${l}`).join('\n') })

describe('second hop', () => {
  it('names next to the hits, best first; framework names, ids and timestamps left out', () => {
    // line 4 branches (unless) two lines from the hit; line 12 holds the rare question word tpl; line 6 is too far
    const code = [excerpt('app/services/lms/flow_picker.rb', 1, 7, [2]), excerpt('app/models/business.rb', 10, 12, [12])]
    expect(domainSymbols(code, ['tpl'])).toEqual(['non_tpl_model', 'tpl_model', 'not_in_stock_flow', 'uses_platform_courier', 'FlowPicker'])
  })
  it('finds definitions and uses of those names outside the first excerpts, within its caps', async () => {
    const code = [excerpt('app/services/lms/flow_picker.rb', 1, 8, [4])]
    const { symbols, related } = await secondHop(code, [], grep, read)
    expect(symbols).toContain('uses_platform_courier')
    expect(related.map((r) => [r.file, r.hits])).toEqual([['app/models/terminal.rb', [6]]]) // its def, not the line already shown
    expect(related.reduce((n, r) => n + r.text.length, 0)).toBeLessThanOrEqual(SECOND_HOP_BUDGET)
  })
  it('caps: at most SECOND_HOP_LINES lines and SECOND_HOP_PER_FILE per file', async () => {
    const many: Record<string, string> = {}
    for (let f = 0; f < 10; f++) many[`app/models/m${f}.rb`] = Array.from({ length: 40 }, (_, i) => (i % 5 === 0 ? `  x = rate_card_${f % 2} if ok` : '  y')).join('\n')
    const big = async (ps: string[]): Promise<AskGrep> => ({ tool: 'rg', truncated: false, hits: Object.entries(many).flatMap(([path, t]) => t.split('\n').flatMap((l, i) => (ps.some((p) => new RegExp(p, 'i').test(l)) ? [{ path, line: i + 1, text: l }] : []))) })
    const code: CodeExcerpt[] = [{ file: 'app/a.rb', from: 1, to: 2, hits: [1], text: '1| rate_card_0 rate_card_1\n2| x' }]
    const { related } = await secondHop(code, [], big, async (f) => many[f] ?? null)
    const lines = related.flatMap((r) => r.hits.map((h) => `${r.file}:${h}`))
    expect(lines.length).toBeLessThanOrEqual(SECOND_HOP_LINES)
    for (const f of new Set(related.map((r) => r.file))) expect(related.filter((r) => r.file === f).flatMap((r) => r.hits).length).toBeLessThanOrEqual(SECOND_HOP_PER_FILE)
  })
  it('a name matches whole, not inside a longer one', () => {
    expect(['  tpl_model: true', 'non_tpl_model', 'tpl_models'].map((l) => new RegExp(symbolPattern('tpl_model'), 'i').test(l))).toEqual([true, false, false])
  })
})

describe('neighbour columns', () => {
  it('reads schema.rb tables and the annotation block', () => {
    expect(schemaColumns(FILES['db/schema.rb'], 'db/schema.rb').map((c) => `${c.table}.${c.column}:${c.type}@${c.line}`))
      .toEqual(['businesses.name:string@3', 'businesses.tpl_model:boolean@4', 'businesses.is_platform:boolean@5', 'businesses.shipping_mode:string@6', 'terminals.direct_shipping:boolean@11', 'terminals.gateway:string@12'])
    expect(annotationColumns(FILES['app/models/terminal.rb'], 'app/models/terminal.rb').map((c) => [c.table, c.column, c.line])).toEqual([['terminals', 'direct_shipping', 3]])
  })
  it('touched models give their named columns, then their boolean switches; a table holding a second-hop name is touched too', async () => {
    const { columns, classes } = await neighbourColumns([excerpt('app/models/business.rb', 10, 12, [12])], ['tpl'], ['direct_shipping'], read)
    expect(columns.map((c) => `${c.table}.${c.column}`)).toEqual(['businesses.tpl_model', 'businesses.shipping_mode', 'businesses.is_platform', 'terminals.direct_shipping'])
    expect(classes).toEqual(['Business', 'Terminal'])
  })
  it('without a schema.rb the annotation columns are used; at most NEIGHBOUR_COLUMNS_PER_TABLE per table', async () => {
    const cols = Array.from({ length: 20 }, (_, i) => `#  flag_${i} :boolean`).join('\n')
    const files: Record<string, string> = { 'app/models/thing.rb': `# Table name: things\n#\n${cols}\n#\nclass Thing\nend\n` }
    const { columns } = await neighbourColumns([{ file: 'app/models/thing.rb', from: 1, to: 2, hits: [1], text: '' }], ['flag'], [], async (f) => files[f] ?? null)
    expect(columns.length).toBe(NEIGHBOUR_COLUMNS_PER_TABLE)
    expect(columns[0]).toEqual({ table: 'things', column: 'flag_0', type: 'boolean', file: 'app/models/thing.rb', line: 3 })
  })
  it('column branches: where the code branches on a boolean column or reads it; none for a column only stored', async () => {
    const columns = schemaColumns(FILES['db/schema.rb'], 'db/schema.rb')
    const out = await columnUses(columns, [], grep, read)
    expect(out.map((o) => [o.file, o.hits])).toEqual([['app/models/payment.rb', [2, 7]]])
    expect(out.flatMap((o) => o.hits).length).toBeLessThanOrEqual(COLUMN_USE_LINES)
  })
})

const node = (id: string, file: string, o: Partial<ProductNode> = {}): ProductNode => ({
  id, name: id, nameFrom: 'component', nameAt: { file, line: 1 }, component: null, file, line: 1, basis: 'verified', parent: 'app', children: [], ref: null, entry: null,
  flows: [], uses: [], navigates: [], purpose: null, hint: null, ...o
})
const MODEL: ProductModel = {
  reader: 'rails', root: 'app', skipped: [], notes: [],
  nodes: {
    app: node('app', '', { parent: null }),
    'machine:Payment': node('machine:Payment', 'app/models/concerns/payment_state_machine.rb', { machine: 'Payment' }),
    'ctl:admin/lms/terminal': node('ctl:admin/lms/terminal', 'app/controllers/admin/lms/terminal_controller.rb'),
    'ctl:admin/terminal': node('ctl:admin/terminal', 'app/controllers/admin/terminal_controller.rb'),
    'ctl:admin/lms/flow': node('ctl:admin/lms/flow', 'app/controllers/admin/lms/flow_controller.rb'),
    'ctl:admin/payroll': node('ctl:admin/payroll', 'app/controllers/admin/payroll_controller.rb')
  },
  machines: {
    Payment: { id: 'Payment', model: 'Payment', name: null, column: 'status', file: 'app/models/concerns/payment_state_machine.rb', line: 1, states: [], events: [], triggers: [], writes: [] }
  }
}

describe('places owning a file', () => {
  it('the state machine of the model class; else a controller named like the file, sharing folders and question words', () => {
    expect(placesOwning(MODEL, 'app/models/payment.rb', 'Payment', ['lms'])).toEqual(['machine:Payment'])
    expect(placesOwning(MODEL, 'app/models/terminal.rb', 'Terminal', ['lms'])).toEqual(['ctl:admin/lms/terminal', 'ctl:admin/terminal'])
    expect(placesOwning(MODEL, 'app/services/lms/flow_picker.rb', null, [])).toEqual(['ctl:admin/lms/flow'])
    expect(placesOwning(MODEL, 'app/services/reports/regulatory.rb', null, [])).toEqual([])
  })
  it('askInput sends the places owning excerpted files, the second hop as related code, the columns, and stays within the prompt budget', async () => {
    const src: AskSources = { docs: () => [], grep, read }
    const input = await askInput(MODEL, 'TPL flow in LMS', src)
    const ids = input.places.map((p) => p.split(' | ')[0])
    // Payment's machine and the terminal controllers name neither tpl nor lms alone: they are sent because they own excerpted files
    expect(ids).toEqual(['machine:Payment', 'ctl:admin/lms/terminal', 'ctl:admin/terminal', 'ctl:admin/lms/flow'])
    expect(ids).not.toContain('ctl:admin/payroll')
    expect(input.columns).toContain('terminals.direct_shipping boolean (db/schema.rb:11)')
    expect(input.related.some((r) => r.file === 'app/models/payment.rb')).toBe(true)
    expect(input.machines.some((x) => x.startsWith('Payment ('))).toBe(true)
    expect(Buffer.byteLength(askPrompt(input))).toBeLessThanOrEqual(PROMPT_BUDGET)
  })
  it('an input over the prompt budget loses its lowest-ranked first-hop excerpts first', async () => {
    const huge: Record<string, string> = { ...FILES }
    for (let f = 0; f < 40; f++) huge[`app/lms/f${f}.rb`] = Array.from({ length: 300 }, (_, i) => `lms line ${i} ${'y'.repeat(180)}`).join('\n')
    const g = async (ps: string[]): Promise<AskGrep> => ({ tool: 'rg', truncated: false, hits: Object.entries(huge).flatMap(([path, t]) => t.split('\n').flatMap((l, i) => (ps.some((p) => new RegExp(p, 'i').test(l)) ? [{ path, line: i + 1, text: l.slice(0, 300) }] : []))) })
    const input = await askInput(MODEL, 'TPL flow in LMS', { docs: () => [], grep: g, read: async (f) => huge[f] ?? null })
    expect(Buffer.byteLength(askPrompt(input))).toBeLessThanOrEqual(PROMPT_BUDGET)
    expect(input.code.length).toBeGreaterThan(0)
  })
})
