// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import type { AddonInfo, AddonsState } from '../../../shared/addon-api'

// Add-ons that wait for your OK (SIGNOFF-63). The app never opens their approval dialog by itself: they stay
// unloaded, one quiet notice says how many wait, and Extensions & health shows the count. The dialog opens only
// from the Review button there.
// - Not counted: an add-on that is now built into the app, and anything in safe mode (nothing loads then anyway).
export const waitingAddons = (state: AddonsState | null): AddonInfo[] =>
  !state || state.safeMode ? [] : state.addons.filter((a) => a.status === 'needs-approval')

// "3 add-ons are waiting for your OK", or null when none waits.
export function waitingLine(state: AddonsState | null): string | null {
  const n = waitingAddons(state).length
  return n === 0 ? null : n === 1 ? '1 add-on is waiting for your OK' : `${n} add-ons are waiting for your OK`
}
