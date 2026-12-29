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

// ---- colours ----------------------------------------------------------------------------------------------------
// The terminal's colours come from the app's tokens (assets/main.css), so it follows light, dark and a custom look.
// - Background: --well, the same as the panel around it, so there is no dark frame in a light window.
// - The eight ANSI colours are the tokens meant for text on a surface (each reads at 4.5:1 on --well; css-tokens.test).
// - ANSI black is the darkest end: the background in a dark theme, the text colour in a light one. White is text.
// token(name): the token as a colour the terminal accepts (TerminalView reads it from the page as rgb).
type Ansi = 'black' | 'red' | 'green' | 'yellow' | 'blue' | 'magenta' | 'cyan' | 'white'
export type TermTheme = Record<'background' | 'foreground' | 'cursor' | 'cursorAccent' | 'selectionBackground' | Ansi | `bright${Capitalize<Ansi>}`, string>
export const TERM_TOKENS = {
  background: '--well', foreground: '--ink', cursor: '--ink', cursorAccent: '--well', selectionBackground: '--sel',
  red: '--bad', green: '--ok', yellow: '--brand-ink', blue: '--accent', magenta: '--parked', cyan: '--cat-1', white: '--ink-2',
  brightBlack: '--quiet', brightRed: '--bad', brightGreen: '--ok', brightYellow: '--brand-ink', brightBlue: '--accent', brightMagenta: '--parked', brightCyan: '--cat-6', brightWhite: '--ink'
} as const
export function xtermTheme(token: (name: string) => string, dark: boolean): TermTheme {
  const named = Object.fromEntries(Object.entries(TERM_TOKENS).map(([k, name]) => [k, token(name)]))
  return { ...named, black: token(dark ? '--well' : '--ink') } as TermTheme
}

// Whether a colour the page computed ("rgb(24, 24, 24)") is a dark one. Not readable: dark (the app's first theme).
export function isDarkColour(rgb: string): boolean {
  const m = /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/.exec(rgb)
  if (!m) return true
  const [r, g, b] = [m[1], m[2], m[3]].map((x) => Number(x) / 255).map((x) => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b < 0.18
}
