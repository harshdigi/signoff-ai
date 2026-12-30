// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { execFileSync } from 'child_process'
import type { AttachCommand, SessionHost, SessionKey, SessionStart } from './session-host'

// Every Claude session runs in tmux, so the app and any Terminal window can show and type into the same session.
// - The app's own socket and config: your own tmux sessions and ~/.tmux.conf are separate.
// - The socket folder is private to your macOS user (/tmp/tmux-<uid>, mode 700).
export const SOCKET = 'decision-ide'

// Said plainly instead of "spawnSync tmux ENOENT".
export class TmuxMissing extends Error {
  constructor() { super('tmux is not installed. Chats run in tmux: open Setup (⇧⌘P → Setup) and install it.') }
}

export class Tmux implements SessionHost {
  constructor(private conf: string, readonly socket = SOCKET) {}

  private run(args: string[], input?: string): string {
    try {
      return execFileSync('tmux', ['-L', this.socket, '-f', this.conf, ...args], { input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] })
    } catch (e) {
      if ((e as { code?: string }).code === 'ENOENT') throw new TmuxMissing()
      throw e
    }
  }

  // What a terminal runs to show a session (tmux attach), for the app's Terminals tab or a Terminal window.
  attach(name: string): AttachCommand {
    return { command: 'tmux', args: ['-L', this.socket, '-f', this.conf, 'attach', '-t', `=${name}`] }
  }

  // tmux redraws every row, the status line and the cursor of that client.
  repaint(clientPid: number): void {
    const client = this.run(['list-clients', '-F', '#{client_pid} #{client_name}']).split('\n').find((l) => l.startsWith(`${clientPid} `))
    if (!client) throw new Error(`no tmux client with pid ${clientPid}`)
    this.run(['refresh-client', '-t', client.slice(client.indexOf(' ') + 1)])
  }

  // Starts `command` detached. env: set for the session; unset: names cleared first (env -u), since the tmux server
  // passes on the environment of whoever started it.
  start(name: string, o: SessionStart): void {
    this.run([
      'new-session', '-d', '-s', name, '-x', String(o.cols), '-y', String(o.rows), '-c', o.cwd,
      ...Object.entries(o.env).flatMap(([k, v]) => ['-e', `${k}=${v}`]),
      '--', 'env', ...o.unset.flatMap((k) => ['-u', k]), ...o.command
    ])
  }

  has(name: string): boolean {
    try {
      this.run(['has-session', '-t', `=${name}`])
      return true
    } catch (e) {
      // tmux exits 1 when there is no such session (or no server yet); anything else, e.g. tmux missing, is an error.
      if ((e as { status?: number }).status === 1) return false
      throw e
    }
  }

  // Text as typed. Multi-line text is pasted (bracketed, when the program asks for it) so line breaks do not send early.
  type(name: string, text: string): void {
    if (!text.includes('\n')) return void this.run(['send-keys', '-t', `=${name}:`, '-l', text])
    this.run(['load-buffer', '-b', `in-${name}`, '-'], text)
    this.run(['paste-buffer', '-p', '-d', '-b', `in-${name}`, '-t', `=${name}:`])
  }

  key(name: string, key: SessionKey): void {
    this.run(['send-keys', '-t', `=${name}:`, key])
  }

  // The visible screen, one string per line.
  screen(name: string): string[] {
    return this.run(['capture-pane', '-p', '-t', `=${name}:`]).split('\n')
  }

  // The screen without dimmed text: Claude Code shows suggestions (e.g. "continue") dimmed in its input box.
  screenWithoutDim(name: string): string[] {
    const raw = this.run(['capture-pane', '-p', '-e', '-t', `=${name}:`])
    return raw.replace(/\x1b\[2m[\s\S]*?(?=\x1b\[(?:0|22)?m)/g, '').replace(/\x1b\[[0-9;:?]*[A-Za-z]/g, '').split('\n')
  }

  // Each session's pane: the session name and the pid of the program in it (its claude). None when no server runs.
  panes(): { name: string; pid: number }[] {
    try {
      return this.run(['list-panes', '-a', '-F', '#{session_name} #{pane_pid}']).split('\n').filter(Boolean).map((l) => {
        const [name, pid] = l.split(' ')
        return { name, pid: Number(pid) }
      })
    } catch (e) {
      if ((e as { status?: number }).status === 1) return [] // no server yet
      throw e
    }
  }

  stop(name: string): void {
    if (this.has(name)) this.run(['kill-session', '-t', `=${name}`])
  }

  serverStartedAt(): number | null {
    try {
      const seconds = Number(this.run(['display-message', '-p', '#{start_time}']).trim())
      if (!Number.isFinite(seconds) || seconds <= 0) throw new Error('tmux did not say when its server started')
      return seconds * 1000
    } catch (e) {
      if ((e as { status?: number }).status === 1) return null // no server
      throw e
    }
  }

  stopServer(): void {
    try {
      this.run(['kill-server'])
    } catch (e) {
      if ((e as { status?: number }).status !== 1) throw e // 1: no server runs
    }
  }
}
