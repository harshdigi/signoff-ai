// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { describe, expect, it } from 'vitest'
import {
  asOf, basisNote, boardChanged, changeRequest, codePlaces, coverage, fitMessage, linkWidth, growth, hops, markOf, regionAt, semanticStep, shownAgain, threadMessage,
  traceFocus, zoomInto, zoomKey, zoomStep, ZOOM_IN_ABOVE, ZOOM_OUT_BELOW, type MapEntity, type MapView, type ReloadGate, type ZoomBox
} from '../../renderer/src/ide/project-map-view'

// SIGNOFF-51: the Map β tab's logic.
const ent = (id: number, name: string, module: string, session: string | null, at: string, file = `${module}/${name}.rb`): MapEntity =>
  ({ id, repo: '/r', module, kind: 'service', name, file, line: 3, about: null, source: 'claude', verified: true, session_id: session, created_at: at, status: 'accepted', reason: null })
const link = (id: number, from: number, to: number, session: string | null, label = ''): MapView['map']['links'][number] =>
  ({ id, from_id: from, to_id: to, label, source: 'claude', session_id: session, created_at: '' })
const VIEW: MapView = {
  kind: 'map', repo: '/r', top: '/r', repos: [{ top: '/r', project: '/r', changed: 1, checkouts: 1, ticketMatch: false }], changed: ['app/b/Pay.rb'], graph: null, er: null,
  areas: [{ module: 'app/a', files: 4 }, { module: 'app/b', files: 2 }, { module: 'lib', files: 9 }],
  sessions: [{ id: 's1', title: 'Payment bug', ticket: null, started_at: '' }, { id: 's2', title: null, ticket: 'ABC-1', started_at: '' }],
  map: {
    repo: '/r',
    entities: [ent(1, 'Order', 'app/a', 's1', '2026-11-28T10:00'), ent(2, 'Pay', 'app/b', 's1', '2026-11-28T10:01'), ent(3, 'Otp', 'app/b', 's2', '2026-12-02T09:00'), ent(4, 'Old', 'app/a', null, '2026-01-01')],
    links: [link(1, 1, 2, 's1', 'charge'), link(2, 2, 3, 's2', 'verify')],
    properties: [{ id: 9, entity_id: 3, key: 'exp', label: 'Expires after', value: '5', options: [], bind: 'app/b/otp.rb:4', session_id: 's2', updated_at: '', pending: null }],
    traces: [{ id: 1, repo: '/r', title: 'Pay', steps: [{ entity: 1, label: 'POST' }, { entity: 2, label: 'charge' }, { entity: 3, label: 'verify' }], session_id: 's2', created_at: '' }],
    comments: []
  },
  task: { files: ['app/b/Pay.rb'], ticket: null, total: 4, page: 0, more: 0 },
  mapped: { entities: 4, modules: ['app/a', 'app/b'] },
  zoom: { zoom: { level: 'task', focus: { kind: 'task' }, page: 0 }, boxes: [], links: [], total: 0, more: null, crumbs: { area: null, module: null }, documented: false },
  linksError: null, docsDir: null
}

describe('Map β view', () => {
  it('growth lists sessions in the order they first added entities; earlier maps hide later parts', () => {
    const steps = growth(VIEW)
    expect(steps).toEqual([{ session: 's1', title: 'Payment bug', added: 2, at: '2026-11-28T10:00' }, { session: 's2', title: 'ABC-1', added: 1, at: '2026-12-02T09:00' }])
    const first = asOf(VIEW.map, steps, 0)
    expect([first.entities.map((e) => e.id), first.links.map((l) => l.id), first.traces, first.properties]).toEqual([[1, 2, 4], [1], [], []])
    expect(asOf(VIEW.map, steps, null)).toBe(VIEW.map)
  })

  it('coverage counts areas with an entity and lists the rest', () => {
    expect(coverage(VIEW)).toEqual({ mapped: 2, total: 3, entities: 4, unmapped: [{ module: 'lib', files: 9 }] })
  })

  it('marks say new or changed', () => {
    const changed = new Set(VIEW.changed)
    expect(VIEW.map.entities.map((e) => markOf(e, 's2', changed))).toEqual([null, 'changed', 'new', null])
  })

  it('a trace is numbered hops; its focus is the links between consecutive hops', () => {
    const h = hops(VIEW.map.traces[0], VIEW.map.entities)
    expect(h.map((x) => [x.n, x.entity.name, x.label])).toEqual([[1, 'Order', 'POST'], [2, 'Pay', 'charge'], [3, 'Otp', 'verify']])
    expect(traceFocus(h, VIEW.map.links)).toEqual({ entities: new Set([1, 2, 3]), links: new Set([1, 2]) })
  })

  it('property changes and comment threads become chat messages; nothing edits code', () => {
    const otp = VIEW.map.entities[2]
    expect(changeRequest(otp, VIEW.map.properties[0], '3')).toBe('Map β: please change "Expires after" on Otp from 5 to 3, at app/b/otp.rb:4. Propose the change as usual. Once it is applied, update the map with:\n' +
      'signoff map prop --entity 3 --key exp --label "Expires after" --value "3" --bind app/b/otp.rb:4')
    expect(threadMessage(otp, [{ id: 1, entity_id: 3, author: 'you', text: 'Why 5?', parent_id: null, resolved: false, created_at: '' }]))
      .toBe('Map β comment thread on Otp (app/b/Otp.rb:3):\n- Me: Why 5?\nAnswer in the chat. If it asks for a change, propose it as usual.')
    expect(codePlaces(otp, VIEW.map.properties)).toEqual(['app/b/Otp.rb:3', 'app/b/otp.rb:4'])
  })

  it('a region box says how its area was found, and Where else could this fit asks for suggestions', () => {
    const box = (basis: ZoomBox['basis']): ZoomBox => ({ key: 'lms', kind: 'area', label: 'lms', area: 'lms', module: null, files: 3, taskFiles: [], here: false, fileKind: null, basis, topFiles: [], docs: [], links: [] })
    expect([basisNote(box({ docs: 3, inferred: 0, folder: 0 })), basisNote(box({ docs: 0, inferred: 0, folder: 3 })), basisNote(box({ docs: 1, inferred: 1, folder: 1 }))])
      .toEqual(['from flow docs', 'by folder · not documented', '1 from docs · 1 inferred · 1 by folder'])
    expect(fitMessage('module app/b', ['app/b/Pay.rb'])).toBe([
      'Map β: where else could module app/b fit? Search the code for other places that do the same job or should share this change',
      '(siblings, other callers, other flows). Do not change code.', 'Its files:', '- app/b/Pay.rb',
      'Record each candidate as a suggestion; the user accepts or dismisses it in the Map tab:',
      '  signoff map add --name <name> --kind endpoint|service|table|job|client|screen|other --file <path> --line <n> --suggested --reason "<why it fits>"'
    ].join('\n'))
    expect([linkWidth(1, 10), linkWidth(10, 10), linkWidth(3, 0)]).toEqual([1, 5, 5])
  })

  it('zoom steps: out keeps the focus where the level can centre on it, in goes back; a region zooms in one level', () => {
    const mod = { level: 'task' as const, focus: { kind: 'module' as const, name: 'app/b' }, page: 2 }
    expect(zoomStep(mod, true, 'pay')).toEqual({ level: 'module', focus: { kind: 'module', name: 'app/b' }, page: 0 })
    expect(zoomStep({ ...mod, level: 'module' }, true, 'pay')).toEqual({ level: 'area', focus: { kind: 'area', name: 'pay' }, page: 0 })
    expect(zoomStep({ ...mod, level: 'module' }, true, null)).toEqual({ level: 'area', focus: { kind: 'task' }, page: 0 })
    expect([zoomStep({ ...mod, level: 'project' }, true, null), zoomStep(mod, false, null)]).toEqual([null, null])
    expect(zoomStep({ level: 'area', focus: { kind: 'task' }, page: 0 }, false, null)).toEqual({ level: 'module', focus: { kind: 'task' }, page: 0 })
    expect([zoomInto('project', { kind: 'area', key: 'pay' }), zoomInto('module', { kind: 'module', key: 'app/b' }), zoomInto('task', { kind: 'file', key: 'a.rb' })])
      .toEqual([{ level: 'area', focus: { kind: 'area', name: 'pay' }, page: 0 }, { level: 'task', focus: { kind: 'module', name: 'app/b' }, page: 0 }, null])
    expect([zoomKey({ level: 'task', focus: { kind: 'task' }, page: 0 }), zoomKey(mod)]).toEqual(['task|task:|0', 'task|module:app/b|2'])
  })

  it('semantic zoom: a gesture that ends past a threshold, moving that way, changes the level', () => {
    expect([ZOOM_OUT_BELOW, ZOOM_IN_ABOVE]).toEqual([0.35, 2])
    expect(semanticStep('task', 0.8, 0.3)).toBe('out')
    expect(semanticStep('task', 0.8, 0.4)).toBeNull() // not past the threshold
    expect(semanticStep('module', 0.2, 0.3)).toBeNull() // a fitted view below the threshold, zoomed in a little
    expect(semanticStep('project', 0.5, 0.1)).toBeNull() // nothing further out
    expect(semanticStep('area', 1, 2.5)).toBe('in')
    expect(semanticStep('task', 1, 2.5)).toBeNull() // nothing further in
    expect(semanticStep('area', 2.6, 2.4)).toBeNull() // moving out, though above the in threshold
  })

  it('the region under the view centre: the box holding it, else the nearest one', () => {
    const boxes = [{ key: 'a', x: 0, y: 0, w: 100, h: 50 }, { key: 'b', x: 300, y: 0, w: 100, h: 50 }]
    expect([regionAt(boxes, { x: 50, y: 25 }), regionAt(boxes, { x: 260, y: 30 }), regionAt([], { x: 0, y: 0 })]).toEqual(['a', 'b', null])
  })

  it('board changes reload only while the map shows; one missed while hidden reloads once when it shows', () => {
    let g: ReloadGate = { visible: true, missed: false }
    expect(boardChanged(g)).toEqual({ gate: g, reload: true })
    g = shownAgain(g, false).gate
    const hidden1 = boardChanged(g)
    const hidden2 = boardChanged(hidden1.gate)
    expect([hidden1.reload, hidden2.reload, hidden2.gate]).toEqual([false, false, { visible: false, missed: true }])
    expect(shownAgain(hidden2.gate, true)).toEqual({ gate: { visible: true, missed: false }, reload: true })
    expect(shownAgain({ visible: false, missed: false }, true).reload).toBe(false) // nothing changed meanwhile
  })
})
