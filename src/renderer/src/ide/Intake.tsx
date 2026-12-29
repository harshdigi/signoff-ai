// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { press } from './press'
import { useCallback, useEffect, useState } from 'react'
import { ago } from '../board/types'
import { errText } from './types'
import { anyLabel, INTAKE_NOTE, INTAKE_OFF_NOTE, INTAKE_SETTING_NOTE, issueAge, needsListing, repoLine, SUGGESTED_LABEL, waitingIssues, type IntakeIssue, type RepoIssues } from './intake-view'

// Intake (SIGNOFF-62 step 4): open issues carrying the label you set for a repo, each with a Start button.
// - Start is the only thing here that starts a session, and only your click calls it.
// - The list is read by main with gh: when this opens for the first time, on Refresh, and every 15 minutes.

// listOnOpen: ask gh once when a repo with a label was never listed (the list under Start ticket; not Settings, not the count).
function useIntake(listOnOpen: boolean): { repos: RepoIssues[] | null; error: string | null; busy: boolean; refresh: () => void; set: (r: RepoIssues[]) => void; fail: (e: unknown) => void } {
  const [repos, setRepos] = useState<RepoIssues[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const fail = useCallback((e: unknown) => setError(errText(e)), [])
  const set = useCallback((r: RepoIssues[]) => { setRepos(r); setError(null) }, [])
  const refresh = useCallback(() => {
    setBusy(true)
    window.api.intake.refresh().then(set, fail).finally(() => setBusy(false))
  }, [set, fail])
  useEffect(() => {
    const load = (): void => void window.api.intake.list().then(set, fail)
    // Opened for the first time with a label set: gh is asked once, as Refresh would.
    window.api.intake.list().then((r: RepoIssues[]) => { set(r); if (listOnOpen && needsListing(r)) refresh() }, fail)
    return window.api.intake.onListed(load)
  }, [set, fail, refresh, listOnOpen])
  return { repos, error, busy, refresh, set, fail }
}

// The list under Start ticket. started: a ticket began (its key, its planning chat). openTicket: a started one's page.
export function IntakeList({ started, openTicket }: { started: (key: string, session: string) => void; openTicket: (key: string) => void }): React.JSX.Element | null {
  const { repos, error, busy, refresh, fail } = useIntake(true)
  const [starting, setStarting] = useState<string | null>(null)
  if (!repos) return error ? <div className="intake"><div className="err">{error}</div></div> : null
  if (!repos.length) return null // not a repo with an origin, or the folder is not trusted yet: no issues to list
  const start = (r: RepoIssues, i: IntakeIssue): void => {
    setStarting(i.key)
    window.api.intake.start(r.repo, i.number).then((t: { ticket: { key: string }; session: string }) => started(t.ticket.key, t.session), fail).finally(() => setStarting(null))
  }
  if (!anyLabel(repos)) return <div className="intake"><b>From labelled issues</b><div className="meta">{INTAKE_OFF_NOTE}</div></div>
  const listedAt = repos.map((r) => r.listedAt).filter((x): x is string => !!x).sort()[0]
  const waiting = waitingIssues(repos)
  return (
    <div className="intake">
      <div className="intake-head">
        <b>From labelled issues{waiting ? ` (${waiting})` : ''}</b>
        <span className="meta">{busy ? 'Asking gh…' : listedAt ? `listed ${ago(listedAt)}` : ''}</span>
        <span className="grow" />
        <button className="sm" disabled={busy} onClick={refresh}>Refresh</button>
      </div>
      {repos.map((r) => {
        const line = repoLine(r)
        return (
          <div key={r.repo}>
            <div className="intake-repo">{r.repo}{r.label && <span className="meta"> · label “{r.label}”</span>}</div>
            {r.issues.map((i) => (
              <div key={i.key} className="intake-row">
                <span className="id">#{i.number}</span>
                <span className="name" title={i.title}>{i.url ? <span className="link" {...press(() => void window.api.intake.open(r.repo, i.number).catch(fail))}>{i.title}</span> : i.title}</span>
                <span className="meta" title="When the issue last changed">{issueAge(i.updatedAt)}</span>
                {i.started
                  ? <><span className="pill done">started</span><button className="sm" onClick={() => openTicket(i.key)}>Open {i.key}</button></>
                  : <button className="sm primary" disabled={starting !== null} title={`Start ${i.key}: a planning chat opens and posts the requirement first`} onClick={() => start(r, i)}>{starting === i.key ? 'Starting…' : 'Start'}</button>}
              </div>
            ))}
            {line && <div className={line.problem ? 'err' : 'meta'}>{line.text}</div>}
          </div>
        )
      })}
      {error && <div className="err">{error}</div>}
      <p className="meta">{INTAKE_NOTE}</p>
    </div>
  )
}

// On the Start ticket button: how many listed issues are not started yet. Nothing when none. gh is not asked here:
// the number is the last listing's, and follows the background check.
export function IntakeCount(): React.JSX.Element | null {
  const { repos } = useIntake(false)
  const n = repos ? waitingIssues(repos) : 0
  return n ? <span className="count" title={`${n} labelled ${n === 1 ? 'issue' : 'issues'} not started yet`}>{n}</span> : null
}

// Settings → Tickets & branches: the label per repo of the open folder, and its ticket prefix.
export function IntakeSettings(): React.JSX.Element {
  const { repos, error, set, fail } = useIntake(false)
  if (!repos) return <div className="meta">{error ?? 'Loading…'}</div>
  if (!repos.length) return <div className="meta">The open folder has no repo with an origin remote (or is not trusted yet), so there are no issues to list.</div>
  return (
    <>
      {repos.map((r) => <RepoLabel key={r.repo + (r.label ?? '') + (r.prefix ?? '')} r={r} set={set} fail={fail} />)}
      {error && <div className="err" role="alert">{error}</div>}
      <div className="meta">{INTAKE_SETTING_NOTE}</div>
    </>
  )
}

function RepoLabel({ r, set, fail }: { r: RepoIssues; set: (r: RepoIssues[]) => void; fail: (e: unknown) => void }): React.JSX.Element {
  const [label, setLabel] = useState(r.label ?? '')
  const [prefix, setPrefix] = useState(r.prefix ?? '')
  const changed = label.trim() !== (r.label ?? '') || prefix.trim().toUpperCase() !== (r.prefix ?? '')
  return (
    <div className="intake-set">
      <span className="intake-set-repo">{r.repo}</span>
      <label className="inline">Label <input value={label} placeholder={SUGGESTED_LABEL} onChange={(e) => setLabel(e.target.value)} /></label>
      <label className="inline" title="Issue 12 becomes ticket GH-12. Each repo needs its own prefix; empty picks the first free one of GH, GH2…">Ticket prefix <input className="intake-prefix" value={prefix} placeholder="GH" onChange={(e) => setPrefix(e.target.value)} /></label>
      <button className="sm" disabled={!changed} onClick={() => void window.api.intake.saveRepo(r.repo, label, prefix).then(set, fail)}>Save</button>
      <span className="meta">{r.label ? `on: issue 12 becomes ${r.prefix}-12` : 'off'}</span>
    </div>
  )
}
