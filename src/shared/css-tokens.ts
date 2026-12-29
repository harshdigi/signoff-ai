// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { contrast, hex6, over, parseColour, toHex } from './colour'

// The app's stylesheets read as data: the colour tokens on :root, and every rule that sets text on a fill.
// - Used by the CSS test (css-tokens.test.ts) and by the look gate (look-gate.ts): both run the same contrast check.
// - :root outside any @media is light; :root under prefers-color-scheme: dark holds the dark values.
// - Pure: the caller passes the CSS text.
export type CssRule = { file: string; selector: string; media: string[]; decls: [string, string][] }
export type Tokens = Record<string, string> // --name → value, for one theme
export type Theme = 'light' | 'dark'
export const THEMES: readonly Theme[] = ['light', 'dark']

// Rules with the @media / @keyframes blocks they sit in. Enough CSS for the app's own files: no strings holding braces.
export function parseCss(file: string, css: string): CssRule[] {
  const rules: CssRule[] = []
  const walk = (text: string, media: string[]): void => {
    let at = 0
    for (;;) {
      const open = text.indexOf('{', at)
      if (open < 0) return
      let depth = 1
      let end = open + 1
      while (end < text.length && depth > 0) {
        if (text[end] === '{') depth++
        else if (text[end] === '}') depth--
        end++
      }
      const head = text.slice(at, open).trim()
      const body = text.slice(open + 1, end - 1)
      if (head.startsWith('@')) walk(body, [...media, head])
      else {
        const decls = body.split(';').map((d) => d.trim()).filter(Boolean).map((d): [string, string] => [d.slice(0, d.indexOf(':')).trim(), d.slice(d.indexOf(':') + 1).trim()])
        rules.push({ file, selector: head, media, decls })
      }
      at = end
    }
  }
  walk(css.replace(/\/\*[\s\S]*?\*\//g, ''), [])
  return rules
}

export const isDarkRule = (r: CssRule): boolean => r.media.some((m) => m.includes('prefers-color-scheme: dark'))

// The custom properties :root sets, for the rules `pick` keeps.
export const rootTokens = (rules: CssRule[], pick: (r: CssRule) => boolean): Tokens =>
  Object.fromEntries(rules.filter((r) => r.selector === ':root' && pick(r)).flatMap((r) => r.decls.filter(([k]) => k.startsWith('--'))))

// Each theme's tokens as the page sees them: dark is the light values with the dark block's on top.
export function themeTokens(rules: CssRule[]): Record<Theme, Tokens> {
  const light = rootTokens(rules, (r) => r.media.length === 0)
  return { light, dark: { ...light, ...rootTokens(rules, isDarkRule) } }
}

// A value with every var(--x) replaced from `tokens` (null: a name that is not set, or a loop).
export function resolveValue(tokens: Tokens, value: string): string | null {
  let out = value
  for (let i = 0; i < 20 && out.includes('var('); i++) {
    let missing = false
    out = out.replace(/var\(\s*(--[\w-]+)\s*\)/g, (_, name: string) => {
      const v = Object.hasOwn(tokens, name) ? tokens[name] : undefined
      if (v === undefined) missing = true
      return v ?? ''
    })
    if (missing) return null
  }
  return out.includes('var(') ? null : out
}

// The token a value ends at, following aliases (var(--warn) → --brand-ink); the value itself when it names none.
export function tokenOf(tokens: Tokens, value: string): string {
  let name = value
  let v = value
  for (let i = 0; i < 20; i++) {
    const m = /^var\(\s*(--[\w-]+)\s*\)$/.exec(v.trim())
    if (!m) break
    name = m[1]
    v = Object.hasOwn(tokens, name) ? tokens[name] : ''
  }
  return name
}

// A rule that sets both a fill and a text colour: the text must read on that fill.
export type FillPair = { file: string; selector: string; fill: string; text: string }
export function fillPairs(rules: CssRule[]): FillPair[] {
  return rules.flatMap((r) => {
    const d = new Map(r.decls)
    const fill = d.get('background') ?? d.get('background-color')
    const text = d.get('color')
    return fill && text ? [{ file: r.file, selector: r.selector, fill, text }] : []
  })
}

// The contrast of one pair with these tokens; null when either side is not a plain colour (none, inherit, color-mix,
// a colour with alpha).
export function pairContrast(tokens: Tokens, fill: string, text: string): number | null {
  const [bg, fg] = [hex6(resolveValue(tokens, fill)), hex6(resolveValue(tokens, text))]
  return bg && fg ? contrast(bg, fg) : null
}

// ---- text that takes its fill from what it sits on (SIGNOFF-61, look part two) ---------------------------------
// fillPairs only sees a rule that sets its own fill. Most parts of the "Sign Here" look set a text colour and are
// drawn on a card, the desk or a tinted row. SURFACE_TEXT lists those rules with the surfaces under them, so the
// CSS test and the look gate measure them like any other pair. A rule listed here that the stylesheet no longer
// has is reported (surfacePairs().missing), so the list cannot go stale quietly.
const CARD = ['--sheet'] // cards, dialogs, notices, the walkthrough card
const OPTION = ['--sheet', '--brand-tint', '--ok-tint'] // an option: plain, hovered or selected, chosen
const BAR = ['--desk', '--raise'] // the status bar, and an item of it when hovered
const CHAT = ['--page', '--raise'] // the chat, and a pill of it when hovered
const ANYWHERE = ['--sheet', '--page', '--desk']
export const SURFACE_TEXT: readonly (readonly [selector: string, surfaces: readonly string[]])[] = [
  // The sign line, the stamp and the seal.
  ['.sign-x', CARD], ['.sign-hint', CARD], ['.sign-line.signed .sign-x', CARD], ['.sign-by', CARD],
  ['.stamp', ANYWHERE], ['.stamp.declined', ANYWHERE], ['.stamp.claude', ANYWHERE],
  ['.seal', CARD], ['.seal.declined', CARD], ['.seal.claude', CARD], ['.seal.none', CARD],
  // A card's context lines, its options and its folded code row.
  ['.point-tag.verified', CARD], ['.point-tag.inferred', CARD], ['.card-ctx', CARD], ['.card > .answer', CARD],
  ['.card .opt .opt-what', OPTION], ['.opt-why', OPTION], ['.opt-why b', OPTION], ['.card .opt .opt-key', OPTION],
  ['.card.settled .opt:not(.chosen) .opt-head, .card.settled .opt:not(.chosen) .opt-what', CARD], ['.opt.chosen .pill.answered', ['--ok-tint']],
  ['.code-sum', ['--well', '--raise']],
  // A criterion's status word and a report's section titles: on a card's signed text, the Result page, the test plan.
  ['.criterion-state.met', ['--sheet', '--page']], ['.criterion-state.not-met', ['--sheet', '--page']], ['.criterion-state.not-verified', ['--sheet', '--page']],
  ['.md.report h2', ['--sheet', '--page']],
  // Lines an add-on adds to a card: the box sets its own fill and text (measured as a pair); this is its name line.
  ['.addon-card-from', ['--well']],
  // The status bar's tally.
  ['.tally-item.working', BAR], ['.tally-item.done', BAR], ['.tally-item.stuck', BAR], ['.status-link', BAR],
  // The chat: the working strip, the steps pill.
  ['.working-now', ['--accent-tint']], ['.working-time', ['--accent-tint']],
  ['.steps-head', CHAT], ['.steps-mark', CHAT], ['.steps-mark.live', CHAT], ['.steps-mark.failed', CHAT], ['.steps-now', CHAT],
  // Notices, the walkthrough, empty states and display titles.
  ['.need-notice-session', CARD], ['.need-notice-close', CARD], ['.tour-card p', CARD],
  ['.empty-state', ['--desk', '--page']], ['.display', ANYWHERE],
  // The sidebar: a header action (History), the dock's title, the grey line under a session's name.
  ['.side-head .head-act', ['--desk']], ['.waiting-title', ['--desk']], ['.sess-meta', ['--desk', '--raise']], ['.side-item.on .sess-meta', ['--sel']],
  // The chat box, and buttons that are only words or an outline.
  ['.composer textarea::placeholder', CARD], ['.composer-bar select', CARD], ['.composer-bar button:not(.primary)', CARD],
  // Just talk for now: a chip in the chat box's controls; off it reads as the other controls, on it is blue.
  ['.composer-bar button.just-talk.on, .composer-bar button.just-talk.on:hover:not(:disabled)', ['--accent-tint']],
  ['button.ghost', ANYWHERE], ['button.danger', ANYWHERE],
  // Visual blocks: the placeholder while a block arrives, and the line that stands in for a picture not shown.
  ['.vb-skel-name', ANYWHERE], ['.md-img-note', ANYWHERE]
]

// ---- visual blocks (SIGNOFF-61) --------------------------------------------------------------------------------------
// Every rule of the blocks' own stylesheet that sets a text colour and no fill is measured, with no list to keep:
// a block sits on a card-coloured sheet, so its text is measured there. The few parts on another surface are named.
export const BLOCK_CSS = 'visuals.css'
const BLOCK_SURFACES: Record<string, readonly string[]> = {
  '.vb-ln i': ['--code-bg'] // line numbers beside the code
}
export function blockPairs(rules: CssRule[]): FillPair[] {
  return rules.filter((r) => r.file === BLOCK_CSS && !r.media.some((m) => m.startsWith('@keyframes'))).flatMap((r) => {
    const d = new Map(r.decls)
    const text = d.get('color')
    if (!text || d.has('background') || d.has('background-color')) return [] // with its own fill: fillPairs has it
    return (BLOCK_SURFACES[r.selector] ?? ['--sheet']).map((surface) => ({ file: r.file, selector: r.selector, fill: `var(${surface})`, text }))
  })
}

// The last value a rule with exactly this selector gives a property; undefined: no such rule sets it.
// Rules inside a reduced-motion block are left out: they switch things off, they are not the rule's own look.
export const declared = (rules: CssRule[], selector: string, prop: string): string | undefined =>
  rules.filter((r) => r.selector === selector && !r.media.some((m) => m.includes('reduced-motion'))).map((r) => new Map(r.decls).get(prop)).filter((v): v is string => !!v).pop()

// SURFACE_TEXT as pairs: each listed rule's text colour on each surface under it (the pair's fill names the surface).
export function surfacePairs(rules: CssRule[]): { pairs: FillPair[]; missing: string[] } {
  const pairs: FillPair[] = []
  const missing: string[] = []
  for (const [selector, surfaces] of SURFACE_TEXT) {
    const text = declared(rules, selector, 'color')
    if (!text) { missing.push(selector); continue }
    const file = rules.find((r) => r.selector === selector)!.file
    for (const surface of surfaces) pairs.push({ file, selector, fill: `var(${surface})`, text })
  }
  return { pairs, missing }
}

// A colour as it ends up on a backdrop (#rrggbb): a plain colour, one with alpha (#rrggbbaa, rgb(… / a)), or
// color-mix(in srgb, X p%, transparent | Y). null: another form, or a name that is not set.
export function drawnOn(tokens: Tokens, value: string, backdrop: string): string | null {
  const v = resolveValue(tokens, value)
  if (!v) return null
  const mix = /^color-mix\(in srgb,\s*(\S+)\s+([\d.]+)%,\s*(\S+)\)$/i.exec(v.trim())
  if (mix) {
    const [top, under] = [parseColour(mix[1]), mix[3] === 'transparent' ? null : parseColour(mix[3])]
    if (!top || top.a < 1 || (mix[3] !== 'transparent' && (!under || under.a < 1))) return null
    return over(toHex(top), Number(mix[2]) / 100, under ? toHex(under) : backdrop)
  }
  const c = parseColour(v)
  return c ? over(toHex({ ...c, a: 1 }), c.a, backdrop) : null
}

