// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
// Your own file type choices (SIGNOFF-63): which language a file opens as, by its ending or its whole name.
// - A key that starts with a dot is an ending (".jbuilder", ".spec.ts"); any other key is a whole file name ("Brewfile").
// - The value is an editor language id ("ruby"). Matching ignores upper and lower case.
// - A whole name wins over an ending; of two endings the longer wins.
export type FileTypes = Record<string, string>

// What the vscode-languages add-on set when you had chosen nothing: kept, so those files open as before.
export const DEFAULT_FILE_TYPES: FileTypes = { '.jbuilder': 'ruby', '.axlsx': 'ruby', '.envrc': 'shellscript' }
export const MAX_FILE_TYPES = 200
const KEY = /^[^\s/\\]{1,100}$/
const LANGUAGE = /^[A-Za-z0-9][A-Za-z0-9+#._-]{0,49}$/

// Why one row cannot be kept, or null.
export function fileTypeProblem(key: unknown, language: unknown): string | null {
  if (typeof key !== 'string' || !KEY.test(key) || key === '.') return 'a file type is an ending such as .jbuilder, or a file name such as Brewfile (no spaces or slashes)'
  if (typeof language !== 'string' || !LANGUAGE.test(language)) return `${key}: pick a language`
  return null
}

export function fileTypesProblem(v: unknown): string | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return 'file types must be a list of endings or names with a language each'
  const rows = Object.entries(v)
  if (rows.length > MAX_FILE_TYPES) return `at most ${MAX_FILE_TYPES} file types`
  for (const [key, language] of rows) {
    const bad = fileTypeProblem(key, language)
    if (bad) return bad
  }
  return null
}

// The language you chose for this path, or null when no row matches.
export function chosenLanguage(types: FileTypes, path: string): string | null {
  const name = (path.split('/').pop() ?? path).toLowerCase()
  const lower = new Map(Object.entries(types).map(([k, id]) => [k.toLowerCase(), id]))
  const whole = lower.get(name)
  if (whole && !name.startsWith('.')) return whole
  const parts = name.split('.')
  // "a.spec.ts": .spec.ts, then .ts. A dot file (".envrc") is its own ending.
  for (let i = 1; i < parts.length; i++) {
    const hit = lower.get(`.${parts.slice(i).join('.')}`)
    if (hit) return hit
  }
  return null
}

// What an add-on kept as its "extensions" setting, as file types: the rows that are well formed, and how many were
// not. null: it is not a list of rows at all (nothing can be taken over).
export function fileTypesFrom(stored: unknown): { types: FileTypes; dropped: number } | null {
  if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return null
  const rows = Object.entries(stored)
  const good = rows.filter(([key, language]) => fileTypeProblem(key, language) === null).slice(0, MAX_FILE_TYPES) as [string, string][]
  return { types: Object.fromEntries(good), dropped: rows.length - good.length }
}
