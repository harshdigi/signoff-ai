// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2

// While the window is hidden or not focused, the body carries this class and CSS animations pause (ide.css).
export const IDLE_CLASS = 'app-idle'

export const isIdleWindow = (w: { hidden: boolean; focused: boolean }): boolean => w.hidden || !w.focused

type Page = EventTarget & { hidden: boolean; hasFocus: () => boolean; body: { classList: { toggle: (name: string, on: boolean) => unknown } } }

// Keeps IDLE_CLASS on the body in step with the window. Returns the cleanup.
export function markIdleWindow(page: Page, win: EventTarget): () => void {
  // focus/blur say it themselves; hasFocus() may lag inside their handlers.
  const sync = (e?: Event): void => {
    const focused = e?.type === 'focus' ? true : e?.type === 'blur' ? false : page.hasFocus()
    page.body.classList.toggle(IDLE_CLASS, isIdleWindow({ hidden: page.hidden, focused }))
  }
  sync()
  page.addEventListener('visibilitychange', sync)
  win.addEventListener('focus', sync)
  win.addEventListener('blur', sync)
  return () => {
    page.removeEventListener('visibilitychange', sync)
    win.removeEventListener('focus', sync)
    win.removeEventListener('blur', sync)
  }
}
