// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { basename, dirname, join, realpathSync, sep } from '../shared/path'
import { chmodSync, existsSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'fs'
import { randomBytes } from 'crypto'
import { isInside } from '../shared/system-paths'
import { findOnPath } from './headless'
import { isPersonalFolder } from './private-folders'
import { isAppWorktree } from '../shared/worktree-place'
import { tryGit } from './workspace'
import { lineOf, runGitLines, runLines } from './git-run'

// Code search (Search tab): file names and file contents in the git repos of the open folder.
// - Repos: the folder's own repo, else each repo directly inside it (a folder of repos).
// - git ls-files / git grep: skips .gitignore'd files, includes new files not committed yet.
// - Folders that are not repos are not searched.
export type FileHit = { root: string; path: string }
export type LineHit = { root: string; path: string; line: number; text: string }
export type CodeQuery = { q: string; regex?: boolean; caseSensitive?: boolean; word?: boolean; include?: string }
export type Found<T> = { hits: T[]; truncated: boolean }

const MAX_FILES = 200
const MAX_LINES = 500
const MAX_TEXT = 300 // characters kept per matching line
const MAX_READ = 2 * 1024 * 1024

export async function reposIn(folder: string): Promise<string[]> {
  const top = await tryGit(folder, ['rev-parse', '--show-toplevel'])
  if (top) return [top]
  return readdirSync(folder, { withFileTypes: true })
    .filter((d) => d.isDirectory() && !isPersonalFolder(join(folder, d.name)) && existsSync(join(folder, d.name, '.git')))
    .map((d) => join(folder, d.name))
}

// "*.rb, app/" -> git pathspecs. Empty means the whole repo.
const pathspecs = (include?: string): string[] => (include ?? '').split(',').map((s) => s.trim()).filter(Boolean)

// Search runs git in every repo of the folder (33 in one real folder: 66 processes at once, all cores for seconds,
// before SIGNOFF-60). Now:
// - every process goes through the git line (git-run.ts), SEARCH_REPOS_AT_ONCE repos at a time for a whole query, so
//   one place always stays free for the rest of the app (measured on 33 repos: 2 at a time 13 s, 3 at a time 10.5 s);
// - git grep uses GREP_THREADS threads per repo, not one per core;
// - a new search of the same kind stops the one before it (newSearch): its processes are killed, its turns given up.
const SEARCH_REPOS_AT_ONCE = 3
const GREP_THREADS = ['-c', 'grep.threads=2']

const searches = new Map<string, AbortController>()
export function newSearch(kind: 'files' | 'lines'): AbortSignal {
  searches.get(kind)?.abort(new Error('replaced by a newer search'))
  const mine = new AbortController()
  searches.set(kind, mine)
  return mine.signal
}

// One line for both kinds of search, so a query (file names and lines together) never runs more repos at once.
const searchLine = lineOf(SEARCH_REPOS_AT_ONCE)
const eachRepo = <T>(roots: string[], signal: AbortSignal | undefined, read: (root: string) => Promise<T>): Promise<T[]> =>
  Promise.all(roots.map((root) => searchLine(() => read(root), signal)))

// File names: every word must appear in the path; matches in the file name rank first.
export async function findFiles(folder: string, q: string, include?: string, signal?: AbortSignal): Promise<Found<FileHit>> {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return { hits: [], truncated: false }
  const roots = await reposIn(folder)
  const all = await eachRepo(roots, signal, async (root) => {
    const { lines } = await runGitLines(root, ['ls-files', '--cached', '--others', '--exclude-standard', '--', ...pathspecs(include)], 200_000, signal)
    return lines.filter((p) => words.every((w) => p.toLowerCase().includes(w))).map((path) => ({ root, path }))
  })
  const name = (p: string): string => p.slice(p.lastIndexOf('/') + 1).toLowerCase()
  const hits = all.flat().sort((a, b) => Number(!words.some((w) => name(a.path).includes(w))) - Number(!words.some((w) => name(b.path).includes(w))) || a.path.length - b.path.length)
  return { hits: hits.slice(0, MAX_FILES), truncated: hits.length > MAX_FILES }
}

// Lines in files (git grep): fixed text unless regex; case-insensitive unless asked.
// - Regex is Perl-style (-P), so \w, \d and lookaheads work as in most editors.
export async function grep(folder: string, o: CodeQuery, signal?: AbortSignal): Promise<Found<LineHit>> {
  if (!o.q) return { hits: [], truncated: false }
  const roots = await reposIn(folder)
  const args = [...GREP_THREADS, 'grep', '-n', '-I', '--untracked', '--no-color', o.regex ? '-P' : '-F', ...(o.caseSensitive ? [] : ['-i']), ...(o.word ? ['-w'] : []), '-e', o.q, '--', ...pathspecs(o.include)]
  const per = await eachRepo(roots, signal, async (root) => {
    const { lines, truncated } = await runGitLines(root, args, MAX_LINES, signal)
    const hits = lines.map((l): LineHit | null => {
      const m = /^(.*?):(\d+):(.*)$/.exec(l)
      return m ? { root, path: m[1], line: Number(m[2]), text: m[3].slice(0, MAX_TEXT) } : null
    }).filter((h): h is LineHit => !!h)
    return { hits, truncated }
  })
  const hits = per.flatMap((p) => p.hits)
  return { hits: hits.slice(0, MAX_LINES), truncated: hits.length > MAX_LINES || per.some((p) => p.truncated) }
}

// ---- Ask Claude's code search (Map β search) -----------------------------------------------------------------------
// Lines matching any of the patterns (regex, case ignored) in one checkout, tests and vendored code left out.
// - ripgrep when it is installed; else git grep over tracked files only (--untracked took minutes on a large repo).
export type AskGrep = { tool: 'rg' | 'git grep'; hits: { path: string; line: number; text: string }[]; truncated: boolean }
export const ASK_EXCLUDED_DIRS = ['spec', 'specs', 'test', 'tests', '__tests__', 'api-tests', 'features', 'e2e', 'fixtures', 'factories', 'vendor', 'node_modules', 'log', 'tmp', 'coverage', '.*']
export const ASK_EXCLUDED_FILES = ['*_spec.rb', '*_test.rb', '*.test.*', '*.spec.*', '*.min.js', '*.lock', '*.md']
const ASK_PER_FILE = 30 // matching lines read per file
const ASK_MAX_LINES = 5000 // matching lines read in all
export async function grepForAsk(root: string, patterns: string[], rg = findOnPath('rg')): Promise<AskGrep> {
  if (!patterns.length) return { tool: rg ? 'rg' : 'git grep', hits: [], truncated: false }
  const each = patterns.flatMap((p) => ['-e', p])
  const { lines, truncated } = rg
    ? await runLines(rg, root, ['-n', '-i', '--no-heading', '--no-messages', '--color', 'never', '--max-count', String(ASK_PER_FILE), '--max-filesize', '1M',
      ...[...ASK_EXCLUDED_DIRS.map((d) => `!**/${d}/**`), ...ASK_EXCLUDED_FILES.map((f) => `!${f}`)].flatMap((g) => ['-g', g]), ...each, '.'], ASK_MAX_LINES)
    : await runGitLines(root, ['grep', '-n', '-I', '-i', '-P', '--no-color', '--max-count', String(ASK_PER_FILE), ...each, '--', '.',
      ...ASK_EXCLUDED_DIRS.map((d) => `:(exclude,glob)**/${d}/**`), ...ASK_EXCLUDED_FILES.map((f) => `:(exclude,glob)**/${f}`)], ASK_MAX_LINES)
  const hits = lines.map((l) => /^(?:\.\/)?(.*?):(\d+):(.*)$/.exec(l)).filter((m): m is RegExpExecArray => !!m)
    .map((m) => ({ path: m[1], line: Number(m[2]), text: m[3].slice(0, MAX_TEXT) }))
  return { tool: rg ? 'rg' : 'git grep', hits, truncated }
}

// Roots a file may be read from: the open folder's repos, plus their worktrees inside the folder and the ones the app
// made for team and subtask sessions (worktree-place.ts; the new place is outside the folder).
// - Reading them runs git in every repo (33 repos: 0.2 s for each file opened), so the list is kept while nothing
//   says it changed: a repo watch event (forgetAllowedRoots), a repo added to or removed from the folder, a worktree
//   added or removed (rootsStamp); and for ROOTS_MAX_AGE_MS at most.
// - A root missing from the kept list is looked for in a fresh one (rootsWith).
// - A removed worktree may stay in the list until then; its files are gone by then.
const ROOTS_MAX_AGE_MS = 30_000
type KeptRoots = { folder: string; at: number; list: Promise<string[]>; repos: string[] | null; stamp: string } // repos: null while it is read
let keptRoots: KeptRoots | null = null
// Changes when the folder gains or loses an entry, or a repo gains or loses a worktree. No git: a few file stats.
const rootsStamp = (folder: string, repos: string[]): string =>
  [folder, ...repos.map((r) => join(r, '.git', 'worktrees'))].map((p) => statSync(p, { throwIfNoEntry: false })?.mtimeMs ?? 0).join(':')
export function allowedRoots(folder: string): Promise<string[]> {
  const k = keptRoots
  if (k && k.folder === folder && Date.now() - k.at < ROOTS_MAX_AGE_MS && (!k.repos || k.stamp === rootsStamp(folder, k.repos))) return k.list
  const mine: KeptRoots = { folder, at: Date.now(), repos: null, stamp: '', list: Promise.resolve([]) }
  mine.list = (async () => {
    const repos = await reposIn(folder)
    const stamp = rootsStamp(folder, repos) // taken first: a worktree added while git runs makes the list stale
    const trees = await Promise.all(repos.map(async (r) => ((await tryGit(r, ['worktree', 'list', '--porcelain'])) ?? '')
      .split('\n').filter((l) => l.startsWith('worktree ')).map((l) => l.slice(9)).filter((p) => isInside(folder, p) || isAppWorktree(p))))
    Object.assign(mine, { repos, stamp })
    return [...new Set([...repos, ...trees.flat()])]
  })()
  keptRoots = mine
  mine.list.catch(() => { if (keptRoots === mine) keptRoots = null }) // a failed read is not kept
  return mine.list
}
export const forgetAllowedRoots = (): void => { keptRoots = null }
export async function rootsWith(folder: string, root: string): Promise<string[]> {
  const kept = await allowedRoots(folder)
  if (kept.includes(root)) return kept
  forgetAllowedRoots()
  return allowedRoots(folder)
}

// The real path of a file or folder in one of the allowed roots (the root itself included). Every IPC that reads or
// shows a path from the window goes through here; symlinks pointing out of the repo are refused.
export function insideRoot(roots: string[], root: string, path: string): string {
  if (!roots.includes(root)) throw new Error(`not a repo of the open folder: ${root}`)
  const real = realpathSync(join(root, path))
  const top = realpathSync(root)
  if (real !== top && !real.startsWith(top + sep)) throw new Error(`outside the repo: ${path}`)
  return real
}
export const repoPath = async (folder: string, root: string, path: string): Promise<string> => insideRoot(await rootsWith(folder, root), root, path)

// A file's text for viewing: not too large, not binary.
export function readText(real: string, path: string): string {
  if (statSync(real).size > MAX_READ) throw new Error(`${path} is larger than 2 MB; open it in your editor`)
  const text = readFileSync(real, 'utf8')
  if (text.includes('\u0000')) throw new Error(`${path} is a binary file`)
  return text
}

// A file to view: only inside one of those roots.
export const readCode = async (folder: string, root: string, path: string): Promise<string> => readText(await repoPath(folder, root, path), path)

// Saves an edited file from the file view (SIGNOFF-59 step 4). Only a file that already exists in one of the roots,
// that opens as text, with text under 2 MB. Written atomically: a temp file beside it, given the file's mode, renamed
// over it. A symlink inside the repo keeps pointing at the file (the real path is written).
export function writeText(real: string, path: string, text: string): void {
  readText(real, path) // refuses a binary or oversize file on disk
  if (Buffer.byteLength(text, 'utf8') > MAX_READ) throw new Error(`${path} would be larger than 2 MB; not saved`)
  if (text.includes('\u0000')) throw new Error(`${path}: the text has a NUL character; not saved`)
  const mode = statSync(real).mode & 0o7777
  const temp = join(dirname(real), `.${basename(real)}.${randomBytes(6).toString('hex')}.signoff-save`)
  try {
    writeFileSync(temp, text, { mode })
    chmodSync(temp, mode) // the umask may have narrowed it
    renameSync(temp, real)
  } catch (e) {
    rmSync(temp, { force: true })
    throw e
  }
}
export const writeCode = async (folder: string, root: string, path: string, text: string): Promise<void> => writeText(await repoPath(folder, root, path), path, text)

// ---- code references (chat, decisions, reviews) -----------------------------------------------------------------
// `app/x.rb:12`, `Foo::Bar#baz`, `DEFAULT_REGION`, `fetch_customer!`, `invoice_matrix_spec`: where it is.
// - Looked for in `roots` in order (the session's own repo or worktree first), so the same name in another repo loses.
// - Definitions are found by pattern (Ruby and TypeScript): def / class / module / CONST = / function / const.
//   Not a parser: a name defined twice may point at either; the owner (Foo in Foo#bar) breaks ties by file path.
export type CodeRef = { root: string; path: string; line: number }

const PATH = /^([\w./-]+\.[A-Za-z]{1,6})(?::(\d+)(?:-\d+)?)?$/
export const esc = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
export const snake = (s: string): string => s.replace(/::/g, '/').replace(/([a-z\d])([A-Z])/g, '$1_$2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1_$2').toLowerCase()

// prefer: path parts that pick between several hits, most specific first ("billing/order_processor", then "order_processor").
async function grepFirst(roots: string[], pattern: string, prefer: string[]): Promise<CodeRef | null> {
  for (const root of roots) {
    const { lines } = await runGitLines(root, ['grep', '-n', '-I', '--untracked', '--no-color', '-P', '-e', pattern], 50)
    const hits = lines.map((l) => /^(.*?):(\d+):/.exec(l)).filter((m): m is RegExpExecArray => !!m).map((m) => ({ root, path: m[1], line: Number(m[2]) }))
    if (!hits.length) continue
    const owned = prefer.map((p) => hits.find((h) => h.path.includes(p))).find(Boolean)
    const best = owned || hits.find((h) => !/(^|\/)(spec|test|__tests__)\//.test(h.path)) || hits[0]
    return best
  }
  return null
}

export async function resolveRef(roots: string[], ref: string): Promise<CodeRef | null> {
  const r = ref.trim().replace(/^`|`$/g, '')
  const p = PATH.exec(r)
  if (p) {
    const line = p[2] ? Number(p[2]) : 1
    for (const root of roots) if (existsSync(join(root, p[1])) && statSync(join(root, p[1])).isFile()) return { root, path: p[1], line }
    // A path given from a subfolder, or only its tail: the shortest tracked path that ends with it.
    for (const root of roots) {
      const { lines } = await runGitLines(root, ['ls-files', '--cached', '--others', '--exclude-standard'], 200_000)
      const hit = lines.filter((f) => f === p[1] || f.endsWith('/' + p[1])).sort((a, b) => a.length - b.length)[0]
      if (hit) return { root, path: hit, line }
    }
    return null
  }
  // A file named without its extension: some_matrix_spec -> spec/.../some_matrix_spec.rb
  if (/^[a-z0-9_]+_(spec|test)$/.test(r)) {
    for (const root of roots) {
      const { lines } = await runGitLines(root, ['ls-files', '--cached', '--others', '--exclude-standard'], 200_000)
      const hit = lines.find((f) => f.slice(f.lastIndexOf('/') + 1).replace(/\.[^.]+$/, '') === r)
      if (hit) return { root, path: hit, line: 1 }
    }
    return null
  }
  const parts = r.split(/::|#|\./).filter(Boolean)
  const name = parts[parts.length - 1]
  if (!name || !/^[A-Za-z_][A-Za-z0-9_]*[?!]?$/.test(name)) return null
  // Foo::Bar#baz is defined in .../foo/bar.rb; try the whole namespace path, then the last part.
  const full = parts.length > 1 ? snake(parts.slice(0, -1).join('::')) : null
  const owner = full ? [...new Set([full, full.split('/').pop()!])] : []
  const n = esc(name)
  if (/^[A-Z][A-Z0-9_]+$/.test(name)) return grepFirst(roots, `^\\s*(?:export\\s+)?(?:const\\s+)?${n}\\s*=`, owner)
  if (/^[A-Z]/.test(name)) return grepFirst(roots, `^\\s*(?:export\\s+)?(?:(?:class|module|interface|type|enum)\\s+(?:[A-Z]\\w*::)*${n}\\b|function\\s+${n}\\b)`, [snake(name)])
  return grepFirst(roots, `^\\s*(?:def\\s+(?:self\\.)?${n}(?![\\w?!])|(?:export\\s+)?(?:async\\s+)?function\\s+${n}\\b|(?:export\\s+)?const\\s+${n}\\s*=)`, owner)
}
