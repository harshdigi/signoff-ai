// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { execFileSync } from 'child_process'
import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { beforeAll, describe, expect, it } from 'vitest'
import { childrenOf, findDefinitions, findReferences, importOf, listDir, railsFiles, resolveImport } from '../code-nav'

// A folder of two repos: a Rails app and a TypeScript app. Files are added to git (git grep reads tracked files).
let folder: string
const repo = (name: string, files: Record<string, string>): string => {
  const root = join(folder, name)
  mkdirSync(root)
  execFileSync('git', ['init', '-q'], { cwd: root })
  for (const [p, text] of Object.entries(files)) {
    mkdirSync(join(root, p, '..'), { recursive: true })
    writeFileSync(join(root, p), text)
  }
  execFileSync('git', ['add', '.'], { cwd: root })
  return root
}
let api: string
let web: string
beforeAll(() => {
  folder = realpathSync(mkdtempSync(join(tmpdir(), 'code-nav-')))
  api = repo('api', {
    'app/models/payment.rb': 'class Payment < ApplicationRecord\n  STATUSES = %w[new paid]\n  scope :settled, -> { where(status: "paid") }\n  has_many :refunds\n  attr_reader :gateway\n  event :approve do\n  end\n  def self.lookup(id)\n  end\n  def valid?\n  end\nend\n',
    'app/services/payments/refund.rb': 'module Payments\n  class Refund\n    def call\n      Payment.lookup(1)\n    end\n  end\nend\n',
    'app/services/billing/refund.rb': 'module Billing\n  class Refund\n  end\nend\n',
    'app/jobs/refund_job.rb': 'class RefundJob\n  def perform\n    Payments::Refund.new.call\n  end\nend\n',
    'lib/payment.rb': 'module Legacy\n  class Payment\n  end\nend\n',
    'spec/models/payment_spec.rb': 'class Payment\n  def valid?\n  end\nend\nRSpec.describe Payment do\nend\n',
    '.gitignore': 'log/\ntmp/\n',
    'log/dev.log': 'class Payment\n',
    'README.md': 'Payment docs\n'
  })
  web = repo('web', {
    'src/app.ts': "import { Store } from './store'\nimport helper, { format as fmt } from './util/format.js'\nimport type { Widget } from './widgets'\nconst s = new Store()\nfmt(helper)\nlet w: Widget\n",
    'src/store.ts': 'export class Store {\n}\n',
    'src/util/format.ts': 'export function format() {}\nexport default function main() {}\n',
    'src/widgets/index.ts': "export * from './widget'\n",
    'src/widgets/widget.ts': 'export interface Widget { id: string }\n',
    'src/other/store.ts': 'export class Store {}\n',
    'src/consts.ts': 'export const LIMIT: number = 3\nexport type Shape = { a: 1 }\nexport enum Color { Red }\nexport async function load() {}\n',
    'src/store.test.ts': 'class Store {}\n'
  })
  mkdirSync(join(folder, 'outside'))
  writeFileSync(join(folder, 'outside', 'secret.rb'), 'class Payment\nend\n')
})

const where = (hits: { path: string; line: number }[]): string[] => hits.map((h) => `${h.path}:${h.line}`)

describe('go to definition: Ruby', () => {
  it('finds class, constant, scope, association, attr, AASM event, def and def self.', async () => {
    const at = async (word: string): Promise<string[]> => where(await findDefinitions(folder, api, 'app/services/payments/refund.rb', word, 4))
    expect((await at('STATUSES'))).toEqual(['app/models/payment.rb:2'])
    expect((await at('settled'))).toEqual(['app/models/payment.rb:3'])
    expect((await at('refunds'))).toEqual(['app/models/payment.rb:4'])
    expect((await at('gateway'))).toEqual(['app/models/payment.rb:5'])
    expect((await at('approve'))).toEqual(['app/models/payment.rb:6'])
    expect((await at('lookup'))).toEqual(['app/models/payment.rb:8'])
    expect((await at('valid'))).toEqual(['app/models/payment.rb:10']) // valid? clicked as "valid"; the spec's copy is left out
  })

  it('goes straight to the class in the file Rails autoloads it from, leaving out tests, ignored files and docs', async () => {
    expect(where(await findDefinitions(folder, api, 'app/services/payments/refund.rb', 'Payment', 4))).toEqual(['app/models/payment.rb:1'])
  })

  it('lists every candidate, the Rails file first, when none is the exact autoload file', async () => {
    expect(where(await findDefinitions(folder, api, 'app/services/payments/refund.rb', 'Refund', 2))).toEqual(['app/services/payments/refund.rb:2', 'app/services/billing/refund.rb:2'])
  })

  it('uses the namespace on the clicked line: Payments::Refund -> payments/refund.rb before billing/refund.rb', async () => {
    expect(railsFiles('    Payments::Refund.new.call', 'Refund')).toEqual(['payments/refund.rb', 'refund.rb'])
    expect(where(await findDefinitions(folder, api, 'app/jobs/refund_job.rb', 'Refund', 3))).toEqual(['app/services/payments/refund.rb:2'])
  })

  it('searches tests too when the file you are in is a test, same file first', async () => {
    expect(where(await findDefinitions(folder, api, 'spec/models/payment_spec.rb', 'valid', 2))).toEqual(['spec/models/payment_spec.rb:2', 'app/models/payment.rb:10'])
  })
})

describe('go to definition: TypeScript', () => {
  it('finds class, interface, type, enum, const and async function', async () => {
    const at = async (word: string): Promise<string[]> => where(await findDefinitions(folder, web, 'src/consts.ts', word, 1))
    expect(await at('LIMIT')).toEqual(['src/consts.ts:1'])
    expect(await at('Shape')).toEqual(['src/consts.ts:2'])
    expect(await at('Color')).toEqual(['src/consts.ts:3'])
    expect(await at('load')).toEqual(['src/consts.ts:4'])
    expect(await at('Widget')).toEqual(['src/widgets/widget.ts:1'])
  })

  it('follows the import first: relative path, .js naming a .ts file, renamed and default imports, index re-exports', async () => {
    expect(where(await findDefinitions(folder, web, 'src/app.ts', 'Store', 4))).toEqual(['src/store.ts:1', 'src/other/store.ts:1'])
    expect(where(await findDefinitions(folder, web, 'src/app.ts', 'fmt', 5))).toEqual(['src/util/format.ts:1'])
    expect(where(await findDefinitions(folder, web, 'src/app.ts', 'helper', 5))).toEqual(['src/util/format.ts:2'])
    expect(where(await findDefinitions(folder, web, 'src/app.ts', 'Widget', 6))).toEqual(['src/widgets/widget.ts:1'])
  })

  it('reads import statements and resolves paths', () => {
    expect(importOf("import a, { b as c, type D } from './x'", 'c')).toEqual({ from: './x', name: 'b' })
    expect(importOf("import a, { b as c, type D } from './x'", 'D')).toEqual({ from: './x', name: 'D' })
    expect(importOf("import a from './x'", 'a')).toEqual({ from: './x', name: 'default' })
    expect(importOf("import * as ns from './x'", 'ns')).toEqual({ from: './x', name: '*' })
    expect(importOf("const { readFile: rf } = require('fs')", 'rf')).toEqual({ from: 'fs', name: 'readFile' })
    expect(importOf("import './side'\nconst a = 1", 'a')).toBeNull()
    expect(resolveImport(web, 'src/app.ts', './widgets')).toBe('src/widgets/index.ts')
    expect(resolveImport(web, 'src/app.ts', 'react')).toBeNull()
    expect(resolveImport(web, 'src/app.ts', '../../api/x')).toBeNull()
  })

  it('caps the results at 30, a repo cloned a moment ago included', async () => {
    const many = Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`src/m${i}.ts`, 'export function dup() {}\n']))
    const big = repo('big', many)
    expect((await findDefinitions(folder, big, 'src/m0.ts', 'dup', 1))).toHaveLength(30)
  })
})

describe('find references', () => {
  it('lists whole-word uses, tests included, capped at 200', async () => {
    expect(where((await findReferences(folder, api, 'app/models/payment.rb', 'lookup')).hits)).toEqual(['app/models/payment.rb:8', 'app/services/payments/refund.rb:4'])
    const lots = repo('lots', { 'a.rb': 'ping\n'.repeat(250) })
    expect(await findReferences(folder, lots, 'a.rb', 'ping')).toMatchObject({ truncated: true })
    expect((await findReferences(folder, lots, 'a.rb', 'ping')).hits).toHaveLength(200)
  })
})

describe('path guard', () => {
  it('refuses roots that are not repos of the folder, paths that leave the repo, and symlinks out of it', async () => {
    await expect(findDefinitions(folder, join(folder, 'outside'), 'secret.rb', 'Payment', 1)).rejects.toThrow(/not a repo of the open folder/)
    await expect(findDefinitions(folder, api, '../outside/secret.rb', 'Payment', 1)).rejects.toThrow(/outside the repo/)
    await expect(findReferences(folder, api, '../outside/secret.rb', 'Payment')).rejects.toThrow(/outside the repo/)
    await expect(listDir(folder, api, '../outside')).rejects.toThrow(/outside the repo/)
    const linked = repo('linked', {})
    symlinkSync(join(folder, 'outside'), join(linked, 'out'))
    await expect(listDir(folder, linked, 'out')).rejects.toThrow(/outside the repo/)
    await expect(findDefinitions(folder, linked, 'out/secret.rb', 'Payment', 1)).rejects.toThrow(/outside the repo/)
  })
})

describe('Files tree listing', () => {
  it('lists immediate children only, folders first, hiding ignored files, new files included', async () => {
    writeFileSync(join(api, 'NEW.md'), 'not added yet\n')
    mkdirSync(join(api, 'tmp'), { recursive: true })
    writeFileSync(join(api, 'tmp', 'cache'), 'x')
    expect(await listDir(folder, api, '')).toEqual([
      { name: 'app', path: 'app', dir: true }, { name: 'lib', path: 'lib', dir: true }, { name: 'spec', path: 'spec', dir: true },
      { name: '.gitignore', path: '.gitignore', dir: false }, { name: 'NEW.md', path: 'NEW.md', dir: false }, { name: 'README.md', path: 'README.md', dir: false }
    ])
    expect(await listDir(folder, api, 'app/models')).toEqual([{ name: 'payment.rb', path: 'app/models/payment.rb', dir: false }])
  })

  it('derives children from paths, a new folder shown as one entry', () => {
    expect(childrenOf(['a/b.ts', 'a/c/d.ts', 'a/new/', 'ab.ts'], 'a')).toEqual([
      { name: 'c', path: 'a/c', dir: true }, { name: 'new', path: 'a/new', dir: true }, { name: 'b.ts', path: 'a/b.ts', dir: false }
    ])
  })
})
