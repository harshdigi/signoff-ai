// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'fs'
import type { Store } from './store'
import { cleanError, FAILURES_A_DAY, ownFrames, sameFailure, type FailureKind, type FailureReport, type FailuresView, type SentReport } from '../shared/failures'

// Keeps failures until they can be sent (SIGNOFF-73).
// - Written to a file the moment they happen, so a crash, no connection or not being signed in loses nothing.
// - The same failure is one report with a count, sent at most once a day; at most FAILURES_A_DAY a day in all.
// - Turned off: nothing is recorded, and what was waiting is deleted.
// - Fallback: when the file cannot be read or written, it says so in the log and goes on; reports then last for this run.
export const FAILURES_FILE = 'failures.json'
export const RUNNING_FILE = 'running'
export const SEND_AFTER_MS = 60_000
const KEEP_WAITING = 50
const KEEP_SENT = 20
type Kept = { waiting: FailureReport[]; sent: SentReport[]; day: string; sentToday: number }
// from: how many went out today already, so the first name to try.
export type SendReport = (report: FailureReport, from: number) => Promise<void>

export type FailuresParts = {
  dir: string; version: string; system: string
  enabled: () => boolean
  names: () => string[]          // the names you gave things: folders, branches, tickets, titles, your user name
  recorded?: () => void
  today?: () => string
}
// What you named: titles, tickets, branches, and every folder on the way to a session's.
export function givenNames(db: Store): string[] {
  const rows = db.prepare('SELECT DISTINCT title, ticket, branch, cwd FROM sessions').all() as Record<'title' | 'ticket' | 'branch' | 'cwd', string | null>[]
  return rows.flatMap((r) => [r.title, r.ticket, r.branch, ...(r.cwd ?? '').split(/[\\/]/)]).filter((n): n is string => !!n)
}
const localDay = (): string => new Date().toLocaleDateString('sv-SE')

export class Failures {
  private kept: Kept
  private sending: Promise<void> | null = null
  private file: string
  private today: () => string
  constructor(private o: FailuresParts) {
    this.file = `${o.dir}/${FAILURES_FILE}`
    this.today = o.today ?? localDay
    this.kept = this.read()
  }

  view(): FailuresView {
    return this.o.enabled() ? { on: true, waiting: this.kept.waiting, sent: this.kept.sent } : { on: false, waiting: [], sent: this.kept.sent }
  }

  // Never throws: it is called from inside other failures.
  record(kind: FailureKind, error: unknown, stack?: string): void {
    try {
      if (!this.o.enabled()) return
      const message = error instanceof Error ? `${error.name === 'Error' ? '' : `${error.name}: `}${error.message}` : String(error)
      const day = this.today()
      const report: FailureReport = {
        kind, error: this.cleaned(message), where: ownFrames(stack ?? (error instanceof Error ? error.stack ?? '' : '')),
        version: this.o.version, system: this.o.system, count: 1, first: day, last: day
      }
      const known = this.kept.waiting.find((w) => sameFailure(w, report))
      if (known) { known.count++; known.last = day }
      else this.kept.waiting = [...this.kept.waiting, report].slice(-KEEP_WAITING)
      this.save()
      this.o.recorded?.()
    } catch (e) {
      console.error('a failure could not be recorded:', e)
    }
  }

  // Sends what waits, one by one; what does not get through stays for the next time.
  send(send: SendReport): Promise<void> {
    return (this.sending ??= this.sendAll(send).finally(() => { this.sending = null }))
  }

  // Turned off in Settings: what was waiting is deleted. On: nothing happens.
  forgetIfOff(): void {
    if (!this.kept.waiting.length || this.o.enabled()) return
    this.kept.waiting = []
    this.save()
  }

  // The app was still marked as running when it started: it never got to close last time.
  started(): void {
    const mark = `${this.o.dir}/${RUNNING_FILE}`
    try {
      const last = existsSync(mark) ? readFileSync(mark, 'utf8') : null
      if (last !== null) this.record('unclean-exit', last === this.o.version ? 'The app did not close' : 'The app did not close, before an update')
      writeFileSync(mark, this.o.version, { mode: 0o600 })
    } catch (e) {
      console.error('could not note that the app is running:', e)
    }
  }
  closed(): void { rmSync(`${this.o.dir}/${RUNNING_FILE}`, { force: true }) }

  private async sendAll(send: SendReport): Promise<void> {
    if (!this.o.enabled()) return
    const day = this.today()
    if (this.kept.day !== day) { this.kept.day = day; this.kept.sentToday = 0 }
    for (const report of [...this.kept.waiting]) {
      if (this.kept.sentToday >= FAILURES_A_DAY) break
      if (this.kept.sent.some((s) => sameFailure(s.report, report) && s.day === day)) continue // once a day each; counted until then
      const going = { ...report } // as it is now: the kept one goes on counting
      await send(going, this.kept.sentToday)
      this.kept.sentToday++
      // It may have happened again while this one was on its way: only what was sent is taken off.
      const left = this.kept.waiting.find((w) => sameFailure(w, report))
      if (left && left.count > going.count) { left.count -= going.count; left.first = left.last }
      else this.kept.waiting = this.kept.waiting.filter((w) => !sameFailure(w, report))
      this.kept.sent = [{ report: going, day }, ...this.kept.sent].slice(0, KEEP_SENT)
      this.save()
    }
  }

  // Fallback: without the list of your names the message cannot be cleaned, so the report goes without it.
  private cleaned(message: string): string {
    try { return cleanError(message, this.o.names()) } catch (e) { console.error('names could not be read; this report has no message:', e); return 'message left out' }
  }
  private read(): Kept {
    const none: Kept = { waiting: [], sent: [], day: '', sentToday: 0 }
    if (!existsSync(this.file)) return none
    try {
      const k = JSON.parse(readFileSync(this.file, 'utf8')) as Kept
      return Array.isArray(k.waiting) && Array.isArray(k.sent) ? k : none
    } catch (e) {
      console.warn('the kept failure reports cannot be read, so they are dropped:', (e as Error).message)
      return none
    }
  }
  private save(): void {
    try {
      writeFileSync(`${this.file}.tmp`, JSON.stringify(this.kept), { mode: 0o600 })
      renameSync(`${this.file}.tmp`, this.file)
    } catch (e) {
      console.error('failure reports could not be saved:', e)
    }
  }
}
