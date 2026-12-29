// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import type { Change, Review } from './types'

// What a review card says, kept out of Cards.tsx so tests can check it (SIGNOFF-67).
// One button signs off the whole review. A file has two: Ask for changes and Question. Both go to Claude at once and
// the card stays: Claude's new version lands on it, with the files that changed marked.

// ---- sensitive files --------------------------------------------------------------------------------------------
// They are labelled and listed first. Nothing has to be opened before you sign off.
// - Which files: the ones a sensitive reason names, by path or by a line of their diff.
// - A reason that points at no file of the review, or a rule's list cut at its limit: every file, since any could be it.
const LISTED_AT_MOST = 5 // shared/sensitive.ts match() keeps this many reasons an area
type Sensitive = { sensitive: Review['sensitive']; changes: Pick<Change, 'id' | 'file' | 'diff'>[] }

const names = (reason: string, file: string): boolean => {
  if (reason.includes(file)) return true
  const base = file.split('/').pop()!.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(`(^|[^\\w.-])${base}($|[^\\w-])`).test(reason)
}
export function sensitiveFiles(r: Sensitive): Set<string> {
  const all = new Set(r.changes.map((c) => c.id))
  const found = new Set<string>()
  for (const { area, why } of r.sensitive) {
    if (area !== 'claude' && why.length >= LISTED_AT_MOST) return all
    for (const reason of why) {
      const line = area === 'claude' ? null : /^"(.*)"$/s.exec(reason)?.[1]
      const hit = r.changes.filter((c) => (line ? !!c.diff?.includes(line) : names(reason, c.file)))
      if (!hit.length) return all
      for (const c of hit) found.add(c.id)
    }
  }
  return found
}

// ---- the sign-off -----------------------------------------------------------------------------------------------
// waiting: how many files Claude is still changing for you. Signing off then would accept what you turned down, so
// the button waits; taking the request back on the file frees it. A question holds nothing.
type Asked = { changes: Pick<Change, 'verdict'>[] }
export type SignOff = { waiting: number; label: string; hint: string | undefined }
export function signOff(r: Asked): SignOff {
  const waiting = r.changes.filter((c) => c.verdict === 'reject').length
  const n = r.changes.length
  return {
    waiting, label: n === 1 ? 'Sign off' : `Sign off all ${n} files`,
    hint: waiting ? `Claude is changing ${waiting} file${waiting === 1 ? '' : 's'} you asked about; this card updates when it is done` : undefined
  }
}

// ---- one file ---------------------------------------------------------------------------------------------------
// Its status, as a word and a tone; ['', '']: nothing to say. version: the review's.
type FileFacts = Pick<Change, 'verdict' | 'comment' | 'version' | 'thread'>
// open: a file accepted on its own before SIGNOFF-67 says nothing until the whole review is signed.
export function fileStatus(c: FileFacts, version: number, open: boolean): [string, '' | 'ok' | 'warn'] {
  const last = c.thread[c.thread.length - 1]
  const replied = !!last && last.who !== 'you'
  if (c.verdict === 'accept') return open ? ['', ''] : ['signed off', 'ok']
  if (c.verdict === 'reject') return ['Claude is changing it', 'warn']
  if (c.verdict === 'question') return replied ? ['Claude answered', 'ok'] : ['question asked', 'warn']
  // Your request is still on it: Claude answered in words, or came back with a version that leaves this file as it was.
  if (c.comment) return replied ? ['Claude answered', 'warn'] : ['not changed since you asked', 'warn']
  return version > 1 && c.version === version ? ['updated', 'ok'] : ['', '']
}
