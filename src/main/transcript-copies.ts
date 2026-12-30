// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { join } from '../shared/path'
import { createHash } from 'crypto'
import { closeSync, createReadStream, createWriteStream, existsSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, renameSync, rmSync, statSync, truncateSync, writeFileSync } from 'fs'
import { pipeline } from 'stream/promises'
import { createGzip, gunzipSync } from 'zlib'
import { findTranscript } from './transcript'
import { copyExpired, KEEP_FOREVER } from '../shared/copy-retention'

// Signoff's own copy of each session's Claude Code transcript.
// - Claude Code deletes chats untouched for cleanupPeriodDays (30 by default); the copy keeps the chat readable.
// - Copies: <dir>/<session>.jsonl.gz, plus <session>.source.json (what was copied, and how long the copy is).
// - A transcript only grows, so a later save adds just the new bytes, as one more gzip member at the copy's end
//   (SIGNOFF-60: packing the whole file again each turn wrote 87 MB per turn for a 259 MB conversation).
//   A copy made before that (one member, no length on record) reads the same, and is packed whole once more.
// - A first or whole copy goes to a temp file first, then a rename. An added member is counted in source.json only
//   once it is written whole: bytes past the recorded length (a write cut short) are never read, and are cut off by
//   the next save.
// - The transcript is taken as grown, not rewritten, when its bytes just before the copied length are the ones
//   copied (TAIL_BYTES of them, by hash). Anything else is packed whole again.
// - Reading a copy unpacks it once into <dir>/opened/<session>.jsonl, so the normal transcript readers work on it.
// - A copy is deleted when its conversation has not changed for keepDays (shared/copy-retention.ts; 0 = forever).

// copyBytes: the copy's length that is whole. tail: hash of the transcript's last TAIL_BYTES before `size`.
type Source = { size: number; mtimeMs: number; copyBytes?: number; tail?: string }
export type SaveResult = 'copied' | 'unchanged' | 'off' | 'missing' | 'empty'
const TAIL_BYTES = 4096

function tailHash(path: string, size: number): string {
  const buf = Buffer.alloc(Math.min(TAIL_BYTES, size))
  const fd = openSync(path, 'r')
  try {
    readSync(fd, buf, 0, buf.length, size - buf.length)
  } finally {
    closeSync(fd)
  }
  return createHash('sha1').update(buf).digest('hex')
}
// Where a session's conversation is read from. copy: the original is gone, this is Signoff's copy.
// gone: the session had a transcript, and neither it nor a copy exists.
export type TranscriptSource = { path: string; copy: boolean; gone: false } | { path: null; copy: false; gone: boolean }

const GZ = '.jsonl.gz'
const SOURCE = '.source.json'
const TMP = '.tmp'

export class TranscriptCopies {
  private saving = new Map<string, Promise<SaveResult>>()

  // keepDays not given: forever, nothing is ever deleted by age.
  constructor(private dir: string, private enabled: () => boolean, private keepDays: () => number = () => KEEP_FOREVER) {}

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
    const was = this.copied(session)
    if (was && was.size === st.size && was.mtimeMs === st.mtimeMs) return 'unchanged'
    mkdirSync(this.dir, { recursive: true })
    const gz = this.copyOf(session)
    const whole = was?.copyBytes ?? null
    const grown = !!was && whole !== null && st.size > was.size && statSync(gz).size >= whole && tailHash(transcript, was.size) === was.tail
    // Only the bytes seen in the stat: a line written meanwhile goes in the next save.
    if (was && whole !== null && grown) {
      if (statSync(gz).size > whole) truncateSync(gz, whole) // a member cut short by a crash
      await pipeline(createReadStream(transcript, { start: was.size, end: st.size - 1 }), createGzip(), createWriteStream(gz, { flags: 'a' }))
    } else {
      await pipeline(createReadStream(transcript, { start: 0, end: st.size - 1 }), createGzip(), createWriteStream(gz + TMP))
      renameSync(gz + TMP, gz)
    }
    writeAtomic(this.sourceOf(session), JSON.stringify({ ...st, copyBytes: statSync(gz).size, tail: tailHash(transcript, st.size) } satisfies Source))
    return 'copied'
  }

  // What the copy on disk was made from. null: no copy, or no record of it (then it is made again).
  private copied(session: string): Source | null {
    if (!existsSync(this.copyOf(session))) return null
    try {
      return JSON.parse(readFileSync(this.sourceOf(session), 'utf8')) as Source
    } catch {
      return null
    }
  }

  // App start, low priority: copies board sessions whose transcript is newer than their copy, one file at a time,
  // yielding between files. A transcript that itself has not changed for keepDays is not copied: prune would delete it.
  async backfill(sessions: { id: string; transcript: string | null }[], home?: string): Promise<number> {
    let copied = 0
    for (const s of sessions) {
      if (!this.enabled()) break
      await new Promise((r) => setImmediate(r))
      const path = findTranscript(s.id, s.transcript, home)
      if (!path) continue
      try {
        if (copyExpired(statSync(path).mtimeMs, this.keepDays(), Date.now())) continue
        if ((await this.save(s.id, path)) === 'copied') copied++
      } catch (e) {
        console.error(`could not copy the conversation of ${s.id}; the next start tries again:`, e)
      }
    }
    return copied
  }

  // App start, low priority: deletes the copies of conversations that have not changed for keepDays, one at a time,
  // yielding between files. Returns how many conversations they were.
  // - Changed: the transcript's own last change, as recorded with the copy; no record: when the copy was written.
  // - A copy being written now is left alone.
  async prune(now: number): Promise<number> {
    if (this.keepDays() === KEEP_FOREVER || !existsSync(this.dir)) return 0
    let deleted = 0
    for (const f of readdirSync(this.dir)) {
      if (!f.endsWith(GZ)) continue
      await new Promise((r) => setImmediate(r))
      const session = f.slice(0, -GZ.length)
      const gz = this.copyOf(session)
      if (this.saving.has(session) || !existsSync(gz)) continue
      const recorded = this.copied(session)?.mtimeMs
      if (!copyExpired(typeof recorded === 'number' ? recorded : statSync(gz).mtimeMs, this.keepDays(), now)) continue
      for (const p of [gz, this.sourceOf(session), this.openedOf(session)]) rmSync(p, { force: true })
      deleted++
    }
    return deleted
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
      // Only the length on record: a member being added, or cut short, is not part of the copy yet.
      writeAtomic(opened, gunzipSync(readFileSync(gz).subarray(0, this.copied(session)?.copyBytes)))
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
