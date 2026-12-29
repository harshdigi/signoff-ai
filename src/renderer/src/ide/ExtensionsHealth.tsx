// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { useEffect, useState } from 'react'
import type { AddonsState, LanguageServerCheck } from '../../../shared/addon-api'
import type { CoreView } from '../../../shared/core-copy'
import AddonsView from '../addons/AddonsView'
import BackgroundView from './Background'
import { appHealth, healthLine, type HealthProc } from './app-health'
import { pollWhileShown } from './hooks'
import { errText } from './types'

// Extensions & health (SIGNOFF-60): one page in Settings → Advanced, developer mode only. It holds what used to be
// two rail views and one add-on view:
// - Add-ons, with one status line per language server an add-on brings (the app's own language help is for
//   everyone, in Settings → General → Languages);
// - Running now: processes, the app's checks, and done work folders that were kept.
// The memory tool switch is not here: everyone can reach it in Settings → Claude's toolbox (MemoryTool.tsx).
export type AddonsHandle = { state: AddonsState | null; core: CoreView | null; reload: () => void }

export default function ExtensionsHealth({ addons, customize, openSession, back }: {
  addons: AddonsHandle; customize: () => void; openSession: (id: string) => void; back: () => void
}): React.JSX.Element {
  return (
    <div className="ext-health">
      <button className="link" onClick={back}>← Advanced</button>
      <h4>Extensions &amp; health</h4>
      <div className="ext-cols">
        <div className="ext-col">
          <AddonsView state={addons.state} core={addons.core} reload={addons.reload} customize={customize} />
          <LanguageServers state={addons.state} />
        </div>
        <div className="ext-col">
          <BackgroundView openSession={openSession} />
        </div>
      </div>
    </div>
  )
}

// One line per language server an add-on brings: its program, and whether it is installed. No view of its own.
function LanguageServers({ state }: { state: AddonsState | null }): React.JSX.Element | null {
  const withServers = (state?.addons ?? []).filter((a) => a.status === 'ready' && !!a.manifest?.languageServers?.length)
  const ids = withServers.map((a) => a.id).join(',')
  const [checks, setChecks] = useState<Record<string, LanguageServerCheck[]>>({})
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => {
    let gone = false
    for (const id of ids ? ids.split(',') : []) {
      window.api.lsp.check(id).then((c) => { if (!gone) setChecks((all) => ({ ...all, [id]: c })) }, (e: unknown) => { if (!gone) setErr(errText(e)) })
    }
    return () => { gone = true }
  }, [ids])
  if (!withServers.length) return null
  return (
    <div className="bg-group ext-servers">
      <div className="side-group">Language servers from add-ons</div>
      <div className="bg-hint">Started when a file of their language opens, one per repo; stopped after 10 idle minutes.</div>
      {err && <div className="err">{err}</div>}
      {withServers.flatMap((a) => (checks[a.id] ?? []).map((c) => (
        <div key={`${a.id}:${c.id}`} className="side-item bg-row plain" title={c.found ?? `${c.command} is not on your PATH`}>
          <span className="name">{c.id} <span className="meta">from {a.manifest?.name ?? a.id}</span></span>
          <span className="dir">{c.found ? 'installed' : `not installed: ${c.command}`}</span>
        </div>
      )))}
    </div>
  )
}

// App health for everyone (Settings → General): CPU, memory and sessions running, read every 5 s while shown.
export function AppHealthLine(): React.JSX.Element {
  const [line, setLine] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => {
    const load = (): void => {
      window.api.background.list().then((x: { processes: HealthProc[] }) => { setLine(healthLine(appHealth(x.processes))); setErr(null) }, (e: unknown) => setErr(errText(e)))
    }
    load()
    return pollWhileShown(load, 5000, 'App health (Settings)')
  }, [])
  if (err) return <div className="err">Could not read it: {err}</div>
  return <div className="meta">{line ?? 'Reading…'}</div>
}
