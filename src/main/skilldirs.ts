// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { dirname, homedir, join, realpathSync, resolve, slashed } from '../shared/path'
import { isInside } from '../shared/system-paths'
import { existsSync, readdirSync, readFileSync, statSync } from 'fs'
import { BoundedMap } from '../shared/bounded-map'
import { isPersonalFolder } from './private-folders'

// Skills from nearby folders: the folders Claude Code would not load at start, passed as --add-dir.
// Per the Claude Code docs (skills: "monorepos and subdirectories", "additional directories"):
// - it loads .claude/skills from the start folder and its parents only up to the repo root;
// - skills in child folders load only once Claude touches a file there;
// - --add-dir loads a folder's .claude skills, commands and agents at start (and also grants file access there).

// untrusted: folders with skills that are left out because Claude Code has not trusted them (SIGNOFF-48-TRUST).
export type SkillDirs = { dirs: string[]; skipped: { dir: string; sameAs: string }[]; untrusted: string[] }

const MAX_DEPTH = 3
const MAX_DIRS = 20
const SKIP = new Set(['node_modules', 'vendor', 'tmp', 'dist', 'build', 'out', 'coverage'])
const KINDS = ['skills', 'commands', 'agents']

const hasClaude = (dir: string): boolean => KINDS.some((k) => existsSync(join(dir, '.claude', k)))

// What a folder provides, for spotting copies of the same repo: its skill, command and agent names.
function provides(dir: string): Set<string> {
  return new Set(KINDS.flatMap((k) => {
    const p = join(dir, '.claude', k)
    return existsSync(p) ? readdirSync(p).filter((n) => !n.startsWith('.')).map((n) => `${k}/${n}`) : []
  }))
}
const within = (a: Set<string>, b: Set<string>): boolean => [...a].every((x) => b.has(x))

// The repo a folder is in: the nearest folder at or above it with a .git (a folder with HEAD, or a worktree's .git
// file), as its real path, like `git rev-parse --show-toplevel`. No git process: one ran per folder found, and each
// session start froze the app for half a second (SIGNOFF-60). null: not inside a git repo.
export function repoRoot(dir: string): string | null {
  for (let p = resolve(dir); ; p = dirname(p)) {
    const git = join(p, '.git')
    const kind = statSync(git, { throwIfNoEntry: false })
    if (kind?.isFile() || (kind?.isDirectory() && existsSync(join(git, 'HEAD')))) return realpathSync(p)
    if (p === dirname(p)) return null
  }
}

function children(dir: string, home: string, depth: number, out: string[]): void {
  if (depth > MAX_DEPTH || out.length >= MAX_DIRS) return
  let entries: string[] = []
  try {
    entries = readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory() && !e.name.startsWith('.') && !SKIP.has(e.name) && !isPersonalFolder(join(dir, e.name), home)).map((e) => e.name)
  } catch {
    return // unreadable folder: skip it
  }
  for (const name of entries.sort()) {
    const p = `${dir}/${name}`
    if (hasClaude(p)) out.push(p)
    children(p, home, depth + 1, out)
  }
}

// Whether Claude Code trusts a folder: its own entry in ~/.claude.json, or its repo's (read only).
// - An added folder it does not trust stops the session at start with "Is this a directory you created or one you
//   trust?", and that answer holds for one session only (checked with Claude Code 2.1.326). So untrusted folders are
//   left out; starting Claude in that folder once and trusting it there lets them in.
// - An unreadable ~/.claude.json counts as trusting nothing: no folder is added rather than a session that stops.
export function trustedIn(home: string): (dir: string) => boolean {
  let projects: Record<string, { hasTrustDialogAccepted?: boolean }> = {}
  try {
    const kept = (JSON.parse(readFileSync(join(home, '.claude.json'), 'utf8')) as { projects?: typeof projects }).projects ?? {}
    projects = Object.fromEntries(Object.entries(kept).map(([dir, p]) => [slashed(dir), p]))
  } catch {
    projects = {}
  }
  return (dir) => projects[slashed(dir)]?.hasTrustDialogAccepted === true || projects[repoRoot(dir) ?? '']?.hasTrustDialogAccepted === true
}

// The answer for a start folder is kept for KEEP_MS, while ~/.claude.json (the trust list) is unchanged, and until a
// repo changes (forgetSkillDirs): sessions starting one after another and the skills list ask for the same folder.
const KEEP_MS = 60_000
const KEEP_FOLDERS = 20
const kept = new BoundedMap<string, { at: number; trustStamp: number | null; dirs: SkillDirs }>(KEEP_FOLDERS)
export const forgetSkillDirs = (): void => kept.clear()
const trustStampOf = (home: string): number | null => statSync(join(home, '.claude.json'), { throwIfNoEntry: false })?.mtimeMs ?? null

export function skillDirs(cwd: string, home = homedir(), trusted?: (dir: string) => boolean): SkillDirs {
  if (trusted) return findSkillDirs(cwd, home, trusted) // a caller's own trust rule is not kept
  const key = `${resolve(cwd)}\u0000${resolve(home)}`
  const trustStamp = trustStampOf(home)
  const hit = kept.get(key)
  if (hit && hit.trustStamp === trustStamp && Date.now() - hit.at < KEEP_MS) return hit.dirs
  const dirs = findSkillDirs(cwd, home, trustedIn(home))
  kept.set(key, { at: Date.now(), trustStamp, dirs })
  return dirs
}

function findSkillDirs(cwd: string, home: string, trusted: (dir: string) => boolean): SkillDirs {
  const start = resolve(cwd)
  const found: string[] = []
  // Parents above what Claude Code loads by itself (above the repo root, or above the start folder outside git), up to home.
  const top = repoRoot(start) ?? start
  for (let p = dirname(top); p !== dirname(p) && isInside(resolve(home), p); p = dirname(p)) if (hasClaude(p)) found.push(p)
  children(start, home, 1, found)
  const untrusted = found.filter((d) => !trusted(d))
  for (const d of untrusted) found.splice(found.indexOf(d), 1)
  // A folder whose items are all provided by another (the start folder, or a bigger folder) is a copy: skip it.
  // Bigger folders go first, so the most complete copy of a repo is the one kept.
  const own = provides(start)
  const sets = new Map(found.map((d) => [d, provides(d)]))
  const order = [...found].sort((x, y) => sets.get(y)!.size - sets.get(x)!.size || found.indexOf(x) - found.indexOf(y))
  const kept: string[] = []
  const skipped: { dir: string; sameAs: string }[] = []
  for (const d of order) {
    const set = sets.get(d)!
    const sameAs = own.size && within(set, own) ? start : kept.find((k) => within(set, sets.get(k)!))
    if (sameAs) skipped.push({ dir: d, sameAs })
    else if (kept.length < MAX_DIRS) kept.push(d)
  }
  // Report in folder order, as found.
  const dirs = found.filter((d) => kept.includes(d))
  skipped.sort((x, y) => found.indexOf(x.dir) - found.indexOf(y.dir))
  return { dirs, skipped, untrusted }
}
