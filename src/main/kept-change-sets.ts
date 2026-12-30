// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { basename, join } from '../shared/path'
import { readFileSync, statSync } from 'fs'
import type { ChangeSet, DiffMode } from './workspace'

// Each worktree's change set, kept between folder reviews (SIGNOFF-60). Reading one takes about 7 git processes, and
// every change anywhere read them all again: about 340 processes in a repo with 48 worktrees, while an agent edits.
// - Only worktrees a change touched (worktreesTouched) are read again.
// - A set is kept only while every root in `needs` is watched (the worktree, and the main checkout that holds its
//   refs): unwatched, it is read every time, as before.
// - Kept at most SET_MAX_AGE_MS, in case a change event was missed.
// - what: the branch and base it was read for; a different one is read again.
export const SET_MAX_AGE_MS = 5 * 60_000
type Kept = { what: string; at: number; running: boolean; dirty: boolean; set: Promise<ChangeSet>; last: ChangeSet | null }

export class KeptChangeSets {
  private sets = new Map<string, Kept>() // by mode and root

  constructor(private watched: (root: string) => boolean, private maxAgeMs = SET_MAX_AGE_MS) {}

  get(root: string, mode: DiffMode, what: string, needs: string[], read: () => Promise<ChangeSet>): Promise<ChangeSet> {
    if (!needs.every(this.watched)) return read()
    const key = `${mode}\u0000${root}`
    const hit = this.sets.get(key)
    if (hit && hit.what === what && (hit.running || Date.now() - hit.at < this.maxAgeMs)) return hit.set
    const mine: Kept = { what, at: 0, running: true, dirty: false, set: read(), last: null }
    this.sets.set(key, mine)
    mine.set.then((set) => {
      mine.running = false
      mine.last = set
      // Changed while it was read: it may hold the files from before, so it is not kept.
      mine.at = mine.dirty ? 0 : Date.now()
    }, () => { if (this.sets.get(key) === mine) this.sets.delete(key) })
    return mine.set
  }

  expire(roots: 'all' | string[]): void {
    for (const [key, k] of this.sets) {
      if (roots !== 'all' && !roots.includes(key.slice(key.indexOf('\u0000') + 1))) continue
      k.at = 0
      k.dirty = k.running
    }
  }

  // Worktrees no longer listed are forgotten.
  keepOnly(roots: string[]): void {
    for (const key of [...this.sets.keys()]) if (!roots.includes(key.slice(key.indexOf('\u0000') + 1))) this.sets.delete(key)
  }

  // The kept worktrees with the branch and base they were last read for.
  trees(): Tree[] {
    return [...this.sets.values()].flatMap((k) => (k.last ? [{ root: k.last.root, branch: k.last.branch, base: k.last.base }] : []))
  }
}

type Tree = { root: string; branch: string | null; base: string | null }

// A linked worktree's name under the main checkout's .git/worktrees (from its .git file). null: not a linked worktree.
const adminNames = new Map<string, string | null>()
export function adminName(root: string): string | null {
  if (!adminNames.has(root)) {
    let name: string | null = null
    try {
      const m = /^gitdir: (.+)$/m.exec(readFileSync(join(root, '.git'), 'utf8'))
      name = m ? basename(m[1].trim()) : null
    } catch {
      name = null // .git is a folder (the main checkout), or missing
    }
    adminNames.set(root, name)
  }
  return adminNames.get(root)!
}

// The worktrees a change in a watched root makes stale. files: what changed, from the root; null: too many to tell.
// - A linked worktree holds only its own files (its .git is a file).
// - The main checkout also holds git's data for every worktree: a worktree's own state (.git/worktrees/<name>), branch
//   refs (the worktrees on that branch, or based on it), and its own HEAD and index. Anything else under .git
//   (packed refs, config, exclude) may matter to all of them.
const OWN_STATE = new Set(['HEAD', 'index', 'ORIG_HEAD', 'MERGE_HEAD', 'MERGE_MSG', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'REBASE_HEAD', 'AUTO_MERGE', 'COMMIT_EDITMSG', 'FETCH_HEAD'])
export function worktreesTouched(root: string, files: string[] | null, trees: Tree[], nameOf: (root: string) => string | null = adminName): 'all' | string[] {
  if (!statSync(join(root, '.git'), { throwIfNoEntry: false })?.isDirectory()) return [root]
  if (!files) return 'all'
  const touched = new Set<string>()
  for (const f of files) {
    const [top, kind, ...rest] = f.split('/')
    if (top !== '.git') touched.add(root)
    else if (kind === 'worktrees' && rest[0]) {
      const tree = trees.find((t) => nameOf(t.root) === rest[0])
      if (!tree) return 'all'
      touched.add(tree.root)
    } else if (kind === 'refs' && (rest[0] === 'heads' || rest[0] === 'remotes') && rest.length > 1) {
      const ref = rest.slice(1).join('/')
      for (const t of trees) if ((rest[0] === 'heads' && t.branch === ref) || t.base === ref) touched.add(t.root)
    } else if (kind && !rest.length && OWN_STATE.has(kind)) touched.add(root)
    else return 'all'
  }
  return [...touched]
}
