// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import ELK from 'elkjs/lib/elk.bundled.js'
import { describe, expect, it } from 'vitest'
import { elkGraph, placeScene } from '../../renderer/src/ide/map-flow'
import {
  withFns, withNotes, BROADCAST, capLinks, chipsOf, commonFacts, compactSteps, featureFlows, featureLinks, flowLine, flowsByPart, levelZoom, linkLabel, openingFocus, productContext, productFocus, productScene,
  PRODUCT_CHIPS_H, productStep, purposeLine, siblingsOf, subtreeFlows, type FlowStep, type ProductFlow, type ProductModel, type ProductNode
} from '../../renderer/src/ide/product-view'
import { pathWith } from './any-system'

// SIGNOFF-51: Map β's product view: zoom levels, opening focus and the scene.
const at = (file: string, line = 1): { file: string; line: number } => ({ file, line })
const step = (kind: FlowStep['kind'], label: string, file: string | null = null): FlowStep => ({ kind, label, at: file ? at(file) : null, basis: 'verified', note: null })
const flow = (action: string, file: string, tables: string[], tools: string[] = []): ProductFlow => ({
  id: pathWith(file, action), action, via: null, files: [file, 'src/preload/index.ts', 'src/main/ipc-map.ts'],
  steps: [step('call', `window.api.${action}`, file), step('channel', action.replace('.', ':'), 'src/preload/index.ts'), step('handler', 'openMap', 'src/main/ipc-map.ts'),
    ...tables.map((t) => step('data', t, 'src/main/ipc-map.ts')), ...tools.map((t) => step('tool', t, 'src/main/workspace.ts'))], fns: [], calls: 0
})
const node = (id: string, name: string, file: string, parent: string | null, children: string[], o: Partial<ProductNode> = {}): ProductNode => ({
  id, name, nameFrom: 'component', nameAt: at(file), component: name.replace(/\W/g, ''), file, line: 1, basis: 'verified', parent, children, ref: null, entry: null, flows: [], uses: [], navigates: [], purpose: null, hint: null, ...o
})
const F = (n: string): string => `src/renderer/src/${n}.tsx`
const M: ProductModel = {
  reader: 'electron-react', root: 'app', skipped: [], notes: [],
  nodes: {
    app: node('app', 'App', F('App'), null, ['editor', 'settings']),
    editor: node('editor', 'Editor', F('Editor'), 'app', ['session']),
    settings: node('settings', 'Settings', F('Settings'), 'app', []),
    session: node('session', 'Session', F('SessionPage'), 'editor', ['chat', 'map', 'terms']),
    chat: node('chat', 'Chat', F('ChatPanel'), 'session', [], { nameFrom: 'tab', flows: [flow('chat.tail', F('ChatPanel'), ['sessions'])] }),
    map: node('map', 'Map β', F('ProjectMap'), 'session', ['canvas', 'side'], { nameFrom: 'tab', flows: [flow('map.open', F('ProjectMap'), ['sessions', 'map_entities', 'map_links', 'map_traces', 'map_comments'], ['git'])] }),
    terms: node('terms', 'Terminals', F('BottomPanel'), 'session', [], { nameFrom: 'tab', ref: 'settings' }),
    canvas: node('canvas', 'Map canvas', F('MapCanvas'), 'map', [], { purpose: { text: 'The graph, laid out by ELK', entity: 3 } }),
    side: node('side', 'Map sidebar', F('MapSidebar'), 'map', [], { flows: [flow('map.comment', F('MapSidebar'), ['map_comments'])] })
  }
}

describe('opening focus', () => {
  it('opens at Feature on the tab whose subtree holds the most changes, rings every changed node', () => {
    expect(openingFocus(M, [F('ProjectMap'), F('MapCanvas'), F('SessionPage'), 'src/main/ipc-map.ts']))
      .toEqual({ here: ['session', 'map', 'canvas'], zoom: { level: 'feature', node: 'map' } })
  })
  it('a change under no tab: the node with most changed files around it, the deeper on a tie; nothing changed or only the root: App', () => {
    expect(openingFocus(M, [F('SessionPage'), F('MapCanvas')]).zoom).toEqual({ level: 'feature', node: 'map' })
    expect(openingFocus(M, [F('Editor'), F('SessionPage')]).zoom).toEqual({ level: 'feature', node: 'editor' })
    expect(openingFocus(M, [F('Settings'), F('Editor')]).zoom).toEqual({ level: 'feature', node: 'editor' })
    expect(openingFocus(M, ['README.md'])).toEqual({ here: [], zoom: { level: 'app' } })
    expect(openingFocus(M, [F('App')])).toEqual({ here: ['app'], zoom: { level: 'app' } })
  })
})

describe('zoom', () => {
  it('goes out Flow → Feature → Screen of its parent → App, and in on the picked node', () => {
    expect(productStep(M, { level: 'flow', node: 'map', flow: 'map.open' }, 'out', null)).toEqual({ level: 'feature', node: 'map' })
    expect(productStep(M, { level: 'feature', node: 'map' }, 'out', null)).toEqual({ level: 'screen', node: 'session' })
    expect(productStep(M, { level: 'screen', node: 'session' }, 'out', null)).toEqual({ level: 'screen', node: 'editor' })
    expect(productStep(M, { level: 'screen', node: 'editor' }, 'out', null)).toEqual({ level: 'app' })
    expect(productStep(M, { level: 'app' }, 'out', null)).toBe(null)
    expect(productStep(M, { level: 'app' }, 'in', { kind: 'node', id: 'editor' })).toEqual({ level: 'screen', node: 'editor' })
    expect(productStep(M, { level: 'app' }, 'in', { kind: 'node', id: 'settings' })).toEqual({ level: 'feature', node: 'settings' })
    expect(productStep(M, { level: 'screen', node: 'session' }, 'in', { kind: 'node', id: 'map' })).toEqual({ level: 'feature', node: 'map' })
    expect(productStep(M, { level: 'feature', node: 'map' }, 'in', { kind: 'step', owner: 'side', action: 'map.comment', step: 0 })).toEqual({ level: 'flow', node: 'side', flow: 'map.comment' })
    expect(productStep(M, { level: 'feature', node: 'map' }, 'in', null)).toBe(null)
  })
  it('a place shown again zooms into its first place', () => {
    expect(productStep(M, { level: 'screen', node: 'session' }, 'in', { kind: 'node', id: 'terms' })).toEqual({ level: 'feature', node: 'settings' })
  })
  it('the level switch keeps the place', () => {
    const open = { level: 'feature', node: 'map' } as const
    expect(levelZoom(M, { level: 'feature', node: 'map' }, 'screen', open)).toEqual({ level: 'screen', node: 'session' })
    expect(levelZoom(M, { level: 'feature', node: 'map' }, 'flow', open)).toEqual({ level: 'flow', node: 'map', flow: 'map.open' })
    expect(levelZoom(M, { level: 'app' }, 'feature', open)).toEqual({ level: 'feature', node: 'map' })
    expect(levelZoom(M, { level: 'app' }, 'feature', { level: 'app' })).toBe(null)
    expect(levelZoom(M, { level: 'feature', node: 'canvas' }, 'flow', open)).toBe(null)
  })
})

describe('the scene', () => {
  it('App and Screen: the place above its parts, top down', () => {
    const s = productScene(M, { level: 'screen', node: 'session' }, new Set())
    expect([s.direction, s.nodes.map((n) => n.id), s.edges.map((e) => `${e.id}:${e.style}`)]).toEqual(['DOWN', ['p:session', 'p:chat', 'p:map', 'p:terms'],
      ['p:session>p:chat:contain', 'p:session>p:map:contain', 'p:session>p:terms:contain', 'x:chat~map:link']])
    expect(elkGraph(s).edges!.map((e) => e.id)).toEqual(['p:session>p:chat', 'p:session>p:map', 'p:session>p:terms'])
  })
  it('Feature: its parts, and below each its lane of flows (tables and tools compacted)', () => {
    const s = productScene(M, { level: 'feature', node: 'map' }, new Set())
    expect(s.nodes.map((n) => `${n.id}${n.parent ? `<${n.parent}` : ''}`)).toEqual(['p:map', 'p:canvas', 'p:side',
      'g:lane:map', 's:0:0<g:lane:map', 's:0:1<g:lane:map', 's:0:2<g:lane:map', 's:0:3<g:lane:map', 's:0:8<g:lane:map',
      'g:lane:side', 's:1:0<g:lane:side', 's:1:1<g:lane:side', 's:1:2<g:lane:side', 's:1:3<g:lane:side'])
    expect(s.edges.filter((e) => e.to.startsWith('g:')).map((e) => e.id)).toEqual(['p:map>g:lane:map', 'p:side>g:lane:side'])
    expect(s.steps['s:0:3'].s).toEqual({ kind: 'data', label: 'sessions, map_entities, map_links +2', at: at('src/main/ipc-map.ts'), basis: 'verified', note: '5 tables' })
    expect(s.edges.filter((e) => e.from.startsWith('s:0')).map((e) => e.id)).toEqual(['s:0:0>s:0:1', 's:0:1>s:0:2', 's:0:2>s:0:3', 's:0:2>s:0:8'])
    expect(elkGraph(s).layoutOptions!['elk.direction']).toBe('DOWN')
    expect(elkGraph(s).children!.find((c) => c.id === 'g:lane:map')!.layoutOptions!['elk.direction']).toBe('RIGHT')
  })
  it('ELK places a Feature scene: parts below the feature, each flow a row left to right in the lane', async () => {
    const s = productScene(M, { level: 'feature', node: 'map' }, new Set())
    const l = placeScene(s, await new ELK().layout(elkGraph(s)))
    expect(s.nodes.every((n) => l.abs[n.id])).toBe(true)
    expect(l.abs['p:canvas'].y).toBeGreaterThan(l.abs['p:map'].y)
    const row = ['s:0:0', 's:0:1', 's:0:2', 's:0:3'].map((id) => l.abs[id])
    expect(row.map((r, i) => i === 0 || r.x > row[i - 1].x)).toEqual([true, true, true, true])
  })
  it('Flow: the part, then each step left to right; tables and tools hang off the handler', () => {
    const s = productScene(M, { level: 'flow', node: 'side', flow: 'map.comment' }, new Set())
    expect([s.direction, s.nodes.map((n) => `${n.id}@${n.column}`), s.edges.map((e) => e.id)]).toEqual(['RIGHT', ['p:side@0', 's:0:0@1', 's:0:1@2', 's:0:2@3', 's:0:3@4'],
      ['p:side>s:0:0', 's:0:0>s:0:1', 's:0:1>s:0:2', 's:0:2>s:0:3']])
  })
  it('picking a part lights its own flows in the lane', () => {
    const s = productScene(M, { level: 'feature', node: 'map' }, new Set())
    expect([...productFocus(s, 'p:side')!.nodes].sort()).toEqual(['g:lane:side', 'p:map', 'p:side', 's:1:0', 's:1:1', 's:1:2', 's:1:3'])
  })
  it('past FLOWS_SHOWN, flows touching a changed file are kept; the rest go to the sidebar', () => {
    const many = Array.from({ length: 12 }, (_, i) => flow(`a.f${i}`, F('ProjectMap'), []))
    const big: ProductModel = { ...M, nodes: { ...M.nodes, map: { ...M.nodes.map, flows: many } } }
    const { shown, more } = featureFlows(big, 'map', new Set([F('MapSidebar')]))
    expect([shown.length, shown[shown.length - 1].flow.action, more.map((o) => o.flow.action)]).toEqual([12, 'map.comment', ['a.f11']])
  })
})

describe('words', () => {
  it("names the chat bar's context from the screen down, with the file", () => {
    expect(productContext(M, 'canvas', null)).toBe('Session › Map β › Map canvas (src/renderer/src/MapCanvas.tsx)')
    expect(productContext(M, 'side', step('handler', 'addComment', 'src/main/ipc-map.ts'))).toBe('Session › Map β › Map sidebar (src/renderer/src/MapSidebar.tsx), flow step handler addComment at src/main/ipc-map.ts:1')
  })
  it("a node's line: Claude's note, else its tab's hint, else how much is in it", () => {
    expect(purposeLine(M, { ...M.nodes.chat, hint: 'talk to Claude' })).toBe('talk to Claude')
    expect([purposeLine(M, M.nodes.canvas), purposeLine(M, M.nodes.map), purposeLine(M, M.nodes.settings)]).toEqual(['The graph, laid out by ELK', '2 parts · 2 flows', 'Settings'])
  })
  it('a flow in one line, siblings without the node itself, compacted steps', () => {
    expect(flowLine(M.nodes.map.flows[0])).toBe('map.open → map:open → openMap → sessions, map_entities, map_links, map_traces, map_comments, git')
    expect(siblingsOf(M, 'map').map((n) => n.id)).toEqual(['chat', 'terms'])
    expect(compactSteps(M.nodes.side.flows[0]).map((x) => [x.i, x.s.label])).toEqual([[0, 'window.api.map.comment'], [1, 'map:comment'], [2, 'openMap'], [3, 'map_comments']])
  })
})

// A session screen: Chat, Map β (Product map, Code map) and Files changed (Review, Tests); Settings outside.
const ch = (action: string, owner: string, o: { tables?: string[]; tools?: string[]; handler?: string; fns?: ProductFlow['fns'] } = {}): ProductFlow => ({
  id: pathWith(owner, action), action, via: null, files: [F(owner), 'src/main/ipc-map.ts'],
  steps: [step('call', `window.api.${action}`, F(owner)), step('channel', action.replace('.', ':'), 'src/preload/index.ts'), step('handler', o.handler ?? 'handle', 'src/main/ipc-map.ts'),
    ...(o.tables ?? []).map((t) => step('data', t, 'src/main/store.ts')), ...(o.tools ?? []).map((t) => step('tool', t, 'src/main/git.ts'))],
  fns: o.fns ?? [], calls: o.fns?.length ?? 0
})
const L: ProductModel = {
  reader: 'electron-react', root: 'app', skipped: [], notes: [],
  nodes: {
    app: node('app', 'App', F('App'), null, ['session', 'settings']),
    session: node('session', 'Session', F('SessionPage'), 'app', ['chat', 'map', 'files']),
    chat: node('chat', 'Chat', F('ChatPanel'), 'session', [], { nameFrom: 'tab', flows: [ch('chat.tail', 'ChatPanel', { tables: ['sessions'], handler: 'tailChat' })] }),
    map: node('map', 'Map β', F('ProjectMap'), 'session', ['product', 'code'], { nameFrom: 'tab', navigates: [{ to: 'chat', at: at(F('SessionPage'), 89), how: "setTab('chat')" }] }),
    product: node('product', 'Product map', F('ProductMap'), 'map', [], {
      flows: [ch('map.product', 'ProductMap', { tables: ['map_comments'], tools: ['git'], handler: 'openProduct', fns: [
        { name: 'openProduct', at: at('src/main/ipc-map.ts', 134), depth: 0, from: null, reaches: ['map_comments'] },
        { name: 'readSources', at: at('src/main/ipc-map.ts', 200), depth: 1, from: 'openProduct', reaches: ['git'] },
        { name: 'attachNotes', at: at('src/shared/product-map.ts', 900), depth: 1, from: 'openProduct', reaches: [] }] })]
    }),
    code: node('code', 'Code map', F('ProjectMap'), 'map', [], { flows: [ch('map.open', 'ProjectMap', { tables: ['map_entities', 'map_comments'], handler: 'openMap' })] }),
    files: node('files', 'Files changed', F('SessionPage'), 'session', ['review', 'tests'], { nameFrom: 'tab', component: null }),
    review: node('review', 'Review', F('Review'), 'files', [], { flows: [ch('scoped.get', 'Review', { handler: 'scopeOf' }), ch('map.open', 'Review', { tables: ['map_entities', 'map_comments'], handler: 'openMap' })] }),
    tests: node('tests', 'Tests', F('Tests'), 'files', [], { flows: [ch('tests.run', 'Tests', { tables: ['test_runs'], handler: 'runTests' })] }),
    settings: node('settings', 'Settings', F('Settings'), 'app', [], { flows: [ch('settings.save', 'Settings', { tables: ['settings', 'sessions'], handler: 'saveSettings' })] })
  }
}
const ids = (xs: { flow: ProductFlow; owner: ProductNode; part: ProductNode }[]): string[] => xs.map((o) => `${o.part.id}/${o.owner.id}:${o.flow.action}`)

describe("a feature's flows are everything inside it", () => {
  it('rolls up every descendant, each channel once, remembering the part and the node that calls it', () => {
    expect(ids(subtreeFlows(L, 'session'))).toEqual(['chat/chat:chat.tail', 'map/product:map.product', 'map/code:map.open', 'files/review:scoped.get', 'files/tests:tests.run'])
    expect(ids(subtreeFlows(L, 'map'))).toEqual(['product/product:map.product', 'code/code:map.open'])
  })
  it('groups them by part for the sidebar: Files changed holds the flows of Review and Tests', () => {
    expect(flowsByPart(L, 'files').map((g) => [g.part.name, g.flows.map((o) => o.flow.action)])).toEqual([['Review', ['scoped.get', 'map.open']], ['Tests', ['tests.run']]])
  })
  it('a Feature scene draws a lane per part, under that part', () => {
    const s = productScene(L, { level: 'feature', node: 'map' }, new Set())
    expect(s.nodes.filter((n) => n.type === 'group').map((n) => `${n.id}:${n.ref}`)).toEqual(['g:lane:product:Product map · behind the scenes', 'g:lane:code:Code map · behind the scenes'])
    expect(Object.values(s.steps).filter((x) => x.s.kind === 'channel').map((x) => `${x.part}:${x.s.label}`)).toEqual(['product:map:product', 'code:map:open'])
  })
})

describe('links between features', () => {
  it('shared table, shared channel and navigation; one link per pair, navigation first, weight = shared things', () => {
    const links = featureLinks(L, ['chat', 'map', 'files'], new Set())
    expect(links.map((l) => [l.a, l.b, l.why.map((w) => `${w.kind}:${w.label}`), l.weight, l.inferred])).toEqual([
      ['chat', 'map', ['opens:opens Chat'], 1, true],
      ['map', 'files', ['data:map_comments', 'data:map_entities', 'backend:map:open'], 3, false]
    ])
    expect(linkLabel(links[1])).toBe('map_comments · map_entities · map:open')
    expect(linkLabel({ ...links[1], why: [...links[1].why, { kind: 'data', label: 'x', at: null }] })).toBe('map_comments · map_entities · map:open +1')
  })
  it('a handler reached through another channel is shared backend too; a place and its own part are not linked', () => {
    const m: ProductModel = { ...L, nodes: { ...L.nodes, tests: { ...L.nodes.tests, flows: [ch('tests.read', 'Tests', { handler: 'openMap' })] } } }
    expect(featureLinks(m, ['code', 'tests'], new Set()).map((l) => l.why.map((w) => `${w.kind}:${w.label}`))).toEqual([['backend:openMap']])
    expect(featureLinks(L, ['map', 'code'], new Set())).toEqual([])
  })
  it('Screen: links between its parts, and to the most linked features around it; chips carry tables and tools', () => {
    const s = productScene(L, { level: 'screen', node: 'session' }, new Set())
    expect([s.around, s.edges.filter((e) => e.style === 'link').map((e) => `${e.id}:${e.weight}${e.inferred ? '?' : ''}`)]).toEqual([['settings'], ['x:map~files:3', 'x:chat~map:1?', 'x:chat~settings:1']])
    expect(s.chips['p:map'].map((c) => `${c.kind}:${c.label}`)).toEqual(['data:map_comments', 'data:map_entities', 'tool:git'])
    expect(chipsOf(L, 'tests').map((c) => c.label)).toEqual(['test_runs'])
    expect(s.nodes.find((n) => n.id === 'p:map')!.h).toBe(PRODUCT_CHIPS_H)
  })
  it('App: links between the areas', () => {
    const s = productScene(L, { level: 'app' }, new Set())
    expect(s.edges.filter((e) => e.style === 'link').map((e) => `${e.id}:${e.label}`)).toEqual(['x:session~settings:sessions'])
  })
})

describe('zoom in deeper, and back out', () => {
  it('feature → part → its flow → the functions its handler calls; [ steps back one level each time', () => {
    const path: (ReturnType<typeof productStep>)[] = []
    let z: ReturnType<typeof productStep> = { level: 'feature', node: 'map' }
    z = productStep(L, z, 'in', { kind: 'node', id: 'product' }); path.push(z)
    z = productStep(L, z!, 'in', null); path.push(z)
    z = productStep(L, z!, 'in', null); path.push(z)
    path.push(productStep(L, z!, 'in', null))
    expect(path).toEqual([{ level: 'feature', node: 'product' }, { level: 'flow', node: 'product', flow: 'map.product' }, { level: 'calls', node: 'product', flow: 'map.product' }, null])
    const back: (ReturnType<typeof productStep>)[] = []
    for (let o: ReturnType<typeof productStep> = z; o; o = productStep(L, o, 'out', null)) back.push(o)
    expect(back).toEqual([{ level: 'calls', node: 'product', flow: 'map.product' }, { level: 'flow', node: 'product', flow: 'map.product' }, { level: 'feature', node: 'product' },
      { level: 'screen', node: 'map' }, { level: 'screen', node: 'session' }, { level: 'app' }])
  })
  it('a feature with parts does not jump to a flow; a flow with no traced functions goes no deeper', () => {
    expect(productStep(L, { level: 'feature', node: 'map' }, 'in', null)).toBe(null)
    expect(productStep(L, { level: 'flow', node: 'code', flow: 'map.open' }, 'in', null)).toBe(null)
    expect(productStep(L, { level: 'screen', node: 'session' }, 'in', { kind: 'node', id: 'settings' })).toEqual({ level: 'feature', node: 'settings' })
  })
  it('Functions: the handler, then each function it calls by depth; tables and tools hang off the function that reaches them', () => {
    const s = productScene(L, { level: 'calls', node: 'product', flow: 'map.product' }, new Set())
    expect(s.nodes.map((n) => `${n.id}@${n.column}`)).toEqual(['p:product@0', 's:0:0@1', 's:0:1@2', 's:0:2@3', 's:0:3@6', 's:0:4@6', 'f:0@4', 'f:1@5', 'f:2@5'])
    expect(s.edges.map((e) => e.id)).toEqual(['p:product>s:0:0', 's:0:0>s:0:1', 's:0:1>s:0:2', 'f:0>s:0:3', 'f:1>s:0:4', 's:0:2>f:0', 'f:0>f:1', 'f:0>f:2'])
    expect(s.steps['f:1'].s).toEqual({ kind: 'handler', label: 'readSources', at: at('src/main/ipc-map.ts', 200), basis: 'verified', note: 'called by openProduct' })
  })
  it('the level switch reaches Functions only where the flow has traced functions', () => {
    expect(levelZoom(L, { level: 'feature', node: 'product' }, 'calls', { level: 'app' })).toEqual({ level: 'calls', node: 'product', flow: 'map.product' })
    expect(levelZoom(L, { level: 'feature', node: 'code' }, 'calls', { level: 'app' })).toBe(null)
  })
})

// Four parts: sessions in three of them, a shared by two, every one hears board:changed; D opens A.
const ev = (owner: string): ProductFlow => ({ ...ch('board.onChanged', owner), steps: [step('call', 'window.api.board.onChanged', F(owner)), { ...step('channel', 'board:changed', 'src/preload/index.ts'), note: BROADCAST }, step('handler', 'sent from ipc-board.ts', 'src/main/ipc-board.ts')] })
const C: ProductModel = {
  reader: 'electron-react', root: 'app', skipped: [], notes: [],
  nodes: {
    app: node('app', 'App', F('App'), null, ['s']),
    s: node('s', 'S', F('S'), 'app', ['a', 'b', 'c', 'd']),
    a: node('a', 'A', F('A'), 's', [], { flows: [ch('a.x', 'A', { tables: ['sessions', 'notes'], handler: 'ha' }), ev('A')] }),
    b: node('b', 'B', F('B'), 's', [], { flows: [ch('b.x', 'B', { tables: ['sessions', 'notes'], handler: 'hb' }), ev('B')] }),
    c: node('c', 'C', F('C'), 's', [], { flows: [ch('c.x', 'C', { tables: ['sessions'], handler: 'hc' }), ev('C')] }),
    d: node('d', 'D', F('D'), 's', [], { flows: [ev('D')], navigates: [{ to: 'a', at: at(F('D'), 4), how: "setTab('a')" }] })
  }
}

describe('noisy links are cut', () => {
  it('a fact more than half of the compared features share is common; broadcast events never count', () => {
    expect([...commonFacts(C, ['a', 'b', 'c', 'd'])]).toEqual(['table:sessions'])
  })
  it('links leave common facts out and keep navigation; a pair sharing only common facts or an event is not linked', () => {
    const links = featureLinks(C, ['a', 'b', 'c', 'd'], commonFacts(C, ['a', 'b', 'c', 'd']))
    expect(links.map((l) => `${l.a}~${l.b}:${linkLabel(l)}`)).toEqual(['a~b:notes', 'a~d:opens A'])
  })
  it('the parent carries the common facts as chips, once', () => {
    expect(productScene(C, { level: 'screen', node: 's' }, new Set()).common).toEqual(['sessions'])
  })
  it('keeps at most two links per feature, the strongest first; the rest are listed apart', () => {
    const l = (a: string, b: string, weight: number): ReturnType<typeof featureLinks>[number] => ({ a, b, why: [], weight, inferred: false })
    const { kept, extra } = capLinks([l('a', 'd', 1), l('a', 'b', 3), l('a', 'c', 2), l('b', 'c', 1)], 2)
    expect([kept.map((x) => `${x.a}~${x.b}`), extra.map((x) => `${x.a}~${x.b}`)]).toEqual([['a~b', 'a~c', 'b~c'], ['a~d']])
  })
  it('Screen draws the capped links and keeps the rest for the sidebar', () => {
    const many: ProductModel = { ...C, nodes: { ...C.nodes, d: { ...C.nodes.d, navigates: ['a', 'b', 'c'].map((to) => ({ to, at: at(F('D'), 4), how: `setTab('${to}')` })) } } }
    const s = productScene(many, { level: 'screen', node: 's' }, new Set())
    expect([s.edges.filter((e) => e.style === 'link').map((e) => e.id), s.extra.map((x) => `${x.a}~${x.b}`)]).toEqual([['x:a~b', 'x:a~d', 'x:b~d'], ['c~d']])
  })
})

describe('reloading only what changed', () => {
  const payload = { kind: 'product' as const, repo: '/r', top: '/r', repos: [], reader: 'electron-react', model: M, reason: null, task: { files: [], ticket: null }, notes: [], stored: true, layouts: {}, claude: null, usage: { runs: 0, input: 0, output: 0, costUsd: 0, unknown: 0 } }
  it("a notes update replaces purposes and notes and keeps everything read from the code", () => {
    const u = { purposes: { chat: { text: 'Talk to Claude', entity: 9 }, canvas: null }, notes: [{ file: F('ChatPanel'), entity: 9, name: 'Chat', comments: [], properties: [] }] }
    const next = withNotes(payload, u)
    expect([next.model!.nodes.chat.purpose, next.model!.nodes.canvas.purpose, next.model!.nodes.map.purpose, next.notes.length, next.model!.nodes.map.flows]).toEqual([
      { text: 'Talk to Claude', entity: 9 }, null, null, 1, M.nodes.map.flows])
  })
  it("a flow's functions fetched for the Functions level fill only that flow", () => {
    const fns = [{ name: 'openMap', at: at('src/main/ipc-map.ts', 3), depth: 0, from: null, reaches: [] }]
    const next = withFns(M, 'map', 'map.open', fns)
    expect([next.nodes.map.flows[0].fns, next.nodes.side.flows[0].fns, withFns(M, 'nope', 'x', fns)]).toEqual([fns, [], M])
  })
})
