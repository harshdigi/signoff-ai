// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import Database from 'better-sqlite3'
import { mkdtempSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { describe, expect, it } from 'vitest'
import { openStore } from '../store'
import { lookForCommits, onStoreChange, STORE_DEBOUNCE_MS } from '../db-watch'

const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

describe('store change watch', () => {
  it("another connection's burst of commits is one call; reads are none; after the last listener leaves, nothing", async () => {
    const path = join(mkdtempSync(join(tmpdir(), 'dbwatch-')), 'board.db')
    const db = openStore(path)
    const other = new Database(path)
    let calls = 0
    const off = onStoreChange(db, () => calls++)
    await wait(200) // macOS starts a file watch asynchronously: a write in the same moment can be missed
    for (let i = 0; i < 5; i++) other.prepare("INSERT INTO sessions (id, state, started_at, updated_at) VALUES (?, 'working', 't', 't')").run(`s${i}`)
    await wait(STORE_DEBOUNCE_MS + 300)
    expect(calls).toBe(1)
    other.prepare('SELECT * FROM sessions').all()
    await wait(STORE_DEBOUNCE_MS + 300)
    expect(calls).toBe(1)
    off()
    other.prepare("INSERT INTO sessions (id, state, started_at, updated_at) VALUES ('late', 'working', 't', 't')").run()
    await wait(STORE_DEBOUNCE_MS + 300)
    expect(calls).toBe(1)
    other.close()
  })

  // How Windows hears of commits; it runs on every system, so a Mac tests it too.
  it('asking the store: a commit of another connection is seen, a read is not, and nothing after the stop', async () => {
    const path = join(mkdtempSync(join(tmpdir(), 'dbwatch-')), 'board.db')
    const db = openStore(path)
    let commits = 0
    const stop = lookForCommits(path, () => commits++, 20)
    const add = (id: string): unknown => db.prepare("INSERT INTO sessions (id, state, started_at, updated_at) VALUES (?, 'working', 't', 't')").run(id)
    add('a')
    await wait(150)
    expect(commits).toBe(1)
    db.prepare('SELECT * FROM sessions').all()
    await wait(100)
    stop()
    add('b')
    await wait(100)
    expect(commits).toBe(1)
  })

  it('an in-memory store has nothing to watch: subscribing is a no-op', () => {
    const db = new Database(':memory:')
    expect(() => onStoreChange(db, () => {})()).not.toThrow()
  })
})
