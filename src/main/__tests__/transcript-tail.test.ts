// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import * as fs from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { chatLinesOf, KEEP_CHATS, tailChatLines } from '../transcript'

// Every byte the transcript reader reads goes through readSync: counted here.
vi.mock('fs', async (orig) => {
  const real = await orig<typeof import('fs')>()
  return { ...real, readSync: vi.fn(real.readSync) }
})
const readSync = vi.mocked(fs.readSync)
const bytesRead = (): number => readSync.mock.calls.reduce((n, c) => n + Number((c[1] as Buffer).length), 0)
afterEach(() => readSync.mockClear())

const T = '2026-10-07T10:00:00.000Z'
const line = (text: string): string => JSON.stringify({ type: 'user', message: { role: 'user', content: text }, timestamp: T, uuid: text }) + '\n'
const transcript = (count: number, pad = ''): string => {
  const p = join(fs.mkdtempSync(join(tmpdir(), 'tail-')), 't.jsonl')
  fs.writeFileSync(p, Array.from({ length: count }, (_, i) => line(`m${i}${pad}`)).join(''))
  return p
}
const texts = (ls: { type: string }[]): string[] => ls.map((l) => ('text' in l ? String(l.text) : ''))

describe('the end of a transcript (tailChatLines)', () => {
  it('reads only the end of a large transcript to return the last n lines', () => {
    const p = transcript(20_000, 'x'.repeat(200)) // about 4.6 MB
    const size = fs.statSync(p).size
    readSync.mockClear()
    const t = tailChatLines(p, 50)
    expect(texts(t.lines)).toEqual(Array.from({ length: 50 }, (_, i) => `m${19_950 + i}${'x'.repeat(200)}`))
    expect(t.more).toBe(true)
    expect(bytesRead()).toBeLessThan(size / 10)
  })

  it('returns every line and more: false for a short transcript; skips a line still being written', () => {
    const p = transcript(3)
    fs.appendFileSync(p, '{"type":"user","mess')
    const t = tailChatLines(p, 10)
    expect(texts(t.lines)).toEqual(['m0', 'm1', 'm2'])
    expect(t.more).toBe(false)
  })

  it('keeps a line longer than one read chunk whole', () => {
    const p = transcript(2)
    fs.appendFileSync(p, line('long' + 'y'.repeat(600 * 1024)) + line('last'))
    const t = tailChatLines(p, 3)
    expect(t.lines.map((l) => ('text' in l ? l.text.length : 0))).toEqual([2, 4 + 600 * 1024, 4])
    expect(texts(t.lines)[0]).toBe('m1')
  })

  it('stops after maxBytes and says there is more', () => {
    const p = transcript(5_000)
    const t = tailChatLines(p, 5_000, 64 * 1024)
    expect(t.more).toBe(true)
    expect(t.lines.length).toBeGreaterThan(0)
    expect(t.lines.length).toBeLessThan(5_000)
    expect(texts(t.lines).at(-1)).toBe('m4999')
  })
})

describe('the full-history cache (chatLinesOf)', () => {
  it(`keeps only the last ${KEEP_CHATS} transcripts; one dropped is read again in full`, () => {
    const files = Array.from({ length: KEEP_CHATS + 1 }, () => transcript(100))
    files.forEach((f) => chatLinesOf(f))
    readSync.mockClear()
    chatLinesOf(files[files.length - 1]) // kept: nothing new to read
    expect(bytesRead()).toBe(0)
    chatLinesOf(files[0]) // dropped: read again
    expect(bytesRead()).toBe(fs.statSync(files[0]).size)
  })
})
