// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { describe, expect, it } from 'vitest'
import { MAX_PER_LEVEL, attachDocAreas, effectKind, parseAasm, parseRoutes, railsReader, readMachines, readRails, scopeAt } from '../../shared/rails-product'

// SIGNOFF-51: the Rails product reader: AASM machines, who fires their events and under which conditions.
const CONCERN = `module OrderStateMachine
  extend ActiveSupport::Concern

  included do
    aasm column: :status, enum: true do
      state :created, initial: true
      state :pending, :paid
      state :failed
      state :expired

      event :submit do
        transitions from: :created, to: :pending
      end

      event :pay do
        after_commit do
          send_webhook_if_changed
          ReceiptJob.perform_later(id)
        end
        before { apply_fees unless fee_applied? }
        transitions from: %i[created pending], to: :paid,
                    guard: -> { amount_matches? }
      end

      event :fail do
        after_commit { send_webhook_if_changed }
        transitions from: [:pending, :created], to: :failed, if: :bank_said_no?
      end

      event :expire, after_commit: :notify_customer do
        transitions from: :pending, to: :expired
      end
    end
  end
end
`
const MODEL = `class Order < ApplicationRecord
  include OrderStateMachine

  def reopen
    update!(status: :pending)
  end
end
`
const NAMED = `module Orders
  module ReviewMachine
    extend ActiveSupport::Concern
    included do
      aasm(:review, column: :review_status, namespace: :review) do
        state :open, initial: true
        state :cleared
        event :clear_review do
          transitions from: :open, to: :cleared
        end
      end
    end
  end
end
`
const LOOPED = `class Payout < ApplicationRecord
  aasm column: :status do
    Payout.statuses.each_key do |state|
      if state == 'draft'
        state state.to_sym, initial: true
      else
        state state.to_sym
      end
    end

    event :queue do
      transitions from: :draft, to: :queued
    end
  end
end
`
const CONTROLLER = `module Api
  class OrdersController < ApplicationController
    def callback
      order = Order.find(params[:id])
      case params[:paid]
      when 'Y'
        order.pay! if order.may_pay?
      else
        order.fail!
      end
    end

    def show
      render json: Order.find(params[:id])
    end
  end
end
`
const SERVICE = `module Orders
  class SettleService
    def call
      if @order.bid == bank_bid
        @order.pay!
      elsif timed_out?
        @order.expire!
      end
      Orders::Refunder.new(@order).fail!
      @order.status = :paid
    end
  end
end
`
const JOB = `class ExpiryJob
  include Sidekiq::Job

  def perform(id)
    order = Order.find(id)
    order.expire!
  end
end
`
const ROUTES = `Rails.application.routes.draw do
  namespace :api do
    resources :orders, only: %i[show] do
      member do
        post :callback
      end
    end
    scope 'v1', module: :public do
      post 'refunds', to: 'refunds#create'
    end
  end
  get 'up' => 'health#show'
end
`
const SOURCES = new Map([
  ['app/models/concerns/order_state_machine.rb', CONCERN], ['app/models/order.rb', MODEL], ['app/controllers/api/orders_controller.rb', CONTROLLER],
  ['app/services/orders/settle_service.rb', SERVICE], ['app/jobs/expiry_job.rb', JOB], ['config/routes.rb', ROUTES]
])

describe('AASM', () => {
  it('reads states (initial, several per line), events, transitions with arrays and guards, and side effects with their lines', () => {
    const [m] = parseAasm('app/models/concerns/order_state_machine.rb', CONCERN)
    expect([m.owner, m.column, m.line, m.states.map((s) => `${s.name}${s.initial ? '*' : ''}`)]).toEqual(['OrderStateMachine', 'status', 5, ['created*', 'pending', 'paid', 'failed', 'expired']])
    const pay = m.events.find((e) => e.name === 'pay')!
    expect(pay.transitions).toEqual([{ from: ['created', 'pending'], to: 'paid', guard: 'guard: -> { amount_matches? }', at: { file: 'app/models/concerns/order_state_machine.rb', line: 21 } }])
    expect(pay.effects.map((f) => [f.when, f.kind, f.text, f.at.line])).toEqual([
      ['after_commit', 'webhook', 'send_webhook_if_changed', 17], ['after_commit', 'job', 'ReceiptJob.perform_later(id)', 18], ['before', 'call', 'apply_fees unless fee_applied?', 20]
    ])
    expect(m.events.find((e) => e.name === 'fail')!.transitions[0]).toMatchObject({ from: ['pending', 'created'], to: 'failed', guard: 'if: :bank_said_no?' })
    expect(m.events.find((e) => e.name === 'expire')!.effects).toEqual([{ when: 'after_commit', kind: 'notify', text: ':notify_customer', at: { file: 'app/models/concerns/order_state_machine.rb', line: 30 } }])
  })
  it('a named machine keeps its name, column and nested module; states declared in a loop come from the transitions', () => {
    const [named] = parseAasm('app/models/concerns/orders/review_machine.rb', NAMED)
    expect([named.owner, named.name, named.namespace, named.column]).toEqual(['Orders::ReviewMachine', 'review', 'review', 'review_status'])
    const [looped] = parseAasm('app/models/payout.rb', LOOPED)
    expect(looped.states.map((s) => `${s.name}${s.initial ? '*' : ''}`)).toEqual(['draft*', 'queued'])
  })
  it('side effects are classed by what they do', () => {
    expect(['send_webhook_if_changed', 'X.perform_async(1)', 'OrderMailer.paid.deliver_later', 'touch'].map(effectKind)).toEqual(['webhook', 'job', 'notify', 'call'])
  })
})

describe('routes', () => {
  it('reads namespaces, resources with only:, member routes, scopes with module: and plain routes', () => {
    expect(parseRoutes(ROUTES).map((r) => `${r.verb} ${r.path} ${r.controller}#${r.action} @${r.line}`)).toEqual([
      'GET /api/orders/:id api/orders#show @3', 'POST /api/orders/:id/callback api/orders#callback @5', 'POST /api/v1/refunds api/public/refunds#create @9', 'GET /up health#show @12'
    ])
  })
})

describe('triggers and direct writes', () => {
  const { machines, unattributed } = readMachines(SOURCES)
  const order = machines.find((m) => m.id === 'Order')!
  it('the concern belongs to the model that includes it', () => {
    expect(machines.map((m) => [m.id, m.model, m.file])).toEqual([['Order', 'Order', 'app/models/concerns/order_state_machine.rb']])
  })
  it('each call site: the caller (with its route), the condition lines around it verbatim, and may_ checks apart', () => {
    const rows = order.triggers.map((t) => [t.event, t.check, t.caller.kind, t.caller.name, t.caller.route, t.conditions.map((c) => `${c.text} @${c.at.line}`), t.at.line, t.at.file.split('/').pop()])
    expect(rows).toEqual([
      ['pay', false, 'webhook', 'Api::OrdersController#callback', 'POST /api/orders/:id/callback', ['case params[:paid] @5', "when 'Y' @6", 'order.pay! if order.may_pay? @7'], 7, 'orders_controller.rb'],
      ['pay', true, 'webhook', 'Api::OrdersController#callback', 'POST /api/orders/:id/callback', ['case params[:paid] @5', "when 'Y' @6", 'order.pay! if order.may_pay? @7'], 7, 'orders_controller.rb'],
      ['fail', false, 'webhook', 'Api::OrdersController#callback', 'POST /api/orders/:id/callback', ['case params[:paid] @5', 'else @8'], 9, 'orders_controller.rb'],
      ['expire', false, 'job', 'ExpiryJob#perform', null, [], 6, 'expiry_job.rb'],
      ['pay', false, 'service', 'Orders::SettleService#call', null, ['if @order.bid == bank_bid @4'], 5, 'settle_service.rb'],
      ['expire', false, 'service', 'Orders::SettleService#call', null, ['if @order.bid == bank_bid @4', 'elsif timed_out? @6'], 7, 'settle_service.rb']
    ])
  })
  it("a call on another object's result (Refunder.new(order).fail!) is not taken as the machine's", () => {
    expect([order.triggers.some((t) => t.at.line === 9 && t.at.file.endsWith('settle_service.rb')), unattributed]).toEqual([false, 1])
  })
  it('status writes that skip AASM are listed with their caller', () => {
    expect(order.writes.map((w) => [w.caller, w.text, w.at.file.split('/').pop(), w.at.line])).toEqual([
      ['Order#reopen', 'update!(status: :pending)', 'order.rb', 5],
      ['Orders::SettleService#call', '@order.status = :paid', 'settle_service.rb', 10]
    ])
  })
  it('scopeAt walks out through else to its if', () => {
    const lines = CONTROLLER.split('\n')
    expect(scopeAt('c.rb', lines, 8).conditions.map((c) => c.text)).toEqual(['case params[:paid]', 'else'])
  })
})

describe('the product model', () => {
  it('detects a Rails app and builds business flows plus controller features: route → action → service → event', () => {
    expect([railsReader.detect(['Gemfile', 'config/routes.rb', 'app/models/order.rb']), railsReader.detect(['Gemfile', 'app/models/order.rb'])]).toEqual([true, false])
    expect([railsReader.wanted('app/models/order.rb'), railsReader.wanted('spec/models/order_spec.rb'), railsReader.wanted('lib/tasks/x.rake'), railsReader.wanted('README.md')]).toEqual([true, false, true, false])
    const m = readRails(SOURCES)
    expect(m.nodes.app.children).toEqual(['area:flows', 'area:api'])
    expect([m.nodes['machine:Order'].machine, m.nodes['machine:Order'].hint]).toEqual(['Order', '5 states · 4 events · 5 triggers'])
    expect(m.nodes['ctl:api/orders'].flows.map((f) => [f.action, f.steps.map((s) => `${s.kind}:${s.label}`)])).toEqual([
      ['GET /api/orders/:id', ['call:GET /api/orders/:id', 'handler:orders#show']],
      ['POST /api/orders/:id/callback', ['call:POST /api/orders/:id/callback', 'handler:orders#callback', 'data:Order pay', 'data:Order fail']]
    ])
  })
  // A hand-made model: controllers under area:<folder> groups, as readRails leaves them.
  const modelOf = (ctls: string[], docFiles: Record<string, string> = {}) => {
    const base = { nameFrom: 'component' as const, nameAt: null, component: null, line: 1, basis: 'verified' as const, children: [] as string[], ref: null, entry: null, flows: [], uses: [], navigates: [], purpose: null, hint: null }
    const nodes: Record<string, any> = { app: { ...base, id: 'app', name: 'App', file: 'config/routes.rb', parent: null, children: [] } }
    for (const c of ctls) {
      const folder = `area:${c.split('/').slice(0, -1).join('/')}`
      if (!nodes[folder]) { nodes[folder] = { ...base, id: folder, name: folder, file: 'x', parent: 'app', children: [] }; nodes.app.children.push(folder) }
      const file = `app/controllers/${c}_controller.rb`
      nodes[`ctl:${c}`] = { ...base, id: `ctl:${c}`, name: c.split('/').pop()!.split('_').join(' '), component: c, file, parent: folder, children: [], flows: [{ files: [file, 'app/models/payment.rb'] }] }
      nodes[folder].children.push(`ctl:${c}`)
    }
    const anchors = [{ doc: 'lms/payment.md', file: 'app/models/payment.rb' }, ...Object.entries(docFiles).map(([file, doc]) => ({ doc, file }))]
    return attachDocAreas({ reader: 'rails', root: 'app', nodes, skipped: [], notes: [] } as any, anchors)
  }
  const tree = (m: any): string[] => {
    const out: string[] = []
    const walk = (id: string, d: number): void => { for (const c of m.nodes[id].children) { out.push(`${'  '.repeat(d)}${m.nodes[c].name}`); expect(m.nodes[c].parent).toBe(id); walk(c, d + 1) } }
    walk(m.root, 0)
    return out
  }
  it('a doc area takes a feature only when the doc cites its own file, not a shared file its flows touch', () => {
    const m = modelOf(['api/admin/api_key', 'api/public/lms/quote', 'api/public/lms/orders'], {
      'app/controllers/api/public/lms/quote_controller.rb': 'lms/quote.md', 'app/controllers/api/public/lms/orders_controller.rb': 'lms/order.md'
    })
    // every flow touches app/models/payment.rb, which the lms doc cites: api key still stays in its own folder
    expect(tree(m)).toEqual(['lms', '  api › public › lms', '    quote', '    orders', 'area:api/admin', '  api key'])
  })
  it(`a level never holds more than ${MAX_PER_LEVEL} items: folders stay, loose features split by first word, then by name`, () => {
    const many = Array.from({ length: 30 }, (_, i) => `api/internal/thing_${String(i).padStart(2, '0')}`)
    const m = modelOf([...many, 'api/internal/merchant_a', 'api/internal/merchant_b', 'api/internal/merchant_c'])
    const levels = Object.values<any>(m.nodes).map((n) => n.children.length)
    expect(Math.max(...levels)).toBeLessThanOrEqual(MAX_PER_LEVEL)
    const groups = m.nodes['area:api/internal'].children.map((c: string) => m.nodes[c].name)
    // split only as much as needed: once the 30 "thing" ones are grouped the level holds 4, so merchants stay loose
    expect(groups).toEqual(['merchant a', 'merchant b', 'merchant c', 'thing …'])
    // 30 all named "thing …": a first-word split cannot help, so they go into two name ranges
    expect(m.nodes['area:api/internal~thing'].children.map((c: string) => `${m.nodes[c].name} (${m.nodes[c].children.length})`)).toEqual(['thing 00 … thing 14 (15)', 'thing 15 … thing 29 (15)'])
  })
  it('a group left with one item dissolves into its parent; empty groups go', () => {
    const m = modelOf(['api/v1/orders', 'api/v1/refunds', 'api/v2/quote'], { 'app/controllers/api/v1/orders_controller.rb': 'lms/order.md', 'app/controllers/api/v1/refunds_controller.rb': 'lms/order.md' })
    expect(tree(m)).toEqual(['lms', '  api › v1', '    orders', '    refunds', 'area:api/v2', '  quote'])
  })
  it('flow docs regroup features under their areas; areas left empty go', () => {
    const m = attachDocAreas(readRails(SOURCES), [{ doc: 'payments/orders.md', file: 'app/models/concerns/order_state_machine.rb' }, { doc: 'payments/x.md', file: 'app/jobs/expiry_job.rb' }])
    expect([m.nodes.app.children, m.nodes['doc:payments'].children, m.nodes['machine:Order'].parent]).toEqual([['doc:payments', 'area:api'], ['machine:Order'], 'doc:payments'])
  })
})
