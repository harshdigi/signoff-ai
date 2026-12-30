// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { existsSync, realpathSync } from 'fs'
import { isAppWorktree } from '../shared/worktree-place'
import type { Store } from './store'
import { addWorktree, listWorktrees } from './workspace'
import { slashed } from '../shared/system-paths'

// Which worktrees the app made (SIGNOFF-60). The app removes a worktree only when all three hold:
// - its place is one the app uses (isAppWorktree);
// - git lists it as a worktree of its repo, and it is not the main checkout;
// - the app recorded making it (below), or it is from before the record: a session started before `since` works in it.
// The record is one JSON row in settings (key 'appWorktrees'), written when a worktree is made or restored.
// - Before the record there was only the place to go by, so older worktrees keep that rule, as long as a session
//   from that time points at them. A worktree nobody recorded with only newer sessions is never removed.
const KEY = 'appWorktrees'
type AppWorktrees = { since: string; paths: string[] }

const real = (path: string): string => slashed(existsSync(path) ? realpathSync(path) : path)

// The record; started now, empty, on first use (the app does that at start).
export function appWorktrees(db: Store, now: () => Date = () => new Date()): AppWorktrees {
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO NOTHING').run(KEY, JSON.stringify({ since: now().toISOString(), paths: [] }))
  return JSON.parse((db.prepare('SELECT value FROM settings WHERE key = ?').get(KEY) as { value: string }).value) as AppWorktrees
}

function save(db: Store, w: AppWorktrees): void {
  db.prepare('UPDATE settings SET value = ? WHERE key = ?').run(JSON.stringify(w), KEY)
}

export function recordAppWorktree(db: Store, path: string): void {
  const w = appWorktrees(db)
  save(db, { ...w, paths: [...new Set([...w.paths, real(path)])] })
}

export function forgetAppWorktree(db: Store, path: string): void {
  const w = appWorktrees(db)
  save(db, { ...w, paths: w.paths.filter((p) => p !== real(path) && p !== path) })
}

// A worktree for a subtask or a team member (workspace.ts addWorktree), recorded as the app's own.
export async function addAppWorktree(db: Store, root: string, branch: string, base: string): Promise<string> {
  const path = await addWorktree(root, branch, base)
  recordAppWorktree(db, path)
  return path
}

// A session from before the record works in this folder or below it. Times are compared as times: the board
// writes local time with its offset, the record UTC.
function hasEarlierSession(db: Store, path: string, since: string): boolean {
  const rows = db.prepare("SELECT started_at FROM sessions WHERE cwd = @path OR substr(cwd, 1, length(@path) + 1) = @path || '/'").all({ path }) as { started_at: string }[]
  return rows.some((r) => Date.parse(r.started_at) < Date.parse(since))
}

// True when `path` is a worktree the app made and may remove (the three rules above). path: the worktree's root.
export async function isAppMadeWorktree(db: Store, path: string): Promise<boolean> {
  if (!isAppWorktree(path) || !existsSync(path)) return false
  const here = real(path)
  const trees = (await listWorktrees(path)).map((t) => real(t.path))
  if (trees.indexOf(here) < 1) return false // not listed by git, or the main checkout (listed first)
  const w = appWorktrees(db)
  return w.paths.includes(here) || hasEarlierSession(db, path, w.since)
}
