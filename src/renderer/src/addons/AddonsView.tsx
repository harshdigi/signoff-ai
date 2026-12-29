// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { useState } from 'react'
import type { AddonInfo, AddonsState } from '../../../shared/addon-api'
import type { CoreView } from '../../../shared/core-copy'
import { ago } from '../board/types'
import { SideHead } from '../ide/SideHead'
import { errText } from '../ide/types'
import { ConfirmAct } from '../components/ConfirmAct'
import { waitingLine } from './waiting'

// Add-ons (left bar): your add-ons, their state and permissions, and what the host did with them.
// - the switch turns one on or off; Undo goes back to its previous snapshot; Review opens the macOS dialog that
//   allows a code add-on (nothing in this page can allow one, and the app never opens that dialog by itself);
// - an add-on whose work is now in the app itself is listed as built in, with Remove;
// - Activity: loads, switch-offs, rollbacks, undos and approvals, newest first.
// - Your build: your private copy of the app (build progress, a failed build, Restart to use your build).
// - What changed: add-on versions that went live and what happened to your build, newest first.
const STATUS: Record<AddonInfo['status'], string> = { ready: 'on', disabled: 'off', invalid: 'not loaded', 'needs-approval': 'waits for your OK', 'built-in': 'not loaded' }

export default function AddonsView({ state, core, reload, customize }: { state: AddonsState | null; core: CoreView | null; reload: () => void; customize: () => void }): React.JSX.Element {
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const act = (id: string, p: Promise<unknown>): void => {
    setBusy(id)
    setErr(null)
    p.then(reload, (e: unknown) => setErr(errText(e))).finally(() => setBusy(null))
  }
  // Developer tools off (main/developer-mode.ts): nothing to list or customize; say where the switch is.
  if (state?.off) return (
    <div className="side-body bg">
      <SideHead title="ADD-ONS" hint="Your own add-ons: only on this computer, never shipped to anyone" actions={[{ icon: 'refresh', title: 'Read again now', onClick: reload }]} />
      <div className="bg-hint">{state.off}</div>
    </div>
  )
  return (
    <div className="side-body bg">
      <SideHead title="ADD-ONS" hint="Your own add-ons: only on this computer, never shipped to anyone" actions={[{ icon: 'refresh', title: 'Read again now', onClick: reload }]} />
      {err && <div className="err">{err}</div>}
      <div className="bg-group">
        <div className="bg-hint">Ask Claude for a change in plain words; it builds it as an add-on.</div>
        <button className="row-act" onClick={customize}>Customize Signoff</button>
      </div>
      {!state ? <div className="side-empty">Reading…</div> : (
        <>
          {state.safeMode && (
            <div className="bg-group">
              <div className="bg-hint"><b>Safe mode:</b> no add-on is loaded this run.</div>
              <button className="row-act" onClick={() => void window.api.addons.restart(false)}>Restart normally</button>
            </div>
          )}
          {waitingLine(state) && <div className="bg-hint addons-waiting" role="status"><b>{waitingLine(state)}.</b> Each stays off until you press Review on it.</div>}
          {!state.addons.length && <div className="bg-hint">No add-ons yet. They live in {state.dir}.</div>}
          {state.addons.map((a) => (
            <div key={a.id} className="bg-group">
              <div className="side-item bg-row plain" title={a.manifest?.description || a.id}>
                <span className="name">{a.manifest?.name ?? a.id}</span>
                <span className="dir">{a.manifest ? `v${a.manifest.version} · ` : ''}{STATUS[a.status]}</span>
                {a.manifest && a.status !== 'needs-approval' && a.status !== 'built-in' && (
                  <label className="inline" title={a.status === 'ready' ? 'Switch off' : 'Switch on'}>
                    <input type="checkbox" checked={a.status === 'ready'} disabled={busy === a.id} onChange={(e) => act(a.id, window.api.addons.setEnabled(a.id, e.target.checked))} />
                  </label>
                )}
                {(a.status === 'needs-approval' || !!a.addsPrograms?.length) && <button className="row-act" disabled={busy === a.id} title="Opens a system dialog that shows what it asks for" onClick={() => act(a.id, window.api.addons.review(a.id))}>Review…</button>}
                {a.status === 'built-in' && <ConfirmAct label="Remove" title="Deletes this add-on's folder from your add-ons folder. Nothing else is touched." ask="Remove it?" yes="Remove" no="Keep" className="row-act" disabled={busy === a.id} run={() => act(a.id, window.api.addons.removeBuiltIn(a.id))} />}
                {a.canUndo && a.status !== 'built-in' && <button className="row-act" disabled={busy === a.id} title="Go back to the previous snapshot" onClick={() => act(a.id, window.api.addons.undo(a.id))}>Undo</button>}
              </div>
              {a.reason && <div className="bg-hint">{a.reason}</div>}
              {a.manifest && a.status !== 'built-in' && <div className="bg-hint">{a.dataOnly ? 'Data only: no code runs' : `Permissions: ${a.manifest.permissions.length ? a.manifest.permissions.join(', ') : 'none'}`}{a.trustChanges ? ' · its changes load without asking' : ''}{a.crashes ? ` · ${a.crashes} crash${a.crashes > 1 ? 'es' : ''}` : ''}</div>}
              {a.lastError && <div className="bg-hint err">Last error: {a.lastError}</div>}
            </div>
          ))}
          {core && (core.exists || core.staged || core.needsCustomize || core.blocked) && (
            <div className="bg-group">
              <div className="side-group">Your build of the app</div>
              <div className="bg-hint">Changes Customize Signoff made to the app itself, built on this computer only.</div>
              {core.blocked && <div className="bg-hint err">{core.blocked}</div>}
              {core.needsCustomize && <div className="bg-hint err">Needs Customize Signoff: {core.needsCustomize}</div>}
              {core.building && (
                <div className="side-item bg-row plain">
                  <span className="name">Building: {core.building.stage}</span>
                  <button className="row-act" onClick={() => act('core', window.api.core.cancel())}>Stop</button>
                </div>
              )}
              {!core.building && core.lastBuild && !core.lastBuild.ok && (
                <div className="bg-hint err" title={core.lastBuild.tail.join('\n')}>Last build {core.lastBuild.cancelled ? 'stopped' : 'failed'} at {core.lastBuild.stage}.</div>
              )}
              {core.staged && <div className="bg-hint">Ready: build {core.staged.sha.slice(0, 8)}, {ago(new Date(core.staged.at).toISOString())}.</div>}
              {core.canRestart && (
                <ConfirmAct label="Restart to use your build" title="Quits, puts your build in place and opens it. If it does not start, the previous app comes back." ask="Quit now and open your build?" yes="Restart" no="Not now" className="row-act" disabled={busy === 'core'} run={() => act('core', window.api.core.restart())} />
              )}
            </div>
          )}
          <div className="bg-group">
            <div className="side-group">What changed</div>
            {!core?.history.length && <div className="bg-hint">Nothing yet.</div>}
            {core?.history.map((c, i) => (
              <div key={`${c.at}:${i}`} className="side-item bg-row plain" title={new Date(c.at).toLocaleString()}>
                <span className="name">{c.title}</span>
                <span className="dir">{c.detail} · {ago(new Date(c.at).toISOString())}</span>
              </div>
            ))}
          </div>
          <div className="bg-group">
            <div className="side-group">Activity</div>
            {!state.activity.length && <div className="bg-hint">Nothing yet.</div>}
            {[...state.activity].reverse().slice(0, 50).map((e, i) => (
              <div key={`${e.at}:${i}`} className="side-item bg-row plain" title={new Date(e.at).toLocaleString()}>
                <span className="name">{e.id}: {e.what}</span>
                <span className="dir">{e.detail} · {ago(new Date(e.at).toISOString())}</span>
              </div>
            ))}
          </div>
          {!state.safeMode && <ConfirmAct label="Restart in safe mode" ask="Restart the app now?" yes="Restart" no="Not now" className="row-act" run={() => void window.api.addons.restart(true)} />}
        </>
      )}
    </div>
  )
}
