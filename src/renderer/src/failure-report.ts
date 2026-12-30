// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2

// What goes wrong in the window, for the maker's failure reports (main/failure-watch.ts). The console keeps it as before.
export function reportFailure(e: unknown): void {
  window.api.failures.window(e instanceof Error ? `${e.name}: ${e.message}` : String(e), e instanceof Error ? e.stack ?? '' : '')
}
// ResizeObserver: the browser says this when a resize takes two rounds; nothing is wrong.
const HARMLESS = /^ResizeObserver loop/
export function watchWindow(w: Pick<Window, 'addEventListener'>): void {
  w.addEventListener('error', (e) => { if (!HARMLESS.test(e.message)) reportFailure(e.error ?? e.message) })
  w.addEventListener('unhandledrejection', (e) => reportFailure(e.reason))
}
