// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { keys } from '../ide/platform'
import { useEffect, useRef, useState } from 'react'
import Markdown from 'react-markdown'
import { aboutAsk } from '../../../shared/visual-kinds'
import type { VisualAnchor } from '../../../shared/visual-comments'
import { errText } from '../ide/types'
import { checkKey, useCard, WHOLE } from './card'
import { StatusChip } from './card-parts'
import { MdImage } from './LocalImage'
import { RefTag } from './parts'
import { prefillChat, type BoardComment } from './scope'
import { canOpen, openRef } from './use-refs'
import { VbIcon } from './vb-icons'

// The details of the selected part, inside the card: beside the drawing when the card is wide, under it when narrow.
// - What the part is, where it stands, its explanation, what changes, the lines it cites (checked by the app, each
//   with Open), and its comments.
// - A comment goes to the session like a review comment (main: comments:addVisual); the answer shows here.
// - "Ask Claude" puts the start of a question in the chat box. Nothing here calls a model.
export type Pinned = BoardComment & { anchor: VisualAnchor; n: number }

export function Drawer({ visual, comments }: { visual: string; comments: Pinned[] }): React.JSX.Element {
  const card = useCard()
  const id = card.selected ?? WHOLE
  const part = card.parts.get(id)
  const label = part?.label ?? card.title
  const thread = comments.filter((c) => c.anchor.part === id)
  const [text, setText] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const box = useRef<HTMLTextAreaElement>(null)
  useEffect(() => { if (card.commenting) box.current?.focus() }, [card.commenting, id])
  const send = (): void => {
    if (!card.session || !text.trim() || busy) return
    setBusy(true)
    setErr(null)
    window.api.comments.addVisual({ session: card.session, visual, part: id, label: part?.label ?? '', title: card.title, text }).then(() => setText(''), (e: unknown) => setErr(errText(e))).finally(() => setBusy(false))
  }
  return (
    <aside className="vb-drawer" aria-label={`Details: ${label}`}>
      <div className="vb-drawer-head">
        <span className="vb-word">{part?.what ?? 'This visual'}</span>
        {part?.info.status && <StatusChip status={part.info.status} />}
        <span className="grow" />
        {card.parts.size > 1 && part && <>
          <button type="button" className="ghost vb-icon-btn" aria-label="Previous part" title="Previous part (←)" onClick={() => card.move(-1)}><VbIcon name="back" /></button>
          <button type="button" className="ghost vb-icon-btn" aria-label="Next part" title="Next part (→)" onClick={() => card.move(1)}><VbIcon name="next" /></button>
        </>}
        <button type="button" className="ghost vb-icon-btn" aria-label="Close details" title="Close (Esc)" onClick={() => card.select(null)}><VbIcon name="close" /></button>
      </div>
      <div className="vb-drawer-title">{label}</div>
      {part?.info.tags && <div className="vb-tags">{part.info.tags.map((t) => <span key={t} className="vb-chip">{t}</span>)}</div>}
      {part?.info.detail && <div className="vb-detail md"><Markdown components={{ img: MdImage }}>{part.info.detail}</Markdown></div>}
      {part?.info.changes && <div className="vb-changes"><span className="vb-word">What changes</span><p>{part.info.changes}</p></div>}
      {part && card.kind !== 'callout' && !part.info.detail && !part.info.changes && !part.cites.length && !thread.length && <p className="vb-quiet">Nothing more was written about this part. Ask Claude, or leave a comment.</p>}
      {part && part.cites.length > 0 && (
        <ul className="vb-refs">
          {part.cites.map((ref) => {
            const check = card.checks.get(checkKey(part.id, ref))
            return (
              <li key={ref}>
                {/* Cut from the left when long, so the line number stays; the mark keeps a leading / where it is. */}
                <code title={ref}>{'\u200e' + ref}</code><RefTag check={check} />
                {/* A ref the app did not find inside the open folder stays text: it is never opened. */}
                {canOpen(check) && <button type="button" className="ghost sm" onClick={() => openRef(check)}><VbIcon name="open" />Open</button>}
              </li>
            )
          })}
        </ul>
      )}
      {thread.length > 0 && (
        <ol className="vb-thread" aria-label="Comments on this part">
          {thread.map((c) => (
            <li key={c.id}>
              <div className="vb-said"><span className="vb-pin" aria-hidden="true">{c.n}</span><span>{c.text}</span></div>
              {c.reply ? <div className="vb-reply"><span className="vb-word t-now">Claude</span><span>{c.reply}</span></div> : <div className="vb-quiet vb-waiting">Sent to Claude · no answer yet</div>}
            </li>
          ))}
        </ol>
      )}
      {card.session && (
        <div className="vb-comment-box">
          <textarea ref={box} value={text} rows={2} placeholder={part ? 'Comment on this part' : 'Comment on this visual'} aria-label={part ? `Comment on ${label}` : 'Comment on this visual'}
            onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) send() }} />
          <div className="vb-drawer-acts">
            <button type="button" className="sm" disabled={!text.trim() || busy} title={keys('Sent to this session like a review comment; the answer shows here (⌘↩)')} onClick={send}><VbIcon name="comment" />Comment</button>
            <button type="button" className="ghost sm" title="Starts a question in the chat box; you finish and send it" onClick={() => prefillChat(aboutAsk(card.title, part?.label ?? null), card.session)}><VbIcon name="ask" />Ask Claude</button>
          </div>
          {err && <div className="err">{err}</div>}
        </div>
      )}
    </aside>
  )
}
