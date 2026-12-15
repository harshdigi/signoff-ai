// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2

// How a terminal view spends work only while it is seen. Plain types, so tests run without a DOM.
type Page = EventTarget & { hidden: boolean }
type Screen = { show: (id: string) => Promise<string>; hide: (id: string) => void }

// Asks main for the terminal's output while the page is on screen; stops when the window is hidden.
// - Each show hands `write` what to start from (kept output, or modes before a repaint): the view clears first.
// - Returns the cleanup for unmount.
export function showWhileOnScreen(id: string, page: Page, screen: Screen, write: (start: string) => void): () => void {
  let shown = false
  const sync = (): void => {
    if (page.hidden === !shown) return
    shown = !page.hidden
    if (shown) screen.show(id).then(write)
    else screen.hide(id)
  }
  sync()
  page.addEventListener('visibilitychange', sync)
  return () => {
    page.removeEventListener('visibilitychange', sync)
    if (shown) screen.hide(id)
  }
}

// The cursor blinks only in the terminal that has the keyboard (a window losing focus blurs it too).
export function blinkWhileFocused(term: { options: { cursorBlink?: boolean } }, input: EventTarget): () => void {
  const on = (): void => { term.options.cursorBlink = true }
  const off = (): void => { term.options.cursorBlink = false }
  input.addEventListener('focus', on)
  input.addEventListener('blur', off)
  return () => {
    input.removeEventListener('focus', on)
    input.removeEventListener('blur', off)
  }
}
