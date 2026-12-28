// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2

// Unsaved editor files when the window closes or the app quits. Pure: main/ipc-unsaved.ts applies it to Electron,
// renderer/ide/unsaved-report.ts is the page's side.
// - The page tells main its unsaved files whenever the list changes. So "anything unsaved?" is answered at once from
//   what main already holds: a page that is hung or gone cannot hold a quit.
// - Asked once: Save all / Discard / Cancel. A close or quit while the question is open adds no second question.
// - Save all leaves only when every file was saved. A failed save keeps the app open and names the file.
export type Leaving = 'window' | 'quit'
export type Choice = 'save' | 'discard' | 'cancel'
export type SaveFailure = { path: string; why: string }
export type Question = { message: string; detail: string; buttons: string[] }
export type Told = { message: string; detail: string }

// In button order.
export const CHOICES: readonly Choice[] = ['save', 'discard', 'cancel']
export const CHANGED_ON_DISK = 'it changed on disk since you opened it (open the file to reload it or keep yours)'
export const NO_ANSWER = 'the window did not answer'
const LISTED = 10
const MAX_PATHS = 2000
const MAX_TEXT = 2000

const listed = (lines: string[]): string => [...lines.slice(0, LISTED), ...(lines.length > LISTED ? [`and ${lines.length - LISTED} more`] : [])].join('\n')

export function unsavedQuestion(paths: string[]): Question {
  const one = paths.length === 1
  return {
    message: one ? '1 file has unsaved changes' : `${paths.length} files have unsaved changes`,
    detail: `${listed(paths)}\n\nDiscard loses ${one ? 'this change' : 'these changes'}.`,
    buttons: [one ? 'Save' : 'Save all', 'Discard', 'Cancel']
  }
}

export function saveFailedText(failed: SaveFailure[]): Told {
  return {
    message: failed.length === 1 ? 'Still open: 1 file could not be saved' : `Still open: ${failed.length} files could not be saved`,
    detail: listed(failed.map((f) => `${f.path}: ${f.why}`))
  }
}

type GuardDeps = {
  ask: (q: Question) => Promise<Choice>
  saveAll: () => Promise<SaveFailure[]>
  tell: (t: Told) => void
  leave: (kind: Leaving) => void
}

export class UnsavedGuard {
  private unsaved: string[] = []
  private asking: Leaving | null = null
  // Answered Discard, or Save all and all saved: the close or quit now under way passes without a question.
  private cleared = false

  constructor(private deps: GuardDeps) {}

  // The page's list, sent whenever it changes. A new list ends an earlier answer.
  report(paths: string[]): void {
    this.unsaved = paths
    this.cleared = false
  }

  // The window closed, or its page died or was loaded again: its edits are gone with it, nothing is left to save.
  pageGone(): void {
    this.unsaved = []
    this.cleared = false
  }

  // True: stop this close or quit (the caller prevents the event). The question is then open, or opens now.
  hold(kind: Leaving): boolean {
    if (this.cleared || !this.unsaved.length) return false
    if (this.asking) {
      if (kind === 'quit') this.asking = 'quit' // quit asked while the window's question is open: the answer quits
      return true
    }
    this.asking = kind
    void this.decide()
    return true
  }

  private async decide(): Promise<void> {
    try {
      const choice = await this.deps.ask(unsavedQuestion(this.unsaved))
      if (choice === 'cancel') return
      if (choice === 'save') {
        const failed = await this.deps.saveAll()
        if (failed.length) return this.deps.tell(saveFailedText(failed))
      }
      this.cleared = true
      this.deps.leave(this.asking ?? 'window')
    } catch (e) {
      // The question or the save itself broke: the app stays open and says why.
      this.deps.tell({ message: 'Still open: could not finish closing', detail: String((e as Error)?.message ?? e) })
    } finally {
      this.asking = null
    }
  }
}

// One Save all sent to the page. Answered by the page's reply, or by a failure when none comes within waitMs.
export class SaveAllRequests {
  private open: { id: number; done: (failed: SaveFailure[]) => void } | null = null
  private last = 0

  // send: false when there is no page to ask.
  constructor(private send: (id: number) => boolean, private waitMs: number) {}

  ask(): Promise<SaveFailure[]> {
    return new Promise((resolve) => {
      const id = ++this.last
      const timer = setTimeout(() => this.settle(id, [{ path: 'Save all', why: NO_ANSWER }]), this.waitMs)
      this.open = { id, done: (failed) => { clearTimeout(timer); resolve(failed) } }
      if (!this.send(id)) this.settle(id, [{ path: 'Save all', why: NO_ANSWER }])
    })
  }

  // The page's reply. One for an older request, or after the wait ended, is dropped.
  reply(id: unknown, failed: unknown): void {
    if (typeof id === 'number') this.settle(id, asFailures(failed))
  }

  private settle(id: number, failed: SaveFailure[]): void {
    if (this.open?.id !== id) return
    const { done } = this.open
    this.open = null
    done(failed)
  }
}

// What the page sent, checked: main shows these in a dialog.
export function asPaths(v: unknown): string[] {
  if (!Array.isArray(v)) return []
  return v.filter((p): p is string => typeof p === 'string' && p.length > 0).slice(0, MAX_PATHS).map((p) => p.slice(0, MAX_TEXT))
}

// A reply that is not a list of failures counts as one failure: the app stays open.
export function asFailures(v: unknown): SaveFailure[] {
  const ok = (f: unknown): f is SaveFailure => !!f && typeof (f as SaveFailure).path === 'string' && typeof (f as SaveFailure).why === 'string'
  if (!Array.isArray(v) || !v.every(ok)) return [{ path: 'Save all', why: "the window's answer could not be read" }]
  return v.slice(0, MAX_PATHS).map((f) => ({ path: f.path.slice(0, MAX_TEXT), why: f.why.slice(0, MAX_TEXT) }))
}

// Saves each file through the editor's own save. Returns the ones not saved, and why.
export async function saveEach<F>(files: F[], save: (f: F) => Promise<'saved' | 'conflict'>, path: (f: F) => string, why: (e: unknown) => string): Promise<SaveFailure[]> {
  const failed: SaveFailure[] = []
  for (const f of files) {
    try {
      if ((await save(f)) === 'conflict') failed.push({ path: path(f), why: CHANGED_ON_DISK })
    } catch (e) {
      failed.push({ path: path(f), why: why(e) })
    }
  }
  return failed
}

// Quit can be stopped now, so clean-up on 'before-quit' must not run for a quit that was held.
// - Call before any other 'before-quit' listener is added: hold is asked first.
// - A listener added with app.on after this call is skipped when the quit was held.
type QuitEvent = { preventDefault: () => void; readonly defaultPrevented: boolean }
type QuitListener = (e: QuitEvent) => void
type QuitEmitter = { on(event: string, fn: QuitListener): unknown }

export function holdQuit(app: QuitEmitter, hold: () => boolean): void {
  const on = app.on.bind(app)
  on('before-quit', (e) => { if (hold()) e.preventDefault() })
  app.on = (event, fn) => {
    on(event, event === 'before-quit' ? (e) => { if (!e.defaultPrevented) fn(e) } : fn)
    return app
  }
}
