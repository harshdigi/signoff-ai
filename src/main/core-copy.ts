// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { dirname, join } from '../shared/path'
import { existsSync, mkdirSync } from 'fs'
import { runGit } from './git-run'

// Your private copy of the app's source (SIGNOFF-59 step 6): a git clone in <userData>/core.
// - Your changes are commits on branch `mine`, made by the Customize Signoff session after you approve them.
// - Nothing is pushed: the push URL is "no-push", so any push fails.
// - Replay: on a new release, `mine` is rebased onto it; a conflict is undone at once and left for the session.
export const MINE = 'mine'
export const NO_PUSH = 'no-push'
// The copy's own commits (rebase) need a name; no signing prompt and no hooks.
const LOCAL_CONFIG: [string, string][] = [['user.name', 'Signoff AI (your copy)'], ['user.email', 'core@signoff.invalid'], ['commit.gpgsign', 'false'], ['core.hooksPath', '/dev/null']]

// The app's own build, baked in at build time (electron.vite.config.ts). null when it was not built from git.
// dirty: the build folder had uncommitted changes, so the commit alone is not what runs.
export type BuildInfo = { commit: string | null; source: string | null; dirty: boolean }
export type CopySetup = { created: boolean; base: string | null; note: string | null }

export const hasCopy = (dir: string): boolean => existsSync(join(dir, '.git'))

// Clones `source` into `dir` once, with `mine` at `baseRef` (Settings coreBaseRef: a branch or commit in the source)
// when given, else at the commit this app was built from. A baseRef not in the source is an error. When the build
// commit is unknown or not in the source, `mine` starts at the source's default branch, and `note` says so.
// A dirty build is refused by the caller (core-manager.ts), not here.
// An existing copy only follows a changed source: later fetches (replay) read from it; nothing else moves.
export async function ensureCoreCopy(dir: string, source: string, build: BuildInfo, baseRef: string | null = null): Promise<CopySetup> {
  if (hasCopy(dir)) {
    if ((await runGit(dir, ['remote', 'get-url', 'origin'])).trim() !== source) await runGit(dir, ['remote', 'set-url', 'origin', source])
    await runGit(dir, ['remote', 'set-url', '--push', 'origin', NO_PUSH])
    return { created: false, base: null, note: null }
  }
  mkdirSync(dirname(dir), { recursive: true })
  await runGit(dirname(dir), ['clone', '--quiet', '--no-checkout', source, dir])
  await runGit(dir, ['remote', 'set-url', '--push', 'origin', NO_PUSH])
  for (const [k, v] of LOCAL_CONFIG) await runGit(dir, ['config', k, v])
  if (baseRef) {
    const at = await resolveRef(dir, baseRef)
    if (!at) throw new Error(`core base ref "${baseRef}" is not a branch or commit in ${source}`)
    await runGit(dir, ['checkout', '-q', '-B', MINE, at])
    return { created: true, base: at, note: null }
  }
  let base = build.commit && (await isCommit(dir, build.commit)) ? build.commit : null
  let note: string | null = null
  if (!base) {
    base = (await runGit(dir, ['rev-parse', 'HEAD'])).trim()
    note = build.commit
      ? `this app's commit ${build.commit.slice(0, 12)} is not in ${source}; your copy starts at its default branch (${base.slice(0, 12)})`
      : `this app's commit is unknown (not built from git); your copy starts at the default branch of ${source} (${base.slice(0, 12)})`
  }
  await runGit(dir, ['checkout', '-q', '-B', MINE, base])
  return { created: true, base, note }
}

export async function isCommit(dir: string, ref: string): Promise<boolean> {
  try {
    await runGit(dir, ['cat-file', '-e', `${ref}^{commit}`])
    return true
  } catch {
    return false // cat-file -e answers "no" with a failing exit
  }
}

// A branch of the source (origin/<ref>) or a commit, as a full sha; null when neither.
export async function resolveRef(dir: string, ref: string): Promise<string | null> {
  for (const r of [`refs/remotes/origin/${ref}`, ref]) {
    if (await isCommit(dir, r)) return (await runGit(dir, ['rev-parse', `${r}^{commit}`])).trim()
  }
  return null
}

// The ref after fetching the source: a branch tip or a commit, as a full sha; null when it is not there.
export async function fetchedRef(dir: string, ref: string): Promise<string | null> {
  await runGit(dir, ['fetch', '--quiet', 'origin'])
  return resolveRef(dir, ref)
}

// True when `commit` is part of `mine`: this app is a build of your copy, not a release.
export async function onMine(dir: string, commit: string): Promise<boolean> {
  if (!(await isCommit(dir, commit))) return false
  try {
    await runGit(dir, ['merge-base', '--is-ancestor', commit, MINE])
    return true
  } catch {
    return false // --is-ancestor answers "no" with exit 1
  }
}

export async function commitsOnMine(dir: string, base: string): Promise<number> {
  return Number((await runGit(dir, ['rev-list', '--count', `${base}..${MINE}`])).trim())
}

export const uncommitted = async (dir: string): Promise<string[]> =>
  (await runGit(dir, ['status', '--porcelain', '--untracked-files=normal'])).split('\n').filter(Boolean)

export type ReplayResult = { ok: true; onto: string } | { ok: false; onto: string; reason: string }

// Moves your commits from `from` onto `onto` (fetched from the source first). `onto` null or not in the source: its
// default branch. A conflict aborts the rebase, so `mine` and the files stay as they were.
export async function replayMine(dir: string, from: string, onto: string | null): Promise<ReplayResult> {
  await runGit(dir, ['fetch', '--quiet', 'origin'])
  const found = onto ? await resolveRef(dir, onto) : null
  const target = found ?? (await runGit(dir, ['rev-parse', 'refs/remotes/origin/HEAD'])).trim()
  const dirty = await uncommitted(dir)
  if (dirty.length) return { ok: false, onto: target, reason: `uncommitted changes in the copy (${dirty.length} files): commit them on mine first` }
  try {
    await runGit(dir, ['rebase', '--quiet', '--onto', target, from, MINE])
    return { ok: true, onto: target }
  } catch {
    const files = (await runGit(dir, ['diff', '--name-only', '--diff-filter=U'])).split('\n').filter(Boolean)
    await runGit(dir, ['rebase', '--abort'])
    return { ok: false, onto: target, reason: `your changes conflict with the new release in ${files.join(', ') || 'some files'}` }
  }
}
