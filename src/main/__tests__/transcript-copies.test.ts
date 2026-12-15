// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { gunzipSync } from 'zlib'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { TranscriptCopies } from '../transcript-copies'
import { editedFiles, tailChatLines } from '../transcript'

const T = '2026-10-07T10:00:00.000Z'
const line = (text: string): string => JSON.stringify({ type: 'user', message: { role: 'user', content: text }, timestamp: T, uuid: text }) + '\n'

let root: string
let dir: string
let home: string
let on: boolean
let copies: TranscriptCopies
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'copies-'))
  dir = join(root, 'transcripts')
  home = join(root, 'home') // a stand-in for ~ with no .claude/projects: only recorded paths count
  on = true
  copies = new TranscriptCopies(dir, () => on)
})
const transcript = (name: string, lines: string[]): string => {
  const p = join(root, `${name}.jsonl`)
  writeFileSync(p, lines.join(''))
  return p
}
const unpacked = (id: string): string => gunzipSync(readFileSync(join(dir, `${id}.jsonl.gz`))).toString()

describe('saving a copy', () => {
  it('copies the transcript gzipped, and skips it while the transcript is unchanged', async () => {
    const p = transcript('a', [line('one'), line('two')])
    expect(await copies.save('a', p)).toBe('copied')
    expect(unpacked('a')).toBe(readFileSync(p, 'utf8'))
    expect(await copies.save('a', p)).toBe('unchanged')
    appendFileSync(p, line('three'))
    expect(await copies.save('a', p)).toBe('copied')
    expect(unpacked('a')).toBe(readFileSync(p, 'utf8'))
  })

  it('writes through a temp file and a rename, leaving no temp file behind', async () => {
    const p = transcript('a', [line('one')])
    await copies.save('a', p)
    expect(readdirSync(dir).sort()).toEqual(['a.jsonl.gz', 'a.source.json'])
  })

  it('a temp file left by an interrupted write is cleared at start and never read as a copy', async () => {
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'a.jsonl.gz.tmp'), 'half written')
    expect(copies.locate('a', join(root, 'gone.jsonl'), home)).toEqual({ path: null, copy: false, gone: true })
    copies.clearLeftovers()
    expect(readdirSync(dir)).toEqual([])
  })

  it('saves for one session run one after another, so a second one sees the first copy', async () => {
    const p = transcript('a', [line('one')])
    expect(await Promise.all([copies.save('a', p), copies.save('a', p)])).toEqual(['copied', 'unchanged'])
  })

  it('setting off: no copy', async () => {
    on = false
    const p = transcript('a', [line('one')])
    expect(await copies.save('a', p)).toBe('off')
    expect(existsSync(dir)).toBe(false)
  })

  it('a missing or empty transcript is not copied', async () => {
    expect(await copies.save('a', join(root, 'none.jsonl'))).toBe('missing')
    expect(await copies.save('b', transcript('b', []))).toBe('empty')
  })
})

describe('the start-up pass', () => {
  it('copies sessions whose copy is missing or older, skips the rest, and yields between files', async () => {
    const a = transcript('a', [line('one')])
    const b = transcript('b', [line('two')])
    await copies.save('a', a)
    appendFileSync(a, line('more'))
    const c = transcript('c', [line('three')])
    await copies.save('c', c)
    const yielded = vi.spyOn(globalThis, 'setImmediate')
    const n = await copies.backfill([{ id: 'a', transcript: a }, { id: 'b', transcript: b }, { id: 'c', transcript: c }, { id: 'd', transcript: join(root, 'd.jsonl') }], home)
    expect(n).toBe(2)
    expect(yielded.mock.calls.length).toBeGreaterThanOrEqual(4)
    yielded.mockRestore()
    expect([unpacked('a'), unpacked('b')]).toEqual([readFileSync(a, 'utf8'), readFileSync(b, 'utf8')])
    expect(existsSync(join(dir, 'd.jsonl.gz'))).toBe(false)
  })

  it('stops when the setting is turned off', async () => {
    on = false
    expect(await copies.backfill([{ id: 'a', transcript: transcript('a', [line('one')]) }], home)).toBe(0)
  })
})

describe('reading', () => {
  it('reads the original while it exists, else the copy, else says gone when the session had a transcript', async () => {
    const p = transcript('a', [line('one'), line('two'), line('three')])
    expect(copies.locate('a', p, home)).toEqual({ path: p, copy: false, gone: false })
    await copies.save('a', p)
    rmSync(p)
    const from = copies.locate('a', p, home)
    expect(from).toMatchObject({ copy: true, gone: false })
    expect(tailChatLines(from.path!, 2).lines.map((l) => ('text' in l ? l.text : ''))).toEqual(['two', 'three'])
    expect(copies.locate('b', join(root, 'b.jsonl'), home)).toEqual({ path: null, copy: false, gone: true })
    expect(copies.locate('c', null, home)).toEqual({ path: null, copy: false, gone: false })
  })

  it('unpacks a copy once, not on every read', async () => {
    const p = transcript('a', [line('one')])
    await copies.save('a', p)
    rmSync(p)
    const first = copies.locate('a', p, home).path!
    const at = statSync(first).mtimeMs
    await new Promise((r) => setTimeout(r, 20))
    expect(statSync(copies.locate('a', p, home).path!).mtimeMs).toBe(at)
  })

  it('Files changed reads the copy too', async () => {
    const edit = JSON.stringify({ type: 'assistant', timestamp: T, uuid: 'e', message: { content: [{ type: 'tool_use', name: 'Edit', input: { file_path: '/r/x.ts' } }] } }) + '\n'
    const p = transcript('a', [edit])
    await copies.save('a', p)
    rmSync(p)
    expect(editedFiles(copies.locate('a', p, home).path!)).toEqual(['/r/x.ts'])
  })
})

describe('size and Delete copies', () => {
  it('counts the copies, and deletes them all', async () => {
    await copies.save('a', transcript('a', [line('one')]))
    await copies.save('b', transcript('b', [line('two')]))
    expect(copies.size()).toBeGreaterThan(0)
    expect(copies.clear()).toBe(2)
    expect(copies.size()).toBe(0)
    expect(readdirSync(dir)).toEqual([])
  })
})
