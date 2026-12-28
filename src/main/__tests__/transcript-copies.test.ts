// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { gunzipSync, gzipSync } from 'zlib'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { TranscriptCopies } from '../transcript-copies'
import { chatLinesOf, editedFiles, loadChatLines, loadTranscriptFacts, readNew, tailChatLines } from '../transcript'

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

// SIGNOFF-60: each turn end packed the whole transcript again (87 MB written per turn for a 259 MB conversation).
describe('a transcript that grew', () => {
  const gz = (id: string): Buffer => readFileSync(join(dir, `${id}.jsonl.gz`))
  const record = (id: string): { size: number; copyBytes: number } => JSON.parse(readFileSync(join(dir, `${id}.source.json`), 'utf8'))
  const big = Array.from({ length: 400 }, (_, i) => line(`message ${i} ${'lorem ipsum '.repeat(20)}`))

  it('adds only the new bytes at the end of the copy: what was written before stays as it is', async () => {
    const p = transcript('a', big)
    await copies.save('a', p)
    const first = gz('a')
    for (const turn of ['turn two', 'turn three']) {
      appendFileSync(p, line(turn))
      const before = gz('a')
      expect(await copies.save('a', p)).toBe('copied')
      expect(gz('a').subarray(0, before.length).equals(before)).toBe(true)
      expect(gz('a').length - before.length).toBeLessThan(200) // one short line packed, not 400
      expect(unpacked('a')).toBe(readFileSync(p, 'utf8'))
    }
    expect(gz('a').subarray(0, first.length).equals(first)).toBe(true)
    expect(record('a')).toMatchObject({ size: statSync(p).size, copyBytes: gz('a').length })
    rmSync(p)
    expect(readFileSync(copies.locate('a', p, home).path!, 'utf8')).toBe(big.join('') + line('turn two') + line('turn three'))
  })

  it('a copy made before this (one member, no length on record) still reads, and is packed whole once, then added to', async () => {
    const p = transcript('a', [line('one'), line('two')])
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'a.jsonl.gz'), gzipSync(readFileSync(p)))
    writeFileSync(join(dir, 'a.source.json'), JSON.stringify({ size: statSync(p).size, mtimeMs: statSync(p).mtimeMs }))
    expect(await copies.save('a', p)).toBe('unchanged')
    rmSync(p)
    expect(readFileSync(copies.locate('a', p, home).path!, 'utf8')).toBe(line('one') + line('two'))
    writeFileSync(p, line('one') + line('two') + line('three'))
    await copies.save('a', p)
    expect(record('a').copyBytes).toBe(gz('a').length)
    const whole = gz('a')
    appendFileSync(p, line('four'))
    await copies.save('a', p)
    expect(gz('a').subarray(0, whole.length).equals(whole)).toBe(true)
    expect(unpacked('a')).toBe(readFileSync(p, 'utf8'))
  })

  it('a transcript that was rewritten, not grown, is packed whole again', async () => {
    const p = transcript('a', [line('one'), line('two')])
    await copies.save('a', p)
    writeFileSync(p, line('ONE') + line('TWO') + line('three')) // longer, but not the same start
    await copies.save('a', p)
    expect(unpacked('a')).toBe(line('ONE') + line('TWO') + line('three'))
    writeFileSync(p, line('x')) // shorter
    await copies.save('a', p)
    expect(unpacked('a')).toBe(line('x'))
    writeFileSync(p, line('y')) // same length, written again
    utimesSync(p, new Date(), new Date(Date.now() + 5000))
    await copies.save('a', p)
    expect(unpacked('a')).toBe(line('y'))
  })

  it('bytes past the recorded length (an add cut short by a crash) are never read, and the next save cuts them off', async () => {
    const p = transcript('a', [line('one')])
    await copies.save('a', p)
    const whole = gz('a')
    appendFileSync(join(dir, 'a.jsonl.gz'), gzipSync(line('half')).subarray(0, 12))
    rmSync(p)
    expect(readFileSync(copies.locate('a', p, home).path!, 'utf8')).toBe(line('one'))
    writeFileSync(p, line('one') + line('two'))
    await copies.save('a', p)
    expect(gz('a').subarray(0, whole.length).equals(whole)).toBe(true)
    expect(unpacked('a')).toBe(line('one') + line('two'))
  })

  it('a copy shorter than its record (damaged) is made again whole', async () => {
    const p = transcript('a', [line('one'), line('two')])
    await copies.save('a', p)
    writeFileSync(join(dir, 'a.jsonl.gz'), gz('a').subarray(0, 10))
    appendFileSync(p, line('three'))
    await copies.save('a', p)
    expect(unpacked('a')).toBe(readFileSync(p, 'utf8'))
  })
})

describe('reading a long transcript in steps', () => {
  const lines = [line('héllo wörld ✓'), line('x'.repeat(300)), '\n', 'not json\n', line('last')]
  const texts = (raw: { message?: { content?: unknown } }[]): unknown[] => raw.map((l) => l.message?.content)

  it('gives the same lines whatever the step size, a line longer than a step included, and leaves a line being written', () => {
    const p = transcript('a', [...lines, '{"type":"user","message":{"content":"half wr'])
    const whole = readNew(p, 0)
    expect(texts(whole.lines)).toEqual(['héllo wörld ✓', 'x'.repeat(300), 'last'])
    expect(whole.offset).toBe(Buffer.byteLength(lines.join('')))
    for (const step of [1, 7, 64, 150, 1000]) expect(readNew(p, 0, step)).toEqual(whole)
    appendFileSync(p, 'itten"}}\n')
    expect(texts(readNew(p, whole.offset, 16).lines)).toEqual(['half written'])
  })

  it('a read in turns lets the app go on between steps, and never doubles lines when a plain read runs meanwhile', async () => {
    const p = transcript('a', Array.from({ length: 50 }, (_, i) => line(`m${i}`)))
    const loading = loadChatLines(p, 200)
    await new Promise((r) => setImmediate(r))
    const meanwhile = chatLinesOf(p).length // a caller that cannot wait reads the rest itself
    const loaded = await loading
    expect([meanwhile, loaded.length, new Set(loaded.map((l) => ('uuid' in l ? l.uuid : ''))).size]).toEqual([50, 50, 50])
    // Other work gets its turn between steps: this counter runs once per turn of the event loop.
    const q = transcript('b', Array.from({ length: 50 }, (_, i) => line(`m${i}`)))
    let turns = 0
    let counting = true
    const count = (): void => { if (counting) { turns++; setImmediate(count) } }
    setImmediate(count)
    expect((await loadChatLines(q, 200)).length).toBe(50)
    counting = false
    expect(turns).toBeGreaterThan(5)
  })

  it('Files changed facts are read in turns too', async () => {
    const edit = (f: string): string => JSON.stringify({ type: 'assistant', timestamp: T, uuid: f, message: { content: [{ type: 'tool_use', name: 'Edit', input: { file_path: f } }] } }) + '\n'
    const p = transcript('a', Array.from({ length: 30 }, (_, i) => edit(`/r/f${i}.ts`)))
    await loadTranscriptFacts(p, 300)
    expect(editedFiles(p).length).toBe(30)
  })
})
