// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { parseColour, toHex } from './colour'
import type { Theme, Tokens } from './css-tokens'

// A look (SIGNOFF-61): how the app is decorated, as data. One JSON file, no code, so it is safe to share.
// - It can only set values from the lists in this file: a whitelist of tokens, and a few named choices.
// - Every value is read and written back by the app (a colour becomes hex, a size becomes px). The look's own text
//   never reaches the page's CSS.
// - Checked here (parseLook), then against the house rules (look-gate.ts). The main process does both (main/looks.ts).
// - Pure: also used by the window for the editor's live check.
export const LOOK_VERSION = 1
export const LOOK_FILE_END = '.signoff-look.json'
export const LOOK_MAX_BYTES = 64 * 1024
export const DEFAULT_LOOK_ID = 'builtin:sign-here'
// builtin:<name> ships with the app; user:<name> is a file in the data folder's looks/.
export const LOOK_ID = /^(builtin|user):[a-z0-9][a-z0-9-]{0,63}$/

// ---- the whitelist ----------------------------------------------------------------------------------------------
// Colour tokens a look may set, in the groups the editor shows. Names as in assets/main.css, without the "--".
// Any token of main.css not listed here (or in SIZE_TOKENS) belongs to the house: a look cannot set it.
export const COLOUR_GROUPS = [
  { title: 'Surfaces', tokens: ['desk', 'page', 'sheet', 'raise', 'well'] },
  { title: 'Text', tokens: ['ink', 'ink-2', 'quiet'] },
  { title: 'Lines', tokens: ['edge', 'line', 'line-strong'] },
  { title: 'Your move (flags, Approve)', tokens: ['brand', 'brand-hover', 'brand-press', 'on-brand', 'brand-ink', 'brand-tint', 'brand-edge'] },
  { title: 'Claude at work, links', tokens: ['accent', 'accent-solid', 'on-accent', 'accent-tint', 'sel', 'focus'] },
  { title: 'Done', tokens: ['ok', 'ok-solid', 'on-ok', 'ok-tint'] },
  { title: 'Needs attention (Decline)', tokens: ['bad', 'bad-solid', 'on-bad', 'bad-tint'] },
  { title: 'Parked', tokens: ['parked', 'parked-tint'] },
  { title: 'Marks and ticket hues', tokens: ['mark', 'cat-1', 'cat-2', 'cat-3', 'cat-4', 'cat-5', 'cat-6'] }
] as const
export type ColourToken = (typeof COLOUR_GROUPS)[number]['tokens'][number]
export const COLOUR_TOKENS: readonly ColourToken[] = COLOUR_GROUPS.flatMap((g) => [...g.tokens])
// The tokens the editor shows first; the rest sit under "More colours".
export const MAIN_TOKENS: readonly ColourToken[] = ['page', 'desk', 'sheet', 'ink', 'quiet', 'line', 'brand', 'on-brand', 'brand-ink', 'brand-tint', 'accent', 'ok', 'bad']
// Only the highlighter may be see-through; every other colour must be solid, so its contrast can be measured.
const MAY_BE_SEE_THROUGH: readonly string[] = ['mark']

// Size tokens a look may set, in px, each inside its range (the house value is in the middle of it).
export const SIZE_TOKENS: Readonly<Record<string, readonly [min: number, max: number]>> = {
  'r-1': [0, 8], 'r-2': [0, 16], 'r-3': [0, 24], 'r-4': [0, 32],
  'sp-1': [0, 4], 'sp-2': [0, 8], 'sp-3': [0, 12], 'sp-4': [0, 16], 'sp-5': [0, 24], 'sp-6': [0, 32], 'sp-7': [0, 40], 'sp-8': [0, 48], 'sp-9': [0, 64], 'sp-10': [0, 96],
  'fs-1': [10, 13], 'fs-2': [11, 14], 'fs-3': [12, 15], 'fs-4': [13, 17], 'fs-5': [14, 20], 'fs-6': [17, 24], 'fs-7': [22, 34]
}

// Fonts: a name from these lists only. Each is a stack the house wrote, of fonts macOS already has.
// No remote fonts and no font files.
export const UI_FONTS = {
  system: "-apple-system, BlinkMacSystemFont, 'Segoe UI', system-ui, sans-serif",
  rounded: "ui-rounded, 'SF Pro Rounded', -apple-system, system-ui, sans-serif",
  serif: "ui-serif, 'New York', Georgia, serif",
  mono: "ui-monospace, 'SF Mono', Menlo, monospace",
  'Avenir Next': "'Avenir Next', Avenir, -apple-system, sans-serif",
  'Helvetica Neue': "'Helvetica Neue', Helvetica, Arial, sans-serif",
  Georgia: "Georgia, 'Times New Roman', serif",
  Charter: 'Charter, Georgia, serif',
  Optima: "Optima, 'Avenir Next', sans-serif"
} as const
export const MONO_FONTS = {
  system: "ui-monospace, 'SF Mono', Menlo, Consolas, monospace",
  'SF Mono': "'SF Mono', ui-monospace, Menlo, monospace",
  Menlo: 'Menlo, Monaco, monospace',
  Monaco: 'Monaco, Menlo, monospace',
  'Courier New': "'Courier New', Courier, monospace",
  'Andale Mono': "'Andale Mono', Menlo, monospace"
} as const
export type UiFont = keyof typeof UI_FONTS
export type MonoFont = keyof typeof MONO_FONTS

export const BASES = ['dark', 'light', 'both'] as const
export const DENSITIES = ['comfortable', 'compact'] as const
export const CORNERS = ['sharp', 'soft', 'round'] as const
export const ACCENT_STYLES = ['flag', 'ribbon', 'dot'] as const
export const DOCK_PLACES = ['bottom', 'top'] as const
// The editor themes the app ships (VS Code's own, from theme-defaults), by the name VS Code knows each by.
// The high-contrast pair is left out: it was never checked in this app. Kept true by look.test.ts.
export const EDITOR_THEMES = {
  dark: ['Dark Modern', 'Dark+', 'Dark 2026', 'Visual Studio Dark'],
  light: ['Light Modern', 'Light+', 'Light 2026', 'Visual Studio Light']
} as const

// What each choice sets. soft and comfortable are the house values: they set nothing.
const CORNER_SIZES: Record<(typeof CORNERS)[number], Record<string, number>> = {
  sharp: { 'r-1': 0, 'r-2': 2, 'r-3': 3, 'r-4': 4 },
  soft: {},
  round: { 'r-1': 6, 'r-2': 12, 'r-3': 18, 'r-4': 24 }
}
const DENSITY_SIZES: Record<(typeof DENSITIES)[number], Record<string, number>> = {
  comfortable: {},
  compact: { 'sp-1': 2, 'sp-2': 3, 'sp-3': 4, 'sp-4': 6, 'sp-5': 8, 'sp-6': 12, 'sp-7': 16, 'sp-8': 20, 'sp-9': 24, 'sp-10': 36 }
}

// ---- the look ---------------------------------------------------------------------------------------------------
// A look after parseLook: every field present, with its default where the file left it out.
export type Look = {
  look: typeof LOOK_VERSION
  name: string                                  // required, 1 to 60 characters
  author: string                                // default '': free text
  description: string                           // default ''
  base: (typeof BASES)[number]                  // required: the themes this look colours; the other one stays the house's
  tokens: Record<Theme, Record<string, string>> // default none: token name → colour as hex, or size as px
  fonts: { ui: UiFont; mono: MonoFont }         // default system, system
  density: (typeof DENSITIES)[number]           // default comfortable
  rail: { labels: boolean }                     // default true: the left rail shows a word under each icon
  corners: (typeof CORNERS)[number]             // default soft
  accentStyle: (typeof ACCENT_STYLES)[number]   // default flag: how "needs you" is drawn
  editorTheme: Record<Theme, string | null>     // default null: the app's own choice (an add-on's theme, else Modern)
  panels: { waitingDock: (typeof DOCK_PLACES)[number] } // default bottom: where "Waiting on you" sits in a chat
}

export const PLAIN_LOOK: Look = {
  look: LOOK_VERSION, name: 'Sign Here', author: 'Signoff AI', description: 'The house look: a calm desk, loud flags.', base: 'both',
  tokens: { dark: {}, light: {} }, fonts: { ui: 'system', mono: 'system' }, density: 'comfortable', rail: { labels: true }, corners: 'soft',
  accentStyle: 'flag', editorTheme: { dark: null, light: null }, panels: { waitingDock: 'bottom' }
}

export type Parsed = { ok: true; look: Look } | { ok: false; problems: string[] }

const TOP_KEYS = ['look', 'name', 'author', 'description', 'base', 'tokens', 'fonts', 'density', 'rail', 'corners', 'accentStyle', 'editorTheme', 'panels'] as const
// Text a value may never hold, whatever it is for: each is how CSS reaches outside one value.
const NEVER = ['var(', 'url(', ';', '}', '{', 'expression', '@import', '\\', '/*', '<', '>'] as const
const MAX_PROBLEMS = 20

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const show = (v: unknown): string => {
  const s = typeof v === 'string' ? `"${v}"` : JSON.stringify(v) ?? String(v)
  return s.length > 60 ? s.slice(0, 57) + '…' : s
}
const oneOf = (list: readonly string[]): string => list.map((x) => `"${x}"`).join(', ')

// One token value as the app writes it, or why it is refused.
export function tokenValue(name: string, raw: unknown): { value: string } | { problem: string } {
  if (typeof raw !== 'string') return { problem: `${show(raw)} is not text` }
  const bad = NEVER.find((n) => raw.toLowerCase().includes(n))
  if (bad) return { problem: `${show(raw)} is not allowed: a look cannot use ${bad}` }
  if (Object.hasOwn(SIZE_TOKENS, name)) {
    const [min, max] = SIZE_TOKENS[name]
    const m = /^(\d{1,3}(?:\.\d)?)px$/.exec(raw.trim())
    if (!m) return { problem: `${show(raw)} is not a size. Write a number of px, such as "8px"` }
    const n = Number(m[1])
    return n >= min && n <= max ? { value: `${n}px` } : { problem: `${show(raw)} is outside ${min}px to ${max}px` }
  }
  const c = parseColour(raw)
  if (!c) return { problem: `${show(raw)} is not a colour. Use hex, rgb(), hsl() or oklch()` }
  if (c.a < 1 && !MAY_BE_SEE_THROUGH.includes(name)) return { problem: `${show(raw)} is see-through. Only "mark" may be; use a solid colour` }
  return { value: toHex(c) }
}

// A look file's text, checked. Every problem found is listed (up to 20), in plain words.
export function parseLook(text: string): Parsed {
  const bytes = new TextEncoder().encode(text).length
  if (bytes > LOOK_MAX_BYTES) return { ok: false, problems: [`This is ${Math.ceil(bytes / 1024)} KB. A look can be at most ${LOOK_MAX_BYTES / 1024} KB`] }
  let json: unknown
  try {
    json = JSON.parse(text)
  } catch (e) {
    return { ok: false, problems: [`This is not JSON: ${(e as Error).message}`] }
  }
  if (!isObject(json)) return { ok: false, problems: ['A look must be a JSON object: { "look": 1, "name": … }'] }
  const file = json
  const problems: string[] = []
  const no = (p: string): void => void problems.push(p)
  // Unknown keys are refused, at every level: a look is only what this file lists.
  const keys = (at: string, v: Record<string, unknown>, allowed: readonly string[]): void => {
    for (const k of Object.keys(v)) if (!allowed.includes(k)) no(`Unknown key ${show(at ? `${at}.${k}` : k)}. ${at || 'A look'} can have: ${allowed.join(', ')}`)
  }
  // One line of plain text. A refused value reads as '' below; the look is refused anyway, so it is never used.
  const line = (key: string, max: number, required: boolean): string => {
    const v = file[key]
    if (v === undefined && !required) return ''
    // eslint-disable-next-line no-control-regex -- control characters are exactly what is refused here
    const why = typeof v !== 'string' || (required && !v.trim()) ? `must be text${required ? ', and not empty' : ''}` : /[\u0000-\u001f\u007f]/.test(v) ? 'must be one line of plain text' : v.trim().length > max ? `is ${v.trim().length} characters; at most ${max}` : null
    if (why) no(`"${key}" ${why}`)
    return why ? '' : (v as string).trim()
  }
  // One of a list. Left out: the stated default. Anything else is a problem (the default returned is never used).
  const pick = <T extends string>(at: string, v: unknown, list: readonly T[], whenLeftOut: T): T => {
    if (v === undefined) return whenLeftOut
    if (typeof v === 'string' && (list as readonly string[]).includes(v)) return v as T
    no(`"${at}" must be one of ${oneOf(list)}; this says ${show(v)}`)
    return whenLeftOut
  }
  const part = (key: string, allowed: readonly string[]): Record<string, unknown> => {
    const v = file[key]
    if (v === undefined) return {}
    if (!isObject(v)) {
      no(`"${key}" must be an object`)
      return {}
    }
    keys(key, v, allowed)
    return v
  }

  keys('', file, TOP_KEYS)
  if (file.look !== LOOK_VERSION) no(`"look" must be ${LOOK_VERSION} (the format version); this says ${show(file.look)}`)
  const name = line('name', 60, true)
  const author = line('author', 80, false)
  const description = line('description', 280, false)
  // base has no default: left out, the look is refused (the 'both' below is never used).
  if (file.base === undefined) no(`"base" is missing: say which themes this look colours, one of ${oneOf(BASES)}`)
  const base = file.base === undefined ? 'both' : pick('base', file.base, BASES, 'both')

  const tokens: Look['tokens'] = { dark: {}, light: {} }
  const tokensIn = part('tokens', ['dark', 'light'])
  for (const theme of ['dark', 'light'] as const) {
    const block = tokensIn[theme]
    if (block === undefined) continue
    if (!isObject(block)) { no(`"tokens.${theme}" must be an object of token: value`); continue }
    if (base !== 'both' && base !== theme && Object.keys(block).length) no(`"base" is "${base}", so "tokens.${theme}" would never show. Remove it, or set "base" to "both"`)
    for (const [k, raw] of Object.entries(block)) {
      const at = `tokens.${theme}.${k}`
      if (!(COLOUR_TOKENS as readonly string[]).includes(k) && !Object.hasOwn(SIZE_TOKENS, k)) {
        no(`${at}: unknown token.${k.startsWith('--') ? ` Write "${k.slice(2)}", without the dashes.` : ''} A look can set only the tokens listed in docs/looks.md`)
        continue
      }
      const r = tokenValue(k, raw)
      if ('problem' in r) no(`${at}: ${r.problem}`)
      else tokens[theme][k] = r.value
    }
  }

  const fontsIn = part('fonts', ['ui', 'mono'])
  const fonts = { ui: pick('fonts.ui', fontsIn.ui, Object.keys(UI_FONTS) as UiFont[], 'system'), mono: pick('fonts.mono', fontsIn.mono, Object.keys(MONO_FONTS) as MonoFont[], 'system') }
  const railIn = part('rail', ['labels'])
  if (railIn.labels !== undefined && typeof railIn.labels !== 'boolean') no(`"rail.labels" must be true or false; this says ${show(railIn.labels)}`)
  const themesIn = part('editorTheme', ['dark', 'light'])
  const editorTheme: Look['editorTheme'] = { dark: null, light: null }
  for (const theme of ['dark', 'light'] as const) {
    if (themesIn[theme] !== undefined) editorTheme[theme] = pick(`editorTheme.${theme}`, themesIn[theme], EDITOR_THEMES[theme] as readonly string[], EDITOR_THEMES[theme][0])
  }
  const panelsIn = part('panels', ['waitingDock'])

  const look: Look = {
    look: LOOK_VERSION, name, author, description, base, tokens, fonts,
    density: pick('density', file.density, DENSITIES, 'comfortable'),
    rail: { labels: railIn.labels !== false },
    corners: pick('corners', file.corners, CORNERS, 'soft'),
    accentStyle: pick('accentStyle', file.accentStyle, ACCENT_STYLES, 'flag'),
    editorTheme,
    panels: { waitingDock: pick('panels.waitingDock', panelsIn.waitingDock, DOCK_PLACES, 'bottom') }
  }
  if (problems.length > MAX_PROBLEMS) return { ok: false, problems: [...problems.slice(0, MAX_PROBLEMS), `…and ${problems.length - MAX_PROBLEMS} more`] }
  return problems.length ? { ok: false, problems } : { ok: true, look }
}

// The look as the text of a look file: every field written out, so a reader sees all there is to change.
export function lookText(look: Look): string {
  const themes = Object.fromEntries((['dark', 'light'] as const).filter((t) => look.editorTheme[t]).map((t) => [t, look.editorTheme[t]]))
  const tokens = Object.fromEntries((['dark', 'light'] as const).filter((t) => Object.keys(look.tokens[t]).length).map((t) => [t, look.tokens[t]]))
  const { look: version, name, author, description, base, fonts, density, rail, corners, accentStyle, panels } = look
  return JSON.stringify({ look: version, name, author, description, base, tokens, fonts, density, rail, corners, accentStyle, editorTheme: themes, panels }, null, 2) + '\n'
}

// ---- what the window applies ------------------------------------------------------------------------------------
// The attributes a look sets on the page's root; null: the house way, so the attribute is absent.
export const LOOK_ATTRS = ['data-look-density', 'data-look-corners', 'data-look-accent', 'data-look-rail', 'data-look-dock', 'data-look-font', 'data-look-mono'] as const
export type LookAttr = (typeof LOOK_ATTRS)[number]
// A look ready to show: CSS variables per theme (only whitelisted names, only values the app wrote), the root
// attributes, and the editor theme for each mode.
export type AppliedLook = { vars: Record<Theme, Tokens>; attrs: Record<LookAttr, string | null>; editorTheme: Record<Theme, string | null> }

// Every CSS variable a look can set: what the window clears when it takes a look off.
export const LOOK_VARS: readonly string[] = [...COLOUR_TOKENS, ...Object.keys(SIZE_TOKENS), 'font-ui', 'font-mono'].map((t) => `--${t}`)

const colours = (theme: Theme, look: Look): boolean => look.base === 'both' || look.base === theme

export function appliedLook(look: Look): AppliedLook {
  const px = (sizes: Record<string, number>): [string, string][] => Object.entries(sizes).map(([k, n]) => [`--${k}`, `${n}px`])
  const both: [string, string][] = [
    ...px(CORNER_SIZES[look.corners]), ...px(DENSITY_SIZES[look.density]),
    ...(look.fonts.ui === 'system' ? [] : [['--font-ui', UI_FONTS[look.fonts.ui]] as [string, string]]),
    ...(look.fonts.mono === 'system' ? [] : [['--font-mono', MONO_FONTS[look.fonts.mono]] as [string, string]])
  ]
  const vars = (theme: Theme): Tokens =>
    Object.fromEntries([...both, ...(colours(theme, look) ? Object.entries(look.tokens[theme]).map(([k, v]): [string, string] => [`--${k}`, v]) : [])])
  return {
    vars: { light: vars('light'), dark: vars('dark') },
    attrs: {
      'data-look-density': look.density === 'comfortable' ? null : look.density,
      'data-look-corners': look.corners === 'soft' ? null : look.corners,
      'data-look-accent': look.accentStyle === 'flag' ? null : look.accentStyle,
      'data-look-rail': look.rail.labels ? null : 'icons',
      'data-look-dock': look.panels.waitingDock === 'bottom' ? null : look.panels.waitingDock,
      'data-look-font': look.fonts.ui === 'system' ? null : 'set',
      'data-look-mono': look.fonts.mono === 'system' ? null : 'set'
    },
    editorTheme: { light: colours('light', look) ? look.editorTheme.light : null, dark: colours('dark', look) ? look.editorTheme.dark : null }
  }
}

export const PLAIN_APPLIED: AppliedLook = appliedLook(PLAIN_LOOK)

// What the window may write, checked once more where it is written (looks/look-apply.ts): a name from the lists
// above with a value in the shape the app itself writes. Anything else is a fault, never applied.
const ATTR_VALUES: Record<LookAttr, readonly string[]> = {
  'data-look-density': ['compact'], 'data-look-corners': ['sharp', 'round'], 'data-look-accent': ['ribbon', 'dot'], 'data-look-rail': ['icons'],
  'data-look-dock': ['top'], 'data-look-font': ['set'], 'data-look-mono': ['set']
}
export function writableVar(name: string, value: string): boolean {
  if (name === '--font-ui') return (Object.values(UI_FONTS) as string[]).includes(value)
  if (name === '--font-mono') return (Object.values(MONO_FONTS) as string[]).includes(value)
  if (!LOOK_VARS.includes(name)) return false
  return Object.hasOwn(SIZE_TOKENS, name.slice(2)) ? /^\d{1,3}(\.\d)?px$/.test(value) : /^#[0-9A-F]{6}([0-9A-F]{2})?$/.test(value)
}
export const writableAttr = (name: LookAttr, value: string): boolean => ATTR_VALUES[name]?.includes(value) === true
