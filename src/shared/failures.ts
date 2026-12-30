// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { masked } from './redact'

// Failure reports (SIGNOFF-73): the maker learns that something broke, never what you were working on.
// A report is cleaned before it is kept, so what waits on this computer is exactly what would be sent.
export const FAILURE_KINDS = {
  'app-crash': 'The app crashed',
  'unclean-exit': 'The app ended without closing (a crash, a force quit or a power cut)',
  'window-crash': 'A window stopped',
  'window-frozen': 'A window froze',
  'window-error': 'A part of the window failed',
  'chat-start': 'A chat could not start or take a message',
  setup: 'A setup step failed'
} as const
export type FailureKind = keyof typeof FAILURE_KINDS
// where: lines of the app's own code. count: how often since it was last sent. first and last: "2027-01-31", local.
export type FailureReport = { kind: FailureKind; error: string; where: string; version: string; system: string; count: number; first: string; last: string }
export type SentReport = { report: FailureReport; day: string } // report: word for word; day: when it went
export type FailuresView = { on: boolean; waiting: FailureReport[]; sent: SentReport[] } // sent: the last ones
export const FAILURES_A_DAY = 20
export const ERROR_MAX = 240
export const WHERE_MAX = 1200
const FRAMES = 6

// Only frames in the app's own code, from its own folder on: "send (main/index.js:120:14)".
export function ownFrames(stack: string): string {
  const frames: string[] = []
  for (const line of stack.split('\n')) {
    const at = /(?:^|[\\/])(?:out|src)[\\/]((?:main|preload|renderer|cli|shared)[\\/][\w./\\-]+:\d+:\d+)/.exec(line)
    if (!at || !/^\s*at |@/.test(line)) continue
    const fn = /^\s*at (?:async )?([\w$.<>]+) \(/.exec(line)?.[1]
    frames.push(fn ? `${fn} (${at[1].replace(/\\/g, '/')})` : at[1].replace(/\\/g, '/'))
    if (frames.length === FRAMES) break
  }
  return frames.join('\n').slice(0, WHERE_MAX)
}

// What an error says, without what it says it about. The first line only, and out of it: anything quoted, secrets,
// addresses, every path up to the end of its phrase (folder names have spaces), and the names you gave things.
export function cleanError(message: string, names: string[] = []): string {
  let s = masked(message.split('\n')[0])
    .replace(/remote method '([\w:]+)'/, 'remote method $1').replace(/\(reading '([\w$]+)'\)/, '(reading $1)') // the app's own words
  s = s.replace(/"[^"]*"?|`[^`]*`?|“[^”]*”?|(?<![A-Za-z])'[^']*'?/g, '…')
  s = s.replace(/\b[a-z][a-z0-9+.-]*:\/\/\S+/gi, '<address>').replace(/[^\s@<>(),:;]+@[^\s@<>(),:;]+/g, '<email>')
  s = s.replace(/[^\s,:;()<>…\\/]*(?:[A-Za-z]:)?[\\/][^,:;()<>…]*/g, ' <path>')
  for (const n of [...new Set(names.map((x) => x.trim()))].filter((x) => x.length > 2).sort((a, b) => b.length - a.length))
    s = s.replace(new RegExp(`(?<![\\w-])${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w-])`, 'gi'), '<name>')
  return s.replace(/(?:<path>\s*)+/g, '<path> ').replace(/\s+/g, ' ').trim().slice(0, ERROR_MAX) || 'no message'
}

export const sameFailure = (a: FailureReport, b: FailureReport): boolean =>
  a.kind === b.kind && a.error === b.error && a.where === b.where && a.version === b.version
