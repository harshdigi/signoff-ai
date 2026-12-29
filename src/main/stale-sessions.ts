// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { existsSync, readFileSync, renameSync, statSync, writeFileSync } from 'fs'
import type { Notice } from '../shared/need-notice'

// "Restart background sessions" (SIGNOFF-61). Sessions run in a tmux server that outlives the app. After the app is
// replaced by a new build, that server still belongs to the old app, and macOS asks about file access in its name.
// - Found at start: the server started before this build was first started on this Mac.
// - Told once, as one notice with a Restart button; also a ⌘K command. Never done by the app itself.
// - The restart lists what runs, warns about a turn in progress, and asks before anything stops (a macOS dialog).

// One session on the host (ChatManager.hosted).
export type Hosted = { id: string | null; name: string; title: string; working: boolean; inTerminal: boolean }

export const STALE_NOTICE: Notice = {
  key: 'stale-sessions', line: 'Your sessions still run under the previous version. Restart them', session: 'Signoff AI',
  target: { restartSessions: true }, button: 'Restart', stays: true
}

// What makes this build this build: its version and commit, and the app's own program file (when it was written and
// made). A new build changes at least one.
export function buildId(version: string, commit: string | null, exe: string): string {
  const s = statSync(exe)
  return [version, commit ?? 'no-commit', Math.round(s.mtimeMs), Math.round(s.birthtimeMs)].join('|')
}

// When this build was first started here: read from `file`, or recorded now when the file names another build (or
// does not exist: the first start with this feature).
export function firstSeen(file: string, id: string, now: number): number {
  if (existsSync(file)) {
    const seen = JSON.parse(readFileSync(file, 'utf8')) as { id?: string; firstSeenAt?: number }
    if (seen.id === id && typeof seen.firstSeenAt === 'number') return seen.firstSeenAt
  }
  const tmp = `${file}.${process.pid}.tmp`
  writeFileSync(tmp, JSON.stringify({ id, firstSeenAt: now }), { mode: 0o600 })
  renameSync(tmp, file)
  return now
}

// The server is older than this build's first start: it was started by the app that was here before.
export const serverIsStale = (serverStartedAt: number | null, firstSeenAt: number): boolean => serverStartedAt !== null && serverStartedAt < firstSeenAt

// The question before anything stops; null when nothing runs.
export function restartQuestion(hosted: Hosted[]): { message: string; detail: string } | null {
  if (!hosted.length) return null
  const n = hosted.length
  const line = (h: Hosted): string => `• ${h.title}${h.working ? ' (in the middle of a turn)' : ''}${h.inTerminal ? ' (started in a Terminal window)' : ''}`
  const working = hosted.filter((h) => h.working)
  const unknown = hosted.filter((h) => !h.id)
  return {
    message: `Restart ${n} running session${n === 1 ? '' : 's'}?`,
    detail: [
      'Each one is stopped and started again with its conversation (claude --resume), so it runs under this version of Signoff AI.',
      '',
      ...hosted.map(line),
      ...(working.length ? ['', `${working.length === 1 ? 'One is' : `${working.length} are`} in the middle of a turn: that turn is cut off, and what it was doing is not finished. Wait for it, or restart and send the message again.`] : []),
      ...(hosted.some((h) => h.inTerminal) ? ['', 'A session started in a Terminal window closes there and continues here.'] : []),
      ...(unknown.length ? ['', `${unknown.length === 1 ? 'One is' : `${unknown.length} are`} not on the board: stopped, and not started again.`] : [])
    ].join('\n')
  }
}

// What happened, for the dialog after it.
export function restartReport(r: { restarted: string[]; failed: { session: string; why: string }[] }): { message: string; detail: string } {
  return {
    message: r.failed.length ? `Restarted ${r.restarted.length}, ${r.failed.length} did not start` : `Restarted ${r.restarted.length} session${r.restarted.length === 1 ? '' : 's'}`,
    detail: r.failed.map((f) => `• ${f.session}: ${f.why}`).join('\n')
  }
}
