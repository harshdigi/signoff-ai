// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { useEffect, useState } from 'react'
import type { NoticeTarget } from '../../../shared/need-notice'
import { dropExpired, dropNotice, EMPTY_STACK, nextHideIn, NOTICE_SHOW_MS, noticeKind, pauseNotices, pushNotice, resumeNotices, type NoticeKind } from './notice-stack'
import { Icon } from './icons'

// Notices when something needs you (the main process sends them while the window is focused).
// Each: an icon for its kind, the words, one action (Open) and a way to close it. The thin bar is its clock; hovering
// the stack stops every clock (notice-stack.ts), and the bars with them.
const KIND_ICON: Record<NoticeKind, 'pen' | 'alert' | 'check'> = { 'needs-you': 'pen', stuck: 'alert', done: 'check' }
const KIND_WORD: Record<NoticeKind, string> = { 'needs-you': 'Needs you', stuck: 'Stuck', done: 'Done' }
export default function NoticeStack({ open }: { open: (t: NoticeTarget) => void }): React.JSX.Element | null {
  const [stack, setStack] = useState(EMPTY_STACK)
  useEffect(() => window.api.notices.onShow((n) => setStack((s) => pushNotice(s, n, Date.now()))), [])
  // One timer for the next notice to hide.
  useEffect(() => {
    const wait = nextHideIn(stack, Date.now())
    if (wait === null) return
    const t = setTimeout(() => setStack((s) => dropExpired(s, Date.now())), wait)
    return () => clearTimeout(t)
  }, [stack])
  if (!stack.shown.length) return null
  return (
    <div className="need-notices" role="status" onMouseEnter={() => setStack((s) => pauseNotices(s, Date.now()))} onMouseLeave={() => setStack((s) => resumeNotices(s, Date.now()))}>
      {stack.shown.map(({ notice: n }) => {
        const kind = noticeKind(n.key)
        return (
          <div key={n.key} className={'need-notice ' + kind}>
            <span className="need-notice-icon" role="img" aria-label={KIND_WORD[kind]} title={KIND_WORD[kind]}><Icon name={KIND_ICON[kind]} /></span>
            <div className="need-notice-text">
              <div className="need-notice-line" title={n.line}>{n.line}</div>
              <div className="need-notice-session">{KIND_WORD[kind]} · {n.session}</div>
            </div>
            <button className={kind === 'needs-you' ? 'sm primary' : 'sm'} onClick={() => { open(n.target); setStack((s) => dropNotice(s, n.key)) }}>{n.button ?? 'Open'}</button>
            <button className="need-notice-close" title="Close" aria-label="Close this notice" onClick={() => setStack((s) => dropNotice(s, n.key))}><Icon name="close" /></button>
            {/* A notice that stays has no clock (notice-stack.ts), so no bar. */}
            {!n.stays && <span className="need-notice-clock" style={{ animationDuration: `${NOTICE_SHOW_MS}ms` }} aria-hidden="true" />}
          </div>
        )
      })}
    </div>
  )
}
