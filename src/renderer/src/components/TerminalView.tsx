// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { useEffect, useRef } from 'react'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import '@xterm/xterm/css/xterm.css'
import { blinkWhileFocused, showWhileOnScreen } from './terminal-screen'

// One embedded terminal, bound to a pty in the main process by id. Main sends its output only while this view is
// mounted and the window is on screen; each time it is shown again the screen is rebuilt (replay or tmux repaint).
export default function TerminalView({ id }: { id: string }): React.JSX.Element {
  const host = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const term = new Terminal({ fontFamily: 'ui-monospace, Menlo, monospace', fontSize: 13, cursorBlink: false, scrollback: 10000 })
    const fit = new FitAddon()
    term.loadAddon(fit)
    term.open(host.current!)
    const sync = (): void => {
      fit.fit()
      window.api.terminal.resize(id, term.cols, term.rows)
    }
    let live = true
    const offScreen = showWhileOnScreen(id, document, window.api.terminal, (start) => {
      if (!live) return
      term.reset()
      term.write(start)
    })
    const offBlink = blinkWhileFocused(term, term.textarea!)
    const offData = window.api.terminal.onData((e) => e.id === id && term.write(e.data))
    const offExit = window.api.terminal.onExit((e) => e.id === id && term.write(`\r\n[process exited with code ${e.exitCode}]\r\n`))
    const offInput = term.onData((d) => window.api.terminal.write(id, d))
    const ro = new ResizeObserver(sync)
    ro.observe(host.current!)
    sync()
    term.focus()
    return () => {
      live = false
      offScreen()
      offBlink()
      ro.disconnect()
      offData()
      offExit()
      offInput.dispose()
      term.dispose()
    }
  }, [id])

  return <div ref={host} style={{ position: 'absolute', inset: 0, padding: 6 }} />
}
