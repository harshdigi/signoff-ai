// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { useState } from 'react'
import { errText } from '../ide/types'

// A button for something that deletes, stops or restarts: it asks once, inline. The one confirm of this kind.
// - First click: the question, the action (yes) and a way back (no). Nothing runs before the second click.
// - className: the button style of the row it sits in (row-act, sm, …); the action also gets `danger`.
// - labelClass: an extra style for the first button only (danger-text: quiet until hovered).
// - run may return a promise; if it fails, the reason shows next to the button.
export function ConfirmAct({ label, ask, yes, no, className, labelClass, title, disabled, run }: {
  label: string; ask: string; yes: string; no: string; className: string; labelClass?: string; title?: string; disabled?: boolean
  run: () => void | Promise<unknown>
}): React.JSX.Element {
  const [sure, setSure] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const go = (): void => {
    setSure(false)
    setErr(null)
    void Promise.resolve(run()).catch((e: unknown) => setErr(errText(e)))
  }
  if (!sure) return (
    <>
      <button className={labelClass ? `${className} ${labelClass}` : className} title={title} disabled={disabled} onClick={(e) => { e.stopPropagation(); setSure(true) }}>{label}</button>
      {err && <span className="err">{err}</span>}
    </>
  )
  return (
    <span className="row-confirm-inline" onClick={(e) => e.stopPropagation()}>
      {ask}
      <button className={`danger ${className}`} disabled={disabled} onClick={go}>{yes}</button>
      <button className={className} onClick={() => setSure(false)}>{no}</button>
    </span>
  )
}
