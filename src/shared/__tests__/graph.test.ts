// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { describe, expect, it } from 'vitest'
import { buildArgs, dependents, excludeOut, graphFor, MAX_FILES, MAX_NEIGHBOURS, MAX_RELATED, neighbourhood, readGraph, related, safeEnv, unsetModelKeys } from '../graph'

// SIGNOFF-46-GRAPH. The fixture has the shape graphify 0.9.103 writes (checked on a real run): node-link data under
// "edges", repo-relative source_file, relations contains / imports / imports_from / calls.
const node = (id: string, file: string, label = id): object => ({ id, label, file_type: 'code', source_file: file })
const edge = (source: string, target: string, relation: string): object => ({ source, target, relation, confidence: 'EXTRACTED' })
const GRAPH = {
  nodes: [
    node('sens', 'shared/sensitive.ts', 'sensitive.ts'), node('sens_match', 'shared/sensitive.ts', 'match()'),
    node('board', 'shared/board.ts', 'board.ts'), node('board_add', 'shared/board.ts', 'addReview()'),
    node('cli', 'cli/decide.ts', 'decide.ts'), node('ref_fs', ''), node('test', 'shared/__tests__/sensitive.test.ts', 'sensitive.test.ts')
  ],
  edges: [
    edge('sens', 'sens_match', 'contains'), edge('board', 'sens', 'imports_from'), edge('board_add', 'sens_match', 'calls'),
    edge('cli', 'sens_match', 'calls'), edge('cli', 'board_add', 'calls'), edge('sens', 'ref_fs', 'imports_from'),
    edge('test', 'sens', 'imports_from'), edge('test', 'sens_match', 'imports')
  ]
}

describe('the graph a checkout uses', () => {
  const tree = (): { main: string; wt: string } => {
    const root = mkdtempSync(join(tmpdir(), 'gf-'))
    const main = join(root, 'main'), wt = join(root, 'wt')
    mkdirSync(join(main, 'graphify-out', 'cache'), { recursive: true })
    mkdirSync(wt)
    writeFileSync(join(main, 'graphify-out', 'graph.json'), '{"nodes":[],"links":[]}')
    writeFileSync(join(main, 'graphify-out', 'cache', 'a.json'), 'x')
    return { main, wt }
  }
  it('a worktree without a graph starts from a copy of the main checkout\'s, cache included', async () => {
    const { main, wt } = tree()
    expect(await graphFor(main, wt)).toEqual({ at: wt, seeded: true })
    expect(readFileSync(join(wt, 'graphify-out', 'cache', 'a.json'), 'utf8')).toBe('x')
    expect(await graphFor(main, wt)).toEqual({ at: wt, seeded: false })
  })
  it('the main checkout uses its own graph; no graph anywhere is null', async () => {
    const { main, wt } = tree()
    expect(await graphFor(main, main)).toEqual({ at: main, seeded: false })
    expect(await graphFor(wt, wt)).toBeNull()
    expect(await graphFor(join(wt, 'nope'), wt)).toBeNull()
  })
})

describe('code graph', () => {
  it('lists files outside the diff that reference it, most references first; own symbols and unknown files ignored', () => {
    expect(dependents(readGraph(JSON.stringify(GRAPH)), '/r', ['shared/sensitive.ts'])).toEqual({
      files: [
        { file: 'shared/__tests__/sensitive.test.ts', via: ['sensitive.ts (imports_from)', 'match() (imports)'] },
        { file: 'shared/board.ts', via: ['sensitive.ts (imports_from)', 'match() (calls)'] },
        { file: 'cli/decide.ts', via: ['match() (calls)'] }
      ],
      more: 0, note: 'Static references only: callbacks, concerns and dynamic dispatch are not seen.'
    })
  })

  it('a file in the diff is never listed as affected; absolute paths are made repo-relative', () => {
    const r = dependents(readGraph(JSON.stringify(GRAPH)), '/r', ['/r/shared/sensitive.ts', 'shared/board.ts'])
    expect(r.files.map((f) => f.file)).toEqual(['cli/decide.ts', 'shared/__tests__/sensitive.test.ts'])
  })

  it('caps the list and counts the rest', () => {
    const many = { nodes: [node('t', 'a.ts'), ...Array.from({ length: 25 }, (_, i) => node(`n${i}`, `f${String(i).padStart(2, '0')}.ts`))],
      edges: Array.from({ length: 25 }, (_, i) => edge(`n${i}`, 't', 'calls')) }
    const r = dependents(readGraph(JSON.stringify(many)), '/r', ['a.ts'])
    expect([r.files.length, r.more, r.files[0].file]).toEqual([MAX_FILES, 5, 'f00.ts'])
  })

  it('related paths not changed: other callers of what the diff calls, outside the diff and not already affected (SIGNOFF-51)', () => {
    const g = readGraph(JSON.stringify({
      nodes: [node('pay', 'app/pay.rb', 'charge()'), node('otp', 'app/otp.rb', 'verify()'), node('log', 'lib/log.rb', 'log()'),
        node('refund', 'app/refund.rb', 'refund()'), node('admin', 'app/admin.rb', 'force()'), node('user', 'app/user.rb', 'use()'), node('imp', 'app/imp.rb', 'imp()')],
      edges: [edge('pay', 'otp', 'calls'), edge('pay', 'log', 'calls'), edge('refund', 'otp', 'calls'), edge('refund', 'log', 'calls'),
        edge('admin', 'log', 'calls'), edge('user', 'pay', 'calls'), edge('imp', 'otp', 'imports'), edge('log', 'log', 'calls')]
    }))
    // refund calls both callees; admin one; user calls the diff itself (Also affects), imp only imports.
    expect(related(g, '/r', ['app/pay.rb'], ['app/user.rb'])).toEqual({ files: [{ file: 'app/refund.rb', via: ['verify()', 'log()'] }, { file: 'app/admin.rb', via: ['log()'] }], more: 0 })
    expect(related(g, '/r', ['app/pay.rb', 'app/otp.rb'], []).files.map((f) => f.file)).toEqual(['app/admin.rb', 'app/refund.rb'])
  })

  it('related paths are capped and the rest counted', () => {
    const many = { nodes: [node('d', 'd.ts'), node('c', 'c.ts'), ...Array.from({ length: 14 }, (_, i) => node(`s${i}`, `s${String(i).padStart(2, '0')}.ts`))],
      edges: [edge('d', 'c', 'calls'), ...Array.from({ length: 14 }, (_, i) => edge(`s${i}`, 'c', 'calls'))] }
    const r = related(readGraph(JSON.stringify(many)), '/r', ['d.ts'], [])
    expect([r.files.length, r.more, r.files[0].file]).toEqual([MAX_RELATED, 4, 's00.ts'])
  })

  it('neighbourhood: changed files the graph knows, one hop each way, one link per file pair (SIGNOFF-51)', () => {
    const h = neighbourhood(readGraph(JSON.stringify(GRAPH)), '/r', ['shared/sensitive.ts', 'unknown.md'])
    expect(h).toEqual({
      changed: ['shared/sensitive.ts'],
      neighbours: ['shared/__tests__/sensitive.test.ts', 'shared/board.ts', 'cli/decide.ts'],
      links: [
        { from: 'shared/board.ts', to: 'shared/sensitive.ts', label: 'imports_from sensitive.ts, calls match()' },
        { from: 'cli/decide.ts', to: 'shared/sensitive.ts', label: 'calls match()' },
        { from: 'shared/__tests__/sensitive.test.ts', to: 'shared/sensitive.ts', label: 'imports_from sensitive.ts, imports match()' }
      ],
      more: 0
    })
    const many = { nodes: [node('t', 'a.ts'), ...Array.from({ length: 35 }, (_, i) => node(`n${i}`, `f${String(i).padStart(2, '0')}.ts`))],
      edges: Array.from({ length: 35 }, (_, i) => edge(`n${i}`, 't', 'calls')) }
    const big = neighbourhood(readGraph(JSON.stringify(many)), '/r', ['a.ts'])
    expect([big.neighbours.length, big.more, big.links.length]).toEqual([MAX_NEIGHBOURS, 5, MAX_NEIGHBOURS])
  })

  it('reads older "links" graphs, and refuses one without nodes', () => {
    expect(readGraph(JSON.stringify({ nodes: [], links: [edge('a', 'b', 'calls')] })).edges).toHaveLength(1)
    expect(() => readGraph('{"edges": []}')).toThrow('graph.json has no nodes list')
  })

  it('always code-only, never clustering; no model keys reach graphify', () => {
    expect([buildArgs('/r', 'build'), buildArgs('/r', 'update')]).toEqual([['extract', '/r', '--code-only', '--no-cluster'], ['update', '/r', '--no-cluster']])
    const env = { PATH: '/bin', HOME: '/h', ANTHROPIC_API_KEY: 'x', OPENAI_API_KEY: 'y', GEMINI_API_KEY: 'z', GRAPHIFY_BACKEND: 'kimi', AWS_PROFILE: 'p' }
    expect(safeEnv(env)).toEqual({ PATH: '/bin', HOME: '/h', GRAPHIFY_QUERY_LOG_DISABLE: '1' })
    expect(unsetModelKeys(env)).toEqual(['-u', 'ANTHROPIC_API_KEY', '-u', 'OPENAI_API_KEY', '-u', 'GEMINI_API_KEY', '-u', 'GRAPHIFY_BACKEND', '-u', 'AWS_PROFILE'])
  })

  it('hides graphify-out from git through the local exclude file, once', () => {
    const repo = mkdtempSync(join(tmpdir(), 'tgraph-'))
    mkdirSync(join(repo, '.git', 'info'), { recursive: true })
    writeFileSync(join(repo, '.git', 'info', 'exclude'), '*.log')
    excludeOut(repo)
    excludeOut(repo)
    expect(readFileSync(join(repo, '.git', 'info', 'exclude'), 'utf8')).toBe('*.log\n# Signoff AI code graph (local only)\ngraphify-out/\n')
  })

})
