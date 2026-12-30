// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { FAILURE_KINDS, type FailureReport } from '../../../shared/failures'
import { useState } from 'react'
import { useAccess } from './use-access'
import { accessCard, COUNTS_OFF, hiddenForNow, NEVER_SENT, noticeLine, SENT, STILL_YOURS, type AccessOn, type AccessView } from '../../../shared/access-view'

// Sign-in, locks and update notices (SIGNOFF-68). A copy built without the account service shows none of it.
const LATER_KEY = 'update-later'
// Remembers the version you put off; not kept when storage is off, and then it shows at the next start.
function putOffUntilLater(version: string): string {
  const kept = `${version}|${Date.now()}`
  try { localStorage.setItem(LATER_KEY, kept) } catch { /* see above */ }
  return kept
}
const later = (): string | null => { try { return localStorage.getItem(LATER_KEY) } catch { return null } }

// The card over the window while something stops you. It can be closed to read; a line on top then brings it back.
export function AccessScreens({ view }: { view: AccessView | null }): React.JSX.Element | null {
  const state = view?.on ? view.state : null
  const [closedFor, setClosedFor] = useState<string | null>(null)
  const [openedAt] = useState(() => Date.now()) // a put-off update comes back at the next start after its 3 days
  const [putOff, setPutOff] = useState(later)
  if (!view?.on) return null
  const card = accessCard(view)
  if (card && closedFor !== state) return <AccessDialog view={view} close={() => setClosedFor(state)} />
  if (card) return (
    <div className="notice access-line" role="status"><b>{card.title}.</b><span className="meta">New sessions and messages are off.</span><span className="grow" /><button className="primary" onClick={() => setClosedFor(null)}>Details</button></div>
  )
  const line = noticeLine(view)
  if (!line || (line.later && hiddenForNow(putOff, line.later, openedAt))) return null
  return (
    <div className="notice access-line" role="status">
      <span>{line.text}</span><span className="grow" />
      {(line.opens === 'update' || view.canPay) && <button className="primary" onClick={() => void window.api.access.open(line.opens)}>{line.label}</button>}
      {line.later && <button title="Hide for 3 days" onClick={() => setPutOff(putOffUntilLater(line.later!))}>Later</button>}
    </div>
  )
}

function AccessDialog({ view, close }: { view: AccessOn; close: () => void }): React.JSX.Element {
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const card = accessCard(view)!
  const run = (work: () => Promise<unknown>): void => {
    setBusy(true); setErr(null)
    void work().catch((e: Error) => setErr(e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ''))).finally(() => setBusy(false))
  }
  const api = window.api.access
  const act = { 'sign-in': api.signIn, check: api.check, request: api.request, 'open-pay': () => api.open('pay'), 'open-update': () => api.open('update') }
  const problem = err ?? view.signInProblem
  return (
    <div className="overlay access-overlay">
      <div className="dialog access" role="dialog" aria-modal="true" aria-label={card.title}>
        <h3>{card.title}</h3>
        {view.signingIn ? (
          <>
            <p>Sign in on the page that opened in your browser.</p>
            <p className="meta">This closes by itself once you are signed in.</p>
            <div className="bar"><button onClick={() => void api.open('sign-in')}>Open the page again</button><button className="ghost" onClick={() => void api.cancel()}>Cancel</button></div>
          </>
        ) : (
          <>
            <p>{card.text}</p>
            {view.state === 'sign-in' ? <p className="meta">What the app sends: {SENT} {NEVER_SENT} {COUNTS_OFF}</p> : <p className="meta">{STILL_YOURS}</p>}
            {problem && <div className="err" role="alert">{problem}</div>}
            <div className="bar">
              {card.act && <button autoFocus className="primary" disabled={busy} onClick={() => run(act[card.act!.does])}>{card.act.label}</button>}
              <span className="grow" />
              {view.email && <button className="ghost" onClick={() => void api.signOut()}>Sign out {view.email}</button>}
              <button className="ghost" title="New sessions and messages stay off" onClick={close}>Look around</button>
            </div>
          </>
        )}
      </div>
    </div>
  )
}

// Settings → General → Account.
function FailureList({ title, reports }: { title: string; reports: FailureReport[] }): React.JSX.Element | null {
  if (!reports.length) return null
  return (
    <details>
      <summary className="meta">{title} ({reports.length})</summary>
      {reports.map((r, i) => (
        <div key={i} className="meta">
          <div>{FAILURE_KINDS[r.kind]} · {r.count === 1 ? 'once' : `${r.count} times`} · {r.last} · version {r.version} · {r.system}</div>
          <pre>{r.error}{r.where && `\n${r.where}`}</pre>
        </div>
      ))}
    </details>
  )
}

export function AccountSettings({ sendFailures, setSendFailures, sendCounts, setSendCounts }: { sendFailures: boolean; setSendFailures: (on: boolean) => void; sendCounts: boolean; setSendCounts: (on: boolean) => void }): React.JSX.Element {
  const view = useAccess()
  if (!view) return <div className="meta">Loading…</div>
  if (!view.on) return <div className="meta">This copy was built without the account service. It has no sign-in and sends nothing.</div>
  const card = accessCard(view)
  return (
    <>
      <div className="row">
        {view.email ? <span>Signed in as <b>{view.email}</b></span> : <span>Not signed in</span>}
        {view.email && <button onClick={() => void window.api.access.check()}>Check now</button>}
        {view.email && <button onClick={() => void window.api.access.signOut()}>Sign out</button>}
        {view.canContribute && <button onClick={() => void window.api.access.open('contribute')}>☕ Buy me a coffee</button>}
      </div>
      <div className="meta">{card ? card.title : 'You have full access.'}{view.checkedAt ? ` Last checked ${new Date(view.checkedAt).toLocaleString('en-GB')}.` : ''}</div>
      {view.problem && <div className="meta">The last check failed, so the answer before it still holds: {view.problem}</div>}
      <div className="meta">What the app sends: {SENT} {NEVER_SENT}</div>
      <label className="inline"><input type="checkbox" checked={sendCounts} onChange={(e) => setSendCounts(e.target.checked)} /> Send the daily totals</label>
      {sendCounts && view.counts.map((d) => <div key={d.day} className="meta">{d.day}: sessions started {d.sessions} · cards answered {d.cards} · reviews signed off {d.reviews}</div>)}
      <label className="inline"><input type="checkbox" checked={sendFailures} onChange={(e) => setSendFailures(e.target.checked)} /> Tell the maker when something breaks</label>
      {sendFailures && <FailureList title="Waiting to be sent" reports={view.failures.waiting} />}
      <FailureList title="Sent, exactly like this" reports={view.failures.sent.map((s) => s.report)} />
    </>
  )
}
