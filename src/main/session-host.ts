// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2

import type { TerminalProcess } from './terminals'

// Where a Claude session's terminal lives: tmux (tmux.ts), or Signoff's own host (own-host.ts); session-hosts.ts joins them.
// - chat.ts drives sessions only through this, so the host can change without touching the chat logic.
// - Names are the host's own session names (claude-<id>).

// Keys a session is sent, by tmux key name: Enter, Escape, BTab (Shift+Tab), Down, Up.
export type SessionKey = 'Enter' | 'Escape' | 'BTab' | 'Down' | 'Up'
// What a terminal runs to show a session: the app's Terminals tab, or a Terminal window (Open in Terminal).
export type AttachCommand = { command: string; args: string[] }
export type SessionStart = { cwd: string; command: string[]; env: Record<string, string>; unset: string[]; cols: number; rows: number }

// A running session, the pid of the program in it, and the pid of its own host process when it has one.
export type HostedPane = { name: string; pid: number; host?: number }

export interface SessionHost {
  start(name: string, o: SessionStart): void
  has(name: string): boolean
  // Text as typed; multi-line text must not submit early.
  type(name: string, text: string): void
  key(name: string, key: SessionKey): void
  // The visible screen, one string per line.
  screen(name: string): string[]
  // The screen without dimmed text (Claude Code's suggestions in its input box).
  screenWithoutDim(name: string): string[]
  // The visible screen when reading it costs nothing and it is not half drawn; null otherwise. A host without this
  // one is read only once its screen has settled.
  screenNow?(name: string): string[] | null
  panes(): HostedPane[]
  stop(name: string): void
  attach(name: string): AttachCommand
  // The app's own view of the session without starting a program for it; null: run attach in a terminal instead.
  view?(name: string): TerminalProcess | null
  // Redraws the whole screen of one attached view, named by the pid of its attach process.
  repaint(clientPid: number): void
  // When the host's server started (ms since 1970); null when none runs. Sessions outlive the app that started
  // them, so after an update they still run under the old app (stale-sessions.ts).
  serverStartedAt(): number | null
  // Ends the server and every session on it. Nothing runs: nothing to do.
  stopServer(): void
}
