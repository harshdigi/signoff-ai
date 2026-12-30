// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { mkdtempSync } from 'fs'
import { join } from 'path'
import { OwnHost } from '../own-host'
import { SessionHosts } from '../session-hosts'
import { DEFAULTS, type HostKind } from '../settings'
import { Tmux } from '../tmux'
import { endLeftoverTestServers, endTestServer } from './test-tmux'

beforeAll(endLeftoverTestServers)

const socket = `dide-test-${process.pid}`
const start = { cwd: '/tmp', command: ['cat'], env: {}, unset: [], cols: 80, rows: 20 }
const PATH = process.env.PATH
let kind: HostKind
let own: OwnHost
let hosts: SessionHosts
beforeEach(() => {
  kind = 'tmux'
  own = new OwnHost(join(__dirname, '../../../resources/host/signoff-host'), mkdtempSync('/tmp/sh-'))
  hosts = new SessionHosts(new Tmux(join(__dirname, '../../../resources/tmux.conf'), socket), own, () => kind)
})
afterEach(() => {
  process.env.PATH = PATH
  own.stopServer()
  endTestServer(socket)
})

describe('SessionHosts', () => {
  it('the setting places new sessions only; running ones stay on their host and still work', () => {
    hosts.start('a', start)
    kind = 'own'
    hosts.start('b', start)
    expect(hosts.panes().map((p) => [p.name, p.host !== undefined])).toEqual([['b', true], ['a', false]])
    expect([hosts.attach('a').command, hosts.attach('b').command]).toEqual(['tmux', own.program])
    expect([hosts.view('a'), hosts.view('b')?.pid]).toEqual([null, own.panes()[0].pid])
    hosts.type('a', 'x')
    kind = 'tmux'
    hosts.type('b', 'x')
    hosts.stop('b')
    expect([hosts.has('a'), hosts.has('b')]).toEqual([true, false])
    hosts.stopServer()
    expect([hosts.panes(), hosts.serverStartedAt()]).toEqual([[], null])
  })

  it('without tmux installed: the own host works alone; with tmux chosen, its absence is said', () => {
    process.env.PATH = '/nowhere'
    kind = 'own'
    hosts.start('a', { ...start, command: ['/bin/cat'] })
    expect([hosts.has('a'), hosts.has('other'), hosts.panes().map((p) => p.name)]).toEqual([true, false, ['a']])
    hosts.stop('other')
    hosts.stopServer()
    expect(hosts.panes()).toEqual([])
    kind = 'tmux'
    expect(() => hosts.panes()).toThrow('tmux is not installed')
    expect(() => hosts.start('b', start)).toThrow('tmux is not installed')
  })

  it('a start that fails is not tried on the other host', () => {
    kind = 'own'
    expect(() => hosts.start('a', { ...start, command: ['no-such-program'] })).toThrow('It was not started in tmux instead')
    kind = 'tmux'
    expect([hosts.has('a'), hosts.panes()]).toEqual([false, []])
  })
})

it('a new install, and one that never chose, runs new sessions on Signoff\'s own host', () => expect(DEFAULTS.sessionHost).toBe('own'))
