// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { THEMES } from '../../../shared/css-tokens'
import { LOOK_ATTRS, LOOK_VARS, writableAttr, writableVar, type AppliedLook } from '../../../shared/look'

// Puts a look on the page, and takes it off (SIGNOFF-61). The only place a look's values are written.
// - A look is CSS variables for each theme, and a few attributes on the root element. Nothing else.
// - Values are set one property at a time (setProperty), never as CSS text, so a value cannot add a rule.
// - Only names from the whitelist (shared/look.ts) are written, with values in the shape the app writes them.
//   The main process already checked the look; a stray name or value here is a fault and nothing is applied.
// - Taking a look off clears every name a look can set, so no part of the last look stays.
export type VarTarget = { setProperty: (name: string, value: string) => void; removeProperty: (name: string) => unknown }
export type AttrTarget = { setAttribute: (name: string, value: string) => void; removeAttribute: (name: string) => void }
// light and dark: the style of a :root rule under each colour scheme. root: the page's root element.
export type LookTargets = { light: VarTarget; dark: VarTarget; root: AttrTarget }

export function clearLook(t: LookTargets): void {
  for (const theme of THEMES) for (const name of LOOK_VARS) t[theme].removeProperty(name)
  for (const a of LOOK_ATTRS) t.root.removeAttribute(a)
}

export function applyLook(t: LookTargets, look: AppliedLook): void {
  const stray = [
    ...THEMES.flatMap((theme) => Object.entries(look.vars[theme]).filter(([name, value]) => !writableVar(name, value)).map(([name]) => name)),
    ...LOOK_ATTRS.filter((a) => look.attrs[a] !== null && !writableAttr(a, look.attrs[a]!))
  ]
  if (stray.length) throw new Error(`this look sets what a look may not set: ${stray.join(', ')}`)
  clearLook(t)
  for (const theme of THEMES) for (const [name, value] of Object.entries(look.vars[theme])) t[theme].setProperty(name, value)
  for (const a of LOOK_ATTRS) if (look.attrs[a] !== null) t.root.setAttribute(a, look.attrs[a]!)
}
