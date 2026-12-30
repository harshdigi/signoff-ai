// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import type { App, IpcMain } from 'electron'
import type { Failures } from './failures'

// What counts as a failure of the app (SIGNOFF-73). It only listens: Electron's own crash dialog, the messages you
// see and the log stay as they are.
export const FROZEN_MS = 10_000
const DIED = ['crashed', 'oom', 'launch-failed', 'integrity-failure', 'memory-eviction']

export function watchFailures(app: App, proc: NodeJS.Process, failures: Failures): void {
  proc.on('uncaughtExceptionMonitor', (e) => failures.record('app-crash', e))
  proc.on('unhandledRejection', (e) => {
    console.error('Unhandled rejection:', e) // Node says this itself only while nobody listens
    failures.record('app-crash', e)
  })
  app.on('render-process-gone', (_e, _page, d) => {
    if (d.reason !== 'clean-exit' && d.reason !== 'killed') failures.record('window-crash', `The window's process ended: ${d.reason} (${d.exitCode})`)
  })
  // The signoff command runs in helper processes of its own and may well end with an error: only real crashes count.
  app.on('child-process-gone', (_e, d) => { if (DIED.includes(d.reason)) failures.record('app-crash', `A helper process ended: ${d.type}, ${d.reason} (${d.exitCode})`) })
  app.on('browser-window-created', (_e, window) => {
    let timer: NodeJS.Timeout | null = null
    const over = (): void => { if (timer) clearTimeout(timer); timer = null }
    window.webContents.on('unresponsive', () => { timer ??= setTimeout(() => { timer = null; failures.record('window-frozen', `No answer for ${FROZEN_MS / 1000} seconds or more`) }, FROZEN_MS) })
    window.webContents.on('responsive', over)
    window.on('closed', over)
  })
}

// From the window: what went wrong there. Text only, and cut, whatever the page sends.
export function registerFailureIpc(ipc: IpcMain, failures: Failures): void {
  ipc.on('failure:window', (_e, message: unknown, stack: unknown) => failures.record('window-error', String(message).slice(0, 2000), String(stack ?? '').slice(0, 8000)))
  ipc.on('failure:setup', (_e, step: unknown, code: unknown) => failures.record('setup', `${String(step).slice(0, 80)} ended with code ${Number(code)}`))
}

// A request that failed is recorded and fails as before. expected: a refusal the user is told about, no failure.
export function recording<A extends unknown[], R>(failures: Failures, run: (...a: A) => R, expected: (e: unknown) => boolean = () => false): (...a: A) => R {
  const note = (e: unknown): void => { if (!expected(e)) failures.record('chat-start', e) }
  return (...a) => {
    try {
      const r = run(...a)
      if (r instanceof Promise) void r.catch(note)
      return r
    } catch (e) {
      note(e)
      throw e
    }
  }
}
