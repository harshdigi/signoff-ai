// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { useEffect, useState } from 'react'
import type { Standing, StandingOffer as Offer } from '../../../shared/standing'

const projectName = (path: string): string => path.split('/').filter(Boolean).pop() ?? path

// One line after you approved the same kind of go-ahead ten times in a row in a project (shared/standing.ts). Either
// answer is kept, so it asks once per kind and project.
export function StandingOffer(): React.JSX.Element | null {
  const [offer, setOffer] = useState<Offer | null>(null)
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => window.api.standing.onOffer((o) => { setErr(null); setOffer(o) }), [])
  if (!offer) return null
  const choose = (on: boolean): void => void window.api.standing.set({ project: offer.project, item: offer.item, on }).then(() => setOffer(null), (e: Error) => setErr(e.message))
  return (
    <div className="notice access-line" role="status">
      <span>You approved <b>{offer.label}</b> {offer.count} times in a row in <b title={offer.project}>{projectName(offer.project)}</b>. Stop asking for it there?</span>
      {err && <span className="err">{err}</span>}
      <span className="grow" />
      <button className="primary" title="Claude does it and records it on the board. Undo: Settings → Working with Claude" onClick={() => choose(true)}>Stop asking</button>
      <button title="It will not be offered again here" onClick={() => choose(false)}>Keep asking</button>
    </div>
  )
}

// Settings → Working with Claude → Stopped asking.
export function StandingSettings({ standing, save }: { standing: Standing[]; save: (next: Standing[]) => void }): React.JSX.Element {
  const [labels, setLabels] = useState<Record<string, string>>({})
  useEffect(() => void window.api.autonomy.catalog().then((c: { phases: { items: { id: string; label: string }[] }[] }) => setLabels(Object.fromEntries(c.phases.flatMap((p) => p.items).map((i) => [i.id, i.label])))), [])
  return (
    <>
      {standing.length === 0 && <div className="meta">Nothing yet. After you approve the same kind of go-ahead 10 times in a row in a project, the app offers to stop asking for it there.</div>}
      {standing.map((s) => (
        <div key={`${s.project}|${s.item}`} className="row">
          <span><b>{labels[s.item] ?? s.item}</b> in <span title={s.project}>{projectName(s.project)}</span></span><span className="meta">{s.on ? 'not asked' : 'you chose to be asked'} · since {s.since.slice(0, 10)}</span>
          <button title={s.on ? 'Ask me again' : 'Forget this, so it can be offered again'} onClick={() => save(standing.filter((x) => x !== s))}>{s.on ? 'Ask me again' : 'Forget'}</button>
        </div>
      ))}
      <div className="meta">It works while a session is in Auto mode. Deploys, merges, pushes to main, deletes, messages to people, money and secrets always ask.</div>
    </>
  )
}
