// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { press } from './press'
import { useCallback, useEffect, useState } from 'react'
import { basisLines, chipParts, FIRST_TO_LAST_NOTE, NOT_RECORDED, rowWords, totalLines, type CostTotal, type Recorded, type SessionCost, type TicketCost } from '../../../shared/session-cost'
import { ONLY_APP_SESSIONS } from '../../../shared/session-usage'
import { pollWhileShown } from './hooks'
import { errText } from './types'

// Time and cost (SIGNOFF-62 step 4): the open session's chip in the status bar, and a ticket's table.
// - Main works the numbers out from what was recorded (main/cost-facts.ts); the words are shared/session-cost.ts.
// - A number that was not recorded reads "not recorded", never 0. Money is USD, only as Claude Code reported it:
//   its own estimate is marked "est." and says what it is; the plan's limits show only when it reported them.
export const COST_POLL_MS = 60_000

// "12 min · est. $0.84 · 5-hour limit 41%", or "12 min · cost not recorded". The tooltip says what each number is.
// Asked again when the session's turn ends, and every COST_POLL_MS while the window shows.
export function CostChip({ session }: { session: string | null }): React.JSX.Element | null {
  const [got, setGot] = useState<{ session: string; cost: SessionCost | null; error: string | null } | null>(null)
  const load = useCallback(() => {
    if (!session) return
    window.api.cost.session(session).then((cost: SessionCost) => setGot({ session, cost, error: null }), (e: unknown) => setGot({ session, cost: null, error: errText(e) }))
  }, [session])
  useEffect(() => { load() }, [load])
  useEffect(() => pollWhileShown(load, COST_POLL_MS, 'Session time and cost'), [load])
  useEffect(() => window.api.chat.onStatus((e: { session: string; busy: boolean }) => { if (e.session === session && !e.busy) load() }), [session, load])
  // Numbers loaded for another session are not shown.
  if (!session || got?.session !== session) return null
  if (!got.cost) return <span className="cost-chip" title={got.error ?? ''}>time and cost could not be read</span>
  const { numbers, limit } = chipParts(got.cost)
  // The limit is left out in a narrow window (ide.css); the tooltip has it either way.
  return <span className="cost-chip" title={basisLines(got.cost).join('\n')}>{numbers}{limit && <span className="cost-chip-limit"> · {limit}</span>}</span>
}

// A row's numbers, as the words signoff cost prints; "not recorded" is drawn quieter than a number.
function Cells({ r }: { r: Recorded | CostTotal }): React.JSX.Element {
  return <>{Object.entries(rowWords(r)).map(([k, w]) => <td key={k} className="num">{w === NOT_RECORDED ? <span className="meta">{w}</span> : w}</td>)}</>
}

// A ticket's time and cost: a row per session (its team included), the total, and what the numbers cover.
export function TicketCostView({ ticket, open }: { ticket: string; open: (session: string) => void }): React.JSX.Element {
  const [got, setGot] = useState<{ ticket: string; cost: TicketCost } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const load = useCallback(() => {
    window.api.cost.ticket(ticket).then((cost: TicketCost) => { setGot({ ticket, cost }); setError(null) }, (e: unknown) => setError(errText(e)))
  }, [ticket])
  useEffect(() => { load() }, [load])
  useEffect(() => pollWhileShown(load, COST_POLL_MS, 'Ticket time and cost'), [load])
  const c = got?.ticket === ticket ? got.cost : null
  if (!c) return <p className="meta">{error ?? 'Loading…'}</p>
  if (!c.sessions.length) return <p className="empty">No session is recorded for this ticket yet.</p>
  return (
    <>
      <table className="cost-table">
        <thead><tr><th>Session</th><th>Role</th><th className="num">Time</th><th className="num">Turns</th><th className="num">Tokens in</th><th className="num">Tokens out</th><th className="num">Cost (USD)</th></tr></thead>
        <tbody>
          {c.sessions.map((s) => <tr key={s.session}><td className="title"><span className="link" title={s.title} {...press(() => open(s.session))}>{s.title}</span></td><td>{s.role}</td><Cells r={s} /></tr>)}
          {c.sessions.length > 1 && <tr className="total"><td>Total</td><td /><Cells r={c.total} /></tr>}
        </tbody>
      </table>
      {/* The same lines the result report shows, without the per-role part the table already gives. */}
      {totalLines(c.total).map((l) => <div key={l} className="meta">{l}</div>)}
      {c.sessions.some((s) => s.timeFrom === 'first to last') && <div className="meta">{FIRST_TO_LAST_NOTE}</div>}
      {c.total.withCost < c.total.sessions && <div className="meta">{ONLY_APP_SESSIONS}</div>}
      {error && <div className="err">{error}</div>}
    </>
  )
}
