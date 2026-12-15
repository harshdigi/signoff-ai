// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { mkdirSync, mkdtempSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { describe, expect, it } from 'vitest'
import { openStore, type Store } from '../../main/store'
import { getSettings, saveSettings } from '../../main/settings'
import { touchSession } from '../board'
import { neighbourhood, readGraph } from '../graph'
import {
  addComment, addLink, addTrace, areasOf, chosenRepo, findEntity, foundAt, getGodMode, growFromGraph, kindOf, mapLines, moduleOf, namesTicket, readMap, repoChoices,
  repoKey, requestChange, resolveThread, setGodMode, setProperty, setStatus, upsertEntity
} from '../project-map'

// SIGNOFF-51 (God mode beta): the project map store.
const store = (): Store => openStore(join(mkdtempSync(join(tmpdir(), 'map-')), 'b.db'))
const R = '/r'
const add = (db: Store, name: string, file: string, extra: Partial<Parameters<typeof upsertEntity>[1]> = {}): number =>
  upsertEntity(db, { repo: R, kind: 'service', name, file, line: 1, source: 'claude', verified: true, session: 's1', ...extra }).id

describe('God mode setting', () => {
  it('the beta is off by default and only a true/false can be saved', () => {
    const db = store()
    expect(getSettings(db).betaGodMode).toBe(false)
    expect(saveSettings(db, { betaGodMode: true }).betaGodMode).toBe(true)
    expect(() => saveSettings(db, { betaGodMode: 'yes' as never })).toThrow('bad God mode beta yes')
  })

  it('a session follows the beta until it picks; with the beta off it is always off', () => {
    const db = store()
    touchSession(db, 's1', {})
    expect([getGodMode(db, 's1', false), getGodMode(db, 's1', true)]).toEqual([false, true])
    setGodMode(db, 's1', false)
    expect(getGodMode(db, 's1', true)).toBe(false)
    setGodMode(db, 's1', true)
    expect([getGodMode(db, 's1', true), getGodMode(db, 's1', false)]).toEqual([true, false])
    expect(() => getGodMode(db, 'nope', true)).toThrow('no session nope')
  })
})

describe('which repo a session maps', () => {
  const svc = '/p/shop_service', co = (top: string, project = svc): { top: string; project: string } => ({ top, project })
  it('a session folder that is a repo maps only that repo, whatever was picked', () => {
    const choices = repoChoices(co('/p/svc-ABC-101'), new Map([['/p/svc-ABC-101', 4]]), [], 'ABC-101')
    expect(choices).toEqual([{ top: '/p/svc-ABC-101', project: svc, changed: 4, checkouts: 1, ticketMatch: true }])
    expect(chosenRepo(choices, '/p/svc-ABC-101', '/p/other')).toBe('/p/svc-ABC-101')
  })
  it('worktrees are grouped under their project; the checkout naming the ticket is the one read', () => {
    const found = [co(svc), co('/p/ss-9883-pr1'), co('/p/shop_service-ABC-10263'), co('/p/api_doc', '/p/api_doc'), co('/p/kong', '/p/kong')]
    const choices = repoChoices(null, new Map(), found, 'ABC-9883')
    expect(choices).toEqual([
      { top: '/p/ss-9883-pr1', project: svc, changed: 0, checkouts: 3, ticketMatch: true },
      { top: '/p/api_doc', project: '/p/api_doc', changed: 0, checkouts: 1, ticketMatch: false },
      { top: '/p/kong', project: '/p/kong', changed: 0, checkouts: 1, ticketMatch: false }
    ])
    expect(chosenRepo(choices, null, null)).toBe('/p/ss-9883-pr1') // the ticket's checkout: no need to ask
    expect(chosenRepo(choices, null, '/p/kong')).toBe('/p/kong')
    expect(chosenRepo(choices, null, svc)).toBe('/p/ss-9883-pr1') // picking the project reads its ticket checkout
  })
  it('without a ticket match: the most changed checkout, else the main one; nothing to go on means the tab asks', () => {
    const found = [co(svc), co('/p/svc-a'), co('/p/svc-b')]
    expect(repoChoices(null, new Map([['/p/svc-b', 2]]), found, null)[0]).toEqual({ top: '/p/svc-b', project: svc, changed: 2, checkouts: 3, ticketMatch: false })
    const idle = repoChoices(null, new Map(), found, 'ABC-1')
    expect(idle[0].top).toBe(svc)
    expect(chosenRepo(idle, null, null)).toBeNull()
  })
  it('a ticket is matched by its number as a whole word in the folder name', () => {
    expect([namesTicket('/p/ss-9883-pr1', 'ABC-9883'), namesTicket('/p/x-98830', 'ABC-9883'), namesTicket('/p/a', null)]).toEqual([true, false, false])
  })
})

describe('project map store', () => {
  it('modules come from the first two folders; kinds are guessed from the path', () => {
    expect([moduleOf('app/services/otp/x.rb'), moduleOf('src/main.ts'), moduleOf('Gemfile')]).toEqual(['app/services', 'src', '.'])
    expect(['app/controllers/a.rb', 'app/jobs/b.rb', 'app/models/c.rb', 'db/schema.rb', 'app/clients/d.rb', 'src/renderer/src/X.tsx', 'app/services/e.rb', 'lib/f.rb'].map(kindOf))
      .toEqual(['endpoint', 'job', 'table', 'table', 'client', 'screen', 'service', 'other'])
    expect(areasOf(['app/a.rb', 'app/b.rb', 'lib/c.rb', 'README.md', 'docs/x.md'])).toEqual([{ module: 'app', files: 2 }, { module: 'lib', files: 1 }])
    expect([repoKey('/w/wt', '/w/main/.git'), repoKey('/w/main', '/w/main/.git'), repoKey('/w/x', '/w/x/odd')]).toEqual(['/w/main', '/w/main', '/w/x'])
  })

  it('verified only when the file has the name near the line', () => {
    const top = mkdtempSync(join(tmpdir(), 'map-top-'))
    mkdirSync(join(top, 'app'))
    writeFileSync(join(top, 'app', 'otp.rb'), ['# x', 'class OtpService', '  def verify(code)', '  end', 'end', ...Array(20).fill('')].join('\n'))
    expect(foundAt(top, 'app/otp.rb', 2, 'OtpService')).toBe(true)
    expect(foundAt(top, 'app/otp.rb', 7, 'OtpService.verify')).toBe(true) // the part after the dot, within 5 lines
    expect(foundAt(top, 'app/otp.rb', 20, 'OtpService')).toBe(false)
    expect(foundAt(top, 'app/none.rb', 1, 'OtpService')).toBe(false)
  })

  it('adds entities once per repo, name and file; Claude updates its own, the graph never overwrites', () => {
    const db = store()
    const id = add(db, 'OtpService', 'app/services/otp.rb', { verified: false, about: 'codes' })
    expect(add(db, 'OtpService', 'app/services/otp.rb', { kind: 'job', line: 9, verified: true, session: 's2' })).toBe(id)
    expect(readMap(db, R).entities).toEqual([expect.objectContaining({ id, kind: 'job', line: 9, verified: true, about: 'codes', session_id: 's1', module: 'app/services' })])
    upsertEntity(db, { repo: R, kind: 'other', name: 'OtpService', file: 'app/services/otp.rb', source: 'graph', verified: true, session: 's3' })
    expect(readMap(db, R).entities[0]).toMatchObject({ kind: 'job', session_id: 's1' })
    expect(() => upsertEntity(db, { repo: R, kind: 'widget' as never, name: 'x', file: 'f', source: 'claude', verified: false, session: null })).toThrow('kind is one of')
  })

  it('suggestions: new ones start suggested with a reason; accepted ones stay accepted; dismissed ones leave the map', () => {
    const db = store()
    const id = add(db, 'RefundService', 'app/services/refund.rb', { suggested: { reason: 'also charges cards' } })
    expect(readMap(db, R).entities[0]).toMatchObject({ id, status: 'suggested', reason: 'also charges cards' })
    expect(() => add(db, 'X', 'x.rb', { suggested: { reason: ' ' } })).toThrow('a suggestion needs a reason')
    const other = add(db, 'OtpService', 'app/services/otp.rb')
    add(db, 'OtpService', 'app/services/otp.rb', { suggested: { reason: 'again' } })
    expect(readMap(db, R).entities.find((e) => e.id === other)).toMatchObject({ status: 'accepted', reason: null })
    addLink(db, { from: other, to: id, label: 'refunds', source: 'claude', session: 's1' })
    expect(mapLines(readMap(db, R))).toEqual([
      'Project map of /r: 1 entities, 1 links (inferred = not checked in code)', 'app/services/',
      '  #2 service OtpService  app/services/otp.rb:1', '      -> RefundService (refunds)',
      'Suggested, waiting for the user to accept or dismiss (1):', '  #1 service RefundService  app/services/refund.rb:1  why: also charges cards'
    ])
    expect(setStatus(db, id, 'dismissed').status).toBe('dismissed')
    expect([readMap(db, R).entities.map((e) => e.id), readMap(db, R).links]).toEqual([[other], []])
    add(db, 'RefundService', 'app/services/refund.rb', { suggested: { reason: 'second look' } })
    expect(readMap(db, R).entities.find((e) => e.id === id)).toMatchObject({ status: 'suggested', reason: 'second look' })
    expect(setStatus(db, id, 'accepted').status).toBe('accepted')
    expect(() => setStatus(db, id, 'maybe' as never)).toThrow('status is one of accepted, suggested, dismissed')
    expect(() => setStatus(db, 99, 'accepted')).toThrow('no map entity #99')
  })

  it('finds an entity by id or a unique name, and says when a name is shared', () => {
    const db = store()
    const a = add(db, 'Otp', 'a.rb')
    const b = add(db, 'Otp', 'b.rb')
    add(db, 'Pay', 'p.rb')
    expect(findEntity(db, R, String(b)).file).toBe('b.rb')
    expect(findEntity(db, R, 'Pay').name).toBe('Pay')
    expect(() => findEntity(db, R, 'Otp')).toThrow(`2 entities are named Otp; use the id: #${a} a.rb, #${b} b.rb`)
    expect(() => findEntity(db, '/other', 'Pay')).toThrow('no map entity named Pay in this repo')
  })

  it('links, properties with requested changes, traces and comment threads', () => {
    const db = store()
    const ctrl = add(db, 'OrdersController', 'app/controllers/orders.rb', { kind: 'endpoint' })
    const otp = add(db, 'OtpService', 'app/services/otp.rb')
    addLink(db, { from: ctrl, to: otp, label: 'verify', source: 'claude', session: 's1' })
    addLink(db, { from: ctrl, to: otp, label: 'verify', source: 'claude', session: 's2' })
    expect(readMap(db, R).links).toHaveLength(1)
    expect(() => addLink(db, { from: otp, to: otp, label: 'x', source: 'claude', session: null })).toThrow('a link joins two different entities')

    const p = setProperty(db, { entity: otp, key: 'expiry', label: 'Expires after', value: '5', options: ['3', '5', '10'], bind: 'app/services/otp.rb:3', session: 's1' })
    expect(() => requestChange(db, p.id, '7')).toThrow('the value 7 is not one of the options 3, 5, 10')
    expect(() => requestChange(db, p.id, '5')).toThrow('Expires after is already 5')
    expect(requestChange(db, p.id, '3').pending).toBe('3')
    expect(setProperty(db, { entity: otp, key: 'expiry', label: 'Expires after', value: '3', options: ['3', '5', '10'], bind: 'app/services/otp.rb:3', session: 's1' })).toMatchObject({ value: '3', pending: null })
    expect(() => setProperty(db, { entity: otp, key: 'x', label: 'X', value: '1', bind: 'nowhere', session: null })).toThrow('--bind is file:line')

    expect(addTrace(db, { repo: R, title: 'Pay', steps: [{ entity: ctrl, label: 'POST /orders' }, { entity: otp, label: 'verify' }], session: 's1' }).steps).toHaveLength(2)
    expect(() => addTrace(db, { repo: R, title: 'Short', steps: [{ entity: ctrl, label: 'x' }], session: null })).toThrow('a trace needs at least two steps')

    const t = addComment(db, { entity: otp, author: 'you', text: 'Why 5 minutes?' })
    addComment(db, { entity: otp, author: 'you', text: 'Still open', parent: t.id })
    expect(() => addComment(db, { entity: ctrl, author: 'you', text: 'x', parent: t.id })).toThrow(`no thread ${t.id} on this entity`)
    resolveThread(db, t.id, true)
    expect(readMap(db, R).comments.map((c) => c.resolved)).toEqual([true, true])

    expect(mapLines(readMap(db, R))).toEqual([
      'Project map of /r: 2 entities, 1 links (inferred = not checked in code)',
      'app/controllers/', `  #${ctrl} endpoint OrdersController  app/controllers/orders.rb:1`, '      -> OtpService (verify)',
      'app/services/', `  #${otp} service OtpService  app/services/otp.rb:1`, '      expiry = 3 @ app/services/otp.rb:3',
      'trace Pay [inferred]: OrdersController :: POST /orders  >  OtpService :: verify'
    ])
    expect(mapLines(readMap(db, '/empty'))).toEqual(['No map for /empty yet.'])
  })

  it('grows from the code graph: changed files plus one hop, tagged with the session; a second session adds only what is new', () => {
    const db = store()
    const node = (id: string, file: string, label = id): object => ({ id, label, source_file: file })
    const graph = readGraph(JSON.stringify({
      nodes: [node('ctl', 'app/controllers/orders.rb', 'orders.rb'), node('svc', 'app/services/otp.rb', 'otp.rb'), node('svc_v', 'app/services/otp.rb', 'verify()'),
        node('job', 'app/jobs/notify.rb', 'perform()'), node('far', 'lib/far.rb')],
      edges: [{ source: 'svc', target: 'svc_v', relation: 'contains' }, { source: 'ctl', target: 'svc_v', relation: 'calls' },
        { source: 'svc_v', target: 'job', relation: 'calls' }, { source: 'job', target: 'far', relation: 'calls' }]
    }))
    expect(growFromGraph(db, R, 's1', neighbourhood(graph, R, ['app/services/otp.rb', 'README.md']))).toEqual({ entities: 3, links: 2 })
    const m = readMap(db, R)
    expect(m.entities.map((e) => [e.name, e.kind, e.module, e.source, e.verified, e.session_id])).toEqual([
      ['orders.rb', 'endpoint', 'app/controllers', 'graph', true, 's1'], ['notify.rb', 'job', 'app/jobs', 'graph', true, 's1'], ['otp.rb', 'service', 'app/services', 'graph', true, 's1']
    ])
    expect(m.links.map((l) => l.label)).toEqual(['calls verify()', 'calls perform()'])
    expect(growFromGraph(db, R, 's2', neighbourhood(graph, R, ['app/jobs/notify.rb']))).toEqual({ entities: 1, links: 1 })
    expect(readMap(db, R).entities.find((e) => e.name === 'far.rb')?.session_id).toBe('s2')
    expect(readMap(db, R).entities.find((e) => e.name === 'otp.rb')?.session_id).toBe('s1')
  })
})
