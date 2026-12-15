// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { createReadStream, createWriteStream, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'fs'
import { join } from 'path'
import { pipeline } from 'stream/promises'
import { createGzip, gunzipSync } from 'zlib'
import { findTranscript } from './transcript'

// Signoff's own copy of each session's Claude Code transcript.
// - Claude Code deletes chats untouched for cleanupPeriodDays (30 by default); the copy keeps the chat readable.
// - Copies: <dir>/<session>.jsonl.gz, plus <session>.source.json (size and mtime of what was copied).
// - Every write goes to a temp file first, then a rename: a copy is never half written.
// - Reading a copy unpacks it once into <dir>/opened/<session>.jsonl, so the normal transcript readers work on it.

type Source = { size: number; mtimeMs: number }
export type SaveResult = 'copied' | 'unchanged' | 'off' | 'missing' | 'empty'
// Where a session's conversation is read from. copy: the original is gone, this is Signoff's copy.
// gone: the session had a transcript, and neither it nor a copy exists.
export type TranscriptSource = { path: string; copy: boolean; gone: false } | { path: null; copy: false; gone: boolean }

const GZ = '.jsonl.gz'
const SOURCE = '.source.json'
const TMP = '.tmp'

export class TranscriptCopies {
  private saving = new Map<string, Promise<SaveResult>>()

  constructor(private dir: string, private enabled: () => boolean) {}

  private copyOf = (session: string): string => join(this.dir, session + GZ)
  private sourceOf = (session: string): string => join(this.dir, session + SOURCE)
  private openedOf = (session: string): string => join(this.dir, 'opened', session + '.jsonl')

  // Copies the transcript when it changed since the last copy. Saves for one session run one after another.
  save(session: string, transcript: string): Promise<SaveResult> {
    const prev = this.saving.get(session) ?? Promise.resolve('unchanged' as SaveResult)
    const next = prev.catch(() => 'unchanged' as SaveResult).then(() => this.saveNow(session, transcript))
    this.saving.set(session, next)
    void next.finally(() => { if (this.saving.get(session) === next) this.saving.delete(session) }).catch(() => {})
    return next
  }

  private async saveNow(session: string, transcript: string): Promise<SaveResult> {
    if (!this.enabled()) return 'off'
    let st: Source
    try {
      const s = statSync(transcript)
      st = { size: s.size, mtimeMs: s.mtimeMs }
    } catch {
      return 'missing'
    }
    if (!st.size) return 'empty'
    if (this.sameAsCopied(session, st)) return 'unchanged'
    mkdirSync(this.dir, { recursive: true })
    const tmp = this.copyOf(session) + TMP
    // Only the bytes seen in the stat: a line written meanwhile goes in the next copy.
    await pipeline(createReadStream(transcript, { start: 0, end: st.size - 1 }), createGzip(), createWriteStream(tmp))
    renameSync(tmp, this.copyOf(session))
    writeAtomic(this.sourceOf(session), JSON.stringify(st))
    return 'copied'
  }

  private sameAsCopied(session: string, st: Source): boolean {
    if (!existsSync(this.copyOf(session))) return false
    try {
      const was = JSON.parse(readFileSync(this.sourceOf(session), 'utf8')) as Source
      return was.size === st.size && was.mtimeMs === st.mtimeMs
    } catch {
      return false // no record of what was copied: copy again
    }
  }

  // App start, low priority: copies board sessions whose transcript is newer than their copy, one file at a time,
  // yielding between files.
  async backfill(sessions: { id: string; transcript: string | null }[], home?: string): Promise<number> {
    let copied = 0
    for (const s of sessions) {
      if (!this.enabled()) break
      await new Promise((r) => setImmediate(r))
      const path = findTranscript(s.id, s.transcript, home)
      if (!path) continue
      try {
        if ((await this.save(s.id, path)) === 'copied') copied++
      } catch (e) {
        console.error(`could not copy the conversation of ${s.id}; the next start tries again:`, e)
      }
    }
    return copied
  }

  // App start, before any chat is read: what an interrupted run left (temp files, unpacked copies).
  clearLeftovers(): void {
    if (!existsSync(this.dir)) return
    for (const f of readdirSync(this.dir)) if (f.endsWith(TMP)) rmSync(join(this.dir, f), { force: true })
    rmSync(join(this.dir, 'opened'), { recursive: true, force: true })
  }

  // The original when it exists, else the copy (unpacked), else whether the conversation is gone.
  // - Unpacking loads the copy whole into memory once (zlib has no synchronous stream); later reads use the file.
  locate(session: string, recorded: string | null, home?: string): TranscriptSource {
    const original = findTranscript(session, recorded, home)
    if (original) return { path: original, copy: false, gone: false }
    const gz = this.copyOf(session)
    if (!existsSync(gz)) return { path: null, copy: false, gone: !!recorded }
    const opened = this.openedOf(session)
    if (!existsSync(opened) || statSync(opened).mtimeMs < statSync(gz).mtimeMs) {
      mkdirSync(join(this.dir, 'opened'), { recursive: true })
      writeAtomic(opened, gunzipSync(readFileSync(gz)))
    }
    return { path: opened, copy: true, gone: false }
  }

  // Bytes the copies take on disk (unpacked ones being read are not counted).
  size(): number {
    if (!existsSync(this.dir)) return 0
    return readdirSync(this.dir).filter((f) => f.endsWith(GZ) || f.endsWith(SOURCE)).reduce((n, f) => n + statSync(join(this.dir, f)).size, 0)
  }

  // Deletes every copy. Returns how many conversations they were.
  clear(): number {
    if (!existsSync(this.dir)) return 0
    const files = readdirSync(this.dir).filter((f) => f.endsWith(GZ) || f.endsWith(SOURCE) || f.endsWith(TMP))
    for (const f of files) rmSync(join(this.dir, f), { force: true })
    rmSync(join(this.dir, 'opened'), { recursive: true, force: true })
    return files.filter((f) => f.endsWith(GZ)).length
  }
}

function writeAtomic(path: string, data: string | Buffer): void {
  writeFileSync(path + TMP, data)
  renameSync(path + TMP, path)
}
