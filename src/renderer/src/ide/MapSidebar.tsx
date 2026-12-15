// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { useEffect, useRef, useState } from 'react'
import { Chev } from './icons'
import { clampSideWidth, SIDE_DEFAULT } from './map-chrome'

// Map β's context sidebar (SIGNOFF-51): shows only while a node is picked.
// - Drag its left edge to resize; the chevron folds it to a thin strip with the picked name.
// - Width and fold are kept in this window's storage. Storage can be unavailable: then the defaults apply.
const WIDTH_KEY = 'map-side:width'
const FOLDED_KEY = 'map-side:folded'
function stored(key: string): string | null {
  try { return localStorage.getItem(key) } catch { return null }
}
function store(key: string, value: string): void {
  try { localStorage.setItem(key, value) } catch { /* not remembered; it still applies now */ }
}

type Props = { title: string; tabWidth: () => number; children: React.ReactNode }
export default function MapSidebar({ title, tabWidth, children }: Props): React.JSX.Element {
  const [width, setWidth] = useState(() => Number(stored(WIDTH_KEY)) || SIDE_DEFAULT)
  const [folded, setFolded] = useState(() => stored(FOLDED_KEY) === '1')
  const drag = useRef<{ x: number; w: number; now: number } | null>(null)
  const shown = clampSideWidth(width, tabWidth())

  useEffect(() => {
    const move = (e: PointerEvent): void => {
      if (!drag.current) return
      drag.current.now = clampSideWidth(drag.current.w + drag.current.x - e.clientX, tabWidth())
      setWidth(drag.current.now)
    }
    const up = (): void => {
      if (!drag.current) return
      store(WIDTH_KEY, String(drag.current.now))
      drag.current = null
      document.body.classList.remove('map-resizing')
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    return () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up) }
  }, [tabWidth])
  const fold = (on: boolean): void => { setFolded(on); store(FOLDED_KEY, on ? '1' : '0') }

  if (folded) return (
    <aside className="map-side folded">
      <button className="map-side-fold" title={`Show ${title}`} aria-label="Expand the sidebar" onClick={() => fold(false)}><span className="chev left" aria-hidden="true" /></button>
      <span className="map-side-name" title={title}>{title}</span>
    </aside>
  )
  return (
    <aside className="map-side" style={{ width: shown }}>
      <div className="map-side-grip" title="Drag to resize" onPointerDown={(e) => { e.preventDefault(); drag.current = { x: e.clientX, w: shown, now: shown }; document.body.classList.add('map-resizing') }} />
      <button className="map-side-fold" title="Fold the sidebar" aria-label="Collapse the sidebar" onClick={() => fold(true)}><Chev open={false} /></button>
      <div className="map-side-body">{children}</div>
    </aside>
  )
}
