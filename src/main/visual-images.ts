// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { extname, isAbsolute, join, realpathSync, relative, sep, slashed } from '../shared/path'
import { existsSync, lstatSync, readFileSync, statSync } from 'fs'
import { isInside } from '../shared/system-paths'

// A local picture in a message (![chart](out/chart.png)), shown inline (SIGNOFF-61).
// - Read here, in main, and handed to the window as a data: URL. The window's CSP stays as it is; remote images stay blocked.
// - Only from folders the session works in: its own folder, the open folder's repos and worktrees, and Claude Code's
//   scratch folders of this user (<tmp>/claude-<uid>/…/scratchpad/…), where a session writes its temporary files.
//   The app cannot tell which scratch folder belongs to which session, so any of this user's is allowed.
// - Symlinks are followed first: a link that leaves those folders is refused.
// - PNG, JPEG, GIF, WebP and SVG, by the file's own first bytes as well as its name. Up to IMAGE_MAX_BYTES.
// - SVG is only ever an <img> source, where scripts in it do not run.
export const IMAGE_MAX_BYTES = 10 * 1024 * 1024
export type ImageAnswer = { ok: true; url: string } | { ok: false; why: string }
// folders: where images may be read. bases: where a relative path is tried, in order. scratch: claudeScratch().
export type ImagePlaces = { folders: string[]; bases: string[]; scratch: string | null }

const TYPES: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml' }
const within = (top: string, path: string): boolean => slashed(path) === slashed(top) || isInside(top, path)

// Whether the bytes are what the name says.
export function isImage(type: string, bytes: Buffer): boolean {
  const starts = (...b: number[]): boolean => b.every((x, i) => bytes[i] === x)
  if (type === 'image/png') return starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)
  if (type === 'image/jpeg') return starts(0xff, 0xd8, 0xff)
  if (type === 'image/gif') return bytes.subarray(0, 6).toString('latin1') === 'GIF87a' || bytes.subarray(0, 6).toString('latin1') === 'GIF89a'
  if (type === 'image/webp') return bytes.subarray(0, 4).toString('latin1') === 'RIFF' && bytes.subarray(8, 12).toString('latin1') === 'WEBP'
  // SVG: an <svg> element first, after an optional XML line, doctype and comments.
  if (type === 'image/svg+xml') return /^\uFEFF?\s*(?:<\?xml[^>]*\?>\s*)?(?:<!--[\s\S]*?-->\s*)*(?:<!DOCTYPE[^>]*>\s*)?(?:<!--[\s\S]*?-->\s*)*<svg[\s>]/i.test(bytes.subarray(0, 4096).toString('utf8'))
  return false
}

// Claude Code's temp folder of this user, when it is a real folder they own (not a link someone else left in /tmp).
// null: no such folder, or no user ids on this system (Windows).
export function claudeScratch(tmp = '/tmp', uid: number | null = process.getuid?.() ?? null): string | null {
  if (uid === null || !existsSync(tmp)) return null
  const top = join(realpathSync(tmp), `claude-${uid}`)
  const s = lstatSync(top, { throwIfNoEntry: false })
  return s?.isDirectory() && s.uid === uid ? top : null
}

// A file in one of this user's scratch folders: under scratch, with a folder named scratchpad above it.
const inScratch = (scratch: string | null, real: string): boolean =>
  !!scratch && within(scratch, real) && relative(scratch, real).split(sep).slice(0, -1).includes('scratchpad')

// A file named in a message, when it is one the session may show: of one of these types (by its name), inside the
// allowed folders once symlinks are followed. Its real path, or why not.
export function allowedFile(src: string, places: ImagePlaces, types: Record<string, string>, what: string): { real: string; type: string; path: string } | { why: string } {
  // Two letters or more: "C:" is a drive.
  if (/^[a-z][a-z0-9+.-]+:/i.test(src)) return { why: 'Only local files are shown; remote images stay blocked' }
  let path = src
  try { path = decodeURIComponent(src) } catch { /* not percent-encoded: used as written */ }
  const type = types[extname(path).toLowerCase()]
  if (!type) return { why: what }
  const file = (isAbsolute(path) ? [path] : places.bases.map((b) => join(b, path))).find((p) => existsSync(p))
  if (!file) return { why: 'No such file' }
  const real = realpathSync(file)
  const allowed = places.folders.some((f) => existsSync(f) && within(realpathSync(f), real)) || inScratch(places.scratch, real)
  if (!allowed) return { why: "Outside this session's folders: not shown" }
  return statSync(real).isFile() ? { real, type, path } : { why: 'Not a file' }
}

export function localImage(src: string, places: ImagePlaces): ImageAnswer {
  const no = (why: string): ImageAnswer => ({ ok: false, why })
  const found = allowedFile(src, places, TYPES, 'Only PNG, JPEG, GIF, WebP and SVG images are shown')
  if ('why' in found) return no(found.why)
  const { real, type, path } = found
  const stat = statSync(real)
  if (stat.size > IMAGE_MAX_BYTES) return no(`Larger than ${IMAGE_MAX_BYTES / 1024 / 1024} MB: not shown`)
  const bytes = readFileSync(real)
  if (!isImage(type, bytes)) return no(`Not a ${extname(path).slice(1).toUpperCase()} image inside`)
  return { ok: true, url: `data:${type};base64,${bytes.toString('base64')}` }
}
