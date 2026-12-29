// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import type { Status } from '../../../shared/visual-blocks'
import { STATUS, usePart } from './card'
import { VbIcon } from './vb-icons'

// What a part shows of itself: its box, where it stands, and the marker of its comments (the state is in card.ts).
// A part drawn as one element: selectable, with its comment marker and (chip) its status.
export function PartBox({ id, as: Tag = 'div', className = '', chip = false, children, title }: { id: string; as?: 'div' | 'li' | 'td' | 'th' | 'span'; className?: string; chip?: boolean; children: React.ReactNode; title?: string }): React.JSX.Element {
  const p = usePart(id)
  return <Tag {...p.props} title={title} className={`${className} ${p.props.className}`}>{children}{chip && p.status && <StatusChip status={p.status} />}<Pin n={p.pin} /></Tag>
}

export function StatusChip({ status }: { status: Status }): React.JSX.Element {
  return <span className={`vb-st st-${status}`} title={STATUS[status].says}><VbIcon name={STATUS[status].icon} />{STATUS[status].word}</span>
}
// The numbered marker of a part's comments.
export function Pin({ n }: { n: number | undefined }): React.JSX.Element | null {
  return n === undefined ? null : <span className="vb-pin" role="img" aria-label={`Comment ${n}`}>{n}</span>
}
