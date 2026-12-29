// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { mkdtempSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { describe, expect, it } from 'vitest'
import { openStore, type Store } from '../store'
import { recordActivity } from '../../shared/activity'
import { requestApproval, answerApproval } from '../../shared/approvals'
import { addReview, answer, postDecision, setVerdict, touchSession } from '../../shared/board'
import type { Notice } from '../../shared/need-notice'
import { ActivityNotifier, KEEP_CLOSED_KEYS, NOTIFY_REPEAT_MS } from '../activity-notify'

const PATCH = 'diff --git a/x.rb b/x.rb\n--- a/x.rb\n+++ b/x.rb\n@@ -1 +1 @@\n-a\n+b\n'

// A notifier on a fresh store with fake window, settings and macOS.
function setup(before?: (db: Store) => void): {
  db: Store; n: ActivityNotifier; inApp: Notice[]; mac: Notice[]; badges: number[]
  win: { focused: boolean; enabled: boolean; now: number }
} {
  const db = openStore(join(mkdtempSync(join(tmpdir(), 'notify-')), 'board.db'))
  touchSession(db, 's1', { title: 'Fix login', state: 'working' })
  before?.(db)
  const win = { focused: false, enabled: true, now: Date.now() }
  const inApp: Notice[] = []
  const mac: Notice[] = []
  const badges: number[] = []
  const n = new ActivityNotifier(db, {
    focused: () => win.focused, enabled: () => win.enabled, show: (x) => inApp.push(x), notify: (x) => mac.push(x),
    badge: (c) => badges.push(c), now: () => win.now
  })
  return { db, n, inApp, mac, badges, win }
}

describe('session notifications', () => {
  it('tells on a move to waiting or done while unfocused, once per repeat window', () => {
    const { db, n, mac, win } = setup((db) => recordActivity(db, 's1', { status: 'waiting', detail: 'permission' }, 1)) // there at start
    let at = 10
    const hook = (status: 'working' | 'waiting' | 'done', detail: string | null = null): void => { recordActivity(db, 's1', { status, detail }, at++); n.check() }
    n.check()
    expect(mac).toEqual([])
    hook('working', 'Bash: ls')
    hook('done')
    hook('done') // no transition
    expect(mac.map((x) => [x.session, x.line, x.target])).toEqual([['Fix login', 'Done', { session: 's1', tab: 'chat' }]])
    hook('working')
    hook('done') // same status within the repeat window
    expect(mac).toHaveLength(1)
    win.now += NOTIFY_REPEAT_MS
    hook('working')
    hook('waiting', 'a question')
    expect(mac[1].line).toBe('Waiting on you: a question')
  })

  it('tells once when the watchdog finds a session crashed or stuck', () => {
    const { db, n, mac } = setup()
    recordActivity(db, 's1', { status: 'stuck', detail: 'No progress for 10 min' }, 1)
    n.check()
    n.check()
    recordActivity(db, 's1', { status: 'crashed', detail: 'ended' }, 2)
    n.check()
    expect(mac.map((t) => t.line)).toEqual(['Looks stuck', 'Claude Code ended unexpectedly'])
  })

  it('focused: waiting shows in the app; done is not told at all', () => {
    const { db, n, inApp, mac, win } = setup()
    win.focused = true
    recordActivity(db, 's1', { status: 'done', detail: null }, 1)
    n.check()
    recordActivity(db, 's1', { status: 'waiting', detail: 'permission' }, 2)
    n.check()
    expect(mac).toEqual([])
    expect(inApp.map((x) => x.line)).toEqual(['Waiting on you: permission'])
  })
})

describe('board items that need you', () => {
  it('a new decision, review and permission request are told once each; those there at start are not', () => {
    const { db, n, mac } = setup((db) => postDecision(db, { ticket: 'KA-1', number: 'D1', session: 's1', question: 'Old one?' }))
    n.check()
    expect(mac).toEqual([])
    postDecision(db, { ticket: 'KA-1', number: 'D2', session: 's1', question: 'Merge it?', action: 'consent' })
    const rid = addReview(db, { ticket: 'KA-1', session: 's1', title: 'Login fix', patch: PATCH, sensitive: [], checks: [], impact: null }).id
    const a = requestApproval(db, 's1', 'Bash', { command: 'ls' }, undefined, () => true)
    n.check()
    n.check() // nothing new
    expect(mac).toEqual([
      { key: 'decision:KA-1/D2', line: 'Approve or decline: Merge it?', session: 'Fix login', target: { decision: 'KA-1/D2' } },
      { key: `review:${rid}`, line: 'Change to review: Login fix', session: 'Fix login', target: { session: 's1', tab: 'files' } },
      { key: `approval:${a.id}`, line: 'Allow or deny: Bash', session: 'Fix login', target: { session: 's1', tab: 'chat' } }
    ])
  })

  it('a review you asked to change is told again when its new version is there, not while Claude works on it', () => {
    const { db, n, mac } = setup()
    const review = (patch: string): string => addReview(db, { ticket: 'KA-1', session: 's1', title: 'Login fix', patch, sensitive: [], checks: [], impact: null }).id
    const rid = review(PATCH)
    n.check()
    setVerdict(db, rid, 'C1', 'reject', 'shorter')
    n.check()
    expect(mac.map((m) => m.key)).toEqual([`review:${rid}`])
    expect(review(PATCH + '+more\n')).toBe(rid)
    n.check()
    expect(mac.map((m) => m.key)).toEqual([`review:${rid}`, `review:${rid}:2`])
  })

  it('an item resolved before it was seen is not told, and a told one is not told again when it reappears', () => {
    const { db, n, mac } = setup()
    postDecision(db, { ticket: 'KA-1', number: 'D1', session: 's1', question: 'Quick one?' })
    answer(db, 'KA-1/D1', 'yes', 'you')
    const a = requestApproval(db, 's1', 'Bash', { command: 'ls' }, undefined, () => true)
    answerApproval(db, a.id, { allow: true, scope: 'once' })
    n.check()
    expect(mac).toEqual([])
    postDecision(db, { ticket: 'KA-1', number: 'D2', session: 's1', question: 'Ship?' })
    n.check()
    answer(db, 'KA-1/D2', 'no', 'you')
    n.check()
    postDecision(db, { ticket: 'KA-1', number: 'D2', session: 's1', question: 'Ship?', force: true }) // reopened
    n.check()
    expect(mac.map((x) => x.key)).toEqual(['decision:KA-1/D2'])
  })

  it(`forgets closed items beyond the last ${KEEP_CLOSED_KEYS}, and sessions no longer reported`, () => {
    const { db, n } = setup()
    for (let i = 0; i <= KEEP_CLOSED_KEYS; i++) {
      postDecision(db, { ticket: 'KA-1', number: `D${i}`, session: 's1', question: `Q${i}?` })
      n.check()
      answer(db, `KA-1/D${i}`, 'yes', 'you')
      n.check()
    }
    const state = n as unknown as { known: Set<string>; closed: Map<string, true>; lastStatus: Map<string, string> }
    expect(state.known.size).toBe(0)
    expect(state.closed.size).toBe(KEEP_CLOSED_KEYS)
    expect(state.closed.has('decision:KA-1/D0')).toBe(false)
    recordActivity(db, 's1', { status: 'working', detail: null }, 1)
    n.check()
    expect([...state.lastStatus.keys()]).toEqual(['s1'])
    db.prepare('DELETE FROM session_activity').run()
    n.check()
    expect(state.lastStatus.size).toBe(0)
  })

  it('routes by focus: in the app when focused, macOS when not', () => {
    const { db, n, inApp, mac, win } = setup()
    win.focused = true
    postDecision(db, { ticket: 'KA-1', number: 'D1', session: 's1', question: 'In app?' })
    n.check()
    win.focused = false
    postDecision(db, { ticket: 'KA-1', number: 'D2', session: 's1', question: 'On the Mac?' })
    n.check()
    expect([inApp.map((x) => x.line), mac.map((x) => x.line)]).toEqual([['Question: In app?'], ['Question: On the Mac?']])
  })

  it('setting off: nothing is told, in the app or on the Mac, and items seen meanwhile stay untold', () => {
    const { db, n, inApp, mac, win } = setup()
    win.enabled = false
    postDecision(db, { ticket: 'KA-1', number: 'D1', session: 's1', question: 'Quiet?' })
    recordActivity(db, 's1', { status: 'waiting', detail: 'permission' }, 1)
    n.check()
    win.focused = true
    postDecision(db, { ticket: 'KA-1', number: 'D2', session: 's1', question: 'Still quiet?' })
    n.check()
    win.enabled = true
    n.check()
    expect([inApp, mac]).toEqual([[], []])
  })

  it('the Dock badge counts open items, including those there at start', () => {
    const { db, n, badges } = setup((db) => postDecision(db, { ticket: 'KA-1', number: 'D1', session: 's1', question: 'Old?' }))
    postDecision(db, { ticket: 'KA-1', number: 'D2', session: 's1', question: 'New?' })
    n.check()
    n.check() // unchanged count: not set again
    answer(db, 'KA-1/D1', 'yes', 'you')
    answer(db, 'KA-1/D2', 'yes', 'you')
    n.check()
    expect(badges).toEqual([1, 2, 0])
  })
})
