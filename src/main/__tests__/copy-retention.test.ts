// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { existsSync, mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { beforeEach, describe, expect, it } from 'vitest'
import { copyKeepDays, settleCopyRetention } from '../copy-retention'
import { DEFAULTS, getSettings, saveSettings } from '../settings'
import { openStore, type Store } from '../store'
import { TranscriptCopies } from '../transcript-copies'
import { COPY_DAYS, copyDaysLabel, copyExpired, firstCopyDays } from '../../shared/copy-retention'

// SIGNOFF-61 (M7): conversation copies are kept a set time. 90 days on a new install; an install that already has
// copies keeps them forever until a time is picked in Settings.
const DAY = 86_400_000
const NOW = Date.parse('2026-12-28T10:00:00.000Z')
const line = (text: string): string => JSON.stringify({ type: 'user', message: { role: 'user', content: text } }) + '\n'

let root: string
let dir: string
let home: string
let days: number
let copies: TranscriptCopies
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'copy-keep-'))
  dir = join(root, 'transcripts')
  home = join(root, 'home') // no .claude/projects: only recorded paths count
  days = 90
  copies = new TranscriptCopies(dir, () => true, () => days)
})
// A transcript last changed `age` days before `from`.
const transcript = (name: string, age: number, from = NOW): string => {
  const p = join(root, `${name}.jsonl`)
  writeFileSync(p, line(name))
  utimesSync(p, new Date(from - age * DAY), new Date(from - age * DAY))
  return p
}
const kept = (): string[] => readdirSync(dir).filter((f) => f.endsWith('.jsonl.gz')).map((f) => f.replace('.jsonl.gz', '')).sort()

describe('how long a copy is kept', () => {
  it('offers 30, 90, 180 days, a year and forever', () => {
    expect(COPY_DAYS.map(copyDaysLabel)).toEqual(['30 days', '90 days', '180 days', '1 year', 'Forever'])
  })

  it('a copy is past its time only after the full days, and never with forever', () => {
    expect([copyExpired(NOW - 90 * DAY, 90, NOW), copyExpired(NOW - 90 * DAY - 1, 90, NOW), copyExpired(NOW - 4000 * DAY, 0, NOW)]).toEqual([false, true, false])
  })
})

describe('deleting old copies', () => {
  it('deletes the copies of conversations not changed for the time set, with their record, and keeps the rest', async () => {
    await copies.save('old', transcript('old', 91))
    await copies.save('edge', transcript('edge', 89))
    await copies.save('new', transcript('new', 0))
    expect(await copies.prune(NOW)).toBe(1)
    expect(kept()).toEqual(['edge', 'new'])
    expect(existsSync(join(dir, 'old.source.json'))).toBe(false)
  })

  it('also deletes the unpacked copy a chat was reading', async () => {
    const p = transcript('old', 200)
    await copies.save('old', p)
    rmSync(p)
    const opened = copies.locate('old', p, home).path!
    expect(existsSync(opened)).toBe(true)
    await copies.prune(NOW)
    expect([existsSync(opened), copies.locate('old', p, home)]).toEqual([false, { path: null, copy: false, gone: true }])
  })

  it('forever deletes nothing; so does a copies object given no time', async () => {
    await copies.save('old', transcript('old', 4000))
    days = 0
    expect(await copies.prune(NOW)).toBe(0)
    expect(await new TranscriptCopies(dir, () => true).prune(NOW)).toBe(0)
    expect(kept()).toEqual(['old'])
  })

  it('a copy with no record counts from when the copy was written', async () => {
    await copies.save('a', transcript('a', 200))
    await copies.save('b', transcript('b', 200))
    rmSync(join(dir, 'a.source.json'))
    writeFileSync(join(dir, 'b.source.json'), 'not json')
    utimesSync(join(dir, 'a.jsonl.gz'), new Date(NOW - DAY), new Date(NOW - DAY))
    utimesSync(join(dir, 'b.jsonl.gz'), new Date(NOW - 100 * DAY), new Date(NOW - 100 * DAY))
    expect(await copies.prune(NOW)).toBe(1) // a's copy was written a day ago; b's 100 days ago
    expect(kept()).toEqual(['a'])
  })

  it('still deletes old copies while copying is switched off', async () => {
    let on = true
    const c = new TranscriptCopies(dir, () => on, () => 30)
    await c.save('old', transcript('old', 31))
    on = false
    expect(await c.prune(NOW)).toBe(1)
  })

  it('the start-up pass does not copy a conversation that is already past the time', async () => {
    const old = transcript('old', 91, Date.now()) // the pass reads the clock itself
    const fresh = transcript('fresh', 0, Date.now())
    expect(await copies.backfill([{ id: 'old', transcript: old }, { id: 'fresh', transcript: fresh }], home)).toBe(1)
    expect(kept()).toEqual(['fresh'])
    days = 0
    expect(await copies.backfill([{ id: 'old', transcript: old }], home)).toBe(1)
  })
})

describe('the time on record', () => {
  let db: Store
  beforeEach(() => { db = openStore(join(mkdtempSync(join(tmpdir(), 'copy-keep-db-')), 'board.db')) })

  it('is not set until the first start, and until then nothing is deleted', () => {
    expect([DEFAULTS.transcriptCopyDays, getSettings(db).transcriptCopyDays, copyKeepDays(db)]).toEqual([null, null, 0])
  })

  it('a new install (no copies yet) gets 90 days', () => {
    expect([firstCopyDays(false), settleCopyRetention(db, false), copyKeepDays(db)]).toEqual([90, 90, 90])
  })

  it('an install that already has copies keeps them forever, until a time is picked', () => {
    expect([firstCopyDays(true), settleCopyRetention(db, true), copyKeepDays(db)]).toEqual([0, 0, 0])
    saveSettings(db, { transcriptCopyDays: 30 })
    expect(copyKeepDays(db)).toBe(30)
  })

  it('is recorded once: later starts, and saving another setting first, change nothing', () => {
    saveSettings(db, { layout: 'pro' }) // writes every default into the row; the time stays unset
    expect(settleCopyRetention(db, true)).toBe(0)
    expect([settleCopyRetention(db, false), copyKeepDays(db)]).toEqual([null, 0])
  })

  it('takes only the offered times', () => {
    expect(() => saveSettings(db, { transcriptCopyDays: 7 })).toThrow('conversation copies are kept 30, 90, 180, 365 days or forever (0), not 7')
    expect(() => saveSettings(db, { transcriptCopyDays: null })).toThrow('not null')
    expect(saveSettings(db, { transcriptCopyDays: 365 }).transcriptCopyDays).toBe(365)
  })
})
