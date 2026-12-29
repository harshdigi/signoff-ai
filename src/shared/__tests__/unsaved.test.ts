// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { EventEmitter } from 'events'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { asFailures, asPaths, CHANGED_ON_DISK, holdQuit, NO_ANSWER, saveEach, SaveAllRequests, saveFailedText, UnsavedGuard, unsavedQuestion, type Choice, type Leaving, type Question, type SaveFailure, type Told } from '../unsaved'
import { reportUnsaved } from '../../renderer/src/ide/unsaved-report'

// SIGNOFF-61: closing the window or quitting with unsaved editor files asks once: Save all / Discard / Cancel.
const flush = (): Promise<void> => new Promise((r) => setImmediate(r))

function guardWith(answers: Choice[], saves: SaveFailure[][] = []): { guard: UnsavedGuard; asked: Question[]; told: Told[]; left: Leaving[]; saved: () => number } {
  const asked: Question[] = []
  const told: Told[] = []
  const left: Leaving[] = []
  let saved = 0
  const guard = new UnsavedGuard({
    ask: async (q) => { asked.push(q); return answers.shift()! },
    saveAll: async () => { saved++; return saves.shift() ?? [] },
    tell: (t) => told.push(t),
    leave: (kind) => left.push(kind)
  })
  return { guard, asked, told, left, saved: () => saved }
}

describe('the question on close and quit', () => {
  it('nothing unsaved: no question, nothing held', async () => {
    const g = guardWith([])
    expect([g.guard.hold('window'), g.guard.hold('quit')]).toEqual([false, false])
    g.guard.report([])
    expect(g.guard.hold('quit')).toBe(false)
    await flush()
    expect(g.asked).toEqual([])
  })

  it('unsaved files: held, and asked with how many and which', async () => {
    const g = guardWith(['cancel'])
    g.guard.report(['app/a.rb', 'app/b.rb'])
    expect(g.guard.hold('quit')).toBe(true)
    await flush()
    expect(g.asked).toEqual([{ message: '2 files have unsaved changes', detail: 'app/a.rb\napp/b.rb\n\nDiscard loses these changes.', buttons: ['Save all', 'Discard', 'Cancel'] }])
  })

  it('words the question for one file, and lists at most ten', () => {
    expect(unsavedQuestion(['app/a.rb'])).toEqual({ message: '1 file has unsaved changes', detail: 'app/a.rb\n\nDiscard loses this change.', buttons: ['Save', 'Discard', 'Cancel'] })
    const many = Array.from({ length: 12 }, (_, i) => `f${i}.rb`)
    expect(unsavedQuestion(many).detail).toBe(`${many.slice(0, 10).join('\n')}\nand 2 more\n\nDiscard loses these changes.`)
  })

  it('Cancel keeps the app open, and the next quit asks again', async () => {
    const g = guardWith(['cancel', 'cancel'])
    g.guard.report(['a.rb'])
    g.guard.hold('quit')
    await flush()
    expect([g.left, g.saved()]).toEqual([[], 0])
    expect(g.guard.hold('quit')).toBe(true)
    await flush()
    expect(g.asked).toHaveLength(2)
  })

  it('Discard leaves without saving, and the quit it starts is not asked again', async () => {
    const g = guardWith(['discard'])
    g.guard.report(['a.rb'])
    g.guard.hold('quit')
    await flush()
    expect([g.left, g.saved()]).toEqual([['quit'], 0])
    // app.quit() runs before-quit again, then the window's close.
    expect([g.guard.hold('quit'), g.guard.hold('window')]).toEqual([false, false])
    await flush()
    expect(g.asked).toHaveLength(1)
  })

  it('Save all saves first, and leaves only then', async () => {
    const g = guardWith(['save'])
    g.guard.report(['a.rb', 'b.rb'])
    g.guard.hold('window')
    await flush()
    expect([g.saved(), g.left, g.told]).toEqual([1, ['window'], []])
    expect(g.guard.hold('window')).toBe(false)
  })

  it('a failed save keeps the window, names the file, and the next close asks again', async () => {
    const g = guardWith(['save', 'cancel'], [[{ path: 'app/b.rb', why: 'EACCES: permission denied' }]])
    g.guard.report(['app/a.rb', 'app/b.rb'])
    g.guard.hold('quit')
    await flush()
    expect(g.left).toEqual([])
    expect(g.told).toEqual([{ message: 'Still open: 1 file could not be saved', detail: 'app/b.rb: EACCES: permission denied' }])
    expect(g.guard.hold('quit')).toBe(true)
    await flush()
    expect(g.asked).toHaveLength(2)
  })

  it('close, then quit while the question is open: one question, and the answer quits', async () => {
    let answer: (c: Choice) => void = () => {}
    const asked: Question[] = []
    const left: Leaving[] = []
    const guard = new UnsavedGuard({ ask: (q) => { asked.push(q); return new Promise((r) => { answer = r }) }, saveAll: async () => [], tell: () => {}, leave: (k) => left.push(k) })
    guard.report(['a.rb'])
    expect([guard.hold('window'), guard.hold('quit'), guard.hold('window')]).toEqual([true, true, true])
    answer('discard')
    await flush()
    expect([asked.length, left]).toEqual([1, ['quit']])
  })

  it('an edit after the answer is asked about again', async () => {
    const g = guardWith(['discard', 'cancel'])
    g.guard.report(['a.rb'])
    g.guard.hold('quit')
    await flush()
    g.guard.report(['a.rb', 'b.rb'])
    expect(g.guard.hold('quit')).toBe(true)
  })

  it('a window that closed or a page that died has nothing left to save', () => {
    const g = guardWith([])
    g.guard.report(['a.rb'])
    g.guard.pageGone()
    expect(g.guard.hold('quit')).toBe(false)
  })

  it('a question that breaks keeps the app open and says why', async () => {
    const told: Told[] = []
    const left: Leaving[] = []
    const guard = new UnsavedGuard({ ask: async () => { throw new Error('no dialog') }, saveAll: async () => [], tell: (t) => told.push(t), leave: (k) => left.push(k) })
    guard.report(['a.rb'])
    guard.hold('quit')
    await flush()
    expect([left, told]).toEqual([[], [{ message: 'Still open: could not finish closing', detail: 'no dialog' }]])
    expect(guard.hold('quit')).toBe(true)
  })

  it('words several failures', () => {
    expect(saveFailedText([{ path: 'a.rb', why: 'x' }, { path: 'b.rb', why: 'y' }])).toEqual({ message: 'Still open: 2 files could not be saved', detail: 'a.rb: x\nb.rb: y' })
  })
})

describe('Save all, asked of the page', () => {
  afterEach(() => vi.useRealTimers())

  it('is answered by the page: nothing failed, or the files that did', async () => {
    const sent: number[] = []
    const saves = new SaveAllRequests((id) => { sent.push(id); return true }, 1000)
    const first = saves.ask()
    saves.reply(sent[0], [])
    expect(await first).toEqual([])
    const second = saves.ask()
    saves.reply(sent[1], [{ path: 'a.rb', why: CHANGED_ON_DISK }])
    expect(await second).toEqual([{ path: 'a.rb', why: CHANGED_ON_DISK }])
  })

  it('a page that never answers is a failed save, not a hung quit', async () => {
    vi.useFakeTimers()
    const saves = new SaveAllRequests(() => true, 1000)
    const asked = saves.ask()
    vi.advanceTimersByTime(1000)
    expect(await asked).toEqual([{ path: 'Save all', why: NO_ANSWER }])
    saves.reply(1, []) // too late: dropped
  })

  it('no page to ask is a failed save at once', async () => {
    expect(await new SaveAllRequests(() => false, 1000).ask()).toEqual([{ path: 'Save all', why: NO_ANSWER }])
  })

  it("drops a reply for another request, and reads a broken reply as a failure", async () => {
    const saves = new SaveAllRequests(() => true, 1000)
    const asked = saves.ask()
    saves.reply(7, [])
    saves.reply('1', [])
    saves.reply(1, 'saved')
    expect(await asked).toEqual([{ path: 'Save all', why: "the window's answer could not be read" }])
    expect(asFailures([{ path: 'a.rb' }])).toEqual([{ path: 'Save all', why: "the window's answer could not be read" }])
  })

  it('takes only a list of paths from the page', () => {
    expect(asPaths(['a.rb', 3, '', 'b.rb'])).toEqual(['a.rb', 'b.rb'])
    expect(asPaths('a.rb')).toEqual([])
  })

  it('saves each file through the given save: a conflict or an error is a failure with its reason', async () => {
    const save = async (f: string): Promise<'saved' | 'conflict'> => {
      if (f === 'c.rb') throw new Error('disk full')
      return f === 'b.rb' ? 'conflict' : 'saved'
    }
    expect(await saveEach(['a.rb', 'b.rb', 'c.rb'], save, (f) => `repo/${f}`, (e) => (e as Error).message)).toEqual([{ path: 'repo/b.rb', why: CHANGED_ON_DISK }, { path: 'repo/c.rb', why: 'disk full' }])
  })
})

describe('a held quit', () => {
  const quitEvent = (): { defaultPrevented: boolean; preventDefault: () => void } => {
    const e = { defaultPrevented: false, preventDefault: () => { e.defaultPrevented = true } }
    return e
  }

  it('runs no clean-up; a quit that goes ahead runs it all', () => {
    const app = new EventEmitter()
    let held = true
    const ran: string[] = []
    holdQuit(app, () => held)
    app.on('before-quit', () => ran.push('terminals'))
    app.on('before-quit', () => ran.push('chats'))
    app.on('activate', () => ran.push('activate'))
    const first = quitEvent()
    app.emit('before-quit', first)
    expect([first.defaultPrevented, ran]).toEqual([true, []])
    held = false
    const second = quitEvent()
    app.emit('before-quit', second)
    app.emit('activate')
    expect([second.defaultPrevented, ran]).toEqual([false, ['terminals', 'chats', 'activate']])
  })
})

describe("the page's side", () => {
  it('reports at start and on every change, and answers Save all', async () => {
    const reports: string[][] = []
    const saved: [number, SaveFailure[]][] = []
    let paths: string[] = []
    let changed: () => void = () => {}
    let saveAll: (id: number) => void = () => {}
    reportUnsaved(
      { report: (p) => reports.push(p), saved: (id, failed) => saved.push([id, failed]), onSaveAll: (cb) => { saveAll = cb } },
      { subscribe: (fn) => { changed = fn }, paths: () => paths, saveAll: async () => [{ path: 'a.rb', why: 'x' }] },
      String
    )
    paths = ['repo/a.rb']
    changed()
    saveAll(4)
    await flush()
    expect([reports, saved]).toEqual([[[], ['repo/a.rb']], [[4, [{ path: 'a.rb', why: 'x' }]]]])
  })

  it('a Save all that throws is answered as a failure', async () => {
    const saved: [number, SaveFailure[]][] = []
    let saveAll: (id: number) => void = () => {}
    reportUnsaved({ report: () => {}, saved: (id, failed) => saved.push([id, failed]), onSaveAll: (cb) => { saveAll = cb } }, { subscribe: () => {}, paths: () => [], saveAll: async () => { throw new Error('boom') } }, (e) => (e as Error).message)
    saveAll(1)
    await flush()
    expect(saved).toEqual([[1, [{ path: 'Save all', why: 'boom' }]]])
  })
})
