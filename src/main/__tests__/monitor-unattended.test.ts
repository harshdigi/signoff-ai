// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { mkdtempSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { openStore, SCHEMA_VERSION, type Store } from '../store'
import { UNDO_V40 } from '../store/__tests__/undo'
import { touchSession } from '../../shared/board'
import { getMonitor, monitorEvents, saveSetup, setStage, setUnattended, startChange, startMonitor } from '../../shared/monitors'
import { FIREFIGHT_OFF, firefightNow, startFirefight, type Chats } from '../monitor-firefight'
import { sendReviewRequest } from '../monitor-notify'
import { requestsOf } from '../../shared/review-requests'

// SIGNOFF-61 (security review M6): what a watch does with no one at the keyboard is its own opt-in, off for a new watch.
// - the review request posted when CI passes (notify);
// - the Claude session started on an incident (firefight).
const REPO = 'acme/shop'
const WHAT = 'Specs started failing after the deploy (run 13)'
const RECIPIENTS = [{ app: 'Slack', where: '#reviews', tags: [] }]
const found = {
  messaging: [{ app: 'Slack', mcp: 'slack', sendTool: 'mcp__slack__send_message', searchTool: 'mcp__slack__search', destinations: [], needs: [] }],
  errors: [], ci: { provider: 'GitHub Actions', prChecks: [], mainWorkflows: [] }, deploy: { workflow: null, trigger: 'manual', postDeploy: null }, notes: []
}
let dir: string
let db: Store
let created: string[]
let sent: [string, string][]
const chats: Chats = { create: (cwd) => { created.push(cwd); touchSession(db, 'ff-1', {}); return 'ff-1' }, send: (s, t) => { sent.push([s, t]) } }
// The headless run that would post, and the PR lookup before it: neither may be reached without the opt-in.
const run = vi.fn(async () => ({ code: 0, out: '<sent>[{"app":"Slack","where":"#reviews","ok":true,"message":"12:18"}]</sent>' }))
const pr = vi.fn(async () => ({ title: 'Pin escrow per payment', url: 'https://github.com/acme/shop/pull/7' }))
const incident = (id: string): void => {
  setStage(db, id, 'deploy', 'Merged', { merge_sha: 'abcdef1234567890' })
  setStage(db, id, 'incident', WHAT, { deployed_at: '2026-10-17T10:00:00Z' })
}
const kinds = (id: string): string[] => monitorEvents(db, id).map((e) => e.kind)

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'unattended-'))
  db = openStore(join(dir, 'board.db'))
  touchSession(db, 'owner', { cwd: '/work/shop' })
  saveSetup(db, REPO, { found, foundAt: 't', chosen: null })
  created = []
  sent = []
  run.mockClear()
  pr.mockClear()
})

describe('a new watch without the opt-ins', () => {
  it('is stored with both off, also when nothing is said about them', () => {
    const m = startMonitor(db, { session: 'owner', repo: REPO, pr: 7, windowMinutes: 60, checkMinutes: 15 })
    expect([m.notify, m.firefight, m.recipients]).toEqual([0, 0, null])
  })

  it('posts nothing when CI passes: no PR lookup, no Claude run, no request recorded', async () => {
    const m = startMonitor(db, { session: 'owner', repo: REPO, pr: 7, windowMinutes: 60, checkMinutes: 15 })
    expect(await sendReviewRequest(db, m, { pr, run })).toEqual([])
    expect([pr.mock.calls.length, run.mock.calls.length, requestsOf(db, REPO, 7), kinds(m.id)]).toEqual([0, 0, [], ['started']])
  })

  it('starts no session on an incident and sends nothing; the timeline says why', () => {
    const m = startMonitor(db, { session: 'owner', repo: REPO, pr: 7, windowMinutes: 60, checkMinutes: 15 })
    incident(m.id)
    expect(startFirefight(db, chats, getMonitor(db, m.id), WHAT, 'watch')).toBeNull()
    expect([created, sent, getMonitor(db, m.id).firefight_session]).toEqual([[], [], null])
    expect(monitorEvents(db, m.id).at(-1)).toMatchObject({ kind: 'firefight-off', text: FIREFIGHT_OFF })
  })

  it('Start fire fighting on its card starts it, once, and only after an incident', () => {
    const m = startMonitor(db, { session: 'owner', repo: REPO, pr: 7, windowMinutes: 60, checkMinutes: 15 })
    expect(() => firefightNow(db, chats, m.id)).toThrow('M-1 has no incident (ci)')
    incident(m.id)
    startFirefight(db, chats, getMonitor(db, m.id), WHAT, 'watch') // the watcher's own try: refused, see above
    expect(firefightNow(db, chats, m.id)).toBe('ff-1')
    expect([created, sent[0][0], sent[0][1].split('\n')[0]]).toEqual([['/work/shop'], 'ff-1', `Production incident on acme/shop#7, found by monitor M-1: ${WHAT}`])
    expect(() => firefightNow(db, chats, m.id)).toThrow('fire fighting already runs in session ff-1')
    expect(created).toEqual(['/work/shop'])
  })

  it('a change watch never starts one, by itself or from a click', () => {
    const c = startChange(db, { session: 'owner', repo: REPO, subject: 'merchant X: instant payout', since: '2026-10-17T10:00:00Z', windowMinutes: 60, checkMinutes: 15 })
    expect(c.firefight).toBe(0)
    expect(() => firefightNow(db, chats, c.id)).toThrow('a change watch has no pull request to prepare a fix for')
    expect(() => setUnattended(db, c.id, { firefight: true })).toThrow('a change watch posts nothing and starts no session by itself')
  })
})

describe('a watch with the opt-ins', () => {
  it('posts the review request when CI passes', async () => {
    const m = startMonitor(db, { session: 'owner', repo: REPO, pr: 7, windowMinutes: 60, checkMinutes: 15, notify: true, recipients: RECIPIENTS })
    expect((await sendReviewRequest(db, m, { pr, run })).map((s) => [s.where, s.ok])).toEqual([['#reviews', true]])
    expect([pr.mock.calls.length, run.mock.calls.length, requestsOf(db, REPO, 7).map((r) => [r.place, r.state])]).toEqual([1, 1, [['#reviews', 'sent']]])
  })

  it('starts the fire-fighting session by itself on an incident', () => {
    const m = startMonitor(db, { session: 'owner', repo: REPO, pr: 7, windowMinutes: 60, checkMinutes: 15, firefight: true })
    incident(m.id)
    expect(startFirefight(db, chats, getMonitor(db, m.id), WHAT, 'watch')).toBe('ff-1')
    expect([created, getMonitor(db, m.id).firefight_session]).toEqual([['/work/shop'], 'ff-1'])
  })

  it('the card turns each off again, and the answer at CI green or the incident is the box as it is then', async () => {
    const m = startMonitor(db, { session: 'owner', repo: REPO, pr: 7, windowMinutes: 60, checkMinutes: 15, notify: true, firefight: true, recipients: RECIPIENTS })
    expect(setUnattended(db, m.id, { notify: false, firefight: false })).toMatchObject({ notify: 0, firefight: 0 })
    expect(monitorEvents(db, m.id).slice(-2).map((e) => e.text)).toEqual(['Review request when CI passes: off; nothing will be posted', 'Fire fighting by itself on an incident: off; an incident only tells you'])
    // m was read before the boxes were cleared, as the watcher's copy can be.
    expect(await sendReviewRequest(db, m, { pr, run })).toEqual([])
    incident(m.id)
    expect(startFirefight(db, chats, m, WHAT, 'watch')).toBeNull()
    expect([run.mock.calls.length, created]).toEqual([0, []])
  })

  it('the card turns them on: fire fighting any time; the review request only with recipients and before CI passed', () => {
    const bare = startMonitor(db, { session: 'owner', repo: REPO, pr: 7, windowMinutes: 60, checkMinutes: 15 })
    expect(setUnattended(db, bare.id, { firefight: true }).firefight).toBe(1)
    expect(() => setUnattended(db, bare.id, { notify: true })).toThrow('this watch has no recipients; stop it and start it again with recipients')
    const m = startMonitor(db, { session: 'owner', repo: REPO, pr: 8, windowMinutes: 60, checkMinutes: 15, notify: true, recipients: RECIPIENTS })
    setUnattended(db, m.id, { notify: false })
    expect(setUnattended(db, m.id, { notify: true }).notify).toBe(1) // its recipients were kept
    setUnattended(db, m.id, { notify: false })
    setStage(db, m.id, 'merge', 'CI passed (3 checks)')
    expect(() => setUnattended(db, m.id, { notify: true })).toThrow('CI has already passed: the review request is only posted when it passes')
    setStage(db, m.id, 'stopped', 'stopped')
    expect(() => setUnattended(db, m.id, { firefight: true })).toThrow('M-2 is stopped')
  })
})

describe('watches from before v38', () => {
  // A board as v37 left it: monitors has no firefight column yet.
  const v37Board = (): string => {
    const path = join(dir, 'old.db')
    const old = openStore(path)
    touchSession(old, 'owner', { cwd: '/work/shop' })
    startMonitor(old, { session: 'owner', repo: REPO, pr: 7, windowMinutes: 60, checkMinutes: 15, notify: true, recipients: RECIPIENTS })
    startMonitor(old, { session: 'owner', repo: REPO, pr: 8, windowMinutes: 60, checkMinutes: 15 })
    setStage(old, startMonitor(old, { session: 'owner', repo: REPO, pr: 9, windowMinutes: 60, checkMinutes: 15 }).id, 'done', 'Closed without merging')
    startChange(old, { session: 'owner', repo: REPO, subject: 'merchant X', since: '2026-10-17T10:00:00Z', windowMinutes: 60, checkMinutes: 15 })
    old.exec(`${UNDO_V40} ALTER TABLE monitors DROP COLUMN firefight`) // what v40 added comes off too: it runs again
    old.pragma('user_version = 37')
    old.close()
    return path
  }

  it('keep what they did: every pull-request watch fire-fights and shows the box ticked; notify is as it was; a change watch stays off', () => {
    const up = openStore(v37Board())
    expect(up.pragma('user_version', { simple: true })).toBe(SCHEMA_VERSION)
    expect(up.prepare('SELECT id, kind, notify, firefight FROM monitors ORDER BY id').all()).toEqual([
      { id: 'M-1', kind: 'pr', notify: 1, firefight: 1 }, { id: 'M-2', kind: 'pr', notify: 0, firefight: 1 },
      { id: 'M-3', kind: 'pr', notify: 0, firefight: 1 }, { id: 'M-4', kind: 'change', notify: 0, firefight: 0 }
    ])
  })

  it('an upgraded watch still posts and still starts fire fighting by itself; one started after the upgrade does neither', async () => {
    db = openStore(v37Board()) // chats writes its session here
    saveSetup(db, REPO, { found, foundAt: 't', chosen: null })
    expect((await sendReviewRequest(db, getMonitor(db, 'M-1'), { pr, run })).map((s) => s.ok)).toEqual([true])
    incident('M-2')
    expect(startFirefight(db, chats, getMonitor(db, 'M-2'), WHAT, 'watch')).toBe('ff-1')
    const fresh = startMonitor(db, { session: 'owner', repo: REPO, pr: 10, windowMinutes: 60, checkMinutes: 15 })
    incident(fresh.id)
    expect([fresh.firefight, startFirefight(db, chats, getMonitor(db, fresh.id), WHAT, 'watch'), await sendReviewRequest(db, fresh, { pr, run })]).toEqual([0, null, []])
    expect([created, run.mock.calls.length]).toEqual([['/work/shop'], 1])
  })
})
