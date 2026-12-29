// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import type { DeveloperState } from '../../../shared/developer-state'

// Developer tools (SIGNOFF-60), as the window reads them. The main process owns the switch and enforces it; the
// window only decides what to show. Plain functions here, so tests need no window; the hook is use-developer-mode.ts.
export const DEVELOPER_UNREAD: DeveloperState = { on: false, migrated: false }

// What developer:state answered, as a state. Anything but the one shape (shared/developer-state.ts) is off.
export function readDeveloperState(answer: unknown): DeveloperState {
  if (typeof answer !== 'object' || answer === null) return DEVELOPER_UNREAD
  const a = answer as Partial<DeveloperState>
  return { on: a.on === true, migrated: a.migrated === true }
}
