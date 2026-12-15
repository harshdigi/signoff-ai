// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import type { Activity, SessionActivity } from '../shared/activity'

// Finds app sessions whose Claude died or hangs (round B). ChatManager runs the checks; the rules are here.
// - Died: its tmux session ended while the app had it running, and Claude Code never ran its SessionEnd hook.
//   Seen at once when the app's view of it exits, else by the safety poll every WATCHDOG_EVERY_POLLS.
// - Hung: hooks said "working", then nothing for STUCK_AFTER_MS: no hook, no transcript write, its claude near
//   zero CPU and no shell command under it. Checked at the 1-min idle check, which already reads `ps`.
// - A later hook replaces 'stuck' by itself; 'crashed' stays until the session is resumed or stopped.
export const STUCK_AFTER_MS = 10 * 60_000
export const STUCK_CPU_PERCENT = 1
export const WATCHDOG_EVERY_POLLS = 3 // × CHAT_SAFETY_POLL_MS (10 s) = 30 s

// What to record for a session whose tmux session ended without the app stopping it. null: a normal end.
// - Only when hooks report for it (a row exists): without hooks there is no SessionEnd to tell a quit from a crash.
// - idle: SessionEnd ran (you typed /exit, or it was stopped elsewhere): a normal end.
export function endedActivity(a: SessionActivity | undefined): Activity | null {
  if (!a || a.status === 'idle' || a.status === 'crashed') return null
  return { status: 'crashed', detail: 'Claude Code ended without closing the session; it may have crashed' }
}

export type StuckFacts = {
  activity: SessionActivity | undefined
  lastActive: number   // ms: last transcript write, or when the app started it
  cpu: number | null   // its claude's %CPU from ps; null: not in the listing
  shells: number       // idle.ts runningShells: a long build or test run is work, not a hang
}

// The reason to show, or null when it does not look hung.
export function stuckReason(f: StuckFacts, now: number): string | null {
  const a = f.activity
  if (!a || a.status !== 'working' || f.cpu === null || f.shells > 0) return null
  if (f.cpu >= STUCK_CPU_PERCENT) return null
  if (now - a.at_ms < STUCK_AFTER_MS || now - f.lastActive < STUCK_AFTER_MS) return null
  return `No progress for ${Math.round(STUCK_AFTER_MS / 60_000)} min: no tool calls, no new output and no CPU use`
}
