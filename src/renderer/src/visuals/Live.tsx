// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { useCallback, useEffect, useState } from 'react'
import { LIVE_KIT_VERSION, type LiveEvent, type LivePart } from '../../../shared/live-visual'
import type { LiveSpec, Part } from '../../../shared/visual-blocks'
import { aboutAsk } from '../../../shared/visual-kinds'
import { errText } from '../ide/types'
import { useCard } from './card'
import { LiveVisualFrame } from './LiveVisualFrame'
import { prefillChat, useVisualScope } from './scope'

// The live block: a page the session wrote, in its sealed frame, inside the same card as every other visual.
// - A part the page marks with signoff.part() is a part of the card: its details, refs, comments and "Ask Claude"
//   work as for a box of a flow. The page only says which part was clicked.
// - A ref the page asks to open is only shown in the card's details, checked like any other ref: the user opens it.
const DEFAULT_HEIGHT = 320
const SHOWN_MAX = 480 // the frame scrolls past this; Expand gives it the window
const asPart = (p: LivePart): Part => ({ id: `l:${p.id}`, what: 'Part', label: p.label, info: p.detail ? { detail: p.detail } : {}, cites: p.refs ?? [], names: p.label })

export default function Live({ spec, fail }: { spec: LiveSpec; fail: (problem: string) => void }): React.JSX.Element {
  const { session } = useVisualScope()
  const card = useCard()
  const [url, setUrl] = useState<string | null>(null)
  const [asked, setAsked] = useState(spec.height ?? DEFAULT_HEIGHT)
  const [problem, setProblem] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    window.api.visuals.live(session, spec.file).then((a) => { if (!live) return; if (a.ok) setUrl(a.url); else fail(`file: ${spec.file} was not shown. ${a.why}`) }, (e: unknown) => live && fail(errText(e)))
    return () => { live = false }
  }, [session, spec.file, fail])
  const { addPart, select, title } = card
  const onEvent = useCallback((e: LiveEvent): void => {
    if (e.type === 'ready' && e.kit !== LIVE_KIT_VERSION) setProblem(`The page reports kit ${e.kit}; this app has kit ${LIVE_KIT_VERSION}.`)
    else if (e.type === 'error') setProblem(e.message)
    else if (e.type === 'resize' && spec.height === undefined) setAsked(Math.max(80, e.height))
    else if (e.type === 'select-part' || e.type === 'comment-part') { addPart(asPart(e.part)); select(`l:${e.part.id}`) }
    else if (e.type === 'ask') prefillChat(aboutAsk(title, e.part?.label ?? null), session)
    // The page cannot open a file by itself: the ref is shown in the details, checked, and the user presses Open.
    else if (e.type === 'open-ref') { addPart({ id: `l:ref:${e.ref}`, what: 'File', label: e.ref, info: {}, cites: [e.ref], names: null }); select(`l:ref:${e.ref}`) }
  }, [addPart, select, title, session, spec.height])
  if (!url) return <p className="vb-quiet vb-pad" role="status">Loading {spec.file}…</p>
  return (
    <div className="vb-live">
      <LiveVisualFrame url={url} title={title} height={card.expanded ? Math.max(asked, 480) : Math.min(asked, SHOWN_MAX)} selected={card.selected?.startsWith('l:') ? card.selected.slice(2) : null} onEvent={onEvent} />
      {problem && <p className="vb-live-note" role="note">The page reported an error: {problem}</p>}
    </div>
  )
}
