// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { useMemo, useState } from 'react'
import { MASK, redact, type Segment } from '../../../shared/redact'

// Text with its obvious secrets masked (shared/redact.ts). A click on one mask shows that one value.
// Display only: the conversation itself is not changed.
export function Redacted({ text }: { text: string }): React.JSX.Element {
  const parts = useMemo(() => redact(text), [text])
  return <>{parts.map((p, i) => (p.secret ? <Secret key={i} part={p} /> : p.text))}</>
}

function Secret({ part }: { part: Segment }): React.JSX.Element {
  const [shown, setShown] = useState(false)
  if (shown) return <>{part.text}</>
  // preventDefault: inside a <summary> the click must not also open or close it.
  return <button className="secret-mask" title={`Hidden ${part.secret}. Click to show it.`} aria-label={`Hidden ${part.secret}: show it`} onClick={(e) => { e.preventDefault(); setShown(true) }}>{MASK} show</button>
}
