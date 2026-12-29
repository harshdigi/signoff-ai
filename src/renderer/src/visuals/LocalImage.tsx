// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { useEffect, useRef, useState } from 'react'
import { errText } from '../ide/types'
import { useVisualScope } from './scope'

// A picture in Markdown (![alt](path)).
// - A local path: main reads it under its folder guard and hands back a data: URL (main/visual-images.ts).
// - Anything with a scheme (https:, data:) is not loaded: the window's CSP blocks remote images. It is named, not drawn.
// - Always an <img>: an SVG's scripts never run there. Click to see it larger; Esc closes.
type Loaded = { phase: 'shown'; url: string } | { phase: 'refused'; why: string }

export function MdImage({ src, alt }: { src?: string | Blob; alt?: string }): React.JSX.Element | null {
  const { session } = useVisualScope()
  const path = typeof src === 'string' ? src : ''
  const remote = /^([a-z][a-z0-9+.-]*:|\/\/)/i.test(path)
  const [read, setRead] = useState<{ path: string; got: Loaded } | null>(null) // what main answered, for which path
  const [large, setLarge] = useState(false)
  const close = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!path || remote) return
    let live = true
    window.api.visuals.image(session, path).then((a) => live && setRead({ path, got: a.ok ? { phase: 'shown', url: a.url } : { phase: 'refused', why: a.why } }), (e: unknown) => live && setRead({ path, got: { phase: 'refused', why: errText(e) } }))
    return () => { live = false }
  }, [path, remote, session])
  useEffect(() => { if (large) close.current?.focus() }, [large])
  const name = alt || path
  if (!path) return alt ? <span className="md-img-note">Image not shown: {alt}</span> : null
  if (remote) return <span className="md-img-note" title={path}>Image not shown (remote images are blocked): {name}</span>
  const got = read?.path === path ? read.got : null
  if (!got) return <span className="md-img-note">Loading {name}…</span>
  if (got.phase === 'refused') return <span className="md-img-note" title={path}>Image not shown: {name}. {got.why}</span>
  return (
    <>
      <button type="button" className="md-img" onClick={() => setLarge(true)} title="Click to enlarge" aria-label={`${name}: enlarge`}><img src={got.url} alt={alt ?? ''} /></button>
      {large && (
        <span className="md-img-large" role="dialog" aria-modal="true" aria-label={name} onClick={() => setLarge(false)} onKeyDown={(e) => { if (e.key === 'Escape') setLarge(false) }}>
          <img src={got.url} alt={alt ?? ''} />
          <button type="button" ref={close} className="md-img-close" onClick={() => setLarge(false)}>Close</button>
        </span>
      )}
    </>
  )
}
