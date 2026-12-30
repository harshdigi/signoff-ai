// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { join, resolve, sep } from '../shared/path'
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'fs'
import { deleteSession, postDecision, addReview, setRemoved, splitPatch, touchSession } from '../shared/board'
import { runGit } from './git-run'
import type { Store } from './store'

// First-run walkthrough (the guided tour): its sample project and its sample board items.
// - The sample decision and review sit on their own removed session, never on yours:
//   answering one queues a message to its session, and a removed session is never started (ChatManager.wake).
// - Clearing deletes that session and all it posted (deleteSession), so nothing of the tour stays on the board.
export const TOUR_TICKET = 'TOUR'
export const TOUR_SESSION = 'tour-walkthrough'
export const TOUR_DECISION = `${TOUR_TICKET}/1`
export const SAMPLE_DIR = 'sample-project'
export const SCRATCH_DIR = 'tour-scratch'

const SAMPLE_FILES: Record<string, string> = {
  'README.md': '# Sample project\n\nA tiny to-do list. The Signoff AI walkthrough uses it.\n\nRun it with: node todo.js\n',
  'todo.js': [
    "const todos = ['Read the README', 'Start a session']",
    '',
    'function add(text) {',
    '  todos.push(text)',
    '  return todos.length',
    '}',
    '',
    "add('Answer a question')",
    "console.log(todos.map((t, i) => `${i + 1}. ${t}`).join('\\n'))",
    ''
  ].join('\n')
}

// Through the git line, one command after the other: the app's window never waits on git (SIGNOFF-61).
const git = runGit

const hasCommit = async (dir: string): Promise<boolean> => {
  if (!existsSync(join(dir, '.git'))) return false
  try {
    await git(dir, ['rev-parse', '--verify', '-q', 'HEAD'])
    return true
  } catch {
    return false // no commit yet: an earlier try stopped half way, so it is finished below
  }
}

// The sample project: made once, then reused as it is (your edits there are kept).
// - The name and email are set in this repo only, so commits work on a machine with no git identity.
// - Signing and global hooks are off for the one commit, so a signing key or a hook cannot block it.
// - Two calls at once (a double click) share one making: the second would fail on "nothing to commit".
const making = new Map<string, Promise<string>>()
export function ensureSampleProject(userData: string): Promise<string> {
  const running = making.get(userData) ?? makeSampleProject(userData).finally(() => making.delete(userData))
  making.set(userData, running)
  return running
}

async function makeSampleProject(userData: string): Promise<string> {
  const dir = join(userData, SAMPLE_DIR)
  if (await hasCommit(dir)) return dir
  mkdirSync(dir, { recursive: true })
  for (const [name, text] of Object.entries(SAMPLE_FILES)) if (!existsSync(join(dir, name))) writeFileSync(join(dir, name), text)
  await git(dir, ['init', '-q'])
  await git(dir, ['symbolic-ref', 'HEAD', 'refs/heads/main'])
  await git(dir, ['config', 'user.name', 'Signoff AI walkthrough'])
  await git(dir, ['config', 'user.email', 'walkthrough@signoff.invalid'])
  await git(dir, ['add', '--', ...Object.keys(SAMPLE_FILES)])
  await git(dir, ['-c', 'commit.gpgsign=false', '-c', `core.hooksPath=${join(dir, '.git', 'hooks')}`, 'commit', '-q', '-m', 'Sample project for the walkthrough'])
  return dir
}

// The tour's own session: removed (so never started or listed), waiting (so its items show under All decisions).
const tourSession = (db: Store): void =>
  touchSession(db, TOUR_SESSION, { title: 'Walkthrough sample', via: 'tour', state: 'waiting', archived: true })

export function postTourDecision(db: Store): string {
  return db.transaction(() => {
    tourSession(db)
    return postDecision(db, {
      ticket: TOUR_TICKET, number: '1', session: TOUR_SESSION, force: true,
      question: 'Which language should replies use?',
      options: ['English', 'Simple English, short sentences'],
      context: ['This is a sample question from the walkthrough.', 'Pick an option. Nothing changes in your project.']
    })
  })()
}

// The sample review's file, relative to the app data folder; its patch, and where that file is on disk.
export function sampleReview(userData: string): { file: string; target: string; before: string; patch: string } {
  const file = `${SCRATCH_DIR}/greeting.txt`
  const before = 'Hello\n'
  const patch = [`diff --git a/${file} b/${file}`, `--- a/${file}`, `+++ b/${file}`, '@@ -1 +1 @@', '-Hello', '+Hello, and welcome to Signoff AI'].join('\n')
  return { file, target: join(userData, file), before, patch }
}

// True when every file the patch names stays inside the app data folder.
export const patchStaysIn = (userData: string, patch: string): boolean =>
  splitPatch(patch).every((p) => resolve(userData, p.file).startsWith(resolve(userData) + sep))

export function postTourReview(db: Store, userData: string): string {
  const s = sampleReview(userData)
  if (!patchStaysIn(userData, s.patch)) throw new Error('the sample review must stay inside the app data folder')
  mkdirSync(join(userData, SCRATCH_DIR), { recursive: true })
  writeFileSync(s.target, s.before)
  return db.transaction(() => {
    tourSession(db)
    return addReview(db, {
      ticket: TOUR_TICKET, session: TOUR_SESSION, title: 'Sample change: a friendlier greeting',
      summary: 'A sample from the walkthrough. Sign it off, or dismiss it. Nothing is applied to any project.',
      patch: s.patch, sensitive: [], checks: [], impact: null
    }).id
  })()
}

// Removes every tour item: the tour session with its decisions, reviews and messages, and the scratch file.
// Safe to call any time (on start, on skip, on finish); returns what it removed.
export function clearTour(db: Store, userData: string): { decisions: number; reviews: number } {
  const count = (table: 'decisions' | 'reviews'): number =>
    (db.prepare(`SELECT count(*) AS n FROM ${table} WHERE session_id = ?`).get(TOUR_SESSION) as { n: number }).n
  const removed = { decisions: count('decisions'), reviews: count('reviews') }
  if (db.prepare('SELECT 1 FROM sessions WHERE id = ?').get(TOUR_SESSION)) {
    setRemoved(db, TOUR_SESSION, true)
    deleteSession(db, TOUR_SESSION)
  }
  rmSync(join(userData, SCRATCH_DIR), { recursive: true, force: true })
  return removed
}
