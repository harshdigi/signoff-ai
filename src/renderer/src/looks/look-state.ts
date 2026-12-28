// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { DEFAULT_LOOK_ID, PLAIN_APPLIED, type AppliedLook } from '../../../shared/look'
import { applyLook, type LookTargets } from './look-apply'

// The look this window shows (SIGNOFF-61): read from the main process at start, changed from Settings → Look.
// - The variables live in one stylesheet made here, with a :root rule for each colour scheme, so dark and light
//   both follow the look at once and the page's own stylesheets are never edited.
// - The editor asks here which VS Code theme the look picked (editor-services.ts).
type Shown = { id: string; applied: AppliedLook }
let shown: Shown = { id: DEFAULT_LOOK_ID, applied: PLAIN_APPLIED }
let targets: LookTargets | null = null
const listeners = new Set<() => void>()

// Two empty :root rules, one per scheme, in a stylesheet after the page's own (so they win over main.css).
function documentTargets(doc: Document): LookTargets {
  const sheet = new CSSStyleSheet()
  const rootRule = (scheme: 'light' | 'dark'): CSSStyleDeclaration => {
    const media = sheet.cssRules[sheet.insertRule(`@media (prefers-color-scheme: ${scheme}) { :root {} }`, sheet.cssRules.length)] as CSSMediaRule
    return (media.cssRules[0] as CSSStyleRule).style
  }
  const t = { light: rootRule('light'), dark: rootRule('dark'), root: doc.documentElement }
  doc.adoptedStyleSheets = [...doc.adoptedStyleSheets, sheet]
  return t
}

// Shows a look the main process checked. Throws (and changes nothing) for one that sets what a look may not.
export function showLook(id: string, applied: AppliedLook): void {
  applyLook((targets ??= documentTargets(document)), applied)
  shown = { id, applied }
  for (const l of listeners) l()
}

export const shownLook = (): Shown => shown
export const onLookChange = (fn: () => void): (() => void) => {
  listeners.add(fn)
  return () => void listeners.delete(fn)
}

// The VS Code theme the look picked for this mode; null: the look leaves it to the app.
export const lookEditorTheme = (dark: boolean): string | null => shown.applied.editorTheme[dark ? 'dark' : 'light']

// At start, before the first paint. A look that cannot be read or shown is logged and the house look stays:
// the app must open either way.
export async function startLook(): Promise<void> {
  try {
    const c = await window.api.looks.current()
    showLook(c.id, c.applied)
    if (c.problem) console.warn(`looks: ${c.problem}`)
  } catch (e) {
    console.error('looks: the look could not be shown; the house look stays', e)
  }
}
