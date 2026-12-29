// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { useCallback, useEffect, useState } from 'react'
import { pollWhileShown } from './hooks'
import { findingsWords, gateWords, LOOP_POLL_MS, roundWords, type ReviewLoopRow } from './review-loop'
import { errText } from './types'

// Review loop (the lead's Agents tab): per piece of its team, where the gate stands on the piece's commit, and its
// findings by state with the round. Read from main (the gate needs git and the app's seal); nothing is changed here.
// - Asked again when `inputs` changes (a piece's state, a card of the ticket) and every LOOP_POLL_MS while shown:
//   a commit or a finding is not on the board.
export default function ReviewLoop({ lead, inputs, open }: { lead: string; inputs: string; open: (session: string) => void }): React.JSX.Element | null {
  const [got, setGot] = useState<{ lead: string; rows: ReviewLoopRow[] } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const load = useCallback(() => {
    window.api.team.reviewLoop(lead).then((rows: ReviewLoopRow[]) => { setGot({ lead, rows }); setError(null) }, (e: unknown) => setError(errText(e)))
  }, [lead])
  useEffect(() => { load() }, [load, inputs])
  useEffect(() => pollWhileShown(load, LOOP_POLL_MS, 'Review loop'), [load])
  const rows = got?.lead === lead ? got.rows : []
  if (!rows.length && !error) return null
  return (
    <>
      <h2>Review loop ({rows.length})</h2>
      {error && <div className="err">{error}</div>}
      <div className="loop">
        {rows.map((r) => {
          const g = gateWords(r)
          return (
            <div key={r.session} className="loop-row">
              <button className="link loop-piece" onClick={() => open(r.session)} title="Open this session">{r.title}</button>
              <span className="loop-gate">Gate: <strong className={g.look ? `criterion-state ${g.look}` : undefined}>{g.word}</strong> <span className="meta">{g.rest}</span></span>
              <span className="loop-findings">Findings: {findingsWords(r.findings)} <span className="meta">· {roundWords(r.findings)}</span>
                {r.findings.escalation && <span className="pill waiting" title="The reviewer and the implementer do not agree: the card waits for you">Waiting on you: {r.findings.escalation}</span>}</span>
            </div>
          )
        })}
      </div>
    </>
  )
}
