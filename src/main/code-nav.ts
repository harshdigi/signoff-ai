// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { existsSync, statSync } from 'fs'
import { join, posix } from 'path'
import { ASK_EXCLUDED_DIRS, ASK_EXCLUDED_FILES, esc, insideRoot, readText, rootsWith, snake } from './code-search'
import { runGit, runGitLines } from './git-run'

// IDE navigation in a file view: go to definition, find references, and the Files tree.
// - No language server: definitions are found by pattern with git grep, then ranked (same file, the import it came
//   from, the Rails file for the name, same folder, the rest).
// - git grep reads tracked files only (--untracked took minutes on a large repo, see grepForAsk).
// - Every path from the window goes through insideRoot (as code:read does), so nothing outside the open folder's
//   repos is read.
export type CodeSpot = { root: string; path: string; line: number; text: string }
export type Found = { hits: CodeSpot[]; truncated: boolean }
export type DirEntry = { name: string; path: string; dir: boolean }

const MAX_DEFINITIONS = 30
const MAX_GREP_LINES = 500 // matching lines read before ranking
const MAX_REFERENCES = 200
const MAX_TEXT = 300
const MAX_IMPORT_HOPS = 3 // re-exports followed from the imported file (index.ts -> ./thing)

type Lang = 'ruby' | 'js' | 'other'
export const langOf = (path: string): Lang =>
  /\.(rb|rake|ru|gemspec)$|(^|\/)(Gemfile|Rakefile)$/.test(path) ? 'ruby' : /\.(m|c)?(ts|js)x?$/.test(path) ? 'js' : 'other'

export const isTestPath = (path: string): boolean => /(^|\/)(spec|specs|test|tests|__tests__)\/|_(spec|test)\.rb$|\.(test|spec)\.[cm]?[jt]sx?$/.test(path)

// Patterns that define `word`; written so they work both in git grep -P and in a JavaScript RegExp.
export function definitionPatterns(lang: Lang, word: string): string[] {
  const w = esc(word)
  if (lang === 'ruby') return [
    `^\\s*(class|module)\\s+([A-Z]\\w*::)*${w}\\b`,
    `^\\s*def\\s+(self\\.)?${w}[?!=]?(?![\\w?!=])`, // valid -> def valid?, approve -> def approve!
    ...(/^[A-Z]/.test(word) ? [`^\\s*${w}\\s*=(?![=~])`] : []),
    `^\\s*attr_(reader|writer|accessor)\\b.*:${w}\\b`,
    `^\\s*(scope|has_many|has_one|belongs_to|has_and_belongs_to_many|event)\\s+:${w}\\b`
  ]
  if (lang === 'js') return [
    `^\\s*(export\\s+)?(default\\s+)?(declare\\s+)?(abstract\\s+)?(async\\s+)?(class|interface|type|enum|namespace|function\\*?)\\s+${w}\\b`,
    `^\\s*(export\\s+)?(declare\\s+)?(const|let|var)\\s+${w}\\b\\s*[=:]`
  ]
  return [`\\b(def|func|fn|function|class|struct|interface|type|trait|enum|module)\\s+${w}\\b`]
}

const IDENT = /^[A-Za-z_$][\w$]*[?!]?$/
const linesOf = (text: string): string[] => text.split('\n')
const trim = (s: string): string => s.trim().slice(0, MAX_TEXT)

// Too large, binary or not a file: nothing to scan (null), the git grep still runs.
function readSource(real: string): string | null {
  try {
    return readText(real, real)
  } catch {
    return null
  }
}

// Lines of `text` matching any pattern.
function scan(text: string, patterns: string[]): { line: number; text: string }[] {
  const res = patterns.map((p) => new RegExp(p))
  return linesOf(text).flatMap((l, i) => (res.some((r) => r.test(l)) ? [{ line: i + 1, text: trim(l) }] : []))
}

// Pathspecs that leave out tests and vendored code, unless the file you are in is itself a test.
const excludes = (fromTest: boolean): string[] => fromTest
  ? ['vendor', 'node_modules', '.*'].map((d) => `:(exclude,glob)**/${d}/**`)
  : [...ASK_EXCLUDED_DIRS.map((d) => `:(exclude,glob)**/${d}/**`), ...ASK_EXCLUDED_FILES.map((f) => `:(exclude,glob)**/${f}`)]

const parseGrep = (root: string, lines: string[]): CodeSpot[] => lines
  .map((l) => /^(.*?):(\d+):(.*)$/.exec(l)).filter((m): m is RegExpExecArray => !!m)
  .map((m) => ({ root, path: m[1], line: Number(m[2]), text: trim(m[3]) }))

// ---- imports (TS / JS) --------------------------------------------------------------------------------------------
// Where `word` comes from in this file: the module it is imported from and its name there ('default' for a default
// import). Only relative imports are followed; package and tsconfig-path imports are left to the grep.
export function importOf(text: string, word: string): { from: string; name: string } | null {
  const w = esc(word)
  const stmt = /(?:import|export)\s+(?:type\s+)?([^;'"]*?)\s+from\s+['"]([^'"]+)['"]|(?:const|let|var)\s+([^;='"]*?)\s*=\s*require\(\s*['"]([^'"]+)['"]\s*\)/g
  for (const m of text.matchAll(stmt)) {
    const clause = (m[1] ?? m[3]).trim()
    const from = m[2] ?? m[4]
    const named = /\{([\s\S]*)\}/.exec(clause)?.[1] ?? ''
    for (const part of named.split(',').map((s) => s.trim().replace(/^type\s+/, ''))) {
      const as = new RegExp(`^([\\w$]+)\\s*(?:as|:)\\s*${w}$`).exec(part)
      if (as) return { from, name: as[1] }
      if (part === word) return { from, name: word }
    }
    const outside = clause.replace(/\{[\s\S]*\}/, '').split(',').map((s) => s.trim())
    if (outside.includes(word)) return { from, name: m[3] ? word : 'default' }
    if (outside.some((s) => new RegExp(`^\\*\\s+as\\s+${w}$`).test(s))) return { from, name: '*' }
  }
  return null
}

const EXTENSIONS = ['.ts', '.tsx', '.d.ts', '.js', '.jsx', '.mjs', '.cjs']
// './thing' from src/a/b.ts -> src/a/thing.ts, src/a/thing/index.ts, ... (the first file that exists).
export function resolveImport(root: string, fromPath: string, spec: string): string | null {
  if (!spec.startsWith('.')) return null
  const p = posix.normalize(posix.join(posix.dirname(fromPath), spec))
  if (p.startsWith('..')) return null
  const stem = p.replace(/\.(m|c)?js$/, '') // ESM TypeScript imports name the built file: './x.js' is x.ts
  const tries = [p, ...EXTENSIONS.map((e) => stem + e), ...EXTENSIONS.map((e) => `${p}/index${e}`)]
  return tries.find((t) => existsSync(join(root, t)) && statSync(join(root, t)).isFile()) ?? null
}

// The import followed to the line that defines the name, through re-exports (export { x } from / export * from).
async function followImport(allowed: string[], root: string, path: string, text: string, word: string): Promise<CodeSpot | null> {
  let at = importOf(text, word)
  let from = path
  for (let hop = 0; at && hop < MAX_IMPORT_HOPS; hop++) {
    const target = resolveImport(root, from, at.from)
    if (!target) return null
    const src = readSource(insideRoot(allowed, root, target))
    if (src === null) return null
    if (at.name === '*') return { root, path: target, line: 1, text: trim(linesOf(src)[0] ?? '') }
    const own = at.name === 'default'
      ? scan(src, ['^\\s*export\\s+default\\b'])
      : scan(src, definitionPatterns('js', at.name))
    if (own.length) return { root, path: target, ...own[0] }
    // Not defined here: a re-export names where it is, else the file itself is the best answer.
    const next = at.name === 'default' ? null : importOf(src, at.name) ?? reExportAll(src)
    if (!next) return { root, path: target, line: 1, text: trim(linesOf(src)[0] ?? '') }
    at = { from: next.from, name: next.name === '*' ? at.name : next.name }
    from = target
  }
  return null
}
const reExportAll = (src: string): { from: string; name: string } | null => {
  const m = /export\s+\*\s+from\s+['"]([^'"]+)['"]/.exec(src)
  return m ? { from: m[1], name: '*' } : null
}

// ---- go to definition ---------------------------------------------------------------------------------------------
// Rails autoload paths for the clicked name: Payments::Refund -> payments/refund.rb, then refund.rb.
export function railsFiles(lineText: string, word: string): string[] {
  if (!/^[A-Z]/.test(word)) return []
  const q = new RegExp(`((?:[A-Z]\\w*::)*)${esc(word)}\\b`).exec(lineText)
  const full = q?.[1] ? snake(q[1] + word) : null
  return [...new Set([full, snake(word)].filter((s): s is string => !!s))].map((s) => `${s}.rb`)
}

export async function findDefinitions(folder: string, root: string, path: string, rawWord: string, line: number): Promise<CodeSpot[]> {
  if (!IDENT.test(rawWord)) return []
  const word = rawWord.replace(/[?!]$/, '')
  const allowed = await rootsWith(folder, root)
  const text = readSource(insideRoot(allowed, root, path)) ?? ''
  const lang = langOf(path)
  const patterns = definitionPatterns(lang, word)
  const own = scan(text, patterns).map((h) => ({ root, path, ...h }))
  const imported = lang === 'js' ? await followImport(allowed, root, path, text, word) : null
  const { lines } = await runGitLines(root, ['grep', '-n', '-I', '--no-color', '-P', ...patterns.flatMap((p) => ['-e', p]), '--', '.', ...excludes(isTestPath(path))], MAX_GREP_LINES)
  const rails = lang === 'ruby' ? railsFiles(linesOf(text)[line - 1] ?? '', word) : []
  const folderOf = posix.dirname(path)
  const tier = (h: CodeSpot): number =>
    h.path === path ? 0
    : imported && h.path === imported.path ? 1
    : rails.some((f) => h.path === f || h.path.endsWith('/' + f)) ? 2 + rails.findIndex((f) => h.path.endsWith(f)) / 10 + (h.path.startsWith('app/') ? 0 : h.path.startsWith('lib/') ? 0.03 : 0.06)
    : posix.dirname(h.path) === folderOf ? 3
    : 4
  const seen = new Set<string>()
  const hits = [...own, ...(imported ? [imported] : []), ...parseGrep(root, lines)]
    .filter((h) => !seen.has(`${h.path}:${h.line}`) && !!seen.add(`${h.path}:${h.line}`))
    .sort((a, b) => tier(a) - tier(b) || a.path.length - b.path.length || a.line - b.line)
  // A class or module in the exact file Rails autoloads the name from (app/models/payment.rb for Payment) is the one
  // Ruby would use: go straight there, unless this file defines the name itself.
  // app/ first, then lib/.
  const inFile = (dir: string): CodeSpot[] => rails.length && !own.length
    ? hits.filter((h) => new RegExp(`^${dir}/${esc(rails[0])}$`).test(h.path) && /^(class|module)\b/.test(h.text)) : []
  const loaded = inFile('app/[^/]+').length ? inFile('app/[^/]+') : inFile('lib')
  return (loaded.length ? loaded : hits).slice(0, MAX_DEFINITIONS)
}

// ---- find references ----------------------------------------------------------------------------------------------
export async function findReferences(folder: string, root: string, path: string, rawWord: string): Promise<Found> {
  if (!IDENT.test(rawWord)) return { hits: [], truncated: false }
  insideRoot(await rootsWith(folder, root), root, path)
  const { lines, truncated } = await runGitLines(root, ['grep', '-n', '-I', '--no-color', '-w', '-F', '-e', rawWord.replace(/[?!]$/, '')], MAX_REFERENCES)
  return { hits: parseGrep(root, lines), truncated }
}

// ---- Files tree ---------------------------------------------------------------------------------------------------
// One folder's children: tracked files and new files git does not ignore, folders first, then by name.
// - Kept per (repo, folder) until the repo changes (forgetListings) or LIST_MAX_AGE_MS passes, in case a change event
//   is missed.
const LIST_MAX_AGE_MS = 60_000
const listings = new Map<string, { at: number; entries: DirEntry[] }>()

export function childrenOf(paths: string[], dir: string): DirEntry[] {
  const prefix = dir ? dir.replace(/\/$/, '') + '/' : ''
  const kids = new Map<string, boolean>()
  for (const p of paths) {
    if (!p.startsWith(prefix)) continue
    const rest = p.slice(prefix.length)
    const name = rest.split('/')[0]
    if (name) kids.set(name, kids.get(name) || rest.includes('/'))
  }
  return [...kids].map(([name, isDir]) => ({ name, path: prefix + name, dir: isDir }))
    .sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }))
}

export async function listDir(folder: string, root: string, dir: string): Promise<DirEntry[]> {
  insideRoot(await rootsWith(folder, root), root, dir)
  const key = `${root}\u0000${dir}`
  const hit = listings.get(key)
  if (hit && Date.now() - hit.at < LIST_MAX_AGE_MS) return hit.entries
  // --directory: a new folder git does not ignore is one entry, not every file in it.
  const out = await runGit(root, ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--directory', '--', dir ? `${dir.replace(/\/$/, '')}/` : '.'])
  const entries = childrenOf(out.split('\u0000').filter(Boolean), dir)
  listings.set(key, { at: Date.now(), entries })
  return entries
}

export function forgetListings(root: string): void {
  for (const k of listings.keys()) if (k.startsWith(`${root}\u0000`)) listings.delete(k)
}
