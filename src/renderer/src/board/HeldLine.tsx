// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { useEffect, useState } from 'react'
import type { HeldAnswer } from './held-answer'
import { heldAnswers } from './use-held-answer'

// In place of a card's buttons while its answer is held: what is about to be sent, and Undo.
export function HeldLine({ id, held }: { id: string; held: HeldAnswer }): React.JSX.Element {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 250)
    return () => clearInterval(t)
  }, [])
  const sending = held.state === 'sending'
  return (
    <div className="bar sign-acts">
      <span role="status">Your answer: <b>{held.text}</b></span>
      <span className="meta" aria-hidden="true">{sending ? 'Sending…' : `sends in ${Math.max(1, Math.ceil((held.sendsAt - now) / 1000))} s`}</span>
      <span className="grow" />
      <button className="sm" disabled={sending} onClick={() => void heldAnswers.sendNow(id)}>Send now</button>
      <button className="primary" disabled={sending} onClick={() => heldAnswers.undo(id)}>Undo</button>
    </div>
  )
}
