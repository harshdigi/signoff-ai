// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { join } from '../../shared/path'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { Tmux } from '../tmux'
import { TerminalManager } from '../terminals'
import { spawnSync } from 'child_process'
import { existsSync } from 'fs'
import { endLeftoverTestServers, endTestServer } from './test-tmux'

beforeAll(endLeftoverTestServers)

// Real tmux, on a socket of its own per run.
const socket = `dide-test-${process.pid}`
const tmux = new Tmux(join(__dirname, '../../../resources/tmux.conf'), socket)
const until = async (cond: () => boolean): Promise<void> => {
  for (let i = 0; i < 100 && !cond(); i++) await new Promise((r) => setTimeout(r, 30))
}
afterEach(() => {
  endTestServer(socket)
})

describe('Tmux', () => {
  it('starts a session with its env, clears inherited variables, types keys and pastes, reads the screen, stops', async () => {
    process.env.DIDE_LEAK = 'leaked'
    tmux.start('s1', { cwd: '/tmp', command: ['sh', '-c', 'echo "A=$A LEAK=${DIDE_LEAK:-none}"; exec cat -v'], env: { A: 'set' }, unset: ['DIDE_LEAK'], cols: 80, rows: 20 })
    delete process.env.DIDE_LEAK
    expect(tmux.has('s1')).toBe(true)
    expect(tmux.has('s')).toBe(false) // exact names only, no prefix match
    tmux.type('s1', 'héllo "q" $HOME')
    tmux.key('s1', 'Enter')
    tmux.key('s1', 'BTab')
    tmux.type('s1', 'one\ntwo')
    tmux.key('s1', 'Enter')
    await until(() => tmux.screen('s1').some((l) => l.includes('two')))
    // The terminal echoes input and cat prints it again, so check what arrived rather than the exact line breaks.
    const shown = tmux.screen('s1')
    expect(shown[0]).toBe('A=set LEAK=none')
    // GNU cat -v (Linux) spells the é out in bytes.
    const printed = process.platform === 'darwin' ? 'héllo "q" $HOME' : 'hM-CM-)llo "q" $HOME'
    expect(shown.filter((l) => l === 'héllo "q" $HOME' || l === printed)).toHaveLength(2)
    expect(shown.join('\n')).toContain('^[[Zone')
    tmux.stop('s1')
    expect(tmux.has('s1')).toBe(false)
  })

  it('says when its server started, and ends the server with every session on it', () => {
    expect(tmux.serverStartedAt()).toBe(null) // no server yet
    tmux.stopServer() // nothing runs: nothing to do
    const before = Math.floor(Date.now() / 1000) * 1000
    tmux.start('s1', { cwd: '/tmp', command: ['sleep', '30'], env: {}, unset: [], cols: 80, rows: 20 })
    tmux.start('s2', { cwd: '/tmp', command: ['sleep', '30'], env: {}, unset: [], cols: 80, rows: 20 })
    const started = tmux.serverStartedAt()!
    expect([started >= before, started <= Date.now()]).toEqual([true, true])
    tmux.stopServer()
    expect([tmux.panes(), tmux.serverStartedAt()]).toEqual([[], null])
  })

  it('attaching uses the same socket and config', () => {
    expect(tmux.attach('s1')).toEqual({ command: 'tmux', args: ['-L', socket, '-f', join(__dirname, '../../../resources/tmux.conf'), 'attach', '-t', '=s1'] })
  })

  it('repaints an attached view in full: a view shown again gets every row back from tmux, not a replay', async () => {
    tmux.start('s1', { cwd: '/tmp', command: ['sh', '-c', 'echo ROW1; echo ROW2; exec sleep 30'], env: {}, unset: [], cols: 80, rows: 20 })
    const terms = new TerminalManager()
    const view = terms.spawn({ ...tmux.attach('s1'), cols: 80, rows: 20, repaint: (pid) => tmux.repaint(pid) })
    let all = ''
    terms.onData((e) => { all += e.data })
    await until(() => all.includes('ROW2'))
    let seen = ''
    terms.onShownData((e) => { seen += e.data })
    const start = terms.show(view.id)
    await until(() => seen.includes('ROW2'))
    expect(seen).toContain('ROW1')
    expect(start).toContain('\x1b[?1049h') // tmux's alternate screen comes first, so a fresh view starts like the old one
    expect(start).not.toContain('ROW1')
    expect(() => tmux.repaint(999999)).toThrow('no tmux client with pid 999999')
    terms.closeAll()
  })

  it('says plainly that tmux is missing, instead of a spawn error', () => {
    const path = process.env.PATH
    process.env.PATH = '/nonexistent'
    try {
      expect(() => tmux.has('x')).toThrow('tmux is not installed. Chats run in tmux: open Setup (⇧⌘P → Setup) and install it.')
    } finally {
      process.env.PATH = path
    }
  })
})

describe('test tmux servers', () => {
  it('a server left by a run that is gone is ended and its socket removed; this run\'s own server stays', () => {
    const gone = spawnSync('true').pid // a pid whose process has exited
    const left = `dide-chat-${gone}-0`
    const leftover = new Tmux(join(__dirname, '../../../resources/tmux.conf'), left)
    leftover.start('s', { cwd: '/tmp', command: ['sleep', '600'], env: {}, unset: [], cols: 80, rows: 24 })
    tmux.start('mine', { cwd: '/tmp', command: ['sleep', '600'], env: {}, unset: [], cols: 80, rows: 24 })
    const sockets = join(process.env.TMUX_TMPDIR ?? '/tmp', `tmux-${process.getuid!()}`)
    expect([leftover.has('s'), existsSync(join(sockets, left))]).toEqual([true, true])
    endLeftoverTestServers()
    expect([leftover.has('s'), existsSync(join(sockets, left)), tmux.has('mine')]).toEqual([false, false, true])
  })
})
