// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { useEffect, useRef, useState } from 'react'
import type { Peek } from './go-to'
import { base } from './types'

// Several definitions, or the references, as a list under the word (use-go-to.tsx draws it).
// ↑ ↓ to move, Enter to open, Esc or a click outside to close.
export default function PeekList({ peek, close, pick }: { peek: Peek; close: () => void; pick: (h: Peek['hits'][number]) => void }): React.JSX.Element {
  const [at, setAt] = useState(0)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => box.current?.focus(), [])
  useEffect(() => {
    box.current?.querySelector('.on')?.scrollIntoView({ block: 'nearest' })
  }, [at])
  const key = (e: React.KeyboardEvent): void => {
    if (e.key === 'ArrowDown') setAt((i) => Math.min(i + 1, peek.hits.length - 1))
    else if (e.key === 'ArrowUp') setAt((i) => Math.max(i - 1, 0))
    else if (e.key === 'Enter' && peek.hits[at]) pick(peek.hits[at])
    else if (e.key === 'Escape') close()
    else return
    e.preventDefault()
    e.stopPropagation()
  }
  return (
    <div ref={box} className="goto-peek" tabIndex={-1} onKeyDown={key} onBlur={(e) => { if (!box.current?.contains(e.relatedTarget as Node)) close() }}
      style={{ top: Math.min(peek.top, window.innerHeight - 260), left: Math.min(peek.left, window.innerWidth - 520) }}>
      <div className="goto-title">{peek.title}{peek.truncated ? ' (first ones only)' : ''}</div>
      {!peek.hits.length && <div className="empty">None found.</div>}
      {peek.hits.map((h, i) => (
        <div key={`${h.root}:${h.path}:${h.line}`} className={'goto-row' + (i === at ? ' on' : '')} title={`${h.root}/${h.path}:${h.line}`} onMouseEnter={() => setAt(i)} onMouseDown={(e) => e.preventDefault()} onClick={() => pick(h)}>
          <span className="goto-file">{base(h.path)}<span className="meta">:{h.line}</span></span>
          <code className="goto-text">{h.text}</code>
          <span className="goto-dir meta">{h.path.slice(0, -base(h.path).length - 1)}</span>
        </div>
      ))}
    </div>
  )
}
