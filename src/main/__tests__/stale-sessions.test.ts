// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { mkdtempSync, readFileSync, utimesSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { describe, expect, it } from 'vitest'
import { buildId, firstSeen, restartQuestion, restartReport, serverIsStale, STALE_NOTICE, type Hosted } from '../stale-sessions'

// SIGNOFF-61, Restart background sessions: found at start, told once, done only on the user's click (index.ts).
describe('sessions still running under the previous version', () => {
  it('a build is first seen once; a new build is seen anew; the server is stale when it started before that', () => {
    const dir = mkdtempSync(join(tmpdir(), 'stale-'))
    const exe = join(dir, 'Signoff AI')
    writeFileSync(exe, 'v1')
    const file = join(dir, 'build-seen.json')
    const v1 = buildId('1.0.8', 'abc', exe)
    expect(firstSeen(file, v1, 1000)).toBe(1000) // first start with this feature
    expect(firstSeen(file, v1, 5000)).toBe(1000) // same build, later starts
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ id: v1, firstSeenAt: 1000 })
    // The app is replaced: another version, another commit, or the program file written again.
    expect([buildId('1.0.9', 'abc', exe) !== v1, buildId('1.0.8', 'def', exe) !== v1]).toEqual([true, true])
    utimesSync(exe, new Date(), new Date(Date.now() + 60_000))
    const v2 = buildId('1.0.8', 'abc', exe)
    expect(v2).not.toBe(v1)
    expect(firstSeen(file, v2, 9000)).toBe(9000)
    // A tmux server from before this build's first start belongs to the old app; one started since does not.
    expect([serverIsStale(8000, 9000), serverIsStale(9000, 9000), serverIsStale(9500, 9000), serverIsStale(null, 9000)]).toEqual([true, false, false, false])
  })

  it('the notice is one line with a Restart button, stays until closed, and is told once', () => {
    expect(STALE_NOTICE).toEqual({ key: 'stale-sessions', line: 'Your sessions still run under the previous version. Restart them', session: 'Signoff AI', target: { restartSessions: true }, button: 'Restart', stays: true })
  })

  it('the question lists every session and warns about a turn in progress; nothing running asks nothing', () => {
    expect(restartQuestion([])).toBe(null)
    const h = (o: Partial<Hosted> & { title: string }): Hosted => ({ id: o.title, name: o.title, working: false, inTerminal: false, ...o })
    expect(restartQuestion([h({ title: 'Fix login' })])).toEqual({
      message: 'Restart 1 running session?',
      detail: 'Each one is stopped and started again with its conversation (claude --resume), so it runs under this version of Signoff AI.\n\n• Fix login'
    })
    expect(restartQuestion([h({ title: 'Fix login', working: true }), h({ title: 'Refunds', inTerminal: true }), h({ title: 'claude-7', id: null, inTerminal: true })])).toEqual({
      message: 'Restart 3 running sessions?',
      detail: [
        'Each one is stopped and started again with its conversation (claude --resume), so it runs under this version of Signoff AI.', '',
        '• Fix login (in the middle of a turn)', '• Refunds (started in a Terminal window)', '• claude-7 (started in a Terminal window)', '',
        'One is in the middle of a turn: that turn is cut off, and what it was doing is not finished. Wait for it, or restart and send the message again.', '',
        'A session started in a Terminal window closes there and continues here.', '',
        'One is not on the board: stopped, and not started again.'
      ].join('\n')
    })
  })

  it('the report after it names what did not start', () => {
    expect(restartReport({ restarted: ['a', 'b'], failed: [] })).toEqual({ message: 'Restarted 2 sessions', detail: '' })
    expect(restartReport({ restarted: ['a'], failed: [{ session: 'Refunds', why: 'its folder is gone' }] })).toEqual({ message: 'Restarted 1, 1 did not start', detail: '• Refunds: its folder is gone' })
  })
})
