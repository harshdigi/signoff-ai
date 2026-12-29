// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { useEffect, useMemo, useRef, useState } from 'react'
import type { RefCheck, WalkthroughSpec } from '../../../shared/visual-blocks'
import { CodeLine } from '../ide/CodeBlock'
import { fenceLanguage, languageForPath } from '../ide/languages'
import { errText } from '../ide/types'
import { useColoredLines } from '../ide/use-colored-lines'
import { useCard } from './card'
import { RefTag, StepPlayer } from './parts'
import { useVisualScope } from './scope'
import { canOpen, useRefs } from './use-refs'
import { openCode } from '../ide/code-ref'
import { VbIcon } from './vb-icons'
import { shownLines } from './walk-lines'

// Code explained a step at a time: the lines a step is about are lit, its caption sits beside them.
// - file: the app reads the lines itself, through the same guarded read as the file view. What Claude says about
//   them is not checked; what the lines are is. A note says when the file no longer has them.
// - code: Claude's own snippet, marked "Not checked".
const SNIPPET: RefCheck = { state: 'missing', why: 'A snippet Claude wrote: not read from a file' }

type Read = { lines: string[] } | { error: string }

export default function Walkthrough({ spec }: { spec: WalkthroughSpec }): React.JSX.Element {
  const { session } = useVisualScope()
  const card = useCard()
  const [own, setOwn] = useState(0)
  // A step selected in the card (a click, or the drawer's arrows) is the step shown; the player moves both.
  const picked = /^w:(\d+)$/.exec(card.selected ?? '')
  const index = picked ? Math.min(Number(picked[1]), spec.steps.length - 1) : own
  const setIndex = (i: number): void => { setOwn(i); if (picked) card.select(`w:${i}`) }
  const checks = useRefs(session, spec.file ? [{ ref: `${spec.file}:${spec.lines![0]}` }] : [])
  const found = checks?.[0]
  const [read, setRead] = useState<Read | null>(null)
  useEffect(() => {
    if (!canOpen(found)) return
    let live = true
    window.api.code.read(found.root, found.path).then((text) => live && setRead({ lines: text.split('\n') }), (e: unknown) => live && setRead({ error: errText(e) }))
    return () => { live = false }
  }, [found])
  const fromFile = spec.file !== undefined
  const refused = fromFile && found && !canOpen(found) ? found.why : read && 'error' in read ? read.error : null
  const loading = fromFile && !refused && !(read && 'lines' in read)
  const { first, lines, notes } = shownLines(spec, read && 'lines' in read ? read.lines : null)
  const html = useColoredLines(loading || refused ? [] : lines, spec.file ? languageForPath(spec.file) : spec.lang ? fenceLanguage(spec.lang) : null)
  // Read from the file: the app's own check. A note (the range or the expected text is gone) makes it "Not checked".
  const tag: RefCheck | null | undefined = !fromFile ? SNIPPET : canOpen(found) && notes.length ? { ...found, state: 'unchecked', why: notes[0] } : found
  const step = spec.steps[index]
  const captions = useMemo(() => spec.steps.map((s) => s.say), [spec])
  // The lit lines are kept in view inside the code box (the chat itself is not scrolled).
  const pre = useRef<HTMLPreElement>(null)
  useEffect(() => {
    const [box, line] = [pre.current, pre.current?.querySelector<HTMLElement>('.vb-ln.on')]
    if (!box || !line) return
    const [top, bottom] = [line.offsetTop - 8, line.offsetTop + line.offsetHeight * (step.lines[1] - step.lines[0] + 1) + 8]
    if (top < box.scrollTop) box.scrollTop = top
    else if (bottom > box.scrollTop + box.clientHeight) box.scrollTop = Math.min(top, bottom - box.clientHeight)
  }, [index, step, lines.length])
  return (
    <div className="vb-walk">
      <div className="vb-walk-code">
        <div className="vb-walk-file">
          <span className="vb-walk-name">{spec.file ? `${spec.file}:${spec.lines![0]}-${spec.lines![1]}` : spec.lang ?? 'snippet'}</span>
          <RefTag check={tag} />
          <span className="grow" />
          {canOpen(found) && <button type="button" className="ghost sm" onClick={() => openCode({ root: found.root, path: found.path, line: step.lines[0] })}><VbIcon name="open" />Open in editor</button>}
        </div>
        {notes.map((n) => <p key={n} className="vb-walk-note" role="note">{n}</p>)}
        {refused ? <p className="vb-walk-note" role="note">{spec.file} was not read: {refused}</p>
          : loading ? <p className="vb-quiet vb-pad">Reading {spec.file}…</p>
          : (
            <pre className="vb-code" ref={pre} tabIndex={0} aria-label={`Code, lines ${first} to ${first + lines.length - 1}`}>
              {lines.map((text, i) => {
                const n = first + i
                return <div key={n} className={'vb-ln' + (n >= step.lines[0] && n <= step.lines[1] ? ' on' : '')}><i>{n}</i><CodeLine html={html?.[i]} text={text} /></div>
              })}
            </pre>
          )}
      </div>
      <StepPlayer captions={captions} index={index} onIndex={setIndex} what={spec.title ?? 'this walkthrough'} onPick={(i) => { setOwn(i); card.select(`w:${i}`) }} />
    </div>
  )
}
