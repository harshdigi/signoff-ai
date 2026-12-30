// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { basename, dirname, join, realpathSync, slashed } from '../shared/path'
import { existsSync, readdirSync, readFileSync, statSync } from 'fs'
import { realFolder } from '../shared/session-folder'
import { isInside, relativePath } from '../shared/system-paths'
import { worktreePlace } from '../shared/worktree-place'
import { runGit, runGitBytes } from './git-run'
import type { KeptChangeSets } from './kept-change-sets'
import type { Store } from './store'

// The open folder (IDE/D12) and its git changes (IDE/D11).

export type Workspace = { current: string | null; recent: string[]; trusted: string[] }
export type Change = { path: string; status: 'modified' | 'added' | 'deleted' | 'renamed' | 'untracked' | 'conflict'; from?: string }
export type Changes = { root: string | null; git: boolean; branch: string | null; files: Change[] }
export type FileDiff = { path: string; original: string; modified: string; binary: boolean; tooLarge: boolean }

const KEY = 'workspace'
const MAX_RECENT = 10
const MAX_BYTES = 2 * 1024 * 1024

export function getWorkspace(db: Store): Workspace {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(KEY) as { value: string } | undefined
  return row ? JSON.parse(row.value) : { current: null, recent: [], trusted: [] }
}

function save(db: Store, w: Workspace): Workspace {
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(KEY, JSON.stringify(w))
  return w
}

export function openFolder(db: Store, given: string): Workspace {
  const path = slashed(given)
  if (!existsSync(path) || !statSync(path).isDirectory()) throw new Error(`not a folder: ${path}`)
  const w = getWorkspace(db)
  return save(db, { ...w, current: path, recent: [path, ...w.recent.filter((p) => p !== path)].slice(0, MAX_RECENT) })
}

export function setTrust(db: Store, given: string, trusted: boolean): Workspace {
  const path = slashed(given)
  const w = getWorkspace(db)
  return save(db, { ...w, trusted: trusted ? [...new Set([...w.trusted, path])] : w.trusted.filter((p) => p !== path) })
}

export const isTrusted = (db: Store, path: string): boolean => getWorkspace(db).trusted.includes(slashed(path))

// What a caller answers instead of running git in a folder that is not trusted yet (SIGNOFF-61).
export const TRUST_FIRST = 'trust this folder first'

// Whether the app may run git in `path` (security review M5).
// - A folder can arrive with its own .git/config, and git runs the programs it names (core.fsmonitor, diff filters)
//   during status, diff and grep. So: no git in the open folder, or anywhere inside it, until you trust it.
// - Other places are a session's own folder or worktree: Claude Code already runs there, started by the app in a
//   trusted folder or by you in a terminal.
// - Paths are compared as given and as real paths (/var and /private/var are the same folder).
export function gitAllowed(db: Store, path: string): boolean {
  const w = getWorkspace(db)
  if (!w.current || w.trusted.includes(w.current)) return true
  const inside = (p: string, dir: string): boolean => p === dir || isInside(dir, p)
  return !inside(path, w.current) && !inside(realFolder(path), realFolder(w.current))
}

const STATUS: Record<string, Change['status']> = { M: 'modified', T: 'modified', A: 'added', D: 'deleted', R: 'renamed', C: 'added', U: 'conflict' }

// git status --porcelain=v1 -z: "XY path\0", renames add "\0from".
export function parseStatus(out: string): Change[] {
  const parts = out.split('\0')
  const files: Change[] = []
  for (let i = 0; i < parts.length; i++) {
    const entry = parts[i]
    if (entry.length < 4) continue
    const xy = entry.slice(0, 2)
    const path = entry.slice(3)
    if (xy === '??') files.push({ path, status: 'untracked' })
    else if (xy.includes('U') || xy === 'AA' || xy === 'DD') files.push({ path, status: 'conflict' })
    else {
      const code = xy[0] !== ' ' ? xy[0] : xy[1]
      const c: Change = { path, status: STATUS[code] ?? 'modified' }
      if (code === 'R' || code === 'C') c.from = parts[++i]
      files.push(c)
    }
  }
  return files.sort((a, b) => a.path.localeCompare(b.path))
}

export async function changes(folder: string): Promise<Changes> {
  const root = await tryGit(folder, ['rev-parse', '--show-toplevel'])
  if (root === null) return { root: folder, git: false, branch: null, files: [] }
  const branch = (await gitA(root, ['branch', '--show-current'])).trim() || null
  return { root, git: true, branch, files: parseStatus(await gitA(root, ['status', '--porcelain=v1', '-z', '--untracked-files=all'])) }
}

// HEAD version against the file on disk. Missing on either side is an empty string (added or deleted file).
export const fileDiff = (root: string, change: Change): Promise<FileDiff> =>
  setFileDiff({ root, branch: null, base: null, ref: 'HEAD', main: true, files: [] }, change)

// ---- worktree-aware review (IDE/D16 D) ---------------------------------------
// Every worktree of the repo, each diffed against its base branch: the branch's own commits plus uncommitted work.
// That is what parallel sessions need, and what an editor showing only the main folder cannot give.

export type DiffMode = 'branch' | 'uncommitted'
// ref: what the files are compared against. to: a commit to compare with instead of the files on disk (one commit's changes).
export type ChangeSet = { root: string; branch: string | null; base: string | null; ref: string; main: boolean; files: Change[]; to?: string }
export type Review = { git: boolean; groups: ChangeSet[] }

// Async git: the review runs in the main process, which must never block (the window would freeze).
const gitA = (cwd: string, args: string[]): Promise<string> => runGit(cwd, args)
// A git command that may fail by design (no such branch, not a repo): null means "not there".
export const tryGit = async (cwd: string, args: string[]): Promise<string | null> => {
  try {
    return (await gitA(cwd, args)).trim()
  } catch {
    return null
  }
}

export async function listWorktrees(folder: string): Promise<{ path: string; branch: string | null }[]> {
  const out = await tryGit(folder, ['worktree', 'list', '--porcelain'])
  if (out === null) return []
  return out.split('\n\n').filter(Boolean).flatMap((block) => {
    const path = /^worktree (.+)$/m.exec(block)?.[1]
    if (!path || /^prunable/m.test(block)) return []
    return [{ path, branch: /^branch refs\/heads\/(.+)$/m.exec(block)?.[1] ?? null }]
  })
}

// The default branch, in this order (each step only when the previous gives nothing):
// 1. origin's default branch (origin/HEAD);
// 2. a local main, then master.
export async function baseBranch(root: string): Promise<string | null> {
  const remote = await tryGit(root, ['rev-parse', '--abbrev-ref', 'origin/HEAD'])
  if (remote && remote !== 'origin/HEAD') return remote
  for (const b of ['main', 'master']) if (await tryGit(root, ['rev-parse', '--verify', '--quiet', b])) return b
  return null
}

// The base the session working in a folder gave: pin, set by the session itself (signoff register --base), else
// base_branch, set when it was started (stacked branches).
export type SessionBase = { base: string | null; pin: string | null }

// The base a branch's changes are counted from. A pinned base is used as is (SIGNOFF-36-DIFF-BASE/D2); without one,
// or once that ref is gone, of these the one the branch left last, so only the branch's own work counts (D1):
// - the session's stored base (stacked branches; stale once the session cut a new branch from elsewhere);
// - the branch's upstream, unless it is the branch's own remote copy;
// - the default branch.
// mergeBase is where the branch left it. null: on the base itself, or no base (uncommitted work only, against HEAD).
export async function diffBase(root: string, branch: string | null, session?: SessionBase | null): Promise<{ base: string; mergeBase: string } | null> {
  const own = (ref: string): boolean => !!branch && (ref === branch || ref.endsWith('/' + branch))
  const pinned = session?.pin ? await tryGit(root, ['merge-base', session.pin, 'HEAD']) : null
  if (session?.pin && pinned) return own(session.pin) ? null : { base: session.pin, mergeBase: pinned }
  const upstream = branch ? await tryGit(root, ['rev-parse', '--abbrev-ref', `${branch}@{upstream}`]) : null
  const names = [...new Set([session?.base, upstream, await baseBranch(root)])].filter((b): b is string => !!b && !own(b))
  let best: { base: string; mergeBase: string } | null = null
  for (const base of names) {
    const mergeBase = await tryGit(root, ['merge-base', base, 'HEAD'])
    if (!mergeBase) continue
    const later = !best || (mergeBase !== best.mergeBase && (await tryGit(root, ['merge-base', '--is-ancestor', best.mergeBase, mergeBase])) !== null)
    if (later) best = { base, mergeBase }
  }
  return best
}

// The main checkout of the repo `root` is in: root itself, or the checkout a worktree of it belongs to.
export async function mainCheckout(root: string): Promise<string> {
  return dirname((await gitA(root, ['rev-parse', '--path-format=absolute', '--git-common-dir'])).trim())
}

// A branch and its worktree at worktreePlace (ticket subtasks, team implementers), outside every checkout.
// - root may itself be a worktree (a team lead working in one): the place comes from its main checkout.
// An existing branch is checked out as is; a new one is cut from base.
// - A worktree already registered at that folder on that same branch (left by an earlier start that failed after
//   git made it) is reused. Any other existing folder is refused.
export async function addWorktree(root: string, branch: string, base: string): Promise<string> {
  const path = worktreePlace(await mainCheckout(root), branch)
  if (existsSync(path)) {
    const list = (await tryGit(root, ['worktree', 'list', '--porcelain'])) ?? ''
    const mine = list.split('\n\n').some((w) => w.split('\n').includes(`worktree ${realpathSync(path)}`) && w.split('\n').includes(`branch refs/heads/${branch}`))
    if (mine) return path
    throw new Error(`${path} already exists`)
  }
  if (await tryGit(root, ['rev-parse', '--verify', '--quiet', branch])) await gitA(root, ['worktree', 'add', path, branch])
  else await gitA(root, ['worktree', 'add', '-b', branch, path, base])
  return path
}

// Puts a worktree whose folder was deleted back at that folder, on its branch. prune first: git still lists the
// missing folder and would refuse to add it again.
export async function restoreWorktree(root: string, path: string, branch: string): Promise<void> {
  if ((await tryGit(root, ['rev-parse', '--is-inside-work-tree'])) !== 'true') throw new Error(`${root} is not a git repo`)
  if ((await tryGit(root, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`])) === null) throw new Error(`branch ${branch} no longer exists in ${root}`)
  await gitA(root, ['worktree', 'prune'])
  await gitA(root, ['worktree', 'add', path, branch])
}

// Work in a worktree that removing it would lose: uncommitted or untracked files, and commits on no remote branch.
export async function unsavedWork(path: string): Promise<{ uncommitted: number; unpushed: number }> {
  return { uncommitted: (await uncommittedFiles(path)) ?? 0, unpushed: (await unpushedCommits(path, [])) ?? 0 }
}

// Uncommitted and untracked files. null: git could not tell.
export async function uncommittedFiles(path: string): Promise<number | null> {
  const status = await tryGit(path, ['status', '--porcelain', '--untracked-files=normal'])
  return status === null ? null : status.split('\n').filter(Boolean).length
}

// Commits at HEAD on no remote branch and in none of `saved` (refs known to be kept elsewhere). null: git could not tell.
export async function unpushedCommits(path: string, saved: string[]): Promise<number | null> {
  const count = await tryGit(path, ['rev-list', '--count', 'HEAD', '--not', '--remotes', ...saved])
  return count === null ? null : Number(count)
}

// Other registered worktrees inside this one: `git worktree remove` would delete them with it, without a word.
export async function nestedWorktrees(path: string): Promise<string[]> {
  const inside = realpathSync(path)
  return (await listWorktrees(path)).map((t) => t.path).filter((p) => isInside(inside, p))
}

// Folders git ignores that hold nothing of yours: dependencies, caches, logs, build output. A worktree may go with them.
export const SAFE_IGNORED_FOLDERS = ['node_modules', 'tmp', 'log', 'coverage', 'dist', 'out', '.bundle', 'vendor/bundle']
// Files macOS drops into folders by itself.
export const SAFE_IGNORED_FILES = ['.DS_Store']
const SAFE_IGNORED = new RegExp(`(^|/)(${SAFE_IGNORED_FOLDERS.map((f) => f.replace(/[.]/g, '\\.')).join('|')})(/|$)`)
const safeIgnored = (file: string): boolean => SAFE_IGNORED.test(file) || SAFE_IGNORED_FILES.includes(basename(file))

// True when a folder holds at least one file, at any depth.
function holdsFile(dir: string): boolean {
  return readdirSync(dir, { withFileTypes: true }).some((e) => (e.isDirectory() ? holdsFile(join(dir, e.name)) : true))
}

// Files git ignores in a worktree, outside the safe folders: .env, local databases, keys. git does not count them as
// work, so `git worktree remove` deletes them without a word. An ignored folder is one entry ("storage/"); an empty
// one is left out. null: git could not tell.
export async function ignoredFilesKept(path: string): Promise<string[] | null> {
  // --ignored=matching: the ignored file or folder itself, not a parent folder that only holds ignored things.
  const out = await tryGit(path, ['status', '--porcelain=v1', '-z', '--ignored=matching', '--untracked-files=normal'])
  if (out === null) return null
  return out.split('\0').filter((e) => e.startsWith('!! ')).map((e) => e.slice(3))
    .filter((f) => !safeIgnored(f) && (!f.endsWith('/') || holdsFile(join(path, f)))).sort()
}

// Why such a worktree stays, for the kept reason: "holds files git ignores: .env, storage/, … (5 in all)".
export function ignoredWords(files: string[] | null): string {
  if (files === null) return 'could not list the files git ignores'
  const shown = files.slice(0, 3).join(', ')
  return `holds files git ignores: ${shown}${files.length > 3 ? `, … (${files.length} in all)` : ''}`
}

// Removes a worktree folder; its branch stays. force: also when it has uncommitted or untracked files.
// Never when it holds other worktrees or files git ignores (outside the safe folders), force or not.
export async function removeWorktree(path: string, force: boolean): Promise<void> {
  const nested = await nestedWorktrees(path)
  if (nested.length) throw new Error(`kept ${path}: holds other worktrees: ${nested.length}`)
  const ignored = await ignoredFilesKept(path)
  if (ignored === null || ignored.length) throw new Error(`kept ${path}: ${ignoredWords(ignored)}`)
  await gitA(await mainCheckout(path), ['worktree', 'remove', ...(force ? ['--force'] : []), path])
}

// git diff --name-status -z: "M\0path\0", renames "R100\0old\0new\0".
export function parseNameStatus(out: string): Change[] {
  const p = out.split('\0')
  const files: Change[] = []
  for (let i = 0; i < p.length - 1; ) {
    const code = p[i++]
    if (!code) continue
    if (code[0] === 'R' || code[0] === 'C') {
      const from = p[i++]
      files.push({ path: p[i++], status: code[0] === 'R' ? 'renamed' : 'added', from })
    } else files.push({ path: p[i++], status: STATUS[code[0]] ?? 'modified' })
  }
  return files
}

export async function changeSet(root: string, branch: string | null, main: boolean, mode: DiffMode, sessionBase?: SessionBase | null): Promise<ChangeSet> {
  const d = mode === 'branch' ? await diffBase(root, branch, sessionBase) : null
  return { ...(await changeSetAt(root, branch, d?.mergeBase ?? 'HEAD', main)), base: d?.base ?? null }
}

// The files changed between `ref` and the working tree (committed since ref, plus uncommitted and untracked work).
export async function changeSetAt(root: string, branch: string | null, ref: string, main = false): Promise<ChangeSet> {
  const [diffOut, statusOut] = await Promise.all([
    ref === 'HEAD' ? Promise.resolve('') : gitA(root, ['diff', '--name-status', '-z', '-M', ref]),
    gitA(root, ['status', '--porcelain=v1', '-z', '--untracked-files=all'])
  ])
  const tracked = parseNameStatus(diffOut)
  const status = parseStatus(statusOut)
  const seen = new Set(tracked.map((f) => f.path))
  const files = [...tracked, ...status.filter((f) => ref === 'HEAD' || (f.status === 'untracked' && !seen.has(f.path)))]
  return { root, branch, base: null, ref, main, files: files.sort((a, b) => a.path.localeCompare(b.path)) }
}

// kept: change sets from earlier reviews; only worktrees that changed since are read again (kept-change-sets.ts).
export async function review(folder: string, mode: DiffMode, sessionBase: (root: string) => SessionBase | null = () => null, kept?: KeptChangeSets): Promise<Review> {
  const trees = await listWorktrees(folder)
  if (!trees.length) return { git: false, groups: [] }
  kept?.keepOnly(trees.map((t) => t.path))
  const groups = await Promise.all(trees.map((t, i) => {
    const base = sessionBase(t.path)
    const read = (): Promise<ChangeSet> => changeSet(t.path, t.branch, i === 0, mode, base)
    return kept ? kept.get(t.path, mode, JSON.stringify([t.branch, i === 0, base]), [t.path, trees[0].path], read) : read()
  }))
  return { git: true, groups: groups.map((g) => withoutNested(g, trees)) }
}

// Worktrees kept inside the repo (Claude Code uses .claude/worktrees/) are not changes of the main folder.
function withoutNested(g: ChangeSet, trees: { path: string }[]): ChangeSet {
  const inOther = (path: string): boolean =>
    trees.some((t) => isInside(g.root, t.path) && isInside(t.path, `${g.root}/${path}/`))
  return { ...g, files: g.files.filter((f) => !inOther(f.path)) }
}

// One worktree's changes, as review() gives them, without reading the repo's other worktrees (SIGNOFF-55).
// undefined: root is not a worktree of the folder's repo.
export async function worktreeChanges(folder: string, root: string, mode: DiffMode, sessionBase: (root: string) => SessionBase | null = () => null): Promise<ChangeSet | undefined> {
  const trees = await listWorktrees(folder)
  const at = trees.findIndex((t) => t.path === root)
  if (at < 0) return undefined
  return withoutNested(await changeSet(root, trees[at].branch, at === 0, mode, sessionBase(root)), trees)
}

// One session's changes (scopes.ts) start from the repos its edited files are in.
// Which git repo each file is in: repo root -> paths inside it; files in no repo go to outside.
export async function reposOf(files: string[]): Promise<{ byRoot: Map<string, Set<string>>; outside: string[] }> {
  const byRoot = new Map<string, Set<string>>()
  const outside: string[] = []
  for (const f of files) {
    // The nearest folder that still exists (the file, or its folder, may have been deleted since).
    let dir = dirname(f)
    while (!existsSync(dir) && dir !== dirname(dir)) dir = dirname(dir)
    const root = await tryGit(dir, ['rev-parse', '--show-toplevel'])
    if (!root) { outside.push(f); continue }
    // git reports real paths (/private/var..., C:/Users/longname), Claude Code may not (/var..., C:\Users\LONGNA~1).
    const rel = relativePath(root, join(realpathSync.native(dir), f.slice(dir.length)))
    if (!byRoot.has(root)) byRoot.set(root, new Set())
    byRoot.get(root)!.add(rel)
  }
  return { byRoot, outside }
}


// The repos these folders sit in (folders that no longer exist, or are not in a repo, are skipped).
export async function rootsOf(dirs: string[]): Promise<string[]> {
  const roots = new Set<string>()
  for (const d of dirs) {
    if (!existsSync(d)) continue
    const root = await tryGit(d, ['rev-parse', '--show-toplevel'])
    if (root) roots.add(root)
  }
  return [...roots]
}

// The diff for one file of a change set: the set's ref (merge-base or HEAD) against the file on disk.
export async function setFileDiff(set: ChangeSet, change: Change): Promise<FileDiff> {
  const res: FileDiff = { path: change.path, original: '', modified: '', binary: false, tooLarge: false }
  const old = change.status === 'untracked' || change.status === 'added' ? null : change.from ?? change.path
  const original = old ? await showAt(set.root, set.ref, old) : Buffer.alloc(0)
  const disk = join(set.root, change.path)
  const modified = change.status === 'deleted' ? Buffer.alloc(0) : set.to ? await showAt(set.root, set.to, change.path) : existsSync(disk) ? readFileSync(disk) : Buffer.alloc(0)
  if (original.length > MAX_BYTES || modified.length > MAX_BYTES) return { ...res, tooLarge: true }
  if (original.includes(0) || modified.includes(0)) return { ...res, binary: true }
  return { ...res, original: original.toString('utf8'), modified: modified.toString('utf8') }
}

// Through the git line, not blocking the app (SIGNOFF-60: it was a sync git per diff opened).
async function showAt(root: string, ref: string, path: string): Promise<Buffer> {
  try {
    return await runGitBytes(root, ['show', `${ref}:${path}`])
  } catch {
    return Buffer.alloc(0) // not at that ref: shown as an added file
  }
}
