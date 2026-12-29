// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { useCallback, useEffect, useState } from 'react'
import { ago } from '../board/types'
import { listWindowChecks, pollWhileShown } from './hooks'
import { SideHead } from './SideHead'
import { errText, type BgCheck, type BgProc } from './types'
import { mb } from './app-health'

// Running now (Settings → Advanced → Extensions & health): what the app runs and what wakes it (SIGNOFF-39-PROCS).
// - Processes, with CPU and memory; a session's row includes the tools it runs. Read every 3 s while open and on screen.
// - Checks: the app's timers, how often they run, and whether they are paused (window off screen).
// - Stop shows only on leftovers, what no live session owns (D3).
// - Worktrees whose pull request is done but that were kept, and why (done-worktrees.ts).
// - Memory is the footprint (as Activity Monitor), compressed memory included; a session row lists its tools by memory
//   and has Suspend: Claude and its tools stop, the conversation stays (SIGNOFF-42-IDLE/D6).
const KINDS: [BgProc['kind'], string][] = [['leftover', 'Leftovers'], ['session', 'Claude sessions'], ['terminal', 'Terminals'], ['tool', 'Tools'], ['app', 'The app']]
const when = (ms: number | null): string => (ms ? ago(new Date(ms).toISOString()) : 'not yet')
const every = (ms: number): string => (ms >= 60_000 ? `${ms / 60_000} min` : `${ms / 1000} s`)

type DoneKept = { path: string; pr: number; reason: string }

export default function BackgroundView({ openSession }: { openSession: (id: string) => void }): React.JSX.Element {
  const [v, setV] = useState<{ processes: BgProc[]; checks: BgCheck[]; memory: 'footprint' | 'resident' } | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [doneKept, setDoneKept] = useState<DoneKept[]>([])
  const [busy, setBusy] = useState<string | null>(null)
  const load = useCallback(() => {
    window.api.background.list().then((x: { processes: BgProc[]; checks: BgCheck[]; memory: 'footprint' | 'resident' }) => { setV(x); setErr(null) }, (e: unknown) => setErr(errText(e)))
    window.api.background.doneKept().then(setDoneKept, (e: unknown) => setErr(errText(e)))
  }, [])
  useEffect(() => {
    load()
    return pollWhileShown(load, 3000, 'Background view')
  }, [load])
  const stop = (p: BgProc): void => {
    if (!p.stop || !confirm(`Stop ${p.name}?\n\n${p.detail}.`)) return
    setBusy(p.key)
    window.api.background.stop(p.stop).then(load, (e: unknown) => setErr(errText(e))).finally(() => setBusy(null))
  }
  const suspend = (p: BgProc): void => {
    if (!p.session) return
    setBusy(p.key)
    window.api.background.suspend(p.session).then(load, (e: unknown) => setErr(errText(e))).finally(() => setBusy(null))
  }
  const total = v?.processes.reduce((n, p) => ({ cpu: n.cpu + p.cpu, mem: n.mem + p.memMB }), { cpu: 0, mem: 0 })
  const windowChecks = listWindowChecks()
  return (
    <div className="side-body bg">
      <SideHead title="RUNNING NOW" hint="What the app runs and what wakes it" actions={[{ icon: 'refresh', title: 'Read again now', onClick: load }]} />
      {err && <div className="err">{err}</div>}
      {!v ? <div className="side-empty">Reading…</div> : (
        <>
          <div className="bg-total">CPU {Math.round(total!.cpu)}% · {mb(total!.mem)} in all{v.memory === 'resident' && ' (resident memory only: top could not be read)'}</div>
          {KINDS.map(([kind, title]) => {
            const list = v.processes.filter((p) => p.kind === kind)
            if (!list.length) return null
            return (
              <div key={kind} className="bg-group">
                <div className="side-group">{title}</div>
                {kind === 'session' && <div className="bg-hint">Each session starts its own copy of your MCP tools. To turn one off in a folder: run /mcp in a session there, pick the tool, choose Disable (Claude Code saves it for that folder).</div>}
                {list.map((p) => (
                  <div key={p.key} className={'side-item bg-row' + (p.session && p.kind !== 'leftover' ? '' : ' plain')} title={`${p.detail} · running ${p.since}`}
                    onClick={() => p.session && p.kind !== 'leftover' && openSession(p.session)}>
                    <span className="name">{p.name}</span>
                    <span className="dir">{p.cpu}% · {mb(p.memMB)} · {p.since}</span>
                    {p.kind === 'session' && <button className="row-act" disabled={busy === p.key} title="Suspend: stop Claude and its tools to free memory; sending a message resumes it" onClick={(e) => { e.stopPropagation(); suspend(p) }}>Suspend</button>}
                    {p.stop && <button className="row-act" disabled={busy === p.key} title={`Stop: ${p.detail}`} onClick={(e) => { e.stopPropagation(); stop(p) }}>Stop</button>}
                    {p.tools.length > 1 && <div className="bg-tools">{p.tools.slice(0, 4).map((t) => `${t.name}${t.count > 1 ? ` ×${t.count}` : ''} ${mb(t.memMB)}`).join(' · ')}</div>}
                  </div>
                ))}
              </div>
            )
          })}
          {doneKept.length > 0 && (
            <div className="bg-group">
              <div className="side-group">Worktrees</div>
              <div className="bg-hint">Their pull request is merged or closed, but removing them would lose work, so they stay. Removing finished ones is a switch in Settings → Safety.</div>
              {doneKept.map((k) => (
                <div key={k.path} className="side-item bg-row plain" title={`PR #${k.pr}`}>
                  <span className="name">Done, but kept: {k.path} — {k.reason}</span>
                </div>
              ))}
            </div>
          )}
          <div className="bg-group">
            <div className="side-group">Checks</div>
            {v.checks.map((c) => (
              <div key={c.id} className="side-item bg-row plain" title={c.pausesWhenHidden ? 'Pauses while the window is off screen' : 'Keeps running while the window is off screen'}>
                <span className="name">{c.label}</span>
                <span className="dir">{c.paused ? 'paused' : c.every} · last {when(c.lastRun)}</span>
              </div>
            ))}
            {windowChecks.map((c) => (
              <div key={c.label} className="side-item bg-row plain" title="Runs only while this panel is open and the window is on screen">
                <span className="name">{c.label}</span>
                <span className="dir">{every(c.everyMs)} · last {when(c.lastRun)}</span>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  )
}
