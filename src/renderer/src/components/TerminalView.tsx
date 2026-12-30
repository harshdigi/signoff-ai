// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { useEffect, useRef } from 'react'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import '@xterm/xterm/css/xterm.css'
import { blinkWhileFocused, isDarkColour, showWhileOnScreen, xtermTheme, type TermTheme } from './terminal-screen'

// The terminal's colours as the page has them now (terminal-screen.ts xtermTheme). A probe inside the terminal's box
// turns each token into the rgb the browser computed, whatever way the token was written.
function themeNow(host: HTMLElement): TermTheme {
  const probe = document.createElement('span')
  probe.hidden = true
  host.appendChild(probe)
  const token = (name: string): string => {
    probe.style.color = `var(${name})`
    return getComputedStyle(probe).color
  }
  const theme = xtermTheme(token, isDarkColour(token('--well')))
  probe.remove()
  return theme
}

// One embedded terminal, bound to a pty in the main process by id. Main sends its output only while this view is
// mounted and the window is on screen; each time it is shown again the screen is rebuilt (replay or tmux repaint).
export default function TerminalView({ id }: { id: string }): React.JSX.Element {
  const host = useRef<HTMLDivElement>(null)

  useEffect(() => {
    // minimumContrastRatio: text a program colours for a dark terminal is nudged to stay readable on a light one.
    const term = new Terminal({ fontFamily: 'ui-monospace, Menlo, monospace', fontSize: 13, cursorBlink: false, scrollback: 10000, theme: themeNow(host.current!), minimumContrastRatio: 4.5 })
    const fit = new FitAddon()
    term.loadAddon(fit)
    term.open(host.current!)
    const sync = (): void => {
      fit.fit()
      window.api.terminal.resize(id, term.cols, term.rows)
    }
    let live = true
    sync() // before the first show, so what it gets already fits
    const offScreen = showWhileOnScreen(id, document, window.api.terminal, (start) => {
      if (!live) return
      term.reset()
      term.write(start)
    })
    const offBlink = blinkWhileFocused(term, term.textarea!)
    const offData = window.api.terminal.onData((e) => e.id === id && term.write(e.data))
    const offSize = window.api.terminal.onSize((e) => e.id === id && term.resize(e.cols, e.rows))
    const offExit = window.api.terminal.onExit((e) => e.id === id && term.write(`\r\n[process exited with code ${e.exitCode}]\r\n`))
    const offInput = term.onData((d) => window.api.terminal.write(id, d))
    const ro = new ResizeObserver(sync)
    ro.observe(host.current!)
    // The colours follow the app: the system switching light / dark, or the tokens being changed on the page
    // (a look applied to <html>, or a stylesheet added to <head>).
    let recolour = 0
    const retheme = (): void => {
      cancelAnimationFrame(recolour)
      recolour = requestAnimationFrame(() => { if (live && host.current) term.options.theme = themeNow(host.current) })
    }
    const scheme = window.matchMedia('(prefers-color-scheme: dark)')
    scheme.addEventListener('change', retheme)
    const looks = new MutationObserver(retheme)
    looks.observe(document.documentElement, { attributes: true })
    looks.observe(document.head, { childList: true })
    term.focus()
    return () => {
      live = false
      offScreen()
      offBlink()
      ro.disconnect()
      scheme.removeEventListener('change', retheme)
      looks.disconnect()
      cancelAnimationFrame(recolour)
      offData()
      offSize()
      offExit()
      offInput.dispose()
      term.dispose()
    }
  }, [id])

  return <div ref={host} className="term-host" />
}
