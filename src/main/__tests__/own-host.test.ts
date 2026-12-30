// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { join } from '../../shared/path'
import { afterEach, describe, expect, it } from 'vitest'
import { execFileSync } from 'child_process'
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'fs'
import { connect } from 'net'
import * as pty from 'node-pty'
import { OwnHost } from '../own-host'
import { TerminalManager } from '../terminals'
import { HOST, hostFolder } from './any-system'

// The real host program (scripts/build-cli.mjs), in a folder of its own per test. /tmp: a socket's path must be short.
const program = HOST
const hosts: OwnHost[] = []
const newHost = (dir = hostFolder()): OwnHost => {
  const h = new OwnHost(program, dir)
  hosts.push(h)
  return h
}
afterEach(() => { for (const h of hosts.splice(0)) h.stopServer() })

const until = async (cond: () => boolean, ms = 4000): Promise<void> => {
  const end = Date.now() + ms
  while (!cond()) {
    if (Date.now() > end) throw new Error(`still not after ${ms} ms: ${cond}`)
    await new Promise((r) => setTimeout(r, 5))
  }
}
const sh = (script: string): { cwd: string; command: string[]; env: Record<string, string>; unset: string[]; cols: number; rows: number } => ({ cwd: '/tmp', command: ['sh', '-c', script], env: {}, unset: [], cols: 80, rows: 20 })
const shows = (h: OwnHost, name: string, text: string): boolean => !!h.screenNow(name)?.join('\n').includes(text)
const alive = (pid: number): boolean => { try { process.kill(pid, 0); return true } catch { return false } }

describe('OwnHost', () => {
  it('starts a session with its env, clears inherited variables, types keys and pastes, reads the screen, stops', async () => {
    const h = newHost()
    process.env.DIDE_LEAK = 'leaked'
    h.start('s1', { ...sh('echo "A=$A LEAK=${DIDE_LEAK:-none} TERM=$TERM"; stty size; pwd -P; exec cat -v'), env: { A: 'set' }, unset: ['DIDE_LEAK'] })
    delete process.env.DIDE_LEAK
    expect([h.has('s1'), h.has('s')]).toEqual([true, false])
    await until(() => shows(h, 's1', '/tmp'))
    expect(h.screen('s1').slice(0, 2)).toEqual(['A=set LEAK=none TERM=xterm-256color', '20 80'])
    h.type('s1', 'héllo "q" $HOME')
    h.key('s1', 'Enter')
    h.key('s1', 'BTab')
    h.type('s1', 'one\ntwo')
    h.key('s1', 'Enter')
    await until(() => shows(h, 's1', '^[[Zone') && shows(h, 's1', 'two'))
    h.stop('s1')
    expect([h.has('s1'), h.panes()]).toEqual([false, []])
  })

  it('a session does not think it runs in the terminal app Signoff was opened from', async () => {
    const h = newHost()
    const before = process.env.TERM_PROGRAM
    process.env.TERM_PROGRAM = 'Apple_Terminal'
    try {
      h.start('s1', sh('echo "PROGRAM=${TERM_PROGRAM:-none}"; exec cat'))
    } finally {
      if (before === undefined) delete process.env.TERM_PROGRAM
      else process.env.TERM_PROGRAM = before
    }
    await until(() => shows(h, 's1', 'PROGRAM='))
    expect(h.screen('s1')[0]).toBe('PROGRAM=none')
  })

  it('pastes many lines as one paste when the program asked for that, and an end mark inside cannot cut it short', async () => {
    const h = newHost()
    h.start('p', sh('stty raw -echo; printf "\\033[?2004hready"; exec cat -v'))
    await until(() => shows(h, 'p', 'ready'))
    h.type('p', 'a\nb\x1b[201~c')
    await until(() => shows(h, 'p', '201~'))
    expect(h.screen('p').join('')).toContain('ready^[[200~a^Mbc^[[201~')
  })

  it('leaves dimmed text out, and says when the screen is being drawn', async () => {
    const h = newHost()
    h.start('d', sh('printf "> \\033[2mtry this\\033[0m typed"; read x; printf "\\033[?2026h half"; read x; printf "\\033[?2026l done"; read x'))
    await until(() => shows(h, 'd', 'typed'))
    expect([h.screen('d')[0], h.screenWithoutDim('d')[0]]).toEqual(['> try this typed', '>  typed'])
    h.key('d', 'Enter')
    await until(() => h.screenNow('d') === null)
    h.key('d', 'Enter')
    await until(() => shows(h, 'd', ' done'))
  })

  it('keeps running when the app goes, and shows its screen, scrollback and modes again', async () => {
    const dir = hostFolder()
    const before = newHost(dir)
    before.start('k', sh('printf "\\033[?2004h"; seq 1 60; exec cat'))
    await until(() => shows(before, 'k', '60'))
    before.view('k').kill() // what quitting does
    const after = newHost(dir)
    expect(after.panes()).toEqual(before.panes())
    expect(() => after.screen('k')).toThrow('not connected')
    const terms = new TerminalManager()
    const { id } = terms.spawn({ process: after.view('k'), command: 'claude' })
    expect(() => after.screen('k')).toThrow('not loaded yet') // never an empty screen instead
    await until(() => shows(after, 'k', '60'))
    const drawn = terms.show(id)
    expect(drawn).toContain('\r\n1\r\n2\r\n'.slice(2))
    expect(drawn).toContain('\x1b[?2004h')
    after.type('k', 'still here')
    await until(() => shows(after, 'k', 'still here'))
    terms.close(id)
    expect(after.has('k')).toBe(true) // closing the tab is not ending the session
  })

  it('keeps the newest output and the modes when a session wrote more than is kept', async () => {
    const dir = hostFolder()
    const h = newHost(dir)
    h.start('big', sh('printf "\\033[?2004h"; seq 1 300000; echo end; exec cat'))
    await until(() => shows(h, 'big', 'end'), 15_000)
    h.view('big').kill()
    const again = newHost(dir)
    const link = again.view('big') as unknown as { snapshot(): string }
    await until(() => shows(again, 'big', 'end'), 15_000)
    expect(again.screen('big').filter(Boolean).slice(-3)).toEqual(['299999', '300000', 'end'])
    expect(link.snapshot()).toContain('\x1b[?2004h')
  })

  it('answers what a program asks its terminal once, however many windows show it', async () => {
    const dir = hostFolder()
    const h = newHost(dir)
    h.start('q', sh('stty raw -echo; printf "\\033[c"; exec cat -v'))
    await until(() => shows(h, 'q', '^[[?'))
    const second = newHost(dir)
    second.view('q')
    await until(() => shows(second, 'q', '^[[?'))
    h.view('q').write('\x1b[?1;2c') // the window's own answer, on top of ours
    h.type('q', 'x')
    await until(() => shows(h, 'q', 'x'))
    expect(h.screen('q').join('').match(/\^\[\[\?/g)).toHaveLength(1)
  })

  it('takes the size of the window typed in last, and tells the others', async () => {
    const dir = hostFolder()
    const a = newHost(dir)
    a.start('z', sh('trap "stty size" WINCH; echo up; while :; do sleep 0.02; done'))
    await until(() => shows(a, 'z', 'up'))
    const va = a.view('z')
    const sizes: unknown[] = []
    va.onSize!((s) => sizes.push(s))
    va.resize(90, 25)
    await until(() => shows(a, 'z', '25 90'))
    const b = newHost(dir)
    const vb = b.view('z')
    vb.resize(120, 40)
    await until(() => sizes.length === 1 && shows(a, 'z', '40 120'))
    expect(sizes).toEqual([{ cols: 120, rows: 40 }])
    va.write('x')
    await until(() => sizes.length === 2)
    expect(sizes[1]).toEqual({ cols: 90, rows: 25 })
  })

  it('says why a session could not start, and leaves nothing behind', () => {
    const h = newHost()
    expect(() => h.start('x', { ...sh('true'), cwd: '/no/such/folder' })).toThrow('/no/such/folder: No such file or directory')
    expect(() => h.start('x', { ...sh('true'), command: ['no-such-program'] })).toThrow('could not start this session: could not start x: no-such-program: No such file')
    expect(() => new OwnHost('/no/host', h.dir).start('x', sh('true'))).toThrow('It was not started in tmux instead')
    expect([h.has('x'), readdirSync(h.dir)]).toEqual([false, []])
    h.start('x', sh('exec cat'))
    expect(() => h.start('x', sh('exec cat'))).toThrow('already running')
  })

  it('tells its exit code and the last words of a program that ended at once', async () => {
    const h = newHost()
    h.start('e', sh('echo goodbye; exit 7'))
    const terms = new TerminalManager()
    let said = ''
    terms.onData((e) => { said += e.data })
    const ended: number[] = []
    terms.onExit((e) => ended.push(e.exitCode))
    terms.spawn({ process: h.view('e'), command: 'claude' })
    await until(() => ended.length === 1)
    expect([said.trim(), ended, h.has('e')]).toEqual(['goodbye', [7], false])
  })

  it('ends with its program, though something it started keeps printing', async () => {
    const h = newHost()
    h.start('g', sh('(trap "" HUP; for i in $(seq 1 300); do echo noise; sleep 0.02; done) & echo up; sleep 0.2; exit 0'))
    await until(() => shows(h, 'g', 'up'))
    await until(() => !h.has('g'), 2500)
  })

  it('a window that stops reading never holds the session up, and is let go', async () => {
    const h = newHost()
    h.start('f', sh('read x; head -c 30000000 /dev/zero | tr "\\0" "a"; echo; echo done; exec cat'))
    const stuck = connect(join(h.dir, 'f.sock'))
    await new Promise((r) => stuck.once('data', r))
    stuck.pause()
    h.key('f', 'Enter')
    // On a slow machine our own view falls behind too and is let go; asking for the view connects it again, as the chat does.
    await until(() => { h.view('f'); return shows(h, 'f', 'done') }, 20_000)
    let left = false
    stuck.on('close', () => { left = true })
    stuck.on('error', () => { left = true })
    stuck.resume()
    await until(() => left)
    expect(h.has('f')).toBe(true)
  }, 30_000)

  it('stops a session at once for its name, waits for a program that is still saving, and starts it again', async () => {
    const h = newHost()
    const out = join(h.dir, 'saved')
    h.start('r', sh(`trap 'sleep 0.3; echo saved > ${out}; exit 0' HUP; echo up; while :; do sleep 0.05; done`))
    await until(() => shows(h, 'r', 'up'))
    const [{ pid }] = h.panes()
    h.stop('r')
    h.start('r', sh('echo second; exec cat'))
    await until(() => shows(h, 'r', 'second'))
    await until(() => !alive(pid))
    expect(readFileSync(out, 'utf8')).toBe('saved\n')
    expect(h.has('r')).toBe(true) // the first one's end did not take the second one's files
  })

  it('a host that was killed counts as ended, and its files are cleared', async () => {
    const h = newHost()
    h.start('c', sh('exec cat'))
    const terms = new TerminalManager()
    const ended: number[] = []
    terms.onExit((e) => ended.push(e.exitCode))
    terms.spawn({ process: h.view('c'), command: 'claude' })
    const [{ host }] = h.panes()
    process.kill(host!, 'SIGKILL')
    await until(() => ended.length === 1)
    expect([ended, h.has('c')]).toEqual([[-1], false])
    // From before the Mac restarted: the number may be another program's now.
    writeFileSync(join(h.dir, 'old.json'), JSON.stringify({ host: process.pid, child: process.pid, startedAt: 1 }))
    expect([h.has('old'), h.panes()]).toEqual([false, []])
  })

  it('a Terminal window attaches to the same session; closing it leaves the session', async () => {
    const h = newHost()
    h.start('t', sh('echo from the start; exec cat'))
    await until(() => shows(h, 't', 'from the start'))
    const { command, args } = h.attach('t')
    const window = pty.spawn(command, args, { cols: 80, rows: 20, name: 'xterm-256color' })
    let seen = ''
    window.onData((d) => { seen += d })
    await until(() => seen.includes('from the start'))
    window.write('from the window')
    await until(() => shows(h, 't', 'from the window'))
    h.type('t', ' and the app')
    await until(() => seen.includes('and the app'))
    window.kill() // the window closed
    await new Promise((r) => setTimeout(r, 100))
    expect(h.has('t')).toBe(true)
    h.type('t', ' again')
    await until(() => shows(h, 't', 'again'))
  })

  it('only this macOS user can reach a session', () => {
    const h = newHost(join(hostFolder(), 'hosts'))
    h.start('m', sh('exec cat'))
    const mode = (p: string): string => execFileSync('sh', ['-c', 'ls -ld "$0" | cut -c1-10', p], { encoding: 'utf8' }).trim()
    expect([mode(h.dir), mode(join(h.dir, 'm.sock')), mode(join(h.dir, 'm.json'))]).toEqual(['drwx------', 'srwx------', '-rw-------'])
    expect(existsSync(join(h.dir, 'm.json.tmp'))).toBe(false)
  })
})
