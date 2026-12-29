// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { useEffect } from 'react'
import { createPortal } from 'react-dom'
import { Icon } from '../ide/icons'
import { alwaysAsks, askLabel } from './claude-asks'
import type { Autonomy, Catalog, Choice } from './autonomy-choice'

// Customize (SIGNOFF-24, SIGNOFF-60): the plan switch and a "Claude | Ask me" switch per item (D8), in two columns.
// The three presets are picked on the Claude asks chip; the items that always ask are one sentence.
export function AutonomyEditor({ catalog, value, change }: { catalog: Catalog; value: Autonomy; change: (c: Choice) => void }): React.JSX.Element {
  const flip = (id: string, on: boolean): void => {
    if (on === value.items.includes(id)) return
    change({ items: on ? [...value.items, id] : value.items.filter((x) => x !== id), plan: value.plan })
  }
  return (
    <div className="autonomy-editor">
      <Row label="Approve a plan before Claude runs on its own" left="Yes" right="No" on={value.plan} pick={(v) => change({ items: value.items, plan: v })} />
      <div className="auto-grid">
        {catalog.phases.map((p) => (
          <div key={p.id} className="auto-phase">
            <div className="side-group">{p.label}</div>
            {p.items.map((i) => <Row key={i.id} label={i.label} left="Claude" right="Ask me" on={value.items.includes(i.id)} pick={(v) => flip(i.id, v)} />)}
          </div>
        ))}
      </div>
      <p className="meta auto-always"><Icon name="lock" />{alwaysAsks(catalog.locked)}. These can never be handed to Claude.</p>
      <p className="meta">Everything Claude decides on its own is still recorded, marked as decided by Claude.</p>
    </div>
  )
}

// One row: what it is, and a two-way switch saying who decides (SIGNOFF-24/D8). The lit side is the current choice.
function Row({ label, left, right, on, pick }: { label: string; left: string; right: string; on: boolean; pick: (v: boolean) => void }): React.JSX.Element {
  return (
    <div className="auto-row">
      <span>{label}</span>
      <span className="auto-switch" role="radiogroup" aria-label={label}>
        <button role="radio" aria-checked={on} className={on ? 'lit claude' : ''} onClick={() => pick(true)}>{left}</button>
        <button role="radio" aria-checked={!on} className={!on ? 'lit ask' : ''} onClick={() => pick(false)}>{right}</button>
      </span>
    </div>
  )
}

// The editor as a dialog over the window. scope: what the choice is for ("this session", "new sessions").
export function CustomizeAsks({ catalog, value, change, scope, close, err }: { catalog: Catalog; value: Autonomy; change: (c: Choice) => void; scope: string; close: () => void; err?: string | null }): React.JSX.Element {
  useEffect(() => {
    const esc = (e: KeyboardEvent): void => { if (e.key === 'Escape') close() }
    document.addEventListener('keydown', esc)
    return () => document.removeEventListener('keydown', esc)
  }, [close])
  return createPortal(
    <div className="overlay asks-overlay" onMouseDown={close}>
      <div className="dialog asks-customize" role="dialog" aria-label="Customize what Claude asks" onMouseDown={(e) => e.stopPropagation()}>
        <h3>Customize what Claude asks <span className="meta">{scope} · now: {askLabel(value.mode)}</span></h3>
        <p className="meta">Pick who decides each thing. Each change is saved at once.</p>
        <AutonomyEditor catalog={catalog} value={value} change={change} />
        {err && <div className="err">{err}</div>}
        <div className="bar"><span className="grow" /><button className="primary" onClick={close}>Done</button></div>
      </div>
    </div>,
    document.body
  )
}
