// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { useCallback, useEffect, useState } from 'react'
import { errText } from './types'

// The memory tool (funes) shared between sessions (SIGNOFF-42-IDLE/D9), in Settings → Claude's toolbox.
// - Switched with Claude Code's own `claude mcp` commands, in a terminal you can watch; sessions pick it up when
//   they start. The app never switches it by itself: it asks once on start (main/funes-hub.ts), or you press here.
// - The state is read from ~/.claude.json on open and when a terminal finishes (the switch).
type Funes = { entry: string[] | null; shared: boolean; sessions: number; running: boolean }

export function MemoryTool({ showTerminal }: { showTerminal: (id: string, title: string) => void }): React.JSX.Element {
  const [funes, setFunes] = useState<Funes | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const load = useCallback(() => {
    window.api.background.funes().then(setFunes, (e: unknown) => setErr(errText(e)))
  }, [])
  useEffect(() => {
    load()
    return window.api.terminal.onExit(load)
  }, [load])
  const change = (share: boolean): void => {
    setErr(null)
    ;(share ? window.api.background.share() : window.api.background.unshare()).then((t) => showTerminal(t.id, t.title), (e: unknown) => setErr(errText(e)))
  }
  if (!funes) return <div className={err ? 'err' : 'meta'}>{err ?? 'Reading…'}</div>
  if (!funes.entry) return <div className="meta">The memory tool (funes) is not set up in Claude Code, so there is nothing to share.</div>
  return (
    <>
      <div className="meta">
        {funes.shared
          ? `Shared: one memory tool (funes) serves every session (${funes.sessions} connected${funes.running ? '' : ', starts on first use'}). Sessions started before the switch keep their own until they resume.`
          : 'Each session starts its own memory tool (funes); one that ran a search can hold over 2 GB. Sharing runs one for all sessions while the app is open; outside the app, each still runs its own. Sharing changes its entry in ~/.claude.json, so the app never does it by itself.'}
      </div>
      <div className="bar"><button onClick={() => change(!funes.shared)}>{funes.shared ? 'One per session again' : 'Share one between sessions'}</button></div>
      {err && <div className="err">{err}</div>}
    </>
  )
}
