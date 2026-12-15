// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { useEffect, useState } from 'react'
import type { NoticeTarget } from '../../../shared/need-notice'
import { dropExpired, dropNotice, EMPTY_STACK, nextHideIn, pauseNotices, pushNotice, resumeNotices } from './notice-stack'

// Notices bottom-right when something needs you (the main process sends them while the window is focused).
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
      {stack.shown.map(({ notice: n }) => (
        <div key={n.key} className="need-notice">
          <div className="need-notice-text">
            <div className="need-notice-line" title={n.line}>{n.line}</div>
            <div className="need-notice-session">{n.session}</div>
          </div>
          <button onClick={() => { open(n.target); setStack((s) => dropNotice(s, n.key)) }}>Open</button>
          <button className="need-notice-close" title="Close" onClick={() => setStack((s) => dropNotice(s, n.key))}>×</button>
        </div>
      ))}
    </div>
  )
}
