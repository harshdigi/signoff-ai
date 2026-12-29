// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { menuMove } from './menu-keys'

// The rows a key can reach: not headings, not greyed out.
const rowsOf = (panel: HTMLElement | null): HTMLElement[] => [...(panel?.querySelectorAll<HTMLElement>(':scope > div:not(.dd-head):not(.off)') ?? [])]

// A button with a dropdown under it. The one way menus open and close in the app:
// - opens and closes on its button; stays open while the mouse moves to it or away;
// - closes on a pick (a row that is not a heading or greyed out), a click outside, Escape, leaving the window,
//   or the page scrolling or resizing under it;
// - drawn on top of the page (a portal at the button's position), so a row or panel that clips its overflow, such as
//   a session row, cannot hide it; near the bottom of the window it opens upward.
// - a menu of rows works from the keyboard: it opens on its first row; ↑ ↓ Home End move, Enter or Space picks, Escape
//   goes back to its button, Tab closes it;
// - closeOnPick false: a panel with its own buttons (Map β's ⋯) stays open on a click inside it.
// - children as a function gets close: for a panel that stays open on a click but has a button that leaves the page.
export function Menu({ trigger, align = 'left', className = '', panelClass = '', closeOnPick = true, children }: {
  trigger: (m: { open: boolean; toggle: () => void }) => ReactNode
  align?: 'left' | 'right'
  className?: string
  // Extra class on the dropped-down panel itself (className goes on the button's wrapper).
  panelClass?: string
  closeOnPick?: boolean
  children: ReactNode | ((close: () => void) => ReactNode)
}): React.JSX.Element {
  const [at, setAt] = useState<CSSProperties | null>(null)
  const [box, setBox] = useState<HTMLSpanElement | null>(null) // state, not a ref: the button's place is read in its click handler
  const drop = useRef<HTMLDivElement>(null)
  const open = !!at
  useEffect(() => {
    if (!open) return
    const close = (): void => setAt(null)
    const inside = (t: EventTarget | null): boolean => !!t && (!!box?.contains(t as Node) || !!drop.current?.contains(t as Node))
    const outside = (e: MouseEvent): void => { if (!inside(e.target)) close() }
    // Marked handled, so a page's own Escape (Map β deselects) leaves it to the menu.
    const esc = (e: KeyboardEvent): void => { if (e.key === 'Escape') { e.preventDefault(); close() } }
    const scrolled = (e: Event): void => { if (!drop.current?.contains(e.target as Node)) close() }
    document.addEventListener('mousedown', outside, true)
    document.addEventListener('keydown', esc)
    document.addEventListener('scroll', scrolled, true)
    window.addEventListener('blur', close)
    window.addEventListener('resize', close)
    return () => {
      document.removeEventListener('mousedown', outside, true)
      document.removeEventListener('keydown', esc)
      document.removeEventListener('scroll', scrolled, true)
      window.removeEventListener('blur', close)
      window.removeEventListener('resize', close)
    }
  }, [open, box])
  useEffect(() => {
    if (!open || !closeOnPick) return
    const all = rowsOf(drop.current)
    for (const r of all) { r.tabIndex = -1; r.setAttribute('role', 'menuitem') }
    all[0]?.focus({ preventScroll: true })
  }, [open, closeOnPick])
  const keys = (e: React.KeyboardEvent): void => {
    if (!closeOnPick || e.metaKey || e.ctrlKey || e.altKey) return
    const all = rowsOf(drop.current)
    const at = all.indexOf(document.activeElement as HTMLElement)
    const to = menuMove(e.key, at, all.length)
    if (e.key === 'Escape' || e.key === 'Tab') {
      box?.querySelector('button')?.focus()
      setAt(null)
    } else if (to !== null) all[to].focus()
    else if ((e.key === 'Enter' || e.key === ' ') && at >= 0) all[at].click()
    else return
    // Handled here: the card or row the menu belongs to must not act on it too.
    e.preventDefault()
    e.stopPropagation()
  }
  const toggle = (): void => {
    if (open || !box) return setAt(null)
    const r = box.getBoundingClientRect()
    // Opens upward when the button is low in the window and there is more room above; either way it is no taller than
    // that room (it scrolls), so no row ends up off-screen.
    const below = window.innerHeight - r.bottom - 12
    const above = r.top - 12
    const up = below < 240 && above > below
    const v: CSSProperties = up ? { bottom: window.innerHeight - r.top + 4, top: 'auto', maxHeight: Math.min(above, window.innerHeight * 0.6) } : { top: r.bottom + 4, maxHeight: Math.min(below, window.innerHeight * 0.6) }
    setAt({ ...v, ...(align === 'right' ? { right: window.innerWidth - r.right, left: 'auto' } : { left: r.left }) })
  }
  const picked = (e: React.MouseEvent): void => {
    if (!closeOnPick) return
    const row = (e.target as HTMLElement).closest('.dropdown > div')
    if (row && !row.classList.contains('dd-head') && !row.classList.contains('off')) setAt(null)
  }
  return (
    <span ref={setBox} className={className}>
      {trigger({ open, toggle })}
      {at && createPortal(<div ref={drop} className={`dropdown floating ${panelClass}`.trim()} style={at} role={closeOnPick ? 'menu' : undefined} onKeyDown={keys} onClick={picked} onMouseDown={(e) => e.stopPropagation()}>{typeof children === 'function' ? children(() => setAt(null)) : children}</div>, document.body)}
    </span>
  )
}
