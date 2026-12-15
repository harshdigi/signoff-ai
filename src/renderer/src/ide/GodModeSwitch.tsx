// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import type { GodMode } from './use-god-mode'

// The switch on the session tab bar, next to Discuss | Decide. Shown only while the beta is on.
export default function GodModeSwitch({ mode, set, err }: { mode: GodMode | null; set: (on: boolean) => void; err: string | null }): React.JSX.Element | null {
  if (!mode?.beta) return err ? <span className="err" title={err}>God mode: {err}</span> : null
  return (
    <span className="discuss-switch" role="switch" aria-checked={mode.on} aria-label="God mode beta" title={err ?? 'God mode (beta): a project map of the code this session reads and changes, in the Map β tab.'}>
      <button className={mode.on ? 'lit' : ''} onClick={() => set(!mode.on)}>God mode {mode.on ? 'on' : 'off'}</button>
    </span>
  )
}
