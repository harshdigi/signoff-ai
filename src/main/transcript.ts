// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { closeSync, existsSync, fstatSync, openSync, readdirSync, readSync, realpathSync, statSync } from 'fs'
import { homedir } from 'os'
import { join } from 'path'
import { BoundedMap } from '../shared/bounded-map'
import { writtenDirs } from './shell-writes'

// Reads Claude Code's saved conversation (the session's transcript JSONL) for the chat panel.
// - The format is Claude Code's own and not formally documented: everything that depends on it is in this file.
// - Only what the chat shows is kept: the user's messages, Claude's messages, tool results, turn ends,
//   Claude's title for the chat. Subagent lines (isSidechain) and injected context (isMeta) are skipped.

export type ChatLine =
  | { type: 'prompt'; text: string; images?: number; at: string; uuid: string }
  | { type: 'assistant'; message: unknown; at: string; uuid: string }
  | { type: 'user'; message: unknown; at: string; uuid: string }
  | { type: 'turn_end'; ms: number | null; at: string; uuid: string }
  | { type: 'title'; title: string }
  | { type: 'notice'; text: string; at: string; uuid: string }

type Raw = {
  type?: string; uuid?: string; timestamp?: string; isMeta?: boolean; isSidechain?: boolean; subtype?: string
  message?: { content?: string | { type: string; text?: string }[] }; aiTitle?: string; durationMs?: number
  origin?: { kind?: string }
}

// start: how many lines came before these (a transcript read in parts), so a made-up uuid stays unique.
export function toChatLines(lines: Raw[], start = 0): ChatLine[] {
  const out: ChatLine[] = []
  for (const e of lines) {
    const at = e.timestamp ?? ''
    const uuid = e.uuid ?? `${e.type}:${at}:${start + out.length}`
    if (e.type === 'ai-title' && e.aiTitle) out.push({ type: 'title', title: e.aiTitle })
    else if (e.type === 'system' && e.subtype === 'turn_duration') out.push({ type: 'turn_end', ms: typeof e.durationMs === 'number' ? e.durationMs : null, at, uuid })
    else if (e.isMeta || e.isSidechain) continue
    else if (e.type === 'assistant' && e.message) out.push({ type: 'assistant', message: e.message, at, uuid })
    // Claude Code's notice that a background task finished (e.g. a `signoff wait`) is saved as a user line; it is not
    // something you typed, so it shows as a one-line note: "Background task finished: <its summary>".
    else if (e.type === 'user' && e.origin?.kind === 'task-notification') {
      const c = e.message?.content
      const raw = typeof c === 'string' ? c : (c ?? []).map((b) => b.text ?? '').join('\n')
      const summary = /<summary>([\s\S]*?)<\/summary>/.exec(raw)?.[1]?.trim()
      out.push({ type: 'notice', text: `Background task finished${summary ? `: ${summary.replace(/^Background command /, '')}` : ''}`, at, uuid })
    }
    else if (e.type === 'user' && e.message) {
      const c = e.message.content
      if (typeof c === 'string') {
        if (c.trim()) out.push({ type: 'prompt', text: c, at, uuid })
      } else if (Array.isArray(c)) {
        const text = c.filter((b) => b.type === 'text').map((b) => b.text ?? '').join('\n')
        const images = c.filter((b) => b.type === 'image').length
        if (c.some((b) => b.type === 'tool_result')) out.push({ type: 'user', message: e.message, at, uuid })
        else if (text.trim() || images) out.push({ type: 'prompt', text, ...(images ? { images } : {}), at, uuid })
      }
    }
  }
  return out
}

// Where the last complete line ends: a chat started on an existing transcript reads on from there. Only the file's tail
// is read (SIGNOFF-38-PERF/D1); reading it all just to learn this took seconds on a long transcript.
export function endOfLines(path: string): number {
  if (!existsSync(path)) return 0
  const fd = openSync(path, 'r')
  try {
    const size = fstatSync(fd).size
    for (let from = size; from > 0; ) {
      const start = Math.max(0, from - 65536)
      const buf = Buffer.alloc(from - start)
      readSync(fd, buf, 0, buf.length, start)
      const nl = buf.lastIndexOf(0x0a)
      if (nl >= 0) return start + nl + 1
      from = start
    }
    return 0
  } finally {
    closeSync(fd)
  }
}

// The last n chat lines, read backwards from the end in chunks (Load earlier, asks, the chat's first view).
// - Only complete lines, as readNew reads them.
// - Stops after maxBytes read: a transcript of huge tool results returns what fits, with more: true.
// more: lines come before the ones returned.
export const TAIL_MAX_BYTES = 64 * 1024 * 1024
const TAIL_CHUNK_BYTES = 256 * 1024
type AtLine = Extract<ChatLine, { at: string }>
export function tailChatLines(path: string, n: number, maxBytes = TAIL_MAX_BYTES): { lines: AtLine[]; more: boolean } {
  const end = endOfLines(path)
  if (!end) return { lines: [], more: false }
  const fd = openSync(path, 'r')
  try {
    const parts: AtLine[][] = [] // newest part first
    let got = 0
    let pos = end
    let carry: Buffer[] = [] // the end of a line that began before pos
    while (pos > 0 && got < n && end - pos < maxBytes) {
      const start = Math.max(0, pos - TAIL_CHUNK_BYTES)
      const buf = Buffer.alloc(pos - start)
      readSync(fd, buf, 0, buf.length, start)
      pos = start
      const firstNl = start === 0 ? -1 : buf.indexOf(0x0a)
      if (start > 0 && firstNl < 0) {
        carry.unshift(buf) // still inside one long line
        continue
      }
      const body = Buffer.concat([buf.subarray(firstNl + 1), ...carry])
      carry = start === 0 ? [] : [buf.subarray(0, firstNl)]
      const lines = chatLinesIn(body, start + firstNl + 1)
      parts.push(lines)
      got += lines.length
    }
    const lines = parts.reverse().flat()
    return { lines: lines.slice(-n), more: pos > 0 || lines.length > n }
  } finally {
    closeSync(fd)
  }
}

// Chat lines of complete JSONL lines in buf; offset: where buf starts in the file (keeps made-up uuids unique).
function chatLinesIn(buf: Buffer, offset: number): AtLine[] {
  const out: AtLine[] = []
  for (let from = 0; from < buf.length; ) {
    const nl = buf.indexOf(0x0a, from)
    const to = nl < 0 ? buf.length : nl
    const text = buf.toString('utf8', from, to)
    if (text.trim()) {
      try {
        for (const l of toChatLines([JSON.parse(text)], offset + from)) if ('at' in l) out.push(l)
      } catch {
        // a line Claude Code wrote in a format we do not read: skip it
      }
    }
    from = to + 1
  }
  return out
}

// Incremental read: only bytes after `offset`, and only complete lines (a line being written stays for next time).
export function readNew(path: string, offset: number): { lines: Raw[]; offset: number } {
  if (!existsSync(path)) return { lines: [], offset }
  const fd = openSync(path, 'r')
  try {
    const size = fstatSync(fd).size
    if (size < offset) offset = 0 // the file was replaced: read it again from the start
    if (size === offset) return { lines: [], offset }
    const buf = Buffer.alloc(size - offset)
    readSync(fd, buf, 0, buf.length, offset)
    const text = buf.toString('utf8')
    const end = text.lastIndexOf('\n')
    if (end < 0) return { lines: [], offset }
    const lines: Raw[] = []
    for (const l of text.slice(0, end).split('\n')) {
      try {
        if (l.trim()) lines.push(JSON.parse(l))
      } catch {
        // a line Claude Code wrote in a format we do not read: skip it
      }
    }
    return { lines, offset: offset + Buffer.byteLength(text.slice(0, end + 1)) }
  } finally {
    closeSync(fd)
  }
}

// Where the transcript is: the path the SessionStart hook recorded, else <id>.jsonl in Claude Code's project folders.
export function findTranscript(session: string, recorded: string | null, home = homedir()): string | null {
  if (recorded && existsSync(recorded)) return recorded
  const root = join(home, '.claude', 'projects')
  if (!existsSync(root)) return null
  for (const d of readdirSync(root)) {
    const p = join(root, d, `${session}.jsonl`)
    if (existsSync(p)) return p
  }
  return null
}

// Conversations Claude Code saved for a folder, newest first (what `claude --resume` lists), for Resume in the app.
// - Claude Code keeps them in ~/.claude/projects/<the folder's real path, non-alphanumerics as '-'>/<id>.jsonl.
// - The title is Claude's own (ai-title), else the first message. Only the first 256 KB of each file is read.
export type Conversation = { id: string; title: string; at: string }
const HEAD_BYTES = 256 * 1024

export function listConversations(folder: string, home = homedir(), limit = 50): Conversation[] {
  const dir = join(home, '.claude', 'projects', realpathSync(folder).replace(/[^a-zA-Z0-9]/g, '-'))
  if (!existsSync(dir)) return []
  const files = readdirSync(dir).filter((f) => f.endsWith('.jsonl')).map((f) => ({ f, mtime: statSync(join(dir, f)).mtime }))
    .sort((a, b) => b.mtime.getTime() - a.mtime.getTime()).slice(0, limit)
  return files.flatMap(({ f, mtime }) => {
    const fd = openSync(join(dir, f), 'r')
    let text: string
    try {
      const buf = Buffer.alloc(Math.min(HEAD_BYTES, fstatSync(fd).size))
      readSync(fd, buf, 0, buf.length, 0)
      text = buf.toString('utf8')
    } finally {
      closeSync(fd)
    }
    const raw = text.split('\n').slice(0, -1).flatMap((l) => {
      try { return [JSON.parse(l) as Raw] } catch { return [] } // a line cut at the 256 KB mark
    })
    const lines = toChatLines(raw)
    const title = lines.find((l) => l.type === 'title') as { title: string } | undefined
    const first = lines.find((l) => l.type === 'prompt') as { text: string } | undefined
    if (!title && !first) return [] // nothing was ever said in it
    return [{ id: f.slice(0, -'.jsonl'.length), title: (title?.title ?? first!.text).split('\n')[0].slice(0, 80), at: mtime.toISOString() }]
  })
}

// Files a session edited or wrote (Edit, Write, MultiEdit, NotebookEdit), in the order first touched. Absolute paths.
// - Files changed only through shell commands (sed, mv, generators) are not seen here.
const EDIT_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit'])

// Folders a session changed through shell commands (patch, git apply, cp, redirects into the repo): such changes never
// show as Edit or Write, so Files changed would miss that repo (SIGNOFF-19/D1). What counts as a write, and where it
// lands, is in shell-writes.ts (SIGNOFF-50). Paths keep their ~ here; shellDirs expands it.

// A transcript's chat lines, kept per file and read on from where the last read stopped (SIGNOFF-38-PERF/D1). A full
// read of a 200 MB transcript blocked the app for 8 s, and the chat, the Agents tab and asks all asked for it.
// Only the full history asks for it (Agents tab, points, handoff); the chat's view reads the end only (tailChatLines).
// Only the last few files are kept (each can hold tens of MB of lines); one dropped is read again in full when asked.
export const KEEP_CHATS = 2
type Kept = { offset: number; lines: ChatLine[] }
const chats = new BoundedMap<string, Kept>(KEEP_CHATS)
export function chatLinesOf(path: string): ChatLine[] {
  let c = chats.get(path)
  const size = existsSync(path) ? statSync(path).size : 0
  if (!c || size < c.offset) c = { offset: 0, lines: [] } // new, or replaced: read from the start
  if (size !== c.offset) {
    const r = readNew(path, c.offset)
    for (const l of toChatLines(r.lines, c.lines.length)) if ('at' in l) c.lines.push(l)
    c.offset = r.offset
  }
  chats.set(path, c) // set again: now the newest
  return c.lines
}

// What Files changed needs from a transcript, kept per file and read on from where the last read stopped. Transcripts
// grow past 100 MB, Files changed asks every 5 s, and a full read blocks the app for over a second each time.
// since: the earliest timestamp in the transcript, when the session began (SIGNOFF-50).
// Only the last KEEP_TRANSCRIPT_FACTS files are kept (small each); one dropped is read again in full when asked.
export const KEEP_TRANSCRIPT_FACTS = 50
type Facts = { offset: number; edited: Set<string>; dirs: Set<string>; since: string | null }
const facts = new BoundedMap<string, Facts>(KEEP_TRANSCRIPT_FACTS)
function factsOf(path: string): Facts {
  let f = facts.get(path)
  const size = existsSync(path) ? statSync(path).size : 0
  if (!f || size < f.offset) f = { offset: 0, edited: new Set(), dirs: new Set(), since: null } // new, or replaced: read from the start
  const r = readNew(path, f.offset)
  for (const e of r.lines) {
    if (e.timestamp && (!f.since || e.timestamp < f.since)) f.since = e.timestamp
    if (e.type !== 'assistant' || !Array.isArray(e.message?.content)) continue
    for (const b of e.message!.content as { type: string; name?: string; input?: { file_path?: string; notebook_path?: string; command?: string } }[]) {
      if (b.type !== 'tool_use' || !b.name) continue
      const file = EDIT_TOOLS.has(b.name) ? b.input?.file_path ?? b.input?.notebook_path : undefined
      if (file) f.edited.add(file)
      const cmd = b.name === 'Bash' ? b.input?.command : undefined
      if (cmd) for (const d of writtenDirs(cmd, '~')) f.dirs.add(d)
    }
  }
  f.offset = r.offset
  facts.set(path, f)
  return f
}

export const editedFiles = (path: string): string[] => [...factsOf(path).edited]
// When the session began, from its transcript; null when no line carries a time.
export const sessionSince = (path: string): string | null => factsOf(path).since
export const shellDirs = (path: string, home = homedir()): string[] =>
  [...factsOf(path).dirs].map((p) => (p.startsWith('~/') ? join(home, p.slice(2)) : p))
