// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { useState } from 'react'
import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { StatusWord } from '../board/Cards'
import { time, type BoardState, type Session } from '../board/types'
import { MdCode } from './CodeBlock'
import { EmptyState } from './EmptyState'
import { requireCommand, type ResultView } from './result-view'
import { useResult } from './use-result'

// Result (session page, SIGNOFF-62): what was asked, whether each point was met, the key decisions, what was built,
// which checks ran and what nobody verified. The app works it out from the requirement you signed and what is
// recorded since; it follows the board. The same report goes on the result card (signoff deliver).

// Where the result card stands, in words.
function cardLine(card: NonNullable<ResultView['card']>): string {
  const older = card.current ? '' : ' The report below has changed since that card was posted.'
  if (card.state === 'waiting') return `${card.id} waits for your answer.${older}`
  if (card.state === 'accepted') return `You accepted ${card.id}${card.at ? ` · ${time(card.at)}` : ''}.${older}`
  if (card.state === 'sent back') return `You sent ${card.id} back${card.at ? ` · ${time(card.at)}` : ''}.${older}`
  return `${card.id} has an answer that was not made in the app, so it does not count.`
}

export default function Result({ s, b, openDecisions }: { s: Session; b: BoardState; openDecisions: () => void }): React.JSX.Element {
  const { view, error } = useResult(s, b)
  const [copied, setCopied] = useState(false)
  if (!view) return <div className="view result"><p className="meta">{error ?? 'Loading…'}</p></div>
  if (!view.plan) return <div className="view result"><p className="empty pad">The result starts once this session has a ticket.</p></div>
  if (!view.delivery) {
    const waiting = view.posted?.status === 'open'
    return (
      <div className="view result">
        <EmptyState art="start" title="No requirement signed yet" mark="requirement" action={waiting ? { label: 'Open the requirement card', run: openDecisions } : undefined}>
          {waiting
            ? <>Claude posted one ({view.posted!.decision}). Once you approve it, this page shows whether each point of it was met.</>
            : <>The result is checked against a requirement you approved. Ask Claude to post one; it runs <code className="inl require-command">{requireCommand(view.plan)}</code></>}
        </EmptyState>
      </div>
    )
  }
  const d = view.delivery
  return (
    <div className="view result">
      <div className="result-head">
        <span className="meta">
          {view.card ? cardLine(view.card) : 'No result card yet. Claude posts one with signoff deliver when the work is done.'}
          {view.card?.state === 'waiting' && <> <button className="link" onClick={openDecisions}>Open it</button></>}
        </span>
        <span className="grow" />
        <button onClick={() => void navigator.clipboard.writeText(d.markdown).then(() => setCopied(true))}>{copied ? 'Copied' : 'Copy as Markdown'}</button>
      </div>
      {error && <div className="err">{error}</div>}
      <div className="md report"><Markdown remarkPlugins={[remarkGfm]} components={{ code: MdCode, strong: StatusWord }}>{d.markdown}</Markdown></div>
    </div>
  )
}
