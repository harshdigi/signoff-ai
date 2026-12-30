// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { homedir } from '../shared/path'
import { openShellArgs, shellCommandArgs, userShell } from './user-shell'
import { randomUUID } from 'crypto'
import * as pty from 'node-pty'

// Pseudo-terminals for the embedded terminal tabs. One per tab; output is kept so a reloaded window can replay it.
// - Output goes to the window only for terminals it shows (show/hide). Main's own listeners (onData) get all of it.

// What a terminal tab shows: a program in a pseudo-terminal (node-pty), or a session on Signoff's own host (own-host.ts).
export interface TerminalProcess {
  readonly pid: number
  write(data: string): void
  resize(cols: number, rows: number): void
  kill(): void
  onData(l: (data: string) => void): unknown
  onExit(l: (e: { exitCode: number }) => void): unknown
  // Another window changed the size.
  onSize?(l: (size: { cols: number; rows: number }) => void): unknown
  // The screen now, as output that draws it: what a view that opens writes first.
  snapshot?(): string
}

export interface SpawnOptions {
  cleanEnv?: NodeJS.ProcessEnv // what the program inherits instead of the app's own environment
 
  process?: TerminalProcess // shown as it is, instead of starting command
  command?: string        // default: the user's login shell
  args?: string[]
  cwd?: string            // default: home
  cols?: number
  rows?: number
  env?: Record<string, string>
  session?: string        // the Claude session this terminal belongs to; the window groups terminals by it
  // Redraws the whole screen through the program itself (tmux attach), given the terminal's process id.
  // - Without it, a terminal shown again gets its kept output replayed.
  repaint?: (pid: number) => void
  // A one-off job (tests, tasks, installs): closed FINISHED_TERMINAL_GRACE_MS after it exits, once no view shows it.
  closeAfterExit?: boolean
}

export interface TerminalInfo { id: string; command: string; args: string[]; cwd: string; pid: number; exited: boolean; exitCode: number | null; session: string | null }

export const REPLAY_LIMIT = 256 * 1024  // keep the last 256 KB of output per terminal
export const FINISHED_TERMINAL_GRACE_MS = 10 * 60_000 // a finished job's output stays readable this long

// The last `limit` characters of a terminal's output, kept as chunks so adding one does not copy the rest.
export class OutputRing {
  private chunks: string[] = []
  private size = 0
  constructor(private limit = REPLAY_LIMIT) {}

  push(data: string): void {
    this.chunks.push(data)
    this.size += data.length
    while (this.size - this.chunks[0].length >= this.limit) this.size -= this.chunks.shift()!.length
    if (this.size > this.limit) {
      this.chunks[0] = this.chunks[0].slice(this.size - this.limit)
      this.size = this.limit
    }
  }

  text(): string {
    if (this.chunks.length > 1) this.chunks = [this.chunks.join('')]
    return this.chunks[0] ?? ''
  }
}

// The terminal modes the program last set (DEC private modes: alternate screen, mouse, bracketed paste…).
// - A terminal repainted instead of replayed gets these first, so a fresh view behaves like the old one.
// - A sequence split across two chunks is missed.
// eslint-disable-next-line no-control-regex -- ESC is what the sequence starts with
const PRIVATE_MODE = /\x1b\[\?([\d;]+)([hl])/g
export class PrivateModes {
  private modes = new Map<string, 'h' | 'l'>()

  read(data: string): void {
    for (const [, nums, set] of data.matchAll(PRIVATE_MODE)) for (const n of nums.split(';')) this.modes.set(n, set as 'h' | 'l')
  }

  // Whether the cursor shows: the one mode a snapshot does not carry.
  cursor(): string {
    return this.modes.get('25') === 'l' ? '\x1b[?25l' : ''
  }

  preamble(): string {
    return [...this.modes].map(([n, set]) => `\x1b[?${n}${set}`).join('')
  }
}

// Variables a running Claude Code session sets for its own children.
// - If the app was started from inside a Claude Code session, a claude in our terminals inherits them,
//   acts as that session's child and saves no conversation file. So they are dropped.
// - Exact names (seen in Claude Code 2.1.291): your own settings such as CLAUDE_CODE_USE_BEDROCK must pass through.
export const SESSION_VARS = [
  'CLAUDECODE', 'CLAUDE_CODE_ENTRYPOINT', 'CLAUDE_CODE_SESSION_ID', 'CLAUDE_CODE_CHILD_SESSION', 'CLAUDE_CODE_SESSION_ATTENDED',
  'CLAUDE_CODE_MESSAGING_SOCKET', 'CLAUDE_CODE_MESSAGING_TOKEN', 'CLAUDE_CODE_EXECPATH', 'CLAUDE_PID', 'CLAUDE_EFFORT', 'AI_AGENT'
]
// What another terminal app says about itself to the programs in it. The app has these when it was opened from there.
// - Our terminals are not that app: a claude told it runs in Apple's Terminal asks macOS for permission to control it.
const OTHER_TERMINAL_VARS = [
  'TERM_PROGRAM', 'TERM_PROGRAM_VERSION', 'TERM_SESSION_ID', 'TERMINAL_EMULATOR', 'LC_TERMINAL', 'LC_TERMINAL_VERSION',
  'ITERM_SESSION_ID', 'ITERM_PROFILE', 'KITTY_WINDOW_ID', 'KITTY_PID', 'WEZTERM_PANE', 'ALACRITTY_LOG', 'ZED_TERM',
  'KONSOLE_VERSION', 'VTE_VERSION', 'GNOME_TERMINAL_SERVICE', 'GNOME_TERMINAL_SCREEN', 'TILIX_ID', 'XTERM_VERSION',
  'TMUX', 'TMUX_PANE', 'STY'
]
const INHERITED = new Set([...SESSION_VARS, ...OTHER_TERMINAL_VARS])

export const terminalEnv = (base: NodeJS.ProcessEnv, extra: Record<string, string> = {}): Record<string, string> => ({
  ...Object.fromEntries(Object.entries(base).filter((e): e is [string, string] => e[1] !== undefined && !INHERITED.has(e[0]))),
  TERM: 'xterm-256color',
  ...extra
})

// A command run the way your Terminal runs it: login + interactive, so ~/.zshrc loads too.
// - rbenv, nvm and the like are often set up only in ~/.zshrc. Without it, `bundle` can pick the wrong Ruby.
export const inUserShell = (cmd: string): { command: string; args: string[] } => ({ command: userShell(), args: shellCommandArgs(cmd) })

type Listener<T> = (event: T) => void
// closeTimer: the grace period after a job exits. closeWhenHidden: it ran out while a view showed the terminal.
type Entry = {
  proc: TerminalProcess; info: TerminalInfo; output: OutputRing; modes: PrivateModes; repaint?: (pid: number) => void
  closeAfterExit: boolean; closeTimer: ReturnType<typeof setTimeout> | null; closeWhenHidden: boolean
}

export class TerminalManager {
  private terms = new Map<string, Entry>()
  private dataListeners = new Set<Listener<{ id: string; data: string }>>()
  private shownDataListeners = new Set<Listener<{ id: string; data: string }>>()
  private shown = new Map<string, number>() // terminal id -> views showing it
  private exitListeners = new Set<Listener<{ id: string; exitCode: number }>>()
  private sizeListeners = new Set<Listener<{ id: string; cols: number; rows: number }>>()
  private closeListeners = new Set<Listener<{ id: string }>>()

  spawn(opts: SpawnOptions = {}): TerminalInfo {
    const command = opts.command || userShell()
    const args = opts.args ?? (opts.command ? [] : openShellArgs())
    const cwd = opts.cwd || homedir()
    const cols = opts.cols || 100
    const rows = opts.rows || 30
    const proc: TerminalProcess = opts.process ?? pty.spawn(command, args, {
      name: 'xterm-256color', cols, rows, cwd,
      env: terminalEnv(opts.cleanEnv ?? process.env, opts.env)
    })
    const id = randomUUID()
    const entry: Entry = {
      proc, output: new OutputRing(), modes: new PrivateModes(), repaint: opts.repaint, info: { id, command, args, cwd, pid: proc.pid, exited: false, exitCode: null, session: opts.session ?? null },
      closeAfterExit: !!opts.closeAfterExit, closeTimer: null, closeWhenHidden: false
    }
    this.terms.set(id, entry)
    proc.onData((data) => {
      entry.output.push(data)
      if (entry.repaint || proc.snapshot) entry.modes.read(data)
      this.dataListeners.forEach((l) => l({ id, data }))
      if (this.shown.has(id)) this.shownDataListeners.forEach((l) => l({ id, data }))
    })
    proc.onSize?.((size) => this.sizeListeners.forEach((l) => l({ id, ...size })))
    proc.onExit(({ exitCode }) => {
      entry.info.exited = true
      entry.info.exitCode = exitCode
      this.exitListeners.forEach((l) => l({ id, exitCode }))
      if (entry.closeAfterExit && this.terms.get(id) === entry) this.closeLater(id, entry)
    })
    return { ...entry.info }
  }

  // One-shot: closed after the grace period, or, if a view shows it then, after another grace period once hidden.
  private closeLater(id: string, entry: Entry): void {
    entry.closeWhenHidden = false
    entry.closeTimer = setTimeout(() => {
      entry.closeTimer = null
      if (this.shown.has(id)) entry.closeWhenHidden = true
      else this.close(id)
    }, FINISHED_TERMINAL_GRACE_MS)
  }

  private get(id: string): Entry {
    const t = this.terms.get(id)
    if (!t) throw new Error(`no terminal ${id}`)
    return t
  }

  write(id: string, data: string): void {
    const t = this.get(id)
    if (!t.info.exited) t.proc.write(data)
  }

  resize(id: string, cols: number, rows: number): void {
    const t = this.get(id)
    if (t.info.exited || cols <= 0 || rows <= 0) return
    t.proc.resize(Math.floor(cols), Math.floor(rows))
  }

  replay(id: string): string {
    return this.get(id).output.text()
  }

  // A view starts showing the terminal: its output goes to onShownData from now on.
  // Returns what the view writes first: the kept output, or for a repaintable terminal its modes, then the
  // program redraws the screen.
  // - Fallback: the repaint fails (e.g. the tmux client is gone): the kept output instead, and the error is logged.
  show(id: string): string {
    const t = this.get(id)
    this.shown.set(id, (this.shown.get(id) ?? 0) + 1)
    if (t.proc.snapshot && !t.info.exited) return t.proc.snapshot() + t.modes.cursor()
    if (!t.repaint || t.info.exited) return t.output.text()
    try {
      t.repaint(t.proc.pid)
      return t.modes.preamble()
    } catch (e) {
      console.error(`terminal ${id}: repaint failed, replaying kept output instead:`, e)
      return t.output.text()
    }
  }

  // A view stops showing it. Output is still kept and still reaches onData.
  hide(id: string): void {
    const n = (this.shown.get(id) ?? 0) - 1
    if (n > 0) return void this.shown.set(id, n)
    this.shown.delete(id)
    this.closeLaterIfDue(id)
  }

  // A new page shows nothing yet (a reloaded window).
  hideAll(): void {
    const ids = [...this.shown.keys()]
    this.shown.clear()
    ids.forEach((id) => this.closeLaterIfDue(id))
  }

  private closeLaterIfDue(id: string): void {
    const t = this.terms.get(id)
    if (t?.closeWhenHidden) this.closeLater(id, t)
  }

  isShown(id: string): boolean {
    return this.shown.has(id)
  }

  list(): TerminalInfo[] {
    return [...this.terms.values()].map((t) => ({ ...t.info }))
  }

  // Closing a tab ends its process (SIGHUP, like closing a terminal window) and forgets it.
  // Closing one that is already closed (its tab was closed first) does nothing: quitting must never fail on it.
  close(id: string): void {
    const t = this.terms.get(id)
    if (!t) return
    if (!t.info.exited) t.proc.kill()
    if (t.closeTimer) clearTimeout(t.closeTimer)
    this.terms.delete(id)
    this.shown.delete(id)
    this.closeListeners.forEach((l) => l({ id }))
  }

  closeAll(): void {
    for (const id of [...this.terms.keys()]) this.close(id)
  }

  onData(l: Listener<{ id: string; data: string }>): () => void {
    this.dataListeners.add(l)
    return () => this.dataListeners.delete(l)
  }

  // Output of terminals a view shows (show/hide): what the window gets.
  onShownData(l: Listener<{ id: string; data: string }>): () => void {
    this.shownDataListeners.add(l)
    return () => this.shownDataListeners.delete(l)
  }

  // The session's size was changed from another window: the view draws at that size until it is typed in again.
  onSize(l: Listener<{ id: string; cols: number; rows: number }>): () => void {
    this.sizeListeners.add(l)
    return () => this.sizeListeners.delete(l)
  }

  onExit(l: Listener<{ id: string; exitCode: number }>): () => void {
    this.exitListeners.add(l)
    return () => this.exitListeners.delete(l)
  }

  // A terminal was closed: its tab, or main letting go of a finished job.
  onClose(l: Listener<{ id: string }>): () => void {
    this.closeListeners.add(l)
    return () => this.closeListeners.delete(l)
  }
}
