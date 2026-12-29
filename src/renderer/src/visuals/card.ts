// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { createContext, useContext } from 'react'
import { hasDetails, type Part, type RefCheck, type Status } from '../../../shared/visual-blocks'
import type { VisualKind } from '../../../shared/visual-kinds'
import type { VbIconName } from './vb-icons'

// What a block's drawing knows about the card it sits in (VisualCard in BlockBody.tsx): which part is selected, what
// is filtered, where comments are pinned. All of it is the window's own state: selecting, filtering and stepping
// cost no model call.
export type CardState = {
  kind: VisualKind; title: string; session: string | null
  parts: Map<string, Part>
  selected: string | null // a part's id; WHOLE: the visual itself (a comment on all of it)
  select: (id: string | null) => void
  move: (by: 1 | -1) => void // to the next or previous part, in the order the block lists them
  commenting: boolean // Comment mode: a click on a part opens its comment box
  filter: Status | null // a legend chip is on: other parts are dimmed
  view: 'before' | 'after' | 'both' // a flow with two states: which one is shown
  expanded: boolean
  checks: Map<string, RefCheck> // by checkKey
  pins: Map<string, number> // part id → the number of its first comment
  addPart: (p: Part) => void // a live visual names its parts as they are clicked
}
export const WHOLE = ''
export const checkKey = (part: string, ref: string): string => `${part}\n${ref}`
export const CardContext = createContext<CardState | null>(null)
export const useCard = (): CardState => {
  const card = useContext(CardContext)
  if (!card) throw new Error('a visual block part outside its card')
  return card
}

// One clickable part of a drawing: what to spread on its element, and what to show on it.
// - Click, Enter or Space selects it (the details drawer opens). Arrow keys move to the next part while one is selected.
// - has: it carries more than its name, so it shows the small "more" corner.
export function usePart(id: string): { props: React.HTMLAttributes<HTMLElement> & { 'data-part': string }; part: Part | undefined; selected: boolean; dim: boolean; pin: number | undefined; status: Status | undefined } {
  const card = useCard()
  const part = card.parts.get(id)
  const selected = card.selected === id
  const dim = card.filter !== null && part?.info.status !== card.filter
  const cls = `vb-part${part && hasDetails(part) ? ' has' : ''}${selected ? ' sel' : ''}${dim ? ' dim' : ''}${card.commenting ? ' pinning' : ''}`
  return {
    part, selected, dim, pin: card.pins.get(id), status: part?.info.status,
    props: {
      'data-part': id, role: 'button', tabIndex: 0, 'aria-pressed': selected, className: cls,
      onClick: (e) => { e.stopPropagation(); card.select(selected && !card.commenting ? null : id) },
      onKeyDown: (e) => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); card.select(id) }
        else if (card.selected !== null && (e.key === 'ArrowRight' || e.key === 'ArrowDown')) { e.preventDefault(); e.stopPropagation(); card.move(1) }
        else if (card.selected !== null && (e.key === 'ArrowLeft' || e.key === 'ArrowUp')) { e.preventDefault(); e.stopPropagation(); card.move(-1) }
      }
    }
  }
}

// ---- status: a colour, an icon and a word, always together -------------------------------------------------------------
export const STATUS: Record<Status, { word: string; icon: VbIconName; says: string }> = {
  live: { word: 'Live', icon: 'yes', says: 'On the main branch today' },
  branch: { word: 'Branch', icon: 'branch', says: 'Coded on a branch, not merged yet' },
  new: { word: 'New', icon: 'plus', says: 'Added by this work' },
  changed: { word: 'Changed', icon: 'pen', says: 'Exists today and changes with this work' },
  removed: { word: 'Removed', icon: 'minus', says: 'Goes away with this work' },
  missing: { word: 'Missing', icon: 'gap', says: 'Needed, and owed by other work' },
  planned: { word: 'Planned', icon: 'ring', says: 'Agreed, not started' },
  problem: { word: 'Problem', icon: 'alert', says: 'Broken or at risk' }
}
// In a flow that shows two states: whether a part belongs to the state on screen.
export const inView = (status: Status | undefined, view: CardState['view']): boolean =>
  view === 'both' || (view === 'before' ? !['new', 'missing', 'planned'].includes(status ?? '') : status !== 'removed')
