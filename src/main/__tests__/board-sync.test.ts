// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { mkdtempSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { describe, expect, it } from 'vitest'
import { BoardSync, HISTORY_PAGE, readBoard, RECENT_SETTLED, type BoardState } from '../board-state'
import { openStore, type Store } from '../store'
import { applyBoardDelta, moreHistory, type BoardDelta, type HistoryPage } from '../../shared/board-delta'
import * as b from '../../shared/board'
import { recordActivity } from '../../shared/activity'
import { addCase, setCase } from '../../shared/testplan'
import { addComment } from '../../shared/comments'
import { createTicket } from '../../shared/tickets'
import { boardEvents } from '../../renderer/src/addons/board-events'

// SIGNOFF-60: the whole board (4.5 MB) was sent on every change. The window now keeps it and gets what changed.
const PATCH = 'diff --git a/x.rb b/x.rb\n--- a/x.rb\n+++ b/x.rb\n@@ -1 +1 @@\n-a\n+b\n'
const store = (): Store => openStore(join(mkdtempSync(join(tmpdir(), 'bsync-')), 'b.db'))
const bytes = (v: unknown): number => JSON.stringify(v).length
const rows = (d: BoardDelta<BoardState> | HistoryPage<BoardState>): number[] => [d.decisions.upsert.length, d.reviews.upsert.length, d.messages.upsert.length]

// A window: what it holds after applying every answer, as useBoard does.
class Window {
  board: BoardState | null = null
  constructor(private sync: BoardSync) {}
  open(): BoardDelta<BoardState> {
    const d = this.sync.sync(true)
    this.board = applyBoardDelta(null, d)
    return d
  }
  refresh(): BoardDelta<BoardState> {
    const d = this.sync.sync(false)
    this.board = applyBoardDelta(this.board, d)
    return d
  }
  loadHistory(): number {
    let pages = 0
    for (let page = this.sync.history(); ; page = this.sync.history()) {
      this.board = applyBoardDelta(this.board, page)
      pages++
      if (!moreHistory(page.older)) return pages
    }
  }
}

// settled decisions, half of them with a submitted review, each with a delivered message.
function withHistory(db: Store, decisions: number): void {
  b.touchSession(db, 's1', { title: 'first' })
  b.touchSession(db, 's2', { title: 'second' })
  b.withdraw(db, b.postDecision(db, { ticket: 'KA-0', number: 'D1', session: 's2', question: 'The oldest, dismissed' }), 'you', 'not now')
  for (let i = 1; i <= decisions; i++) {
    const id = b.postDecision(db, { ticket: 'KA-1', number: `D${i}`, session: 's1', question: `Question ${i}?`, options: ['a', 'b'] })
    b.answer(db, id, 'a', 'you')
    b.queueMessage(db, 's1', `answer to ${id}`, 'board', id)
    if (i % 2 === 0) {
      const r = b.addReview(db, { ticket: 'KA-1', session: 's1', title: `Review ${i}`, patch: PATCH, sensitive: [], checks: [], impact: null })
      b.submitReview(db, r.id, { version: 1 })
    }
  }
  b.popMessages(db, 's1')
}

describe('a new window', () => {
  it('gets the open items and the newest settled ones; the rest comes in pages, and then it holds the whole board', () => {
    const db = store()
    withHistory(db, 300)
    const open = b.postDecision(db, { ticket: 'KA-1', number: 'D900', session: 's2', question: 'Still open?' })
    const waiting = b.queueMessage(db, 's2', 'not delivered yet', 'board')
    const w = new Window(new BoardSync(db))
    const first = w.open()
    expect(rows(first)).toEqual([RECENT_SETTLED.decisions + 1, RECENT_SETTLED.reviews, RECENT_SETTLED.messages + 1])
    // Settled: 300 answered and the dismissed one; 150 reviews; 300 answers and 150 review results delivered.
    expect(first.older).toEqual({ decisions: 301 - RECENT_SETTLED.decisions, reviews: 150 - RECENT_SETTLED.reviews, messages: 450 - RECENT_SETTLED.messages })
    expect(w.board!.decisions.some((d) => d.id === open)).toBe(true)
    expect(w.board!.messages.some((m) => m.id === waiting.id)).toBe(true)
    expect(w.board!.decisions.at(-2)!.id).toBe('KA-1/D300') // the newest settled one is there before any history
    expect(bytes(first)).toBeLessThan(bytes(readBoard(db)) / 3)
    expect(w.loadHistory()).toBe(Math.ceil((450 - RECENT_SETTLED.messages) / HISTORY_PAGE))
    expect(w.board).toEqual(readBoard(db))
    expect(rows(w.refresh())).toEqual([0, 0, 0])
  })

  it('an old decision reopened before its page was sent shows as open at once', () => {
    const db = store()
    withHistory(db, 100)
    const w = new Window(new BoardSync(db))
    w.open()
    expect(w.board!.decisions.find((d) => d.id === 'KA-0/D1')).toBeUndefined()
    b.reopen(db, 'KA-0/D1')
    w.refresh()
    expect(w.board!.decisions.find((d) => d.id === 'KA-0/D1')?.status).toBe('open')
    w.loadHistory()
    expect(w.board).toEqual(readBoard(db))
  })

  it('opened again (a reload) starts over from nothing', () => {
    const db = store()
    withHistory(db, 60)
    const sync = new BoardSync(db)
    const before = new Window(sync)
    before.open()
    before.loadHistory()
    const again = new Window(sync)
    expect(rows(again.open())).toEqual([RECENT_SETTLED.decisions, RECENT_SETTLED.reviews, 90]) // 60 answers, 30 submitted reviews
    again.loadHistory()
    expect(again.board).toEqual(readBoard(db))
  })
})

describe('what a change sends', () => {
  const opened = (db: Store): Window => {
    const w = new Window(new BoardSync(db))
    w.open()
    w.loadHistory()
    return w
  }

  it('a tool call (live status only): the status and nothing else; every list the window has stays as it is', () => {
    const db = store()
    withHistory(db, 200)
    const w = opened(db)
    const before = w.board!
    recordActivity(db, 's1', { status: 'working', detail: 'Bash: npm test' }, Date.parse('2026-12-08T10:00:00Z'))
    const d = w.refresh()
    expect(Object.keys(d).sort()).toEqual(['activity', 'decisions', 'messages', 'older', 'reviews'])
    expect(rows(d)).toEqual([0, 0, 0])
    expect(bytes(d)).toBeLessThan(400)
    expect(w.board!.sessions.find((s) => s.id === 's1')!.activity).toEqual({ status: 'working', detail: 'Bash: npm test', since: '2026-12-08T10:00:00.000Z' })
    expect([w.board!.decisions === before.decisions, w.board!.reviews === before.reviews, w.board!.messages === before.messages, w.board!.tests === before.tests]).toEqual([true, true, true, true])
    expect(w.board!.sessions.find((s) => s.id === 's2')).toBe(before.sessions.find((s) => s.id === 's2')) // unchanged session: same object
    // Nothing changed at all: the very same board, so nothing draws again.
    const still = w.board!
    w.refresh()
    expect(w.board).toBe(still)
  })

  it('one answered decision: that decision and its message, not the history', () => {
    const db = store()
    withHistory(db, 200)
    const id = b.postDecision(db, { ticket: 'KA-2', number: 'D1', session: 's2', question: 'Which?' })
    const w = opened(db)
    b.answerFromBoard(db, id, 'the first')
    const d = w.refresh()
    expect([d.decisions.upsert.map((x) => `${x.id} ${x.status}`), d.messages.upsert.length, d.reviews.upsert.length]).toEqual([[`${id} answered`], 1, 0])
    expect(bytes(d)).toBeLessThan(bytes(readBoard(db)) / 50)
    expect(w.board).toEqual(readBoard(db))
  })

  it('every kind of change reaches the window: after each one it holds exactly the board', () => {
    const db = store()
    withHistory(db, 40)
    const w = opened(db)
    const same = (): void => { w.refresh(); expect(w.board).toEqual(readBoard(db)) }
    const d = b.postDecision(db, { ticket: 'KA-3', number: 'D1', session: 's2', question: 'Open?' })
    const steps: (() => void)[] = [
      () => b.setAside(db, d), () => b.bringBack(db, d), () => b.openForProduct(db, d, 'ask product'), () => b.backFromProduct(db, d),
      () => b.answer(db, d, 'yes', 'you'), () => b.ack(db, d, 's2'), () => b.addToThread(db, d, 'you', 'why?'), // a settled decision's thread grows
      () => b.addToThread(db, 'KA-1/D2', 'claude', 'an old one, same second'), () => b.reopen(db, 'KA-0/D1'), () => b.withdraw(db, 'KA-0/D1', 'you', 'not needed'),
      () => b.postDecision(db, { ticket: 'KA-3', number: 'D2', session: 's2', question: 'Told, not asked', level: 'inform', recommend: 'done', evidence: ['x.rb:1'] }),
      () => { const r = b.addReview(db, { ticket: 'KA-3', session: 's2', title: 'R', patch: PATCH, sensitive: [], checks: [], impact: null }); b.setVerdict(db, r.id, 'C1', 'question', 'why this?') },
      () => { const r = readBoard(db).reviews.at(-1)!; b.reviewReply(db, r.id, 'C1', 'claude', 'because'); b.setVerdict(db, r.id, 'C1', 'reject', 'shorter') },
      () => b.addReview(db, { ticket: 'KA-3', session: 's2', title: 'R', patch: PATCH, sensitive: [], checks: [], impact: null }), // the new version, in place
      () => b.submitReview(db, readBoard(db).reviews.at(-1)!.id, { version: 2 }),
      () => b.reviewReply(db, readBoard(db).reviews[0].id, 'C1', 'you', 'a late note on a closed review'),
      () => b.dismissReview(db, b.addReview(db, { ticket: 'KA-3', session: 's2', title: 'R2', patch: PATCH, sensitive: [], checks: [], impact: null }).id),
      () => b.queueMessage(db, 's2', 'hello', 'board'), () => b.popMessages(db, 's2', 'terminal'),
      () => b.markFailed(db, readBoard(db).messages.filter((m) => m.session === 's2').map((m) => m.id), 'typing was cut off'),
      () => b.resendMessage(db, readBoard(db).messages.find((m) => m.failed)!.id), () => b.popMessages(db, 's2', 'terminal'),
      () => b.markSubmitted(db, readBoard(db).messages.filter((m) => m.session === 's2').map((m) => m.id)),
      () => b.logTyped(db, 's2', 'typed in the chat'), () => b.renameSession(db, 's2', 'renamed'), () => b.touchSession(db, 's3', { title: 'third' }),
      () => recordActivity(db, 's3', { status: 'waiting', detail: 'permission' }, Date.now()),
      () => { addCase(db, 'KA-3', { title: 'case' }); setCase(db, 'KA-3', 1, { status: 'pass', by: 'you' }) },
      () => addComment(db, { session: 's2', root: '/r', path: 'x.rb', start: 1, end: 1, code: 'a', text: 'hm' }),
      () => createTicket(db, { key: 'KA-3', title: 'T', folder: '/r', strategy: 'main' }),
      () => b.setRemoved(db, 's1', true), () => b.deleteSession(db, 's1') // most of the history goes with it
    ]
    for (const step of steps) { step(); same() }
    expect(w.board!.decisions.map((x) => x.id)).toEqual(readBoard(db).decisions.map((x) => x.id))
  })

  it('a change made while the window was not asking (hidden for hours) arrives whole with the next answer', () => {
    const db = store()
    withHistory(db, 30)
    const w = opened(db)
    for (let i = 1; i <= 80; i++) b.answer(db, b.postDecision(db, { ticket: 'KA-9', number: `D${i}`, session: 's2', question: `Q${i}` }), 'ok', 'you')
    expect(rows(w.refresh())[0]).toBe(80)
    expect(w.board).toEqual(readBoard(db))
  })

  it('an answer that cannot be applied says so, so the window asks for everything again', () => {
    const db = store()
    withHistory(db, 5)
    const sync = new BoardSync(db)
    sync.sync(true)
    expect(() => applyBoardDelta(null, sync.sync(false))).toThrow('board change without the board it changes')
  })
})

describe('add-ons', () => {
  it('are told of a review that was just posted, not of old ones arriving as history', () => {
    const db = store()
    withHistory(db, 100)
    const sync = new BoardSync(db)
    const w = new Window(sync)
    w.open()
    const seen = boardEvents(null, w.board!).seen
    const old = new Set<string>()
    const page = sync.history()
    for (const r of page.reviews.upsert) old.add(r.id)
    w.board = applyBoardDelta(w.board, page)
    expect(page.reviews.upsert.length).toBe(50 - RECENT_SETTLED.reviews)
    const posted = b.addReview(db, { ticket: 'KA-1', session: 's2', title: 'new', patch: PATCH, sensitive: [], checks: [], impact: null })
    w.refresh()
    expect(boardEvents(seen, w.board!, (id) => old.has(id)).events).toEqual([{ name: 'reviewPosted', payload: { review: posted.id, session: 's2' } }])
  })
})
