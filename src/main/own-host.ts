// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { join, normalize } from '../shared/path'
import { execFileSync } from 'child_process'
import { mkdirSync, readdirSync, readFileSync, unlinkSync } from 'fs'
import { connect, type Socket } from 'net'
import { uptime } from 'os'
import { StringDecoder } from 'string_decoder'
import { SerializeAddon } from '@xterm/addon-serialize'
import { Terminal } from '@xterm/headless'
import type { AttachCommand, HostedPane, SessionHost, SessionKey, SessionStart } from './session-host'
import { terminalEnv, type TerminalProcess } from './terminals'

// Signoff's own session host (SIGNOFF-70), used instead of tmux when Settings says so.
// - Each session is one small program (native/host/signoff-host.c, on Windows signoff-host-win.c) that holds the terminal and outlives the app.
// - The app is connected to it by a socket and keeps the session's screen in memory, so reading the screen or typing
//   starts no program and never waits.

// One per session, written by the host program; gone when the session ends.
// pipe: where it listens on Windows; elsewhere that is the socket beside the file.
type HostFile = { host: number; child: number; startedAt: number; pipe?: string }

const SCROLLBACK = 5000 // lines kept in memory per session, and given to a view that opens (tmux.conf's history-limit)
const REPLAY_PIECE = 64 * 1024 // kept output is read in pieces, so a long one does not hold the app up
// Output the screen has not taken in yet: past the first the host is not read for a while, below the second it is again.
const UNREAD_HIGH = 4 * 1024 * 1024
const UNREAD_LOW = 1024 * 1024
const KEYS: Record<SessionKey, string> = { Enter: '\r', Escape: '\x1b', BTab: '\x1b[Z', Down: 'B', Up: 'A' }

// What the window's terminal answers by itself when a program asks for its kind, its modes or the cursor's place. The
// screen kept here has already answered, so these are dropped. Colours are not: only the window knows them.
// - Known limit: F3 with a modifier looks like a cursor answer and is dropped too.
// eslint-disable-next-line no-control-regex -- ESC is what an answer starts with
const ANSWERED_HERE = /^\x1b(?:\[\?[\d;]*(?:\$y|[cnRu])|\[>[\d;]*c|\[0n|\[\d+;\d+R|P[\s\S]*)$/

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM'
  }
}

const frame = (kind: string, payload: Buffer | string = ''): Buffer => {
  const body = Buffer.from(payload)
  const head = Buffer.alloc(5)
  head.write(kind, 0, 'latin1')
  head.writeUInt32BE(body.length, 1)
  return Buffer.concat([head, body])
}

// The app's connection to one session, and its screen.
class SessionLink implements TerminalProcess {
  private socket: Socket
  private rest: Buffer = Buffer.alloc(0)
  private readonly text = new StringDecoder('utf8')
  private readonly term: Terminal
  private readonly saved = new SerializeAddon()
  private unread: string[] = [] // sent to the screen, not taken in yet
  private unreadSize = 0
  private replayed = false
  private sizesAsked = 0
  private exitCode: number | null = null
  private closed = false
  private dataListeners: ((data: string) => void)[] = []
  private exitListeners: ((e: { exitCode: number }) => void)[] = []
  private sizeListeners: ((size: { cols: number; rows: number }) => void)[] = []

  // justStarted: nobody has seen this session yet, so what its program asked while starting still wants an answer.
  constructor(path: string, readonly pid: number, justStarted: boolean, private onClosed: (refused: boolean) => void) {
    this.term = new Terminal({ cols: 100, rows: 30, scrollback: SCROLLBACK, allowProposedApi: true })
    this.term.loadAddon(this.saved as never) // typed for the window's terminal; it works with this one too
    this.term.onData((answer) => { if (justStarted || this.replayed) this.send('I', answer) })
    this.socket = connect(path)
    let refused = false
    this.socket.on('data', (d) => this.read(d))
    this.socket.on('error', (e: NodeJS.ErrnoException) => {
      // Windows says a pipe is not there where others refuse: its host is gone.
      refused = e.code === 'ECONNREFUSED' || (process.platform === 'win32' && e.code === 'ENOENT')
      // The other two: it ended while we were connecting or writing. Every one is followed by 'close', which says so.
      if (!refused && !['ENOENT', 'EPIPE', 'ECONNRESET'].includes(e.code ?? '')) console.error(`session host connection ${path}:`, e)
    })
    this.socket.on('close', () => {
      if (this.closed) return
      this.closed = true
      this.onClosed(refused)
      // No exit code: the host was killed, or it dropped a connection that read too slowly (the chat connects again).
      this.exitListeners.forEach((l) => l({ exitCode: this.exitCode ?? -1 }))
      this.term.dispose()
    })
  }

  private read(d: Buffer): void {
    this.rest = this.rest.length ? Buffer.concat([this.rest, d]) : d
    let at = 0
    while (this.rest.length - at >= 5) {
      const end = at + 5 + this.rest.readUInt32BE(at + 1)
      if (this.rest.length < end) break
      this.take(String.fromCharCode(this.rest[at]), this.rest.subarray(at + 5, end))
      at = end
    }
    this.rest = this.rest.subarray(at)
  }

  private take(kind: string, body: Buffer): void {
    if (kind === 'O') {
      for (let i = 0; i < body.length; i += REPLAY_PIECE) this.show(this.text.write(body.subarray(i, i + REPLAY_PIECE)))
    } else if (kind === 'L') this.term.write('', () => { this.replayed = true })
    else if (kind === 'X') this.exitCode = body[0]
    else if (kind === 'S' || kind === 'R') {
      if (kind === 'R') this.sizesAsked--
      if (this.sizesAsked > 0) return // a newer size is on its way
      const size = { cols: body.readUInt16BE(0), rows: body.readUInt16BE(2) }
      if (size.cols === this.term.cols && size.rows === this.term.rows) return
      this.term.resize(size.cols, size.rows)
      this.sizeListeners.forEach((l) => l(size))
    }
  }

  private show(data: string): void {
    if (!data) return
    this.unread.push(data)
    this.unreadSize += data.length
    if (this.unreadSize > UNREAD_HIGH) this.socket.pause()
    this.term.write(data, () => {
      this.unread.shift()
      this.unreadSize -= data.length
      if (this.unreadSize < UNREAD_LOW && this.socket.isPaused()) this.socket.resume()
    })
    this.dataListeners.forEach((l) => l(data))
  }

  private send(kind: string, payload?: Buffer | string): void {
    if (!this.closed) this.socket.write(frame(kind, payload))
  }

  // ---- what the chat uses

  type(text: string): void {
    if (!text.includes('\n')) return this.send('I', text)
    // Pasted. The paste's own end mark inside the text would end it early, and the rest would be typed as keys.
    const pasted = text.replace(/\r?\n/g, '\r').replaceAll('\x1b[201~', '')
    this.send('I', this.term.modes.bracketedPasteMode ? `\x1b[200~${pasted}\x1b[201~` : pasted)
  }

  key(key: SessionKey): void {
    const arrow = key === 'Down' || key === 'Up'
    this.send('I', arrow ? `\x1b${this.term.modes.applicationCursorKeysMode ? 'O' : '['}${KEYS[key]}` : KEYS[key])
  }

  // Being drawn right now: the program said "hold the screen until I am done".
  get midRedraw(): boolean {
    return !this.replayed || this.term.modes.synchronizedOutputMode
  }

  // Not known yet: just connected to a session that was already running. Said, not answered with an empty screen: an
  // empty input box would let the session be suspended with text in it.
  lines(withoutDim: boolean): string[] {
    if (!this.replayed) throw new Error('the session\'s screen is not loaded yet; try again in a moment')
    const buffer = this.term.buffer.active
    return Array.from({ length: this.term.rows }, (_, y) => {
      const line = buffer.getLine(buffer.baseY + y)
      if (!line) return ''
      if (!withoutDim) return line.translateToString(true)
      let text = ''
      for (let x = 0; x < line.length; x++) {
        const cell = line.getCell(x)!
        if (cell.getWidth()) text += cell.isDim() ? '' : cell.getChars() || ' '
      }
      return text.trimEnd()
    })
  }

  // ---- what the terminal tab uses (terminals.ts)

  write(data: string): void {
    if (!ANSWERED_HERE.test(data)) this.send('I', data)
  }

  resize(cols: number, rows: number): void {
    if (this.closed) return
    this.sizesAsked++
    this.term.resize(cols, rows)
    const size = Buffer.alloc(4)
    size.writeUInt16BE(cols, 0)
    size.writeUInt16BE(rows, 2)
    this.send('R', size)
  }

  // The screen and its scrollback now, as output that draws it; then what arrived but is not on it yet.
  snapshot(): string {
    return this.saved.serialize({ scrollback: SCROLLBACK }) + this.unread.join('')
  }

  onData(l: (data: string) => void): void { this.dataListeners.push(l) }
  onExit(l: (e: { exitCode: number }) => void): void { this.exitListeners.push(l) }
  onSize(l: (size: { cols: number; rows: number }) => void): void { this.sizeListeners.push(l) }

  // Lets go of the session; it keeps running.
  kill(): void {
    if (this.closed) return
    this.closed = true
    this.onClosed(false)
    this.socket.end()
    this.socket.destroySoon()
    this.term.dispose()
  }
}

export class OwnHost implements SessionHost {
  private links = new Map<string, SessionLink>()

  // program: signoff-host. dir: where the sessions' sockets are, private to this macOS user (paths.ts hostFolder).
  constructor(readonly program: string, readonly dir: string) {}

  private run(args: string[], o: { env?: Record<string, string> } = {}): void {
    try {
      execFileSync(this.program, args, { env: o.env, stdio: ['ignore', 'ignore', 'pipe'], encoding: 'utf8', windowsHide: true })
    } catch (e) {
      const said = (e as { stderr?: string }).stderr?.trim().replace(/^signoff-host: /, '')
      const why = said || (e as Error).message
      throw new Error(args[0] === 'start' ? `Signoff's own session host could not start this session: ${why}.${process.platform === 'win32' ? '' : ' It was not started in tmux instead; Settings → Where sessions run lets you pick tmux.'}` : `Signoff's session host: ${why}`)
    }
  }

  private read(name: string): HostFile | null {
    let text: string
    try {
      text = readFileSync(join(this.dir, `${name}.json`), 'utf8')
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null
      throw e
    }
    const f = JSON.parse(text) as HostFile
    // Left by a host that was killed, or from before the Mac restarted (its number may belong to another program now).
    return f.startedAt > Date.now() - uptime() * 1000 && alive(f.host) ? f : null
  }

  private link(name: string): SessionLink {
    const l = this.links.get(name)
    if (!l) throw new Error(`not connected to the session ${name}`)
    return l
  }

  private connect(name: string, justStarted: boolean): SessionLink {
    const f = this.read(name)
    if (!f) throw new Error(`the session ${name} is not running`)
    const l: SessionLink = new SessionLink(f.pipe ?? join(this.dir, `${name}.sock`), f.child, justStarted, (refused) => {
      if (this.links.get(name) === l) this.links.delete(name)
      // Nobody listens there: the host was killed and left its files.
      if (refused) for (const end of ['sock', 'json']) try { unlinkSync(join(this.dir, `${name}.${end}`)) } catch { /* already gone */ }
    })
    this.links.set(name, l)
    return l
  }

  start(name: string, o: SessionStart): void {
    mkdirSync(this.dir, { recursive: true, mode: 0o700 })
    const env = terminalEnv(process.env, { COLORTERM: 'truecolor', ...o.env })
    for (const k of o.unset) if (!(k in o.env)) delete env[k]
    this.run(['start', this.dir, name, String(o.cols), String(o.rows), process.platform === 'win32' ? normalize(o.cwd) : o.cwd, '--', ...o.command], { env })
    this.connect(name, true)
  }

  has(name: string): boolean {
    return this.read(name) !== null
  }

  type(name: string, text: string): void { this.link(name).type(text) }
  key(name: string, key: SessionKey): void { this.link(name).key(key) }
  screen(name: string): string[] { return this.link(name).lines(false) }
  screenWithoutDim(name: string): string[] { return this.link(name).lines(true) }

  screenNow(name: string): string[] | null {
    const l = this.links.get(name)
    return !l || l.midRedraw ? null : l.lines(false)
  }

  panes(): HostedPane[] {
    let files: string[]
    try {
      files = readdirSync(this.dir)
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return [] // no session was ever started
      throw e
    }
    return files.filter((f) => f.endsWith('.json')).flatMap((f) => {
      const name = f.slice(0, -5)
      const s = this.read(name)
      return s ? [{ name, pid: s.child, host: s.host }] : []
    })
  }

  stop(name: string): void {
    if (this.has(name)) this.run(['stop', this.dir, name])
    this.links.delete(name) // the link closes by itself when the program is gone
  }

  attach(name: string): AttachCommand {
    return { command: this.program, args: ['attach', this.dir, name] }
  }

  view(name: string): TerminalProcess {
    return this.links.get(name) ?? this.connect(name, false)
  }

  repaint(): void {
    throw new Error('a session on Signoff\'s own host is drawn from memory, not repainted') // terminals.ts uses snapshot
  }

  // The oldest session's start: each has a host of its own.
  serverStartedAt(): number | null {
    const starts = this.panes().flatMap((p) => this.read(p.name)?.startedAt ?? [])
    return starts.length ? Math.min(...starts) : null
  }

  stopServer(): void {
    for (const p of this.panes()) this.stop(p.name)
  }
}
