// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import ELK from 'elkjs/lib/elk.bundled.js'
import { describe, expect, it } from 'vitest'
import { COLUMN, elkGraph, mergeLayout, moveNode, placeScene, regionScene, restoreLayout, routePath, savedOf, sceneFocus, sceneKey, TABLE_ROWS, tableHeight, taskScene, type Layout, type Scene } from '../../renderer/src/ide/map-flow'
import type { ErView, Kind, MapEntity, MapLink, ZoomBox, ZoomView } from '../../renderer/src/ide/project-map-view'

// SIGNOFF-51: the Map β canvas scene and its ELK input.
const ent = (id: number, kind: Kind, file: string): MapEntity =>
  ({ id, repo: '/r', module: 'app', kind, name: file.split('/').pop()!, file, line: 1, about: null, source: 'graph', verified: true, session_id: null, created_at: '', status: 'accepted', reason: null })
const link = (id: number, from: number, to: number): MapLink => ({ id, from_id: from, to_id: to, label: 'calls', source: 'graph', session_id: null, created_at: '' })
const cols = (n: number): ErView['tables'][number]['columns'] => Array.from({ length: n }, (_, i) => ({ name: `c${i}`, type: 'string', pk: i === 0, fk: null, nullable: true }))
const ER: ErView = {
  schema: '/r/db/schema.rb', seeds: ['orders'], more: 0,
  tables: [{ name: 'orders', pk: { name: 'id', type: 'bigint' }, columns: cols(12) }, { name: 'quotes', pk: { name: 'id', type: 'bigint' }, columns: cols(3) }],
  relations: [{ from: 'orders', column: 'quote_id', to: 'quotes', kind: 'inferred' }, { from: 'orders', column: 'parent_id', to: 'orders', kind: 'foreign_key' }],
  models: [{ file: 'app/models/order.rb', table: 'orders', basis: 'convention' }]
}
const ENTITIES = [ent(1, 'endpoint', 'app/controllers/orders_controller.rb'), ent(2, 'service', 'app/services/pay.rb'), ent(3, 'table', 'app/models/order.rb'), ent(4, 'client', 'app/clients/bank.rb')]
const LINKS = [link(1, 1, 2), link(2, 2, 3), link(3, 2, 4)]
const box = (key: string, kind: ZoomBox['kind'], area: string, fileKind: Kind | null = null): ZoomBox =>
  ({ key, kind, label: key, area, module: null, files: 2, taskFiles: [], here: false, fileKind, basis: { docs: 0, inferred: 0, folder: 2 }, topFiles: [], docs: [], links: [] })
const zoomOf = (boxes: ZoomBox[], links: ZoomView['links'], more: ZoomView['more'] = null): ZoomView =>
  ({ zoom: { level: 'module', focus: { kind: 'task' }, page: 0 }, boxes, links, total: boxes.length, more, crumbs: { area: null, module: null }, documented: false })

describe('task scene', () => {
  const scene = taskScene({ entities: ENTITIES, links: LINKS, er: ER, more: 5, open: new Set() })

  it('entities sit in their kind column (entry → logic → tables → clients); tables, model links, relations and "+N more" join them', () => {
    expect(scene.nodes.map((n) => [n.id, n.type, n.column])).toEqual([
      ['e1', 'entity', 0], ['e2', 'entity', 1], ['e3', 'entity', 2], ['e4', 'entity', 3], ['torders', 'table', 2], ['tquotes', 'table', 2], ['more', 'more', 4]
    ])
    expect(scene.edges.map((e) => [e.id, e.from, e.to, e.style, e.label, e.inferred])).toEqual([
      ['l1', 'e1', 'e2', 'call', 'calls', false], ['l2', 'e2', 'e3', 'call', 'calls', false], ['l3', 'e2', 'e4', 'call', 'calls', false],
      ['m3:orders', 'e3', 'torders', 'data', 'model', false],
      ['forders.quote_id', 'torders', 'tquotes', 'er', 'quote_id', true] // orders.parent_id points at itself: no loop drawn
    ])
    expect(COLUMN).toEqual({ endpoint: 0, screen: 0, job: 0, service: 1, other: 1, table: 2, client: 3 })
  })

  it('a long table shows TABLE_ROWS columns until opened; opening it changes the scene key', () => {
    const orders = (open: boolean): number => taskScene({ entities: [], links: [], er: ER, more: 0, open: new Set(open ? ['orders'] : []) }).nodes[0].h
    expect([orders(false), orders(true), tableHeight(3, false)]).toEqual([tableHeight(12, false), tableHeight(12, true), 36 + 3 * 20])
    expect(tableHeight(12, false)).toBe(36 + TABLE_ROWS * 20 + 24)
    expect(sceneKey(taskScene({ entities: [], links: [], er: ER, more: 0, open: new Set(['orders']) }))).not.toBe(sceneKey(taskScene({ entities: [], links: [], er: ER, more: 0, open: new Set() })))
  })

  it('without a schema there are no table nodes', () => {
    expect(taskScene({ entities: ENTITIES, links: [], er: null, more: 0, open: new Set() }).nodes.map((n) => n.type)).toEqual(['entity', 'entity', 'entity', 'entity'])
  })

  it('ELK input: layered, rightwards, orthogonal, one partition per column, components kept together', () => {
    const g = elkGraph(scene)
    expect(g.layoutOptions).toMatchObject({ 'elk.algorithm': 'layered', 'elk.direction': 'RIGHT', 'elk.edgeRouting': 'ORTHOGONAL', 'elk.partitioning.activate': 'true', 'elk.separateConnectedComponents': 'false' })
    expect(g.children!.map((c) => [c.id, c.layoutOptions?.['elk.partitioning.partition']])).toEqual([['e1', '0'], ['e2', '1'], ['e3', '2'], ['e4', '3'], ['torders', '2'], ['tquotes', '2'], ['more', '4']])
    expect(g.edges!.map((e) => [e.id, e.sources, e.targets])[0]).toEqual(['l1', ['e1'], ['e2']])
  })

  it('a picked node lights itself, its neighbours and those edges', () => {
    expect(sceneFocus(scene, 'torders')).toEqual({ nodes: new Set(['torders', 'e3', 'tquotes']), edges: new Set(['m3:orders', 'forders.quote_id']) })
    expect(sceneFocus(scene, null)).toBeNull()
  })
})

describe('region scenes', () => {
  it('module level: modules nested in their area, no partitions, weights kept', () => {
    const s = regionScene(zoomOf([box('lms/a', 'module', 'lms'), box('lms/b', 'module', 'lms'), box('kit/k', 'module', 'kit')], [{ from: 'lms/a', to: 'kit/k', weight: 4 }], { count: 3, page: 1 }))
    expect(s.nodes.map((n) => [n.id, n.type, n.parent, n.column])).toEqual([
      ['glms', 'group', null, null], ['gkit', 'group', null, null], ['rlms/a', 'region', 'glms', null], ['rlms/b', 'region', 'glms', null], ['rkit/k', 'region', 'gkit', null], ['more', 'more', null, null]
    ])
    expect(s.edges).toEqual([{ id: 'wlms/a>kit/k', from: 'rlms/a', to: 'rkit/k', style: 'call', label: '4 refs', weight: 4, inferred: false }])
    const g = elkGraph(s)
    expect([g.layoutOptions?.['elk.hierarchyHandling'], g.layoutOptions?.['elk.partitioning.activate'], g.children!.map((c) => [c.id, c.children?.map((k) => k.id) ?? null])])
      .toEqual(['INCLUDE_CHILDREN', undefined, [['glms', ['rlms/a', 'rlms/b']], ['gkit', ['rkit/k']], ['more', null]]])
  })

  it('file boxes (a module zoomed into) are flat and placed by their kind', () => {
    const s = regionScene(zoomOf([box('a/x_controller.rb', 'file', 'a', 'endpoint'), box('a/y.rb', 'file', 'a', 'other')], []))
    expect(s.nodes.map((n) => [n.id, n.parent, n.column])).toEqual([['ra/x_controller.rb', null, 0], ['ra/y.rb', null, 1]])
    expect(elkGraph(s).layoutOptions?.['elk.partitioning.activate']).toBe('true')
  })
})

describe('laying out with ELK', () => {
  const elk = new ELK()
  const near = (a: number, b: number): boolean => Math.abs(a - b) < 0.5

  it('columns run left to right in kind order', async () => {
    const scene = taskScene({ entities: ENTITIES, links: LINKS, er: ER, more: 0, open: new Set() })
    const l = placeScene(scene, await elk.layout(elkGraph(scene)))
    expect(l.abs.e1.x).toBeLessThan(l.abs.e2.x)
    expect(l.abs.e2.x).toBeLessThan(l.abs.e3.x)
    expect(l.abs.e3.x).toBeLessThanOrEqual(l.abs.torders.x)
    expect(Math.max(l.abs.torders.x, l.abs.tquotes.x)).toBeLessThan(l.abs.e4.x)
  })

  it('routes are absolute even inside a group: each starts on its source box and ends on its target box', async () => {
    const s: Scene = regionScene(zoomOf([box('lms/a', 'module', 'lms'), box('lms/b', 'module', 'lms'), box('kit/k', 'module', 'kit')],
      [{ from: 'lms/a', to: 'lms/b', weight: 2 }, { from: 'lms/a', to: 'kit/k', weight: 1 }]))
    const l = placeScene(s, await elk.layout(elkGraph(s)))
    expect(l.rel['rlms/a'].x + l.abs.glms.x).toBe(l.abs['rlms/a'].x)
    for (const e of s.edges) {
      const pts = l.edges[e.id]
      const a = l.abs[e.from]
      const b = l.abs[e.to]
      expect(near(pts[0].x, a.x + a.w) && pts[0].y >= a.y && pts[0].y <= a.y + a.h).toBe(true)
      expect(near(pts[pts.length - 1].x, b.x) && pts[pts.length - 1].y >= b.y && pts[pts.length - 1].y <= b.y + b.h).toBe(true)
    }
  })

  it('a route draws as a path with its label at the middle of its length', () => {
    expect(routePath([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 30 }])).toEqual({ d: 'M0,0 L10,0 L10,30', mid: { x: 10, y: 10 } })
  })
})

describe('saved layouts (product view)', () => {
  // A screen above a part; the part holds a lane group with one step in it.
  const scene: Scene = {
    direction: 'DOWN',
    nodes: [
      { id: 'p:s', type: 'product', ref: 's', parent: null, w: 10, h: 10, column: null },
      { id: 'p:a', type: 'product', ref: 'a', parent: null, w: 10, h: 10, column: null },
      { id: 'g:lane:a', type: 'group', ref: 'A', parent: null, w: 0, h: 0, column: null },
      { id: 's:0:0', type: 'step', ref: '0:0', parent: 'g:lane:a', w: 5, h: 5, column: null }
    ],
    edges: [
      { id: 'p:s>p:a', from: 'p:s', to: 'p:a', style: 'contain', label: '', weight: 0, inferred: false },
      { id: 'p:a>g:lane:a', from: 'p:a', to: 'g:lane:a', style: 'contain', label: '', weight: 0, inferred: false }
    ]
  }
  const elk: Layout = {
    rel: { 'p:s': { x: 0, y: 0, w: 10, h: 10 }, 'p:a': { x: 0, y: 50, w: 10, h: 10 }, 'g:lane:a': { x: 0, y: 100, w: 30, h: 30 }, 's:0:0': { x: 5, y: 5, w: 5, h: 5 } },
    abs: {}, edges: { 'p:s>p:a': [{ x: 5, y: 10 }, { x: 5, y: 50 }], 'p:a>g:lane:a': [{ x: 5, y: 60 }, { x: 5, y: 100 }] }
  }
  it('every node saved: restored as it was, children placed inside their group; a new node: null (ELK runs)', () => {
    const saved = savedOf(elk)
    const back = restoreLayout(scene, saved)!
    expect([back.abs['s:0:0'], back.edges['p:s>p:a']]).toEqual([{ x: 5, y: 105, w: 5, h: 5 }, [{ x: 5, y: 10 }, { x: 5, y: 50 }]])
    expect(restoreLayout({ ...scene, nodes: [...scene.nodes, { id: 'p:b', type: 'product', ref: 'b', parent: null, w: 10, h: 10, column: null }] }, saved)).toBe(null)
  })
  it('a dragged node moves alone; routes touching it or anything inside it are dropped', () => {
    const moved = moveNode(scene, { ...elk, abs: {} }, 'g:lane:a', { x: 40, y: 100 })
    expect([moved.abs['s:0:0'], Object.keys(moved.edges)]).toEqual([{ x: 45, y: 105, w: 5, h: 5 }, ['p:s>p:a']])
  })
  it("merged with ELK: saved nodes keep their places, new ones take ELK's; only routes whose ends did not move are ELK's", () => {
    const saved = savedOf(moveNode(scene, elk, 'p:a', { x: 70, y: 50 }))
    delete saved.nodes['p:s'] // p:s is new to this layout
    const merged = mergeLayout(scene, elk, saved)
    expect([merged.rel['p:a'], merged.rel['p:s'], Object.keys(merged.edges)]).toEqual([{ x: 70, y: 50, w: 10, h: 10 }, { x: 0, y: 0, w: 10, h: 10 }, []])
    const same = mergeLayout(scene, elk, savedOf(elk))
    expect(Object.keys(same.edges)).toEqual(['p:s>p:a', 'p:a>g:lane:a'])
  })
})
