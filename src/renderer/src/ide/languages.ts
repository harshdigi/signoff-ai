// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { chosenLanguage, type FileTypes } from '../../../shared/file-types'
import { EXTRA_FILE_ENDINGS } from '../../../shared/language-servers'

// Editor language ids (VS Code's) by file extension, and for the language named on a Markdown code fence (```ruby).
// Once the editor services run, their registry answers first (every language VS Code ships, and add-ons' languages);
// this list covers the common ones before that, and fences.
const BY_EXT: Record<string, string> = {
  ts: 'typescript', tsx: 'typescriptreact', js: 'javascript', jsx: 'javascriptreact', mjs: 'javascript', cjs: 'javascript',
  json: 'json', md: 'markdown', css: 'css', scss: 'scss', html: 'html', erb: 'ruby', rb: 'ruby', rake: 'ruby',
  py: 'python', go: 'go', rs: 'rust', java: 'java', swift: 'swift', sql: 'sql', sh: 'shellscript',
  yml: 'yaml', yaml: 'yaml', xml: 'xml', php: 'php', cs: 'csharp', c: 'c', h: 'c', cpp: 'cpp', dockerfile: 'dockerfile'
}

// The editor services' own registry (editor-services.ts sets it once they run): a path's language, and a language
// named by its id or alias, and every language it has (for Settings → Languages → File types).
export type LanguageName = { id: string; name: string }
export type LanguageRegistry = { byPath(path: string): string | null; byName(name: string): string | null; all(): LanguageName[] }
let registry: LanguageRegistry | null = null
export const setLanguageRegistry = (r: LanguageRegistry): void => { registry = r }

// The languages a file type can be set to: the editor's own once it runs, else the common ones below.
export const languageChoices = (): LanguageName[] => registry?.all() ?? [...KNOWN].sort().map((id) => ({ id, name: id }))

// Your own file type choices (Settings → Languages; shared/file-types.ts): asked first for every path.
let fileTypes: FileTypes = {}
export const setFileTypes = (types: FileTypes): void => { fileTypes = types }

// Extensions an add-on's language claims (editor.registerLanguage); checked before the built-in list.
const FROM_ADDONS = new Map<string, string>()
export function addExtensionLanguage(ext: string, id: string): () => void {
  const key = ext.replace(/^\./, '').toLowerCase()
  FROM_ADDONS.set(key, id)
  return () => { if (FROM_ADDONS.get(key) === id) FROM_ADDONS.delete(key) }
}

export function languageOf(path: string): string {
  const name = path.split('/').pop()!.toLowerCase()
  const chosen = chosenLanguage(fileTypes, path)
  if (chosen) return chosen
  const fromAddon = FROM_ADDONS.get(name.split('.').pop() || '')
  if (fromAddon) return fromAddon
  const known = registry?.byPath(path)
  if (known && known !== 'plaintext') return known
  if (name === 'gemfile' || name === 'rakefile') return 'ruby'
  if (name === 'dockerfile') return 'dockerfile'
  const ending = name.split('.').pop() || ''
  return BY_EXT[ending] || EXTRA_FILE_ENDINGS.get(ending) || 'plaintext'
}

// A file's language for colouring, or null when the editor has none for it (the code then stays one colour).
export function languageForPath(path: string): string | null {
  const l = languageOf(path)
  return l === 'plaintext' ? null : l
}

const KNOWN = new Set([...Object.values(BY_EXT), 'diff', 'ini', 'makefile', 'perl', 'powershell', 'lua', 'r', 'dart', 'dotenv', 'bat'])
const ALIASES: Record<string, string> = { bash: 'shellscript', zsh: 'shellscript', shell: 'shellscript', console: 'shellscript', ts: 'typescript', js: 'javascript', rb: 'ruby', py: 'python', yml: 'yaml' }

// The fence's language as an editor id, or null when it names none the editor colours (the block then stays one colour).
export function fenceLanguage(fence: string): string | null {
  const f = fence.trim().toLowerCase()
  if (ALIASES[f]) return ALIASES[f]
  if (KNOWN.has(f)) return f
  return BY_EXT[f] ?? (f ? registry?.byName(f) ?? null : null)
}

// react-markdown marks a fenced block's language as class "language-<fence>"; inline code has none.
export function fencedLanguage(className: string | undefined): string | null {
  return /language-(\S+)/.exec(className ?? '')?.[1] ?? null
}
