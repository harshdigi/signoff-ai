// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import type { LookCheck } from '../../../shared/look-gate'

// What the check said about a look: that it passes (and its pair closest to a limit), or every reason it is refused.
// The first reasons show; a long list keeps the rest one click away, so nothing is hidden.
const SHOWN = 6

export function LookVerdict({ check, refused }: { check: LookCheck; refused: string }): React.JSX.Element {
  if (check.ok) return <div className="look-verdict ok" role="status"><b>✓ Passes the house rules.</b> Closest to a limit: {check.tightest}.</div>
  const [first, rest] = [check.problems.slice(0, SHOWN), check.problems.slice(SHOWN)]
  return (
    <div className="look-verdict no" role="alert">
      <b>⚠ {refused}</b>
      <ul>{first.map((p) => <li key={p}>{p}</li>)}</ul>
      {rest.length > 0 && <details><summary>and {rest.length} more</summary><ul>{rest.map((p) => <li key={p}>{p}</li>)}</ul></details>}
    </div>
  )
}
