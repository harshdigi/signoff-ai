// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { execFileSync } from 'child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { beforeEach, describe, expect, it } from 'vitest'
import { answerFromBoard, setVerdict, submitReview } from '../../shared/board'
import { readBoard } from '../board-state'
import { getSettings, saveSettings } from '../settings'
import { openStore, type Store } from '../store'
import {
  clearTour, ensureSampleProject, patchStaysIn, postTourDecision, postTourReview, sampleReview, SCRATCH_DIR, TOUR_DECISION, TOUR_SESSION, TOUR_TICKET
} from '../tour'

// The first-run walkthrough's main side: the sample project, and the sample decision and review it posts and removes.
let root: string
let userData: string
let dbPath: string
let db: Store
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'tour-'))
  userData = join(root, 'App Data') // a space, as in ~/Library/Application Support
  mkdirSync(userData)
  dbPath = join(userData, 'board.db')
  db = openStore(dbPath)
})
const git = (cwd: string, args: string[]): string => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()
const tourRows = (d: Store): { sessions: number; decisions: number; reviews: number; changes: number; messages: number } => ({
  sessions: (d.prepare('SELECT count(*) AS n FROM sessions WHERE id = ?').get(TOUR_SESSION) as { n: number }).n,
  decisions: (d.prepare('SELECT count(*) AS n FROM decisions WHERE ticket = ?').get(TOUR_TICKET) as { n: number }).n,
  reviews: (d.prepare('SELECT count(*) AS n FROM reviews WHERE ticket = ?').get(TOUR_TICKET) as { n: number }).n,
  changes: (d.prepare("SELECT count(*) AS n FROM review_changes WHERE review_id NOT IN (SELECT id FROM reviews)").get() as { n: number }).n,
  messages: (d.prepare('SELECT count(*) AS n FROM messages WHERE session_id = ?').get(TOUR_SESSION) as { n: number }).n
})
const NONE = { sessions: 0, decisions: 0, reviews: 0, changes: 0, messages: 0 }

describe('sample project', () => {
  it('is a git repo with one commit by a repo-local identity, made once and reused', async () => {
    const dir = await ensureSampleProject(userData)
    expect(dir).toBe(join(userData, 'sample-project'))
    expect(readdirSync(dir).sort()).toEqual(['.git', 'README.md', 'todo.js'])
    expect(git(dir, ['rev-list', '--count', 'HEAD'])).toBe('1')
    expect(git(dir, ['branch', '--show-current'])).toBe('main')
    expect(git(dir, ['config', '--local', 'user.email'])).toBe('walkthrough@signoff.invalid')
    expect(git(dir, ['status', '--porcelain'])).toBe('')
    const head = git(dir, ['rev-parse', 'HEAD'])
    writeFileSync(join(dir, 'README.md'), 'my own notes\n')
    expect(await ensureSampleProject(userData)).toBe(dir)
    expect(git(dir, ['rev-parse', 'HEAD'])).toBe(head)
    expect(readFileSync(join(dir, 'README.md'), 'utf8')).toBe('my own notes\n')
  })

  it('a try that stopped before the commit is finished on the next call', async () => {
    const dir = join(userData, 'sample-project')
    mkdirSync(dir)
    git(dir, ['init', '-q'])
    await ensureSampleProject(userData)
    expect(git(dir, ['rev-list', '--count', 'HEAD'])).toBe('1')
    expect(git(dir, ['ls-files']).split('\n').sort()).toEqual(['README.md', 'todo.js'])
  })

  // SIGNOFF-61: git goes through the app's git line, so the window does not wait on it.
  it('does not block while git runs, and two calls at once make it once', async () => {
    let ticked = false
    setImmediate(() => { ticked = true })
    const both = Promise.all([ensureSampleProject(userData), ensureSampleProject(userData)])
    expect(existsSync(join(userData, 'sample-project', '.git'))).toBe(false) // nothing ran before this call returned
    const [a, b] = await both
    expect([a, b, ticked]).toEqual([join(userData, 'sample-project'), join(userData, 'sample-project'), true])
    expect(git(a, ['rev-list', '--count', 'HEAD'])).toBe('1')
  })
})

describe('sample decision and review', () => {
  it('posts one TOUR decision on a removed tour session, never on a real one', () => {
    expect(postTourDecision(db)).toBe(TOUR_DECISION)
    const b = readBoard(db)
    expect(b.decisions.filter((d) => d.ticket === TOUR_TICKET).map((d) => ({ id: d.id, session: d.session, status: d.status, options: d.options }))).toEqual([
      { id: 'TOUR/1', session: TOUR_SESSION, status: 'open', options: ['English', 'Simple English, short sentences'] }
    ])
    // removed: ChatManager.wake never starts it (chat.test.ts "a removed session is not started again")
    expect(b.sessions.filter((s) => s.id === TOUR_SESSION).map((s) => ({ archived: s.archived, state: s.state, via: s.via }))).toEqual([{ archived: true, state: 'waiting', via: 'tour' }])
    // posting again (Back, then Next) keeps one
    postTourDecision(db)
    expect(tourRows(db).decisions).toBe(1)
  })

  it('answered or not, clearing removes the decision, its message and the tour session', () => {
    postTourDecision(db)
    expect(answerFromBoard(db, TOUR_DECISION, 'English')).toBe(TOUR_SESSION)
    expect(tourRows(db).messages).toBe(1)
    expect(clearTour(db, userData)).toEqual({ decisions: 1, reviews: 0 })
    expect(tourRows(db)).toEqual(NONE)
  })

  it('the review touches only a scratch file in the app data folder; clearing removes it and the file', () => {
    const outside = join(root, 'my-repo')
    mkdirSync(outside)
    writeFileSync(join(outside, 'greeting.txt'), 'Hello\n')
    const rid = postTourReview(db, userData)
    const r = readBoard(db).reviews.find((x) => x.id === rid)!
    expect({ ticket: r.ticket, session: r.session, status: r.status, files: r.changes.map((c) => c.file) }).toEqual({ ticket: TOUR_TICKET, session: TOUR_SESSION, status: 'open', files: [`${SCRATCH_DIR}/greeting.txt`] })
    expect(readFileSync(join(userData, SCRATCH_DIR, 'greeting.txt'), 'utf8')).toBe('Hello\n')
    expect(readFileSync(join(outside, 'greeting.txt'), 'utf8')).toBe('Hello\n')
    expect(readdirSync(root).sort()).toEqual(['App Data', 'my-repo'])
    setVerdict(db, rid, 'C1', 'accept')
    expect(submitReview(db, rid)).toBe('accepted')
    expect(clearTour(db, userData)).toEqual({ decisions: 0, reviews: 1 })
    expect(tourRows(db)).toEqual(NONE)
    expect(existsSync(join(userData, SCRATCH_DIR))).toBe(false)
  })

  it('a patch that leaves the app data folder is refused', () => {
    expect(patchStaysIn(userData, sampleReview(userData).patch)).toBe(true)
    expect(patchStaysIn(userData, 'diff --git a/../my-repo/x b/../my-repo/x\n@@ -1 +1 @@\n-a\n+b')).toBe(false)
    expect(patchStaysIn(userData, `diff --git a/${join(root, 'x')} b/${join(root, 'x')}\n@@ -1 +1 @@\n-a\n+b`)).toBe(false)
  })

  it('items left by an interrupted tour are removed on the next start (a new connection, as after a restart)', () => {
    postTourDecision(db)
    postTourReview(db, userData)
    db.close()
    const next = openStore(dbPath)
    expect(tourRows(next)).toMatchObject({ sessions: 1, decisions: 1, reviews: 1 })
    expect(clearTour(next, userData)).toEqual({ decisions: 1, reviews: 1 })
    expect(tourRows(next)).toEqual(NONE)
    expect(clearTour(next, userData)).toEqual({ decisions: 0, reviews: 0 })
  })

  it('leaves everything else on the board alone', () => {
    db.prepare("INSERT INTO sessions (id, state, started_at, updated_at) VALUES ('mine', 'working', 't', 't')").run()
    postTourDecision(db)
    clearTour(db, userData)
    expect(readBoard(db).sessions.map((s) => s.id)).toEqual(['mine'])
  })
})

describe('walkthrough settings', () => {
  it('not done and at step 0 by default; saves done and the step reached; refuses bad values', () => {
    expect(getSettings(db)).toMatchObject({ tourDone: false, tourStep: 0 })
    saveSettings(db, { tourStep: 4 })
    saveSettings(db, { tourDone: true })
    expect(getSettings(db)).toMatchObject({ tourDone: true, tourStep: 4 })
    expect(() => saveSettings(db, { tourStep: 7 })).toThrow('bad walkthrough step 7')
    expect(() => saveSettings(db, { tourDone: 'yes' as unknown as boolean })).toThrow('bad walkthrough done yes')
  })
})
