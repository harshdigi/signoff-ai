// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import type { GodMode } from './use-god-mode'

// The project map switch on the session tab bar (the God mode beta, SIGNOFF-51). Shown only while the beta is on.
export default function GodModeSwitch({ mode, set, err }: { mode: GodMode | null; set: (on: boolean) => void; err: string | null }): React.JSX.Element | null {
  if (!mode?.beta) return err ? <span className="err" title={err}>Project map: {err}</span> : null
  return (
    <span className="discuss-switch" role="switch" aria-checked={mode.on} aria-label="Project map beta" title={err ?? 'Project map (beta): a map of the code this session reads and changes, in the Map β tab.'}>
      <button className={mode.on ? 'lit' : ''} onClick={() => set(!mode.on)}>Project map {mode.on ? 'on' : 'off'}</button>
    </span>
  )
}
