// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { execFileSync } from 'child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs'
import { beforeEach, describe, expect, it } from 'vitest'
import type { FlowDocsRun } from '../../shared/flow-docs-run'
import { join } from '../../shared/path'
import { FlowDocsWriter, type DocsRunner } from '../flow-docs-run'
import { openStore } from '../store'
import { folderFor } from './any-system'

const reply = (result: string): { code: number; out: string } => ({ code: 0, out: JSON.stringify({ result, usage: { input_tokens: 1, output_tokens: 1 }, total_cost_usd: 0.01 }) })
const FLOWS = reply('<map>{"flows":[{"name":"Refunds","covers":"Money back"},{"name":"Check-out!","covers":"Paying"},{"name":"../../etc","covers":"odd name"}]}</map>')

describe('flow docs written in the background', () => {
  let project: string, target: string, seen: string[], runs: { args: string[]; cwd: string }[], firstDocs: string[][]
  const writer = (run: DocsRunner): FlowDocsWriter => new FlowDocsWriter({
    db: openStore(join(folderFor('board-'), 'b.db')), houseStyle: () => 'Anchor everything.', commitOf: async () => 'abc',
    run: (args, o) => { runs.push({ args, cwd: o.cwd }); return run(args, o) },
    firstDocWritten: (...a) => void firstDocs.push(a), changed: (r) => void seen.push(r?.phase ?? 'gone')
  })
  beforeEach(() => {
    project = folderFor('shop-')
    execFileSync('git', ['init', '-q'], { cwd: project })
    writeFileSync(join(project, 'cart.ts'), 'a\nb\n')
    target = join(project, 'Claude Docs')
    ;[seen, runs, firstDocs] = [[], [], []]
  })
  const docFor: DocsRunner = async (args) => (args[1].startsWith('List the main') ? FLOWS : reply('<doc># A flow\n`cart.ts:1` and `cart.ts:9`</doc>'))

  it('finds the flows, waits for your choice, and writes only the ones you picked', async () => {
    const w = writer(docFor)
    await w.find(project, target)
    expect(w.current()).toMatchObject({ phase: 'choose', flows: [{ slug: 'refunds' }, { slug: 'check-out' }, { slug: 'etc' }] })
    expect(existsSync(target)).toBe(false) // nothing in the project before you choose
    await w.write(['refunds'])
    expect(w.current()).toMatchObject({ phase: 'done', written: ['refunds'], notWritten: [], brokenLinks: 1 })
    expect(readFileSync(join(target, 'refunds/CLAUDE.md'), 'utf8')).toBe('# A flow\n`cart.ts:1` and `cart.ts:9`\n')
    expect(existsSync(join(target, 'check-out'))).toBe(false)
    expect(readFileSync(join(target, 'CLAUDE.md'), 'utf8')).toContain('- [Refunds](refunds/CLAUDE.md): Money back')
    expect(firstDocs).toEqual([[project, target]])
    expect(seen).toEqual(['finding', 'choose', 'writing', 'writing', 'done'])
  })

  it('Claude can only read, only in the project, with no commands and none of your settings', async () => {
    const w = writer(docFor)
    await w.find(project, target)
    await w.write(['refunds'])
    expect(runs).toHaveLength(2)
    for (const { args, cwd } of runs) {
      expect(cwd).toBe(project)
      expect(args.slice(args.indexOf('--restricted'))).toEqual(['--restricted', '--strict-mcp-config', '--tools', 'Read,Glob,Grep'])
      expect(args.filter((a) => ['--add-dir', '--allowedTools'].includes(a))).toEqual([])
      expect(args.slice(args.indexOf('--permission-prompts')).slice(0, 2)).toEqual(['--permission-prompts', 'none'])
    }
  })

  it('Stop ends the running Claude, and what was written stays', async () => {
    let stopped = false
    const w = writer((args, o) => (args[1].includes('"Check-out!"')
      ? new Promise((done) => { o.signal.addEventListener('abort', () => { stopped = true; done({ code: 1, out: '' }) }); setTimeout(() => w.stop()) })
      : docFor(args, o)))
    await w.find(project, target)
    await w.write(['refunds', 'check-out'])
    expect([stopped, w.current()!.phase, w.current()!.written]).toEqual([true, 'stopped', ['refunds']])
    expect(existsSync(join(target, 'refunds/CLAUDE.md'))).toBe(true)
  })

  it('one doc that fails is named, and the others are still written; a doc already there is never replaced', async () => {
    const w = writer(async (args, o) => (args[1].includes('"Check-out!"') ? { code: 1, out: 'limit reached' } : docFor(args, o)))
    await w.find(project, target)
    mkdirSync(join(target, 'etc'), { recursive: true })
    writeFileSync(join(target, 'etc/CLAUDE.md'), 'mine')
    await w.write(['refunds', 'check-out', 'etc'])
    const run = w.current() as FlowDocsRun
    expect([run.phase, run.written, run.notWritten.map((n) => n.name)]).toEqual(['done', ['refunds'], ['Check-out!', '../../etc']])
    expect(run.notWritten[0].why).toBe('Claude stopped: limit reached')
    expect(readFileSync(join(target, 'etc/CLAUDE.md'), 'utf8')).toBe('mine')
  })

  it('a second run waits for the first, and an old Claude Code is named as the reason', async () => {
    const w = writer(async () => ({ code: 1, out: "error: unknown option '--restricted'" }))
    const first = w.find(project, target)
    expect(() => w.find(project, target)).toThrow('already being written')
    await first
    expect(w.current()).toMatchObject({ phase: 'failed', problem: 'Your Claude Code is too old for this. Update it with: claude update' })
    expect(() => writer(docFor).find(folderFor('empty-'), join(folderFor('plain-'), 'Claude Docs'))).toThrow('no git project')
  })
})
