// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { isAbsolute, join, normalize, slashed } from '../shared/path'
import { isInside, relativePath } from '../shared/system-paths'
import { existsSync, statSync } from 'fs'
import { symbolsIn } from '../shared/code-symbol'
import { foundAt, NEAR } from '../shared/project-map'
import { parseRef, type RefCheck } from '../shared/visual-blocks'
import { insideRoot, readText } from './code-search'

// The file:line a visual block cites, checked by the app (SIGNOFF-61/D4). Claude's word is not taken for it.
// - verified: the file is in one of the allowed roots, the line exists, and when the box's label names something in
//   code (RefundService#call), that name is within NEAR lines of it: the Map's own check (project-map.ts foundAt).
// - unchecked: the file is there, but the line or the name is not. It still opens.
// - A ref with no line cites the file only: verified when the file is there.
// - missing / outside: no such file in the roots, or the path leaves them. Shown as text, never opened.
// - No git: a path is tried as written under each root (the session's own first), then under the open folder.
export const MAX_REFS = 100 // refs checked in one call

const OUTSIDE: RefCheck = { state: 'outside', why: 'Outside the open folder: not opened' }
const within = (top: string, path: string): boolean => slashed(path) === slashed(top) || isInside(top, path)

// The root holding a path, and the path inside it. null: no such file in the roots. 'outside': it points out of them.
type Found = { root: string; path: string }
function locate(roots: string[], folder: string, path: string): Found | 'outside' | null {
  const isFile = (p: string): boolean => existsSync(p) && statSync(p).isFile()
  const inRoots = (abs: string): Found | 'outside' | null => {
    const root = roots.find((r) => within(r, abs))
    return !root ? 'outside' : isFile(abs) ? { root, path: relativePath(root, abs) } : null
  }
  if (isAbsolute(path)) return inRoots(normalize(path))
  const root = roots.find((r) => isFile(join(r, path)))
  if (root) return { root, path: slashed(normalize(path)) } // "../x" is refused by insideRoot below
  const fromFolder = inRoots(join(folder, path)) // "shop_service/app/x.rb" in a folder of repos
  return fromFolder === 'outside' ? (path.split(/[\\/]/).includes('..') ? 'outside' : null) : fromFolder
}

// roots: where files may be read (code-search.ts allowedRoots), the session's own repo first. folder: the open folder.
// label: the words on the box the ref belongs to; null when the ref stands for a file only (a walkthrough, a change map).
export function checkRef(roots: string[], folder: string, ref: string, label: string | null): RefCheck {
  const at = parseRef(ref)
  if (!at) return { state: 'missing', why: 'Not a file:line' }
  const hit = locate(roots, folder, at.path)
  if (hit === 'outside') return OUTSIDE
  if (!hit) return { state: 'missing', why: 'No such file in the open folder' }
  let real: string
  try {
    real = insideRoot(roots, hit.root, hit.path)
  } catch {
    return OUTSIDE // a symlink or ".." that leaves the repo
  }
  const found = { root: hit.root, path: hit.path, line: at.line ?? 1 }
  if (at.line === null) return { state: 'verified', ...found, why: `${hit.path} is there (no line was cited)` } // a file on its own: a change map's file
  let lines: number
  try {
    lines = readText(real, hit.path).split('\n').length
  } catch (e) {
    return { state: 'unchecked', ...found, line: 1, why: e instanceof Error ? e.message : String(e) } // binary, or over 2 MB
  }
  if (at.line > lines) return { state: 'unchecked', ...found, line: lines, why: `Line ${at.line} is past the end: the file has ${lines} lines` }
  const names = label ? symbolsIn(label) : []
  if (names.length && !names.some((n) => foundAt(hit.root, hit.path, at.line!, n))) {
    return { state: 'unchecked', ...found, why: `${names.join(', ')} is not within ${NEAR} lines of line ${at.line}` }
  }
  return { state: 'verified', ...found, why: names.length ? `${names.join(', ')} is at ${hit.path}:${at.line}` : `${hit.path} has line ${at.line}` }
}

export const checkRefs = (roots: string[], folder: string, items: { ref: string; label?: string | null }[]): RefCheck[] =>
  items.slice(0, MAX_REFS).map((i) => checkRef(roots, folder, String(i.ref), typeof i.label === 'string' ? i.label : null))
