// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { useEffect, useState } from 'react'
import { askNow, FEEDBACK_KINDS, FEEDBACK_MAX, FEEDBACK_SENT, feedbackProblem, quietUntil, type FeedbackKind } from '../../../shared/feedback'
import type { AccessView } from '../../../shared/access-view'

const QUIET_KEY = 'feedback-quiet-until'
const readQuiet = (): string | null => { try { return localStorage.getItem(QUIET_KEY) } catch { return null } }
const saveQuiet = (at: string): void => { try { localStorage.setItem(QUIET_KEY, at) } catch { /* asked again at the next start */ } }

// The form, in Settings and in the window Help → Send feedback opens. What you typed stays until it was really sent.
export function FeedbackForm({ start = 'suggestion', sent }: { start?: FeedbackKind; sent?: () => void }): React.JSX.Element {
  const [kind, setKind] = useState<FeedbackKind>(start)
  const [text, setText] = useState('')
  const [stars, setStars] = useState(0)
  const [quote, setQuote] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [thanks, setThanks] = useState(false)
  const review = kind === 'review'
  const f = { kind, text, stars: review ? stars : 0, quote: review && quote }
  const problem = feedbackProblem(f)
  const send = (): void => {
    setBusy(true); setErr(null)
    void window.api.feedback.send(f).then(() => {
      saveQuiet(quietUntil('sent', Date.now()))
      setText(''); setStars(0); setQuote(false); setThanks(true); sent?.()
    }, (e: Error) => setErr(e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ''))).finally(() => setBusy(false))
  }
  if (thanks) return <div className="feedback"><p role="status"><b>Thank you.</b> It was sent and the maker reads every one.</p><button onClick={() => setThanks(false)}>Send another</button></div>
  return (
    <div className="feedback">
      <div className="feedback-kinds" role="radiogroup" aria-label="What is this about?">
        {FEEDBACK_KINDS.map((k) => <button key={k.id} type="button" role="radio" aria-checked={kind === k.id} className={kind === k.id ? 'on' : ''} onClick={() => setKind(k.id)}>{k.label}</button>)}
      </div>
      {review && (
        <div className="feedback-stars" role="radiogroup" aria-label="Stars">
          {[1, 2, 3, 4, 5].map((n) => <button key={n} type="button" role="radio" aria-checked={stars === n} aria-label={`${n} star${n === 1 ? '' : 's'}`} className={n <= stars ? 'on' : ''} onClick={() => setStars(n)}>★</button>)}
          <span className="meta">{stars ? `${stars} of 5` : 'Pick 1 to 5'}</span>
        </div>
      )}
      <textarea value={text} maxLength={FEEDBACK_MAX} rows={5} aria-label={FEEDBACK_KINDS.find((k) => k.id === kind)!.ask} placeholder={FEEDBACK_KINDS.find((k) => k.id === kind)!.ask} onChange={(e) => setText(e.target.value)} />
      {review && <label className="inline"><input type="checkbox" checked={quote} onChange={(e) => setQuote(e.target.checked)} /> You may show this review publicly, without my email</label>}
      {err && <div className="err" role="alert">{err}</div>}
      <div className="row"><button className="primary" disabled={busy || !!problem} title={problem ?? ''} onClick={send}>{busy ? 'Sending…' : 'Send'}</button><span className="meta">Sends: {FEEDBACK_SENT}</span></div>
    </div>
  )
}

// Settings → General → Feedback.
export function FeedbackSettings({ view }: { view: AccessView | null }): React.JSX.Element {
  if (!view) return <div className="meta">Loading…</div>
  if (!view.on) return <div className="meta">This copy was built without the account service, so it cannot send feedback. You can open an issue on the project&apos;s GitHub page.</div>
  if (!view.email) return <div className="meta">Sign in first, under Account.</div>
  return <FeedbackForm />
}

// The window Help → Send feedback opens, and the one quiet line that asks for feedback.
export function FeedbackScreens({ view }: { view: AccessView | null }): React.JSX.Element | null {
  const [open, setOpen] = useState<FeedbackKind | null>(null)
  const [openedAt] = useState(() => Date.now())
  const [quiet, setQuiet] = useState(readQuiet)
  useEffect(() => window.api.feedback.onOpen(() => setOpen('suggestion')), [])
  const using = !!view?.on && view.state === 'ok'
  if (!view?.on || !view.email) return null
  if (open) return (
    <div className="overlay" onKeyDown={(e) => { if (e.key === 'Escape') setOpen(null) }}>
      <div className="dialog" role="dialog" aria-modal="true" aria-label="Send feedback">
        <div className="row"><h3>Send feedback</h3><span className="grow" /><button aria-label="Close" onClick={() => setOpen(null)}>×</button></div>
        <FeedbackForm start={open} sent={() => setQuiet(readQuiet())} />
      </div>
    </div>
  )
  // Not while another line about access is up.
  if (!using || view.notice || !askNow(view.usage, quiet, openedAt)) return null
  const notNow = (): void => { const until = quietUntil('notNow', Date.now()); saveQuiet(until); setQuiet(until) }
  return (
    <div className="notice quiet feedback-ask" role="status">
      <span>How is Signoff AI working for you?</span><button className="link" onClick={() => setOpen('review')}>Write a review</button><button className="link" onClick={() => setOpen('suggestion')}>Suggest an improvement</button>
      <span className="grow" /><button className="link" title="Ask again in 60 days" onClick={notNow}>Not now</button>
    </div>
  )
}
