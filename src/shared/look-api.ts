// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import type { AppliedLook } from './look'
import type { LookCheck } from './look-gate'

// What the main process answers the window about looks (main/ipc-looks.ts, preload `looks`).
// id: builtin:<name> for a look the app ships, user:<name> for a file in the data folder's looks/.
export type LookEntry = LookCheck & { id: string; builtin: boolean; name: string }
// ignored: files in the looks folder that were not read, each with the reason.
export type LookList = { looks: LookEntry[]; ignored: string[] }
// The look shown now. problem: why the chosen look is not the one shown (then the house look is), else null.
export type CurrentLook = { id: string; applied: AppliedLook; problem: string | null }
export type UsedLook = { ok: true; id: string; applied: AppliedLook } | { ok: false; problems: string[] }
export type AddedLook = { ok: true; entry: LookEntry } | { ok: false; check: LookCheck }
export type ImportedLook = { file: string; text: string; check: LookCheck }
