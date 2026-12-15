// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { describe, expect, it } from 'vitest'
import { parseSchema, pluralize, RELATED_TABLES, selectTables, singularize, tableNamed, tableOfModel, underscore, type Schema } from '../rails-schema'

// SIGNOFF-51: ER tables for Map β, from db/schema.rb.
const SCHEMA = `ActiveRecord::Schema[7.2].define(version: 2026_10_12_185103) do
  enable_extension "pgcrypto"

  create_table "account_holders", id: :string, force: :cascade do |t|
    t.string "email", null: false
    t.datetime "created_at", null: false
    t.index ["email"], name: "index_account_holders_on_email", unique: true
  end

  create_table "lms_orders", id: :uuid, force: :cascade do |t|
    t.string "account_holder_id", null: false
    t.references "quote", type: :uuid, foreign_key: true
    t.belongs_to :owner, polymorphic: true
    t.bigint "payer_id"
    t.string "bank_ref"
    t.decimal "amount", precision: 20, scale: 2
    t.timestamps
  end

  create_table "bank_statement_entries", force: :cascade do |t|
    t.bigint "upload_id"
    t.bigint "parent_id"
    t.string "category_id"
    t.string "category_type"
  end

  create_table "lms_quotes", primary_key: "code", id: :string, force: :cascade do |t|
    t.string "currency"
  end

  create_table "quotes", force: :cascade do |t|
  end

  create_table "schema_tags", id: false, force: :cascade do |t|
    t.string "name"
  end

  create_table "bank_statement_entries_tags", primary_key: ["entry_id", "tag"], force: :cascade do |t|
    t.bigint "entry_id"
    t.string "tag"
  end

  add_foreign_key "bank_statement_entries", "bank_statement_entries", column: "parent_id"
  add_foreign_key "lms_orders", "lms_quotes", column: "quote_id", primary_key: "code"
  add_foreign_key "lms_orders", "people", column: "payer_id"
end
`

describe('Rails inflections', () => {
  it('pluralize and singularize follow ActiveSupport for the usual shapes', () => {
    expect(['order', 'lms_order', 'category', 'status', 'address', 'person', 'sales_person', 'equipment', 'matrix', 'wife', 'half', 'key', 'quiz', 'datum']
      .map(pluralize)).toEqual(['orders', 'lms_orders', 'categories', 'statuses', 'addresses', 'people', 'sales_people', 'equipment', 'matrices', 'wives', 'halves', 'keys', 'quizzes', 'data'])
    expect(['orders', 'categories', 'statuses', 'addresses', 'people', 'lms_quotes', 'bank_statement_entries', 'news', 'analyses', 'databases']
      .map(singularize)).toEqual(['order', 'category', 'status', 'address', 'person', 'lms_quote', 'bank_statement_entry', 'news', 'analysis', 'database'])
    expect([underscore('LmsOrder'), underscore('Lms::Order'), underscore('HTMLPage'), underscore('KYCDocument2')]).toEqual(['lms_order', 'lms/order', 'html_page', 'kyc_document2'])
  })
})

describe('parsing schema.rb', () => {
  const s = parseSchema(SCHEMA)
  const table = (name: string): Schema['tables'][number] => s.tables.find((t) => t.name === name)!

  it('reads each table with its primary key and columns, t.references and t.timestamps included', () => {
    expect(s.tables.map((t) => t.name)).toEqual(['account_holders', 'lms_orders', 'bank_statement_entries', 'lms_quotes', 'quotes', 'schema_tags', 'bank_statement_entries_tags'])
    expect(table('account_holders')).toEqual({ name: 'account_holders', pk: { name: 'id', type: 'string' }, columns: [
      { name: 'id', type: 'string', pk: true, fk: null, nullable: false },
      { name: 'email', type: 'string', pk: false, fk: null, nullable: false },
      { name: 'created_at', type: 'datetime', pk: false, fk: null, nullable: false }
    ] })
    expect(table('lms_orders').columns.map((c) => [c.name, c.type, c.fk])).toEqual([
      ['id', 'uuid', null], ['account_holder_id', 'string', 'account_holders'], ['quote_id', 'uuid', 'lms_quotes'], ['owner_id', 'bigint', null], ['owner_type', 'string', null],
      ['payer_id', 'bigint', null], ['bank_ref', 'string', null], ['amount', 'decimal', null], ['created_at', 'datetime', null], ['updated_at', 'datetime', null]
    ])
    expect([table('lms_quotes').pk, table('lms_quotes').columns[0].name, table('quotes').pk]).toEqual([{ name: 'code', type: 'string' }, 'code', { name: 'id', type: 'bigint' }])
    expect([table('schema_tags').pk, table('schema_tags').columns.length]).toEqual([null, 1])
    expect([table('bank_statement_entries_tags').pk, table('bank_statement_entries_tags').columns.map((c) => c.pk)]).toEqual([{ name: 'entry_id, tag', type: 'bigint' }, [false, false]])
  })

  it('relations: add_foreign_key wins over t.references; *_id naming a table is inferred; polymorphic and unknown tables are skipped', () => {
    expect(s.relations).toEqual([
      { from: 'bank_statement_entries', column: 'parent_id', to: 'bank_statement_entries', kind: 'foreign_key' },
      { from: 'lms_orders', column: 'quote_id', to: 'lms_quotes', kind: 'foreign_key' }, // t.references "quote" alone would say quotes
      { from: 'lms_orders', column: 'account_holder_id', to: 'account_holders', kind: 'inferred' }
    ])
    // payer_id: its foreign key names "people", which is not in the schema; category_id: has category_type (polymorphic);
    // upload_id: no "uploads" table.
  })

  it('a t.references with no foreign key points at the pluralised name', () => {
    const r = parseSchema('create_table "a", force: :cascade do |t|\n  t.references :quote\nend\ncreate_table "quotes" do |t|\nend\n')
    expect(r.relations).toEqual([{ from: 'a', column: 'quote_id', to: 'quotes', kind: 'references' }])
  })
})

describe("a task's tables", () => {
  const s = parseSchema(SCHEMA)
  const names = new Set(s.tables.map((t) => t.name))

  it('a model maps to its table by table_name, STI parent, namespaced then plain name; only tables in the schema', () => {
    expect(tableOfModel('app/models/lms/order.rb', 'module Lms\n  class Order < ApplicationRecord\n  end\nend', names)).toEqual({ file: 'app/models/lms/order.rb', table: 'lms_orders', basis: 'convention' })
    expect(tableOfModel('app/models/quote.rb', "class Quote < ApplicationRecord\n  self.table_name = 'lms_quotes'\nend", names)).toEqual({ file: 'app/models/quote.rb', table: 'lms_quotes', basis: 'table_name' })
    expect(tableOfModel('app/models/lms/quote.rb', 'class Lms::Quote < ApplicationRecord\nend', names)?.table).toBe('lms_quotes')
    expect(tableOfModel('app/models/quote.rb', 'class Quote < ApplicationRecord\nend', names)?.table).toBe('quotes')
    expect(tableOfModel('app/models/vip_holder.rb', 'class VipHolder < AccountHolder\nend', names)).toEqual({ file: 'app/models/vip_holder.rb', table: 'account_holders', basis: 'sti' })
    expect(tableOfModel('app/models/thing.rb', 'class Thing < ApplicationRecord\nend', names)).toBeNull()
    expect(tableOfModel('app/models/concerns/quote.rb', 'module Quote\nend', names)).toBeNull()
    expect(tableOfModel('app/services/quote.rb', '', names)).toBeNull()
    expect(tableOfModel('app/models/x.rb', 'self.table_name = "gone"', names)).toBeNull()
  })

  it('an entity names a table by its table name, its class name or its model file', () => {
    expect(['lms_quotes', 'AccountHolder', 'quote.rb', 'LmsOrder', 'Nothing'].map((n) => tableNamed(n, names))).toEqual(['lms_quotes', 'account_holders', 'quotes', 'lms_orders', null])
  })

  it('selection: the seeds, then tables one relation away (declared before inferred), and the relations between them', () => {
    const one = selectTables(s, ['lms_orders', 'nope'])
    expect([one.seeds, one.tables.map((t) => t.name), one.more]).toEqual([['lms_orders'], ['lms_orders', 'lms_quotes', 'account_holders'], 0])
    expect(one.relations.map((r) => `${r.from}.${r.column}`)).toEqual(['lms_orders.quote_id', 'lms_orders.account_holder_id'])
    const back = selectTables(s, ['account_holders'])
    expect(back.tables.map((t) => t.name)).toEqual(['account_holders', 'lms_orders'])
    expect(selectTables(s, []).tables).toEqual([])
  })

  it('selection keeps at most RELATED_TABLES related tables and counts the rest', () => {
    const many = Array.from({ length: RELATED_TABLES + 3 }, (_, i) => `create_table "t${i}s" do |t|\n  t.bigint "hub_id"\nend`).join('\n')
    const big = parseSchema(`create_table "hubs" do |t|\nend\n${many}`)
    const r = selectTables(big, ['hubs'])
    expect([r.tables.length, r.more]).toEqual([1 + RELATED_TABLES, 3])
  })
})
