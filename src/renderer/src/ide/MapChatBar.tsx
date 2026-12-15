// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { useEffect, useLayoutEffect, useMemo, useState } from 'react'
import { Chev } from './icons'
import { latestReply, messageWithContext } from './map-chrome'
import { errText, type ChatStatus } from './types'

// Map β's chat bar (SIGNOFF-51): always at the bottom of the tab, sending to this session's chat (ask, the Chat tab's
// own send). Above it, Claude's latest reply in this session, live, folded to one line until opened.
// - context: the picked node, sent as "About <it>: …" and shown as a chip you can remove.
const REPLY_EVENTS = 200 // the latest reply is looked for in this many of the chat's last events
const INPUT_MAX_PX = 88 // about four lines

type Props = {
  session: string; ask: (text: string) => void; openChat: () => void
  context: string | null; dropContext: () => void; inputRef: React.RefObject<HTMLTextAreaElement | null>
}
export default function MapChatBar({ session, ask, openChat, context, dropContext, inputRef }: Props): React.JSX.Element {
  const [text, setText] = useState('')
  const send = (): void => {
    if (!text.trim()) return
    ask(messageWithContext(text, context))
    setText('')
  }
  // Grows with its text up to INPUT_MAX_PX, then scrolls.
  useLayoutEffect(() => {
    const box = inputRef.current
    if (!box) return
    box.style.height = 'auto'
    box.style.height = `${Math.min(box.scrollHeight, INPUT_MAX_PX)}px`
  }, [text, inputRef])
  return (
    <div className="map-chat">
      <LatestReply session={session} openChat={openChat} />
      <div className="map-chat-row">
        {context && <span className="img-chip map-chat-chip" title={`Sent as "About ${context}: …"`}>{context}<button className="row-act" aria-label="Remove the context" onClick={dropContext}>×</button></span>}
        <textarea ref={inputRef} rows={1} value={text} placeholder={context ? 'Ask Claude about this · Enter sends, ⇧Enter new line' : 'Ask Claude in this session · / to focus · Enter sends'}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send() }
            if (e.key === 'Escape') e.currentTarget.blur()
          }} />
        <button className="primary" disabled={!text.trim()} onClick={send}>Send</button>
      </div>
    </div>
  )
}

// The latest reply, read the way the Chat tab reads it: the chat's last events, then each new one as it comes.
function LatestReply({ session, openChat }: { session: string; openChat: () => void }): React.JSX.Element {
  const [events, setEvents] = useState<Record<string, unknown>[]>([])
  const [live, setLive] = useState('')
  const [busy, setBusy] = useState(false)
  const [open, setOpen] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => {
    let alive = true
    window.api.chat.tail(session, REPLY_EVENTS).then((h: { events: Record<string, unknown>[] }) => alive && setEvents(h.events), (e: unknown) => alive && setErr(errText(e)))
    window.api.chat.status(session).then((s: ChatStatus) => alive && setBusy(!!s?.busy && !s.menu && !s.sending), () => { /* the working note is only a hint */ })
    const offEvent = window.api.chat.onEvent(({ session: s, event }) => {
      if (s !== session) return
      if (event.type === 'stream_event') {
        const ev = event.event as { type?: string; delta?: { type?: string; text?: string } }
        if (ev?.type === 'message_start') setLive('')
        if (ev?.delta?.type === 'text_delta') setLive((t) => t + (ev.delta!.text ?? ''))
        return
      }
      if (event.type === 'assistant' || event.type === 'result') setLive('')
      setEvents((es) => [...es.slice(-(REPLY_EVENTS - 1)), event])
    })
    const offStatus = window.api.chat.onStatus((st) => st.session === session && setBusy(!!st.busy && !st.menu && !st.sending))
    return () => { alive = false; offEvent(); offStatus() }
  }, [session])
  const reply = useMemo(() => latestReply(events), [events])
  const shown = live || reply
  return (
    <div className={'map-reply' + (open ? ' open' : '')}>
      <button className="map-reply-fold" title={open ? 'Fold to one line' : 'Show the whole reply'} onClick={() => setOpen(!open)}><Chev open={open} /></button>
      <div className="map-reply-text">{err ? <span className="err">{err}</span> : shown ?? <span className="meta">No reply from Claude in this session yet.</span>}</div>
      {busy && <span className="meta">working…</span>}
      <button className="link" onClick={openChat}>Open in Chat</button>
    </div>
  )
}
