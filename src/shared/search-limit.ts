// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { join, resolve } from './path'
import { isInside } from './system-paths'

// Claude searches inside the open project, not through your whole home folder (SIGNOFF-83).
// - macOS asks about Desktop, Documents, Downloads, Music and Photos when a search enters them, in the app's name.
// - It reads the usual search commands. A script that walks folders in its own way is not seen, and macOS then asks.
// - Allowed: anything inside the project, a folder you named in the chat, and a look at one folder's own names.
const PERSONAL = ['Desktop', 'Documents', 'Downloads', 'Library', 'Movies', 'Music', 'Pictures']
const MEDIA = ['Movies', 'Music', 'Pictures']
// These take what to look for first, then where.
const SEEKERS = new Set(['fd', 'rg', 'ag', 'ack'])
const GREPS = new Set(['grep', 'egrep', 'fgrep'])
const BEFORE = new Set(['sudo', 'time', 'command', 'nice', 'nohup', 'exec', 'env', 'then', 'do', 'else', '!', '{'])

export type SearchAsk = { tool: string; input: Record<string, unknown>; cwd: string; home: string }

// The words of each simple command. Quotes are taken off; a command inside $( ) or backticks counts as its own.
export function commandsOf(script: string): string[][] {
  const text = script.replace(/<<-?\s*(['"]?)(\w+)\1([^\n]*)\n[\s\S]*?\n\s*\2(?=\n|$)/g, '$3') // what a heredoc holds is not run
  const commands: string[][] = [[]]
  let word = ''
  let open = false
  let quote = ''
  const endWord = (): void => { if (open) commands[commands.length - 1].push(word); word = ''; open = false }
  const endCommand = (): void => { endWord(); commands.push([]) }
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (quote === "'") { if (c === "'") quote = ''; else word += c; continue }
    if (c === '`' || (c === '$' && text[i + 1] === '(')) { if (c === '$') i++; quote = ''; endCommand(); continue }
    if (c === '\\' && i + 1 < text.length) { i++; if (text[i] !== '\n') { word += text[i]; open = true } continue }
    if (quote) { if (c === '"') quote = ''; else word += c; continue }
    if (c === '"' || c === "'") { quote = c; open = true; continue }
    if (/[;&|()\n]/.test(c)) { endCommand(); continue }
    if (/\s/.test(c)) { endWord(); continue }
    word += c
    open = true
  }
  endCommand()
  return commands.filter((c) => c.length > 0)
}

const maxDepth = (args: string[]): number => {
  const i = args.findIndex((a) => ['-maxdepth', '--max-depth', '--maxdepth', '-L', '-d'].includes(a))
  const said = i >= 0 ? args[i + 1] : args.map((a) => /^(?:--max-depth|--maxdepth)=(\d+)$|^-[dL](\d+)$/.exec(a)).flatMap((m) => (m ? [m[1] ?? m[2]] : []))[0]
  return said !== undefined && /^\d+$/.test(said) ? Number(said) : Infinity
}

// The folders a command walks through, as written; none when it is not a search.
function walked(name: string, args: string[]): string[] {
  if (name === 'find') {
    const from = args.findIndex((a) => !/^-[HLPEXdsx]+$/.test(a))
    const rest = from < 0 ? [] : args.slice(from)
    const end = rest.findIndex((a) => a.startsWith('-') || a === '!')
    const roots = end < 0 ? rest : rest.slice(0, end)
    return roots.length ? roots : ['.']
  }
  const flags = args.filter((a) => a.startsWith('-'))
  const plain = args.filter((a) => !a.startsWith('-'))
  if (name === 'ls') return flags.some((f) => /^-\w*R/.test(f)) ? (plain.length ? plain : ['.']) : []
  if (GREPS.has(name) && !flags.some((f) => /^-\w*[rR]/.test(f) || /^--(dereference-)?recursive$/.test(f))) return []
  if (name === 'tree' || name === 'du') return plain.length ? plain : ['.']
  if (!SEEKERS.has(name) && !GREPS.has(name)) return []
  const where = flags.some((f) => /^(-\w*[ef]|--regexp.*|--file.*|--files)$/.test(f)) ? plain : plain.slice(1)
  return where.length ? where : ['.']
}

const place = (path: string, cwd: string, home: string): string =>
  resolve(cwd, path.replace(/^~(?=\/|$)/, home).replace(/^\$(HOME|\{HOME\})(?=\/|$)/, home))

// The folder a search would walk through though it should not: your home folder, one above it, or a personal one.
export function searchesTooWide(ask: SearchAsk): string | null {
  const { home, input } = ask
  const top = PERSONAL.map((p) => join(home, p))
  const media = MEDIA.map((p) => join(home, p))
  const tooWide = (path: string, cwd: string): string | null => {
    // A star for a folder's name enters every folder there: ~/*/notes reads all of them.
    const star = path.search(/[^/]*[*?[]/)
    const dir = place(star >= 0 ? path.slice(0, star) || '.' : path, cwd, home)
    if (isInside(resolve(ask.cwd), dir) && resolve(ask.cwd) !== resolve(home)) return null
    if (dir === resolve(home) || dir === '/' || isInside(dir, home)) return dir
    if (dir === resolve(ask.cwd) || isInside(dir, ask.cwd)) return null // a project kept in Documents: macOS has asked already
    if (top.includes(dir)) return dir
    return media.find((m) => isInside(m, dir)) ? dir : null
  }
  if (ask.tool === 'Grep' || ask.tool === 'Glob') {
    const base = typeof input.path === 'string' && input.path ? input.path : ask.cwd
    const pattern = ask.tool === 'Glob' && typeof input.pattern === 'string' ? input.pattern : ''
    return tooWide(/^[/~]/.test(pattern) ? pattern : base, ask.cwd)
  }
  if (ask.tool !== 'Bash' || typeof input.command !== 'string') return null
  let cwd = ask.cwd
  for (const words of commandsOf(input.command)) {
    const at = words.findIndex((w) => !BEFORE.has(w) && !/^\w+=/.test(w))
    if (at < 0) continue
    const name = words[at].split('/').pop()!
    const args = words.slice(at + 1).filter((a) => !/^\d?[<>]/.test(a))
    if (name === 'cd') { cwd = place(args[0] ?? home, cwd, home); continue }
    const starred = args.find((a) => /^[^*?[]*[*?[][^/]*\//.test(a) && !a.startsWith('-') && ['ls', 'cat', 'head', 'wc', 'stat', 'file'].includes(name))
    const roots = name !== 'du' && maxDepth(args) <= 1 ? [] : walked(name, args)
    for (const root of starred ? [...roots, starred] : roots) {
      const wide = tooWide(root, cwd)
      if (wide) return wide
    }
  }
  return null
}

// You named the folder yourself: "look in my Downloads", "search the whole home folder", or its path.
export function namedByUser(folder: string, prompts: string[], home: string): boolean {
  const said = prompts.join('\n').toLowerCase()
  if (folder === resolve(home) || folder === '/' || isInside(folder, home)) return /\bhome (folder|directory)\b|\b(whole|entire|all of my|full) (mac|computer|disk|laptop)\b/.test(said)
  const name = PERSONAL.find((p) => folder === join(home, p) || isInside(join(home, p), folder))
  // Only as a place: "in my documents", "~/Music", "the downloads folder". Not "add a library".
  return !!name && new RegExp(`(?:/|\\b(?:my|in|on|from|under)\\s+(?:the\\s+|my\\s+)?)${name.toLowerCase()}\\b|\\b${name.toLowerCase()}\\s+(?:folder|directory)\\b`).test(said)
}

export const TOO_WIDE = (folder: string, project: string): string =>
  `Signoff AI stopped this search: it would go through ${folder}, and macOS would ask the user about their Desktop, Documents, Music and Photos. ` +
  `Search inside the project (${project}) instead. If what you need is not there, tell the user and ask which folder it is in; once they name a folder, you can search it.`
