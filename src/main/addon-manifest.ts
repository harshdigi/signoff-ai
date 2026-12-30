// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { basename, isAbsolute, join, realpathSync, relative, sep } from '../shared/path'
import { createHash } from 'crypto'
import { existsSync, readdirSync, readFileSync, statSync } from 'fs'
import { ADDON_PERMISSIONS, SUPPORTED_API_VERSIONS, type AddonManifest, type AddonPermission, type DataContributions, type LanguageFile, type LanguageServerSpec, type ThemeFile } from '../shared/addon-api'

// addon.json, checked strictly: a bad one is not loaded and the Add-ons view shows why.
export const MANIFEST = 'addon.json'
export const ID_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/
// Folders in the add-ons folder that are not add-ons: the guide's examples (addon-guide.ts).
export const NOT_ADDONS = ['examples']
const ENTRY_PATTERN = /\.(m?js)$/
const MAX_LANGUAGE_SERVERS = 10
// Data files (contributes): JSON only, inside the folder, small enough to read whole.
export const MAX_DATA_FILE_BYTES = 2 * 1024 * 1024
const MAX_DATA_FILES = { themes: 20, iconThemes: 5, languages: 100 }
// Programs that run whatever their arguments say: never a language server (audit M8).
export const SHELL_COMMANDS = ['sh', 'bash', 'zsh', 'fish', 'dash', 'ksh', 'csh', 'tcsh', 'env', 'sudo', 'osascript', 'nohup', 'xargs', 'eval', 'exec']

// The add-on folders in `dir`: every folder but dot folders and NOT_ADDONS, sorted.
export function addonFolders(dir: string): string[] {
  if (!existsSync(dir)) return []
  return readdirSync(dir).filter((n) => !n.startsWith('.') && !NOT_ADDONS.includes(n) && statSync(join(dir, n)).isDirectory()).sort()
}

export type ManifestCheck = { ok: true; manifest: AddonManifest } | { ok: false; reason: string }

// True when `file` is `dir` itself or inside it (no ../ escape). Both should be absolute.
export function inside(dir: string, file: string): boolean {
  const rel = relative(dir, file)
  return rel === '' || (!rel.startsWith('..' + sep) && rel !== '..' && !isAbsolute(rel))
}

export function readManifest(folder: string, folderName: string): ManifestCheck {
  const file = join(folder, MANIFEST)
  if (!existsSync(file)) return { ok: false, reason: `no ${MANIFEST}` }
  let raw: unknown
  try {
    raw = JSON.parse(readFileSync(file, 'utf8'))
  } catch (e) {
    return { ok: false, reason: `${MANIFEST} is not valid JSON: ${(e as Error).message}` }
  }
  return checkManifest(raw, folder, folderName)
}

export function checkManifest(raw: unknown, folder: string, folderName: string): ManifestCheck {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, reason: `${MANIFEST} must be an object` }
  const m = raw as Record<string, unknown>
  const str = (k: string): string | null => (typeof m[k] === 'string' && (m[k] as string).trim() ? (m[k] as string) : null)
  const id = str('id')
  if (!id || !ID_PATTERN.test(id)) return { ok: false, reason: 'id must be a slug: lowercase letters, digits and dashes' }
  if (NOT_ADDONS.includes(id)) return { ok: false, reason: `"${id}" is reserved: pick another id` }
  if (id !== folderName) return { ok: false, reason: `id "${id}" must match its folder name "${folderName}"` }
  for (const k of ['name', 'version']) if (!str(k)) return { ok: false, reason: `${k} is missing` }
  // No entry at all: a data-only add-on. An entry that is there must be a real file name.
  if (m.entry !== undefined && !str('entry')) return { ok: false, reason: 'entry is missing' }
  if (typeof m.description !== 'string') return { ok: false, reason: 'description is missing' }
  if (typeof m.api !== 'number' || !SUPPORTED_API_VERSIONS.includes(m.api)) return { ok: false, reason: `api ${String(m.api)} is not supported (this app supports ${SUPPORTED_API_VERSIONS.join(', ')})` }
  if (!Array.isArray(m.permissions) || !m.permissions.every((p) => typeof p === 'string')) return { ok: false, reason: 'permissions must be a list of names' }
  const unknown = (m.permissions as string[]).filter((p) => !(ADDON_PERMISSIONS as readonly string[]).includes(p))
  if (unknown.length) return { ok: false, reason: `unknown permission ${unknown.join(', ')}` }
  const entry = str('entry')
  if (entry) {
    if (!ENTRY_PATTERN.test(entry)) return { ok: false, reason: 'entry must be a .js or .mjs file' }
    const bad = fileProblem(folder, entry, 'entry')
    if (bad) return { ok: false, reason: bad }
  }
  const permissions = [...new Set(m.permissions as AddonPermission[])]
  const servers = checkLanguageServers(m.languageServers, permissions)
  if (typeof servers === 'string') return { ok: false, reason: servers }
  const contributes = checkContributes(m.contributes, folder)
  if (typeof contributes === 'string') return { ok: false, reason: contributes }
  if (!entry) {
    // Data-only: nothing runs, so there is nothing a permission could be for.
    if (!contributes) return { ok: false, reason: 'entry is missing (an add-on without code needs contributes)' }
    if (permissions.length || servers) return { ok: false, reason: 'an add-on without an entry is data only: it cannot ask for permissions or language servers' }
  }
  return {
    ok: true,
    manifest: {
      id, name: str('name')!, version: str('version')!, api: m.api, ...(entry ? { entry } : {}), permissions, description: m.description,
      ...(servers ? { languageServers: servers } : {}), ...(contributes ? { contributes } : {})
    }
  }
}

// Why a file named in addon.json cannot be used, or null. `what` names it in the reason ("entry", "theme dark.json").
function fileProblem(folder: string, rel: string, what: string): string | null {
  const file = join(folder, rel)
  if (isAbsolute(rel) || !inside(folder, file)) return `${what} must be inside the add-on folder`
  if (!existsSync(file) || !statSync(file).isFile()) return `${what === 'entry' ? `entry ${rel}` : what} does not exist`
  // A link inside the folder that points out of it is an escape too.
  if (!inside(realpathSync(folder), realpathSync(file))) return `${what} must be inside the add-on folder`
  return null
}

// contributes: JSON files in the add-on's folder. A string is the reason it is refused; null when there is none.
function checkContributes(raw: unknown, folder: string): DataContributions | null | string {
  if (raw === undefined) return null
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return 'contributes must be an object'
  const c = raw as Record<string, unknown>
  const unknown = Object.keys(c).filter((k) => !(k in MAX_DATA_FILES))
  if (unknown.length) return `contributes: unknown kind ${unknown.join(', ')}`
  const isText = (v: unknown): v is string => typeof v === 'string' && v.trim() !== ''
  const list = (k: keyof typeof MAX_DATA_FILES): Record<string, unknown>[] | string => {
    const v = c[k] ?? []
    if (!Array.isArray(v) || v.length > MAX_DATA_FILES[k] || !v.every((x) => x && typeof x === 'object' && !Array.isArray(x))) return `contributes.${k} must be a list of at most ${MAX_DATA_FILES[k]} objects`
    return v as Record<string, unknown>[]
  }
  const dataFile = (rel: unknown, what: string): string | null => {
    if (!isText(rel)) return `${what}: path is missing`
    if (!rel.endsWith('.json')) return `${what} must be a .json file`
    const bad = fileProblem(folder, rel, what)
    if (bad) return bad
    return statSync(join(folder, rel)).size > MAX_DATA_FILE_BYTES ? `${what} is larger than ${MAX_DATA_FILE_BYTES / 1024 / 1024} MB` : null
  }
  const themes = list('themes')
  if (typeof themes === 'string') return themes
  const outThemes: ThemeFile[] = []
  for (const t of themes) {
    if (!isText(t.name)) return 'contributes.themes: name is missing'
    if (t.use !== undefined && t.use !== 'dark' && t.use !== 'light') return `theme ${t.name}: use must be "dark" or "light"`
    const bad = dataFile(t.path, `theme ${t.name}`)
    if (bad) return bad
    outThemes.push({ name: t.name, path: t.path as string, ...(t.use ? { use: t.use } : {}) })
  }
  const iconThemes = list('iconThemes')
  if (typeof iconThemes === 'string') return iconThemes
  for (const t of iconThemes) {
    const bad = dataFile(t.path, 'icon theme')
    if (bad) return bad
  }
  const languages = list('languages')
  if (typeof languages === 'string') return languages
  const outLanguages: LanguageFile[] = []
  for (const l of languages) {
    if (!isText(l.id)) return 'contributes.languages: id is missing'
    if (!Array.isArray(l.extensions) || !l.extensions.every(isText)) return `language ${l.id}: extensions must be a list of file endings`
    if (l.filenames !== undefined && (!Array.isArray(l.filenames) || !l.filenames.every(isText))) return `language ${l.id}: filenames must be a list of file names`
    const g = l.grammar as Record<string, unknown> | undefined
    if (g !== undefined) {
      if (!g || typeof g !== 'object' || !isText(g.scopeName)) return `language ${l.id}: grammar needs a scopeName`
      const bad = dataFile(g.path, `grammar of ${l.id}`)
      if (bad) return bad
    }
    if (l.configuration !== undefined) {
      const bad = dataFile(l.configuration, `configuration of ${l.id}`)
      if (bad) return bad
    }
    outLanguages.push({
      id: l.id, extensions: l.extensions as string[], ...(l.filenames ? { filenames: l.filenames as string[] } : {}),
      ...(g ? { grammar: { scopeName: g.scopeName as string, path: g.path as string } } : {}), ...(l.configuration ? { configuration: l.configuration as string } : {})
    })
  }
  if (!outThemes.length && !iconThemes.length && !outLanguages.length) return 'contributes is empty'
  return {
    ...(outThemes.length ? { themes: outThemes } : {}),
    ...(iconThemes.length ? { iconThemes: iconThemes.map((t) => ({ path: t.path as string })) } : {}),
    ...(outLanguages.length ? { languages: outLanguages } : {})
  }
}

// languageServers: a short list of { id, languages, command, args }; only with process.spawn. A string is the reason it is refused.
function checkLanguageServers(raw: unknown, permissions: AddonPermission[]): LanguageServerSpec[] | null | string {
  if (raw === undefined) return null
  if (!permissions.includes('process.spawn')) return 'languageServers needs permission process.spawn'
  if (!Array.isArray(raw) || raw.length > MAX_LANGUAGE_SERVERS) return `languageServers must be a list of at most ${MAX_LANGUAGE_SERVERS}`
  const isText = (v: unknown): v is string => typeof v === 'string' && v.trim() !== ''
  const out: LanguageServerSpec[] = []
  for (const s of raw as Record<string, unknown>[]) {
    if (!s || typeof s !== 'object') return 'each language server must be an object'
    if (!isText(s.id) || !ID_PATTERN.test(s.id)) return 'a language server id must be a slug'
    if (out.some((o) => o.id === s.id)) return `language server ${s.id} is listed twice`
    if (!Array.isArray(s.languages) || !s.languages.length || !s.languages.every(isText)) return `language server ${s.id}: languages must be a list of language ids`
    if (!isText(s.command)) return `language server ${s.id}: command is missing`
    // A name looked up on PATH, or one absolute path: ./x and bin/x would run a file of whatever repo is open.
    if (s.command.includes('/') && !isAbsolute(s.command)) return `language server ${s.id}: command must be a program name or an absolute path, not a relative path`
    if (SHELL_COMMANDS.includes(basename(s.command))) return `language server ${s.id}: ${basename(s.command)} runs whatever it is given; name the language server itself`
    if (s.args !== undefined && (!Array.isArray(s.args) || !s.args.every((a) => typeof a === 'string'))) return `language server ${s.id}: args must be a list of strings`
    out.push({ id: s.id, languages: s.languages as string[], command: s.command, args: (s.args as string[] | undefined) ?? [] })
  }
  return out
}

// A server's program in one line, for lists and messages: the command and its arguments.
export const programLine = (s: LanguageServerSpec): string => [s.command, ...s.args].join(' ')

// What an approval is about, as one value: everything in addon.json but the version and the description. A change
// here always asks again, also for an add-on whose code changes you chose to trust (addon-approvals.ts).
export function manifestKey(m: AddonManifest): string {
  const about = { id: m.id, name: m.name, api: m.api, entry: m.entry ?? null, permissions: [...m.permissions].sort(), languageServers: m.languageServers ?? [], contributes: m.contributes ?? null }
  return createHash('sha256').update(JSON.stringify(about)).digest('hex')
}

// The folder's content as a hash (full SHA-256: approvals are bound to it): file names and bytes, in a fixed order.
export const EVERY_FILE = (): boolean => false
export const folderHash = (folder: string): string => folderHashWith(folder, null, EVERY_FILE).hash

// The same hash, and the bytes of one file (a path inside the folder, with /) exactly as they went into it. A file
// served this way is the file that was hashed: nothing can be swapped in between the check and the read.
// skip: file names left out of the hash (first-party-addons.ts leaves out Finder's own files; approvals skip nothing).
export function folderHashWith(folder: string, want: string | null, skip: (name: string) => boolean): { hash: string; bytes: Buffer | null } {
  const h = createHash('sha256')
  let bytes: Buffer | null = null
  const walk = (dir: string, rel: string): void => {
    for (const n of readdirSync(dir).sort()) {
      if (skip(n)) continue
      const p = join(dir, n)
      const r = rel ? `${rel}/${n}` : n
      if (statSync(p).isDirectory()) walk(p, r)
      else {
        const data = readFileSync(p)
        if (r === want) bytes = data
        h.update(r).update('\0').update(data).update('\0')
      }
    }
  }
  walk(folder, '')
  return { hash: h.digest('hex'), bytes }
}
