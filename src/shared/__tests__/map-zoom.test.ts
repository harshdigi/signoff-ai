// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { mkdirSync, mkdtempSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { describe, expect, it } from 'vitest'
import { indexDocs, readDocsMeta } from '../../main/flows'
import { fileLinks, readGraph } from '../graph'
import {
  anchorsOfRepo, docArea, folderArea, folderModule, nearFiles, PAGE, placeFiles, taskMap, zoomInto, zoomOut, zoomView, type Place, type RepoAnchor
} from '../map-zoom'
import type { MapEntity, ProjectMap } from '../project-map'

// SIGNOFF-51: Map β zoom levels.
const doc = (dir: string, rel: string, text: string): void => {
  mkdirSync(join(dir, rel, '..'), { recursive: true })
  writeFileSync(join(dir, rel), text)
}

describe('module and area rules', () => {
  it('a module is the folder, capped at three; the folder area is the first folder under app/<type>/, else the top folder', () => {
    expect([folderModule('app/services/lms/orders/x.rb'), folderModule('src/main/x.ts'), folderModule('Gemfile')]).toEqual(['app/services/lms', 'src/main', '.'])
    expect([folderArea('app/services/lms/x.rb'), folderArea('app/services/x.rb'), folderArea('lib/tasks/a.rake'), folderArea('Rakefile')]).toEqual(['lms', 'app', 'lib', '.'])
    expect([docArea('lms/orders/CLAUDE.md'), docArea('CLAUDE.md')]).toEqual(['lms', null])
  })
})

describe('flow docs anchors', () => {
  it('reads anchors like anchors.py: the repo by prefix, a repo-name prefix stripped, other repos and paths under no prefix skipped', () => {
    const dir = mkdtempSync(join(tmpdir(), 'docs-'))
    doc(dir, 'CLAUDE.md', 'Index: `app/models/order.rb:1`\n')
    doc(dir, 'lms/CLAUDE.md', '# Orders\nSee `app/services/lms/order.rb:12` and `shop_service/app/models/order.rb:3-9`.\n')
    doc(dir, 'lms/quotes/CLAUDE.md', 'Quote `app/services/lms/quote.rb` and `shop-checkout/apps/lms/page.tsx:4` and `scripts/x.py:1`\n')
    doc(dir, 'customer-ids/CLAUDE.md', 'KYC `app/models/order.rb:20`\n')
    writeFileSync(join(dir, 'docs-meta.json'), JSON.stringify({ repos: {
      shop_service: { path: '~/x/baseline', prefixes: ['app/', 'lib/'] },
      'shop-checkout': { path: '~/x/checkout', prefixes: ['shop-checkout/apps/'] }
    } }))
    const anchors = indexDocs(dir).anchors
    const meta = readDocsMeta(dir)
    expect(anchorsOfRepo(anchors, meta, '/Users/me/shop_service')).toEqual([
      { doc: 'CLAUDE.md', file: 'app/models/order.rb' },
      { doc: 'customer-ids/CLAUDE.md', file: 'app/models/order.rb' },
      { doc: 'lms/CLAUDE.md', file: 'app/services/lms/order.rb' }, // shop_service/app/...: under no prefix, skipped as anchors.py does
      { doc: 'lms/quotes/CLAUDE.md', file: 'app/services/lms/quote.rb' }
    ])
    expect(anchorsOfRepo(anchors, meta, '/Users/me/shop-checkout')).toEqual([{ doc: 'lms/quotes/CLAUDE.md', file: 'apps/lms/page.tsx' }])
    expect(anchorsOfRepo(anchors, meta, '/Users/me/other')).toEqual([])
  })

  it('without docs-meta.json every anchor is taken as the repo\'s, its folder prefix stripped', () => {
    const dir = mkdtempSync(join(tmpdir(), 'docs-'))
    doc(dir, 'pay/CLAUDE.md', '`web/src/a.ts:1` `src/b.ts`\n')
    expect(readDocsMeta(dir)).toEqual({})
    expect(anchorsOfRepo(indexDocs(dir).anchors, readDocsMeta(dir), '/r/web')).toEqual([{ doc: 'pay/CLAUDE.md', file: 'src/a.ts' }, { doc: 'pay/CLAUDE.md', file: 'src/b.ts' }])
  })
})

describe('placing files', () => {
  const a = (doc: string, file: string): RepoAnchor => ({ doc, file })
  it('docs areas by most anchors (ties by name), majority inheritance inside a module, else the folder rule', () => {
    const files = [
      'app/services/lms/order.rb', 'app/services/lms/quote.rb', 'app/services/lms/helper.rb', // documented module
      'app/models/order.rb', 'app/models/user.rb', 'app/models/kit.rb', // split module: no majority
      'app/jobs/refunds/a.rb', 'lib/x.rb', 'gone.rb'
    ]
    const places = placeFiles(files, [
      a('lms/CLAUDE.md', 'app/services/lms/order.rb'), a('lms/q/CLAUDE.md', 'app/services/lms/order.rb'), a('customer-ids/CLAUDE.md', 'app/services/lms/order.rb'),
      a('lms/CLAUDE.md', 'app/services/lms/quote.rb'),
      a('lms/CLAUDE.md', 'app/models/order.rb'), a('customer-ids/CLAUDE.md', 'app/models/kit.rb'),
      a('cards-api/CLAUDE.md', 'app/models/user.rb'), a('customer-ids/CLAUDE.md', 'app/models/user.rb'),
      a('CLAUDE.md', 'lib/x.rb'), a('lms/CLAUDE.md', 'not/in/repo.rb')
    ])
    expect(Object.fromEntries(places)).toEqual({
      'app/services/lms/order.rb': { module: 'app/services/lms', area: 'lms', basis: 'docs' },
      'app/services/lms/quote.rb': { module: 'app/services/lms', area: 'lms', basis: 'docs' },
      'app/services/lms/helper.rb': { module: 'app/services/lms', area: 'lms', basis: 'inferred' },
      'app/models/order.rb': { module: 'app/models', area: 'lms', basis: 'docs' },
      'app/models/user.rb': { module: 'app/models', area: 'cards-api', basis: 'docs' }, // 1-1 tie: first by name
      'app/models/kit.rb': { module: 'app/models', area: 'customer-ids', basis: 'docs' },
      'app/jobs/refunds/a.rb': { module: 'app/jobs/refunds', area: 'refunds', basis: 'folder' },
      'lib/x.rb': { module: 'lib', area: 'lib', basis: 'folder' }, // a doc at the top of the folder has no area
      'gone.rb': { module: '.', area: '.', basis: 'folder' }
    })
  })

  it('a module whose documented files split evenly inherits nothing', () => {
    const places = placeFiles(['m/a.rb', 'm/b.rb', 'm/c.rb'], [a('x/CLAUDE.md', 'm/a.rb'), a('y/CLAUDE.md', 'm/b.rb')])
    expect(places.get('m/c.rb')).toEqual({ module: 'm', area: 'm', basis: 'folder' })
  })
})

// lms: a/ (task) calls b/ 3 times and c/ once; kit: k/ calls a/ twice. Unrelated z/.
const FILES = ['lms/a/one.rb', 'lms/a/two.rb', 'lms/b/three.rb', 'lms/c/four.rb', 'kit/k/five.rb', 'z/six.rb']
const places = (): Map<string, Place> => new Map(FILES.map((f) => [f, { module: folderModule(f), area: f.split('/')[0], basis: f.startsWith('lms') ? 'docs' : 'folder' }]))
const LINKS = [
  { from: 'lms/a/one.rb', to: 'lms/b/three.rb', weight: 2 }, { from: 'lms/a/two.rb', to: 'lms/b/three.rb', weight: 1 },
  { from: 'lms/a/one.rb', to: 'lms/c/four.rb', weight: 1 }, { from: 'kit/k/five.rb', to: 'lms/a/one.rb', weight: 2 }, { from: 'lms/a/one.rb', to: 'lms/a/two.rb', weight: 5 }
]
const ANCHORS = [{ doc: 'lms/CLAUDE.md', file: 'lms/a/one.rb' }, { doc: 'lms/CLAUDE.md', file: 'lms/b/three.rb' }]

describe('zoom views', () => {
  const view = (level: 'task' | 'module' | 'area' | 'project', focus: Parameters<typeof zoomView>[0]['zoom']['focus'] = { kind: 'task' }) =>
    zoomView({ places: places(), links: LINKS, anchors: ANCHORS, task: ['lms/a/one.rb'], zoom: { level, focus, page: 0 } })

  it('task level: the task files and their direct neighbours, most references first', () => {
    const v = view('task')
    expect(v.boxes.map((b) => [b.key, b.kind, b.here])).toEqual([
      ['lms/a/one.rb', 'file', true], ['lms/a/two.rb', 'file', false], ['kit/k/five.rb', 'file', false], ['lms/b/three.rb', 'file', false], ['lms/c/four.rb', 'file', false]
    ])
    expect(v.crumbs).toEqual({ area: null, module: null })
  })

  it('module level: the task modules and modules they link to, links summed into weights', () => {
    const v = view('module')
    expect(v.boxes.map((b) => [b.key, b.files, b.here, b.area])).toEqual([['lms/a', 2, true, 'lms'], ['lms/b', 1, false, 'lms'], ['kit/k', 1, false, 'kit'], ['lms/c', 1, false, 'lms']])
    expect(v.links).toEqual([{ from: 'lms/a', to: 'lms/b', weight: 3 }, { from: 'lms/a', to: 'lms/c', weight: 1 }, { from: 'kit/k', to: 'lms/a', weight: 2 }])
    const a = v.boxes[0]
    expect({ task: a.taskFiles, top: a.topFiles, docs: a.docs, links: a.links, basis: a.basis }).toEqual({
      task: ['lms/a/one.rb'], top: [{ file: 'lms/a/one.rb', refs: 10 }, { file: 'lms/a/two.rb', refs: 6 }], docs: [{ doc: 'lms/CLAUDE.md', anchors: 1 }],
      links: [{ key: 'lms/b', label: 'lms/b', weight: 3, out: true }, { key: 'kit/k', label: 'kit/k', weight: 2, out: false }, { key: 'lms/c', label: 'lms/c', weight: 1, out: true }],
      basis: { docs: 2, inferred: 0, folder: 0 }
    })
  })

  it('area and project levels: the task area and its neighbours, then every area; a region focus centres the view', () => {
    expect(view('area').boxes.map((b) => [b.key, b.files, b.here])).toEqual([['lms', 4, true], ['kit', 1, false]])
    expect(view('area').links).toEqual([{ from: 'kit', to: 'lms', weight: 2 }])
    expect(view('project').boxes.map((b) => b.key)).toEqual(['lms', 'kit', 'z'])
    const kit = view('module', { kind: 'area', name: 'kit' })
    expect([kit.boxes.map((b) => b.key), kit.crumbs]).toEqual([['kit/k', 'lms/a'], { area: 'kit', module: null }])
    expect(view('task', { kind: 'module', name: 'lms/b' }).crumbs).toEqual({ area: 'lms', module: 'lms/b' })
    expect(view('project').documented).toBe(true)
  })

  it('pages past PAGE boxes: PAGE - 1 per page and a "+N more" box for the next page', () => {
    const many = Array.from({ length: 100 }, (_, i) => `m${String(i).padStart(3, '0')}/x.rb`)
    const ps = new Map(many.map((f) => [f, { module: folderModule(f), area: folderModule(f), basis: 'folder' as const }]))
    const page = (n: number) => zoomView({ places: ps, links: [], anchors: [], task: [], zoom: { level: 'project', focus: { kind: 'task' }, page: n } })
    expect([page(0).boxes.length, page(0).more, page(0).total, page(0).documented]).toEqual([PAGE - 1, { count: 100 - (PAGE - 1), page: 1 }, 100, false])
    expect([page(2).boxes.length, page(2).more, page(2).boxes[0].key]).toEqual([100 - 2 * (PAGE - 1), null, 'm078'])
    expect(page(9).zoom.page).toBe(2) // past the last page: the last page
  })

  it('double-click zooms into a region; zooming out turns a module focus into its area', () => {
    expect(zoomInto('project', { kind: 'area', key: 'lms' })).toEqual({ level: 'area', focus: { kind: 'area', name: 'lms' }, page: 0 })
    expect(zoomInto('area', { kind: 'area', key: 'lms' })).toEqual({ level: 'module', focus: { kind: 'area', name: 'lms' }, page: 0 })
    expect(zoomInto('module', { kind: 'module', key: 'lms/a' })).toEqual({ level: 'task', focus: { kind: 'module', name: 'lms/a' }, page: 0 })
    expect(zoomInto('task', { kind: 'file', key: 'x.rb' })).toBeNull()
    expect(zoomOut({ level: 'task', focus: { kind: 'module', name: 'lms/a' }, page: 3 }, 'lms')).toEqual({ level: 'module', focus: { kind: 'module', name: 'lms/a' }, page: 0 })
    expect(zoomOut({ level: 'module', focus: { kind: 'module', name: 'lms/a' }, page: 0 }, 'lms')).toEqual({ level: 'area', focus: { kind: 'area', name: 'lms' }, page: 0 })
    expect(zoomOut({ level: 'project', focus: { kind: 'task' }, page: 0 }, null)).toBeNull()
  })
})

describe('task level selection', () => {
  const ent = (id: number, file: string, session: string | null): MapEntity => ({
    id, repo: '/r', module: 'm', kind: 'service', name: `E${id}`, file, line: 1, about: null, source: 'graph', verified: true, session_id: session, created_at: '', status: 'accepted', reason: null
  })
  const MAP: ProjectMap = {
    repo: '/r',
    entities: [ent(1, 'far.rb', null), ent(2, 'near.rb', null), ent(3, 'task.rb', null), ent(4, 'other.rb', 's-ticket'), ent(5, 'old.rb', 's-else')],
    links: [{ id: 1, from_id: 3, to_id: 2, label: '', source: 'graph', session_id: null, created_at: '' }, { id: 2, from_id: 3, to_id: 1, label: '', source: 'graph', session_id: null, created_at: '' }],
    properties: [], traces: [], comments: []
  }

  it('keeps entities on task files, their neighbours, or recorded by the task sessions; task files first', () => {
    const near = nearFiles([{ from: 'task.rb', to: 'near.rb', weight: 1 }, { from: 'x.rb', to: 'task.rb', weight: 1 }, { from: 'x.rb', to: 'far.rb', weight: 1 }], ['task.rb'])
    expect(near).toEqual(['near.rb', 'x.rb'])
    const t = taskMap(MAP, { task: ['task.rb'], near, sessions: ['s-ticket'], page: 0 })
    expect([t.map.entities.map((e) => e.id), t.map.links.map((l) => l.id), t.total, t.more]).toEqual([[3, 2, 4], [1], 3, 0])
  })

  it('pages the task entities', () => {
    const many: ProjectMap = { ...MAP, entities: Array.from({ length: 50 }, (_, i) => ent(i + 1, `f${i}.rb`, 's')), links: [] }
    const t = taskMap(many, { task: [], near: [], sessions: ['s'], page: 1 })
    expect([t.map.entities.length, t.page, t.more, t.total]).toEqual([50 - (PAGE - 1), 1, 0, 50])
  })
})

describe('graph file links', () => {
  it('counts references per ordered file pair, leaving out contains and self references', () => {
    const graph = readGraph(JSON.stringify({
      nodes: [{ id: 'a', source_file: 'a.rb' }, { id: 'a1', source_file: 'a.rb' }, { id: 'b', source_file: '/r/b.rb' }, { id: 'x' }],
      edges: [{ source: 'a', target: 'a1', relation: 'contains' }, { source: 'a1', target: 'b', relation: 'calls' }, { source: 'a', target: 'b', relation: 'imports_from' },
        { source: 'a1', target: 'a', relation: 'calls' }, { source: 'b', target: 'x', relation: 'calls' }]
    }))
    expect(fileLinks(graph, '/r')).toEqual([{ from: 'a.rb', to: 'b.rb', weight: 2 }])
  })
})
