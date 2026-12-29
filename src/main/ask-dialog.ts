// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import type { ApprovalQuestion } from './addon-approvals'

// One macOS question whose technical part stays behind a "Details…" button (SIGNOFF-63).
// - First: the short text, with Allow / Not now / Details…
// - Details…: the same question again with the technical part under it, and only Allow / Not now.
// - "Not now" is the default button and what Escape gives. A tick in the checkbox is kept across the two.
// show: Electron's dialog.showMessageBox (ipc-addons.ts); tests pass their own.
export const DETAILS_BUTTON = 'Details…'
export type BoxOptions = { type: 'question'; message: string; detail: string; buttons: string[]; defaultId: number; cancelId: number; checkboxLabel?: string; checkboxChecked?: boolean }
export type ShowBox = (options: BoxOptions) => Promise<{ response: number; checkboxChecked: boolean }>

export async function askWithDetails(show: ShowBox, q: ApprovalQuestion): Promise<{ ok: boolean; trust: boolean }> {
  let ticked = false
  for (const open of [false, true]) {
    const r = await show({
      type: 'question', message: q.message, detail: open ? `${q.detail}\n\n${q.details}` : q.detail,
      buttons: open ? [q.yes, q.no] : [q.yes, q.no, DETAILS_BUTTON], defaultId: 1, cancelId: 1,
      ...(q.checkbox ? { checkboxLabel: q.checkbox, checkboxChecked: ticked } : {})
    })
    ticked = !!q.checkbox && r.checkboxChecked === true
    if (open || r.response !== 2) return { ok: r.response === 0, trust: r.response === 0 && ticked }
  }
  return { ok: false, trust: false }
}
