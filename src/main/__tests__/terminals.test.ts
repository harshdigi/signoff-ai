// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { afterEach, describe, expect, it, vi } from 'vitest'
import { FINISHED_TERMINAL_GRACE_MS, OutputRing, PrivateModes, REPLAY_LIMIT, TerminalManager, terminalEnv } from '../terminals'
import { sh, WINDOWS } from './any-system'

const collect = (t: TerminalManager, id: string): Promise<{ out: string; code: number }> =>
  new Promise((resolve) => {
    let out = ''
    t.onData((e) => { if (e.id === id) out += e.data })
    t.onExit((e) => { if (e.id === id) resolve({ out, code: e.exitCode }) })
  })

// What a program printed. Windows' console sends its own modes and title around it.
const words = (out: string): string => (WINDOWS ? out.replace(/\x1b\][^\x07]*\x07|\x1b\[[0-9;?]*[A-Za-z]/g, '') : out).trim()
describe('TerminalManager', () => {
  it('runs a command in a pty and reports its output and exit', async () => {
    const t = new TerminalManager()
    const info = t.spawn({ command: sh(), args: ['-c', 'echo hello; exit 3'] })
    const r = await collect(t, info.id)
    expect(words(r.out)).toBe('hello')
    expect(r.code).toBe(3)
    expect(words(t.replay(info.id))).toBe('hello')
    expect(t.list()[0]).toMatchObject({ id: info.id, exited: true, exitCode: 3 })
  })

  it('takes input and resizes', async () => {
    const t = new TerminalManager()
    const info = t.spawn({ command: sh(), args: ['-c', 'read x; stty size; echo got $x'], cols: 80, rows: 24 })
    const done = collect(t, info.id)
    t.resize(info.id, 120, 40)
    t.write(info.id, 'abc\r')
    const r = await done
    expect(r.out).toContain('40 120')
    expect(r.out).toContain('got abc')
  })

  it('closing a tab ends its process and forgets it', async () => {
    const t = new TerminalManager()
    const info = t.spawn({ command: sh(), args: ['-c', 'sleep 30'] })
    const done = collect(t, info.id)
    t.close(info.id)
    await done
    expect(t.list()).toEqual([])
    expect(() => t.write(info.id, 'x')).toThrow(`no terminal ${info.id}`)
  })

  it("drops a parent Claude Code session's variables so a claude started here saves its conversation", () => {
    const base = { PATH: '/bin', HOME: '/h', CLAUDECODE: '1', CLAUDE_CODE_SESSION_ID: 'x', CLAUDE_CODE_CHILD_SESSION: '1', CLAUDE_PID: '9', CLAUDE_EFFORT: 'high', AI_AGENT: 'claude', CLAUDE_CONFIG_DIR: '/c', CLAUDE_CODE_USE_BEDROCK: '1' }
    expect(terminalEnv(base, { DECISION_IDE_DB: '/d' })).toEqual({ PATH: '/bin', HOME: '/h', CLAUDE_CONFIG_DIR: '/c', CLAUDE_CODE_USE_BEDROCK: '1', TERM: 'xterm-256color', DECISION_IDE_DB: '/d' })
  })

  it('does not pass on what the terminal app it was opened from says about itself', () => {
    const base = { PATH: '/bin', TERM: 'screen', TERM_PROGRAM: 'Apple_Terminal', TERM_PROGRAM_VERSION: '470.2', TERM_SESSION_ID: 'x', ITERM_SESSION_ID: 'y', TMUX: '/tmp/t,1,0', LANG: 'en_IN.UTF-8' }
    expect(terminalEnv(base)).toEqual({ PATH: '/bin', LANG: 'en_IN.UTF-8', TERM: 'xterm-256color' })
  })

  it('keeps the session a terminal belongs to, so the window can group it after a reload', () => {
    const t = new TerminalManager()
    const a = t.spawn({ command: sh(), args: ['-c', 'sleep 5'], session: 's1' })
    const b = t.spawn({ command: sh(), args: ['-c', 'sleep 5'] })
    expect(t.list().map((x) => [x.id, x.session])).toEqual([[a.id, 's1'], [b.id, null]])
    t.closeAll()
  })

  it('closing a terminal twice, or one it never had, does nothing (quitting must not fail on it)', () => {
    const t = new TerminalManager()
    const a = t.spawn({ command: sh(), args: ['-c', 'sleep 5'] })
    t.close(a.id)
    expect(() => t.close(a.id)).not.toThrow()
    expect(() => t.close('no-such-terminal')).not.toThrow()
  })

  it('sends output to the window only while a view shows the terminal; main listeners get all of it', async () => {
    const t = new TerminalManager()
    const info = t.spawn({ command: sh(), args: ['-c', 'read a; echo one; read b; echo two; read c; echo three'] })
    const all: string[] = []
    const shown: string[] = []
    t.onData((e) => all.push(e.data))
    t.onShownData((e) => shown.push(e.data))
    const until = async (text: string): Promise<void> => {
      for (let i = 0; i < 100 && !all.join('').includes(text); i++) await new Promise((r) => setTimeout(r, 20))
    }
    t.write(info.id, '\r')
    await until('one')
    expect(shown).toEqual([]) // hidden: nothing for the window, yet main saw it (chat's lastOutput)
    expect(t.show(info.id)).toContain('one') // a plain shell shown: its kept output replays
    t.write(info.id, '\r')
    await until('two')
    expect(shown.join('')).toContain('two')
    t.hide(info.id)
    expect(t.isShown(info.id)).toBe(false)
    const before = shown.length
    t.write(info.id, '\r')
    await until('three')
    expect(shown.length).toBe(before)
    t.closeAll()
  })

  it('counts views: hidden only when the last one hides; hideAll forgets a reloaded page', () => {
    const t = new TerminalManager()
    const a = t.spawn({ command: sh(), args: ['-c', 'sleep 5'] })
    t.show(a.id)
    t.show(a.id)
    t.hide(a.id)
    expect(t.isShown(a.id)).toBe(true)
    t.hide(a.id)
    expect(t.isShown(a.id)).toBe(false)
    t.show(a.id)
    t.hideAll()
    expect(t.isShown(a.id)).toBe(false)
    t.closeAll()
  })

  it('a repaintable terminal shown again: the program repaints (given the pid) and the view gets its modes first', async () => {
    const t = new TerminalManager()
    const pids: number[] = []
    const info = t.spawn({ command: sh(), args: ['-c', "printf '\\033[?1049h\\033[?1000;1006h\\033[?25lscreen'; sleep 5"], repaint: (pid) => pids.push(pid) })
    for (let i = 0; i < 100 && !t.replay(info.id).includes('screen'); i++) await new Promise((r) => setTimeout(r, 20))
    const modes = ['\x1b[?1049h', '\x1b[?1000h', '\x1b[?1006h', '\x1b[?25l']
    const shown = t.show(info.id)
    if (WINDOWS) expect(modes.filter((m) => !shown.includes(m))).toEqual([]) // the console adds modes of its own
    else expect(shown).toBe(modes.join(''))
    expect(pids).toEqual([info.pid])
    t.closeAll()
  })

  it('a repaint that fails falls back to the kept output', async () => {
    const t = new TerminalManager()
    const info = t.spawn({ command: sh(), args: ['-c', 'echo kept; sleep 5'], repaint: () => { throw new Error('client gone') } })
    for (let i = 0; i < 100 && !t.replay(info.id).includes('kept'); i++) await new Promise((r) => setTimeout(r, 20))
    const err = console.error
    console.error = () => {}
    try {
      expect(t.show(info.id)).toContain('kept')
    } finally {
      console.error = err
    }
    t.closeAll()
  })
})

describe('finished jobs are let go after a grace period', () => {
  afterEach(() => vi.useRealTimers())
  // Only timers are faked: the pty's exit still arrives for real.
  const finished = async (closeAfterExit: boolean): Promise<{ t: TerminalManager; id: string; closed: string[] }> => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const t = new TerminalManager()
    const closed: string[] = []
    t.onClose((e) => closed.push(e.id))
    const info = t.spawn({ command: sh(), args: ['-c', 'echo done'], closeAfterExit })
    // Windows: node-pty itself waits on a timer before it says a program ended, so the faked clock has to move until then.
    const clock = WINDOWS ? setInterval(() => vi.advanceTimersByTime(50), 5) : undefined
    t.onExit(() => clearInterval(clock))
    await collect(t, info.id)
    return { t, id: info.id, closed }
  }
  const ids = (t: TerminalManager): string[] => t.list().map((x) => x.id)

  it('closes a finished job once the grace period has passed, and says so', async () => {
    const { t, id, closed } = await finished(true)
    vi.advanceTimersByTime(FINISHED_TERMINAL_GRACE_MS - 1)
    expect(ids(t)).toEqual([id])
    vi.advanceTimersByTime(1)
    expect(ids(t)).toEqual([])
    expect(closed).toEqual([id])
  })

  it('keeps one a view shows; closes it a grace period after it is hidden', async () => {
    const { t, id } = await finished(true)
    t.show(id)
    vi.advanceTimersByTime(FINISHED_TERMINAL_GRACE_MS)
    expect(ids(t)).toEqual([id])
    t.hide(id)
    vi.advanceTimersByTime(FINISHED_TERMINAL_GRACE_MS)
    expect(ids(t)).toEqual([])
  })

  it('a reloaded window (hideAll) counts as hidden', async () => {
    const { t, id } = await finished(true)
    t.show(id)
    vi.advanceTimersByTime(FINISHED_TERMINAL_GRACE_MS)
    t.hideAll()
    vi.advanceTimersByTime(FINISHED_TERMINAL_GRACE_MS)
    expect(ids(t)).toEqual([])
  })

  it('leaves other terminals to their tab', async () => {
    const { t, id } = await finished(false)
    vi.advanceTimersByTime(FINISHED_TERMINAL_GRACE_MS * 2)
    expect(ids(t)).toEqual([id])
    t.close(id)
  })
})

describe('OutputRing', () => {
  it('keeps only the last `limit` characters, across and within chunks', () => {
    const r = new OutputRing(5)
    r.push('ab')
    r.push('cd')
    expect(r.text()).toBe('abcd')
    r.push('efg')
    expect(r.text()).toBe('cdefg')
    r.push('0123456789')
    expect(r.text()).toBe('56789')
  })

  it('defaults to 256 KB per terminal', () => {
    const r = new OutputRing()
    for (let i = 0; i < 100; i++) r.push('x'.repeat(10_000))
    r.push('end')
    expect(REPLAY_LIMIT).toBe(256 * 1024)
    expect(r.text()).toHaveLength(REPLAY_LIMIT)
    expect(r.text().endsWith('xend')).toBe(true)
  })
})

describe('PrivateModes', () => {
  it('keeps the last setting of each mode, in first-seen order', () => {
    const m = new PrivateModes()
    m.read('\x1b[?1049h\x1b[?25l')
    m.read('x\x1b[?2004h\x1b[?25h\x1b[?1049l')
    expect(m.preamble()).toBe('\x1b[?1049l\x1b[?25h\x1b[?2004h')
  })
})
