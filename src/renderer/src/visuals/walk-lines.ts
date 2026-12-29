// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import type { WalkthroughSpec } from '../../../shared/visual-blocks'

// A walkthrough's code. Pure, so tested.
// - file: the lines asked for, cut from the file as the app read it (null: not read yet).
// - notes: what to say when the file no longer has them.
export function shownLines(spec: WalkthroughSpec, file: string[] | null): { first: number; lines: string[]; notes: string[] } {
  if (spec.code !== undefined || !spec.lines || !file) return { first: 1, lines: (spec.code ?? '').split('\n'), notes: [] }
  const [from, to] = spec.lines
  const lines = file.slice(from - 1, to)
  const notes: string[] = []
  if (from > file.length) notes.push(`${spec.file} has ${file.length} lines; lines ${from} to ${to} were asked for. It may have changed since this was written.`)
  else if (to > file.length) notes.push(`${spec.file} ends at line ${file.length}; lines up to ${to} were asked for. It may have changed since this was written.`)
  if (spec.expect && lines.length && !lines.join('\n').includes(spec.expect)) notes.push(`These lines no longer hold "${spec.expect}". The file may have changed since this was written.`)
  return { first: from, lines, notes }
}
