// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { DecisionCard, ReviewCard } from './Cards'
import ApprovalCard from '../chat/ApprovalCard'
import { forLater, forProduct, label, onYou, time, type BoardState, type Decision, type Review, type Session } from './types'
import { productMarkdown } from './product'
import TerminalView from '../components/TerminalView'
import { useState } from 'react'
import { act } from './useBoard'
import { usePlainWords } from '../ide/plain-words'
import { EmptyState } from '../ide/EmptyState'
import { decisionStamp, reviewStamp } from './sign-off'
import { useLingering } from './use-lingering'

const closed = (b: BoardState, sid: string | null): boolean => !!sid && b.sessions.find((s) => s.id === sid)?.state === 'done'
const newestFirst = (x: Decision, y: Decision): number => (y.answered_at || y.withdrawn_at || y.created_at).localeCompare(x.answered_at || x.withdrawn_at || x.created_at)

// A history row's card is built when the row is first opened, not for every closed row (hundreds in a long
// session). Once opened it stays, so text typed in it survives closing the row.
function useOpenedOnce(): { opened: boolean; onToggle: (e: React.SyntheticEvent<HTMLDetailsElement>) => void } {
  const [opened, setOpened] = useState(false)
  return { opened, onToggle: (e) => { if (e.currentTarget.open) setOpened(true) } }
}

// One line per settled decision; click to expand the full card.
function DecisionRow({ d, b, refresh }: { d: Decision; b: BoardState; refresh: () => void }): React.JSX.Element {
  const result = d.status === 'withdrawn' ? `withdrawn: ${d.withdrawn_reason ?? ''}` : d.answer ?? ''
  const plainWords = usePlainWords()
  const { opened, onToggle } = useOpenedOnce()
  return (
    // A link to this decision (board/Refs.tsx) lands on the row: its card may not exist yet.
    <details className="crow" onToggle={onToggle} data-decision={d.id}>
      <summary>
        <span className="id">{plainWords ? <>{plainWords.decision} <span className="plain-id">{d.id}</span></> : d.id}</span><span className={'pill ' + d.status}>{d.status}</span>
        {d.level !== 'ask' && <span className={'pill level-' + d.level}>{plainWords ? plainWords.level[d.level] : d.level === 'inform' ? 'Claude' : 'auto'}</span>}
        <span className="crow-q">{d.question}</span><span className="crow-a">{result}</span>
        <span className="meta">{time(d.answered_at || d.withdrawn_at || d.created_at)}</span>
      </summary>
      {opened && <DecisionCard d={d} b={b} refresh={refresh} startOpen />}
    </details>
  )
}

function ReviewRow({ r, b, refresh }: { r: Review; b: BoardState; refresh: () => void }): React.JSX.Element {
  const plainWords = usePlainWords()
  const { opened, onToggle } = useOpenedOnce()
  return (
    <details className="crow" onToggle={onToggle}>
      <summary>
        <span className="id">{plainWords ? <>{plainWords.review} <span className="plain-id">{r.id}</span></> : r.id}</span><span className={'pill ' + r.status}>{r.status.replace('_', ' ')}</span>
        <span className="crow-q">{r.title}</span><span className="crow-a">{r.changes.length} file{r.changes.length === 1 ? '' : 's'}{r.version > 1 ? ` · version ${r.version}` : ''}</span>
        <span className="meta">{time(r.submitted_at || r.created_at)}</span>
      </summary>
      {opened && <ReviewCard r={r} b={b} refresh={refresh} />}
    </details>
  )
}

// folder: the open folder; a permission prompt says when it wants a path outside it.
export function General({ b, refresh, open, folder }: { b: BoardState; refresh: () => void; open: (sid: string) => void; folder: string | null }): React.JSX.Element {
  // A closed session's open items are no longer waited on: General drops them, its own tab keeps them.
  const live = b.decisions.filter((d) => d.status === 'open' && !closed(b, d.session))
  const openReviews = b.reviews.filter((r) => r.status === 'open' && !closed(b, r.session))
  // A card signed here stays a moment, stamped, before it moves to History (sign-off.ts LINGER_MS).
  const justLeft = useLingering([...live.map((d) => d.id), ...openReviews.map((r) => r.id)])
  const signedNow = (d: Decision): boolean => justLeft.includes(d.id) && !!decisionStamp(d)
  const reviews = b.reviews.filter((r) => openReviews.includes(r) || (justLeft.includes(r.id) && !!reviewStamp(r)))
  const actions = b.decisions.filter((d) => d.action && (live.includes(d) || signedNow(d)))
  const asks = b.decisions.filter((d) => !d.action && ((live.includes(d) && onYou(d)) || signedNow(d)))
  const product = live.filter(forProduct)
  const later = live.filter(forLater)
  const history = b.decisions.filter((d) => d.status !== 'open').sort(newestFirst)
  return (
    <div className="view" data-tour="decisions">
      {actions.length > 0 && <><h2>Actions for you ({actions.length})</h2>{actions.map((d) => <DecisionCard key={d.id} d={d} b={b} refresh={refresh} />)}</>}
      <h2>Waiting on you ({b.approvals.length + asks.length + reviews.length})</h2>
      {b.approvals.map((a) => <div key={a.id} tabIndex={-1} data-needs-you><ApprovalCard a={a} who={label(b.sessions.find((s) => s.id === a.session_id))} folder={folder} /></div>)}
      {reviews.map((r) => <ReviewCard key={r.id} r={r} b={b} refresh={refresh} />)}
      {asks.map((d) => <DecisionCard key={d.id} d={d} b={b} refresh={refresh} />)}
      {!b.approvals.length && !asks.length && !reviews.length && <EmptyState art="signed" title="Nothing needs your sign-off" mark="sign-off">Claude flags you here when it needs a choice, a review or a permission.</EmptyState>}
      {product.length > 0 && <ProductList list={product} b={b} refresh={refresh} />}
      {later.length > 0 && <><h2>Later ({later.length})</h2>{later.map((d) => <DecisionCard key={d.id} d={d} b={b} refresh={refresh} />)}</>}
      <h2>Sessions</h2>
      <table>
        <thead><tr><th>Session</th><th>What it is doing</th><th>State</th><th>Open</th><th>Updated</th></tr></thead>
        <tbody>
          {b.sessions.filter((s) => !s.archived).map((s) => (
            <tr key={s.id} className="link" onClick={() => open(s.id)}>
              <td>{label(s)}<div className="meta">{s.ticket}</div></td><td>{s.description || s.note}</td>
              <td><span className={'pill ' + s.state}>{s.state}</span></td>
              <td>{b.decisions.filter((d) => d.session === s.id && onYou(d)).length}</td><td className="meta">{time(s.updated_at)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <h2>History</h2>
      {history.slice(0, 50).map((d) => <DecisionRow key={d.id} d={d} b={b} refresh={refresh} />)}
    </div>
  )
}

// Questions sent to the product team (Open for product), with their notes, ready to paste into Slack or Jira.
function ProductList({ list, b, refresh }: { list: Decision[]; b: BoardState; refresh: () => void }): React.JSX.Element {
  const [copied, setCopied] = useState(false)
  return (
    <>
      <div className="row"><h2>Waiting on product ({list.length})</h2><span className="grow" />
        <button onClick={() => void navigator.clipboard.writeText(productMarkdown(list)).then(() => setCopied(true))} title="Questions, what you need, options and the recommendation, as Markdown">{copied ? 'Copied' : 'Copy for product'}</button></div>
      {list.map((d) => <DecisionCard key={d.id} d={d} b={b} refresh={refresh} />)}
    </>
  )
}

type SessionTab = 'waiting' | 'decisions' | 'reviews'

export function SessionView({ s, b, refresh, terminal, folder }: { s: Session; b: BoardState; refresh: () => void; terminal: string | null; folder: string | null }): React.JSX.Element {
  const [err, setErr] = useState<string | null>(null)
  const mine = b.decisions.filter((d) => d.session === s.id)
  const stillOpen = mine.filter((d) => d.status === 'open')
  const settled = mine.filter((d) => d.status !== 'open').sort(newestFirst)
  const reviews = b.reviews.filter((r) => r.session === s.id)
  const reviewsOpen = reviews.filter((r) => r.status === 'open')
  // A card signed in the Waiting tab stays a moment, stamped (sign-off.ts LINGER_MS). Counts stay those still open.
  const justLeft = useLingering([...stillOpen.map((d) => d.id), ...reviewsOpen.map((r) => r.id)])
  const open = mine.filter((d) => d.status === 'open' || (justLeft.includes(d.id) && !!decisionStamp(d)))
  const openReviews = reviews.filter((r) => r.status === 'open' || (justLeft.includes(r.id) && !!reviewStamp(r)))
  const sameTicket = s.ticket ? b.decisions.filter((d) => d.ticket === s.ticket && d.session !== s.id && d.status === 'open') : []
  const approvals = b.approvals.filter((a) => a.session_id === s.id)
  const blocking = approvals.length + stillOpen.filter(onYou).length + reviewsOpen.length
  const plainWords = usePlainWords()
  const lingering = open.length + openReviews.length > stillOpen.length + reviewsOpen.length
  const [picked, setTab] = useState<SessionTab | null>(null)
  const [who, setWho] = useState<'all' | 'ask' | 'claude'>('all')
  const shown = settled.filter((d) => who === 'all' || (who === 'ask' ? d.level === 'ask' : d.level !== 'ask'))
  // Default: what needs you first; the Waiting tab disappears when nothing does.
  const waitingShown = blocking > 0 || lingering // the Waiting tab stays while its last signed card is still shown
  const tab: SessionTab = picked === 'waiting' && !waitingShown ? 'decisions' : picked ?? (waitingShown ? 'waiting' : 'decisions')
  // An embedded session takes the command as typed input + Enter, as if the user typed `! <command>` themselves.
  const runInTerminal = terminal
    ? async (d: Decision): Promise<void> => {
        if (!confirm(`Run this in the session's terminal as your own ! command?\n\n${d.command}`)) return
        window.api.terminal.write(terminal, `! ${d.command}\r`)
        setErr(await act(() => window.api.board.answer(d.id, `Ran from the board in its terminal: ${d.command}`), refresh))
      }
    : undefined
  const tabs: [SessionTab, string, number][] = [
    ...(waitingShown ? [['waiting', 'Waiting on you', blocking] as [SessionTab, string, number]] : []),
    ['decisions', plainWords ? plainWords.inner.decisions : 'Decisions', settled.length], ['reviews', plainWords ? plainWords.inner.reviews : 'Reviews', reviews.length]
  ]
  return (
    <div className="split">
      <div className="view">
        <div className="session-head">
          <div className="row"><span className="id">{label(s)}</span><span className={'pill ' + s.state}>{s.state}</span><span className="meta">{[s.ticket, s.branch].filter(Boolean).join(' · ')}</span></div>
          {s.description && <div className="desc">{s.description}</div>}
          {s.note && <div className="meta">Now: {s.note}</div>}
        </div>
        <div className="subtabs">
          {tabs.map(([k, name, n]) => (
            <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{name} <span className={k === 'waiting' ? 'count' : 'n'}>{n}</span></button>
          ))}
        </div>
        {tab === 'waiting' && (
          <>
            {s.state === 'waiting' && <div className="card open"><b>Paused until you answer {blocking}.</b> <span className="meta">It continues as soon as you answer below.</span></div>}
            {approvals.map((a) => <ApprovalCard key={a.id} a={a} who={label(s)} folder={folder} />)}
            {open.filter((d) => d.action).map((d) => <DecisionCard key={d.id} d={d} b={b} refresh={refresh} onRun={runInTerminal} />)}
            {openReviews.map((r) => <ReviewCard key={r.id} r={r} b={b} refresh={refresh} />)}
            {open.filter((d) => !d.action).map((d) => <DecisionCard key={d.id} d={d} b={b} refresh={refresh} />)}
          </>
        )}
        {tab === 'decisions' && (
          <>
            <div className="chips">
              {([['all', 'All'], ['ask', 'Answered by you'], ['claude', 'Decided by Claude']] as const).map(([k, l]) => (
                <button key={k} className={who === k ? 'on' : ''} onClick={() => setWho(k)}>{l} <span className="n">{settled.filter((d) => k === 'all' || (k === 'ask' ? d.level === 'ask' : d.level !== 'ask')).length}</span></button>
              ))}
            </div>
            {shown.length ? shown.map((d) => <DecisionRow key={d.id} d={d} b={b} refresh={refresh} />) : <p className="empty">Nothing here yet.</p>}
          </>
        )}
        {tab === 'reviews' && (reviews.length ? [...reviewsOpen, ...reviews.filter((r) => r.status !== 'open').reverse()].map((r) => <ReviewRow key={r.id} r={r} b={b} refresh={refresh} />) : <p className="empty">{plainWords ? 'No changes yet.' : 'No reviews yet.'}</p>)}
        {sameTicket.length > 0 && (
          <details className="also">
            <summary>Also open on {s.ticket} in other sessions ({sameTicket.length})</summary>
            {sameTicket.map((d) => <DecisionCard key={d.id} d={d} b={b} refresh={refresh} />)}
          </details>
        )}
        {err && <div className="err">{err}</div>}
      </div>
      {terminal && <div className="term"><TerminalView id={terminal} /></div>}
    </div>
  )
}
