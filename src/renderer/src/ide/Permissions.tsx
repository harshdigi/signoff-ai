// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { useEffect, useState } from 'react'
import { ALLOW_FIRST, PERMISSIONS, type AskedFirst } from '../../../shared/system-permissions'
import { errText } from './types'

// What macOS can ask, and why: in Setup and in Settings → Permissions.
export function PermissionList(): React.JSX.Element {
  if (window.api.platform !== 'darwin') return <div className="meta">Your system asks nothing extra for Signoff AI.</div>
  return (
    <div className="permission-list">
      <div className="meta">Nothing is asked before it is needed. You can change any answer in System Settings → Privacy &amp; Security.</div>
      {PERMISSIONS.map((p) => (
        <div key={p.id} className="permission">
          <b>{p.title}</b>
          <div>{p.reason}</div>
          <div className="meta"><b>When:</b> {p.when}</div>
          <div className="meta"><b>If you say no:</b> {p.without}</div>
        </div>
      ))}
    </div>
  )
}

// The app's own question before macOS asks (main/system-permissions.ts).
export function AllowFirst(): React.JSX.Element | null {
  const [asked, setAsked] = useState<AskedFirst | null>(null)
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => window.api.permissions.onAsk((what) => { setErr(null); setAsked(what) }), [])
  if (!asked) return null
  const answer = (allow: boolean): void => void window.api.permissions.answer(asked, allow).then(() => setAsked(null), (e: unknown) => setErr(errText(e)))
  return (
    <div className="notice access-line" role="status">
      <span><b>{ALLOW_FIRST[asked].title}</b> {ALLOW_FIRST[asked].text}</span>
      {err && <span className="err">{err}</span>}
      <span className="grow" />
      <button className="primary" onClick={() => answer(true)}>Allow</button>
      <button onClick={() => answer(false)}>Not now</button>
    </div>
  )
}
