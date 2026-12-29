// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { colourDistance, contrast, hex6, over } from './colour'
import { blockPairs, drawnOn, fillPairs, pairContrast, parseCss, resolveValue, surfacePairs, themeTokens, THEMES, tokenOf, type FillPair, type Theme, type Tokens } from './css-tokens'
import { appliedLook, parseLook, type AppliedLook, type Look } from './look'

// The house keeps the keys (SIGNOFF-61): a look may recolour the app, never into confusion.
// After a look's tokens are laid over the house's, three checks run in both themes. Any failure refuses the look.
// 1. HOUSE_CHECKS: the named pairs below (cards, Approve, Decline, the always-ask line, flags, focus) keep their contrast.
// 2. Every rule of the app's stylesheets that sets text on a fill still reads at 4.5:1: the same check
//    css-tokens.test.ts runs on the house's own values.
// 3. HOUSE_DISTINCT: Approve's colour stays apart from Decline's, and from "done" and "Claude at work".
// Status never rests on colour alone (each chip has its icon and word), so a look may make statuses one colour.
// Pure: the main process runs it before a look is used or saved; the look editor runs it as you type.
export const TEXT_MIN = 4.5 // WCAG AA, text
export const UI_MIN = 3 // WCAG AA, shapes that must be seen: outlines, the focus ring
export const DISTINCT_MIN = 0.1 // OKLab distance; about five times what the eye can just tell apart

// The house's side: its token values per theme, and the stylesheet's own text-on-fill rules.
export type House = { tokens: Record<Theme, Tokens>; fills: FillPair[] }

// Built from the stylesheets' text (main.css holds the tokens). One fill pair is kept per fill and text value.
export function houseOf(files: { file: string; css: string }[]): House {
  const rules = files.flatMap((f) => parseCss(f.file, f.css))
  const seen = new Set<string>()
  // Text on its own fill, then text that takes its fill from the surface under it (css-tokens.ts SURFACE_TEXT): the
  // stamp, the sign line, the tally, the History button, empty states and the rest of the "Sign Here" parts.
  // Then the text of visual blocks, on the sheet they are drawn on (css-tokens.ts blockPairs).
  const fills = [...fillPairs(rules), ...surfacePairs(rules).pairs, ...blockPairs(rules)].filter((p) => {
    const key = `${p.fill}|${p.text}`
    return seen.has(key) ? false : !!seen.add(key)
  })
  return { tokens: themeTokens(rules), fills }
}

type Check = { what: string; text: string; on: string; min: number }
const t = (what: string, text: string, on: string): Check => ({ what, text: `--${text}`, on: `--${on}`, min: TEXT_MIN })
const ui = (what: string, text: string, on: string): Check => ({ what, text: `--${text}`, on: `--${on}`, min: UI_MIN })

export const HOUSE_CHECKS: readonly Check[] = [
  // Permission, decision and review cards (.card, .ccard: --sheet), and the page and desk around them.
  t('Text on a card', 'ink', 'sheet'), t('Secondary text on a card', 'ink-2', 'sheet'), t('Text on the page', 'ink', 'page'), t('Text on the sidebar and bars', 'ink', 'desk'),
  t('Text on a hovered row', 'ink', 'raise'), t('Text in an input', 'ink', 'well'), t('Text on a selected row', 'ink', 'sel'),
  t('Secondary text on a selected row', 'ink-2', 'sel'), t('Text on a pressed button', 'ink', 'line'),
  // The always-ask lock line and other notes (.meta: --quiet).
  t('The always-ask lock line on a card', 'quiet', 'sheet'), t('Quiet text on the page', 'quiet', 'page'), t('Quiet text on the sidebar', 'quiet', 'desk'), t('Quiet text on a hovered row', 'quiet', 'raise'),
  // Approve (button.primary) and everything that says "your move". As drawn: marigold with its outline, lighter when
  // hovered, darker when pressed; greyed out, it is quiet text on the hover fill (measured above).
  t('Text on Approve', 'on-brand', 'brand'), t('Text on Approve (hover)', 'on-brand', 'brand-hover'), t('Text on Approve (pressed)', 'on-brand', 'brand-press'),
  ui('The outline of Approve and of a flag on a card', 'brand-edge', 'sheet'), ui('The outline of a flag on the page', 'brand-edge', 'page'), ui('The outline of a flag on the sidebar', 'brand-edge', 'desk'),
  t('"Waiting on you" text on a card', 'brand-ink', 'sheet'), t('"Waiting on you" text on the sidebar', 'brand-ink', 'desk'), t('"Waiting on you" text on its tint', 'brand-ink', 'brand-tint'), t('Text on the waiting dock and your own messages', 'ink', 'brand-tint'),
  // Decline (button.danger: an outline and text, its tint when hovered; solid for the last step of a confirm), the
  // Declined stamp, and errors.
  t('Decline text on a card', 'bad', 'sheet'), t('Error text on the page', 'bad', 'page'), t('Error text on its tint', 'bad', 'bad-tint'), t('Text on Decline (solid)', 'on-bad', 'bad-solid'),
  // Links, Claude at work, done, parked. Also the stamps on a settled card: Signed off is the "done" colour, Claude
  // decided the link colour, Declined the Decline colour above. On the page and the sidebar they are measured from
  // the stylesheet (css-tokens.ts SURFACE_TEXT).
  t('Link text on a card', 'accent', 'sheet'), t('Link text on the page', 'accent', 'page'), t('"Working" text on its tint', 'accent', 'accent-tint'), t('Text on a blue fill', 'on-accent', 'accent-solid'),
  t('"Done" text on a card', 'ok', 'sheet'), t('"Done" text on its tint', 'ok', 'ok-tint'), t('Text on a green fill', 'on-ok', 'ok-solid'), t('Text on the option you chose', 'ink', 'ok-tint'),
  t('"Parked" text on a card', 'parked', 'sheet'), t('"Parked" text on its tint', 'parked', 'parked-tint'),
  // Shapes that must be seen without text.
  ui('The focus ring on a card', 'focus', 'sheet'), ui('The focus ring on the page', 'focus', 'page'), ui('The focus ring on the sidebar', 'focus', 'desk'),
  ui('Control borders on a card', 'line-strong', 'sheet'), ui('Control borders on the sidebar', 'line-strong', 'desk'),
  // A chart's bars, lines and slices in a visual block: each series colour must show on the block's sheet.
  ...[1, 2, 3, 4, 5, 6].map((n) => ui(`Chart colour ${n} on a card`, `chart-${n}`, 'sheet'))
]

// Text drawn over a see-through colour: the highlighter swipe (--mark) under a display title and a search hit.
// Measured on each surface the swipe is drawn over.
export const HOUSE_OVERLAYS: readonly { what: string; text: string; over: string; on: readonly [where: string, token: string][] }[] = [
  { what: 'Text under the highlighter swipe', text: '--ink', over: '--mark', on: [['on a card', '--sheet'], ['on the page', '--page'], ['on the sidebar', '--desk']] }
]

// A status chip of a visual block (visuals.css .vb-st): the word in the status colour, on that colour's own tint over
// a card. The stylesheet writes the tint as color-mix, which the rule-by-rule check cannot read, so it is measured here.
export const STATUS_TINT = 9 // per cent of the status colour in the tint
export const HOUSE_TINTED: readonly { what: string; text: string; on: string }[] =
  ['live', 'branch', 'new', 'changed', 'removed', 'missing', 'planned', 'problem'].map((s) => ({ what: `The "${s}" status chip of a visual`, text: `--st-${s}`, on: '--sheet' }))

// Colours that must not be mistaken for each other. Each pair is also told apart by shape and words.
export const HOUSE_DISTINCT: readonly { what: string; a: string; b: string }[] = [
  { what: 'Approve and Decline', a: '--brand', b: '--bad-solid' },
  { what: 'Approve and Decline text', a: '--brand', b: '--bad' },
  { what: '"Needs you" and "Done"', a: '--brand', b: '--ok-solid' },
  { what: '"Needs you" and "Claude at work"', a: '--brand', b: '--accent-solid' }
]

// A theme's tokens with a look's on top: what the page will resolve var(--x) from.
export const effectiveTokens = (house: House, applied: AppliedLook, theme: Theme): Tokens => ({ ...house.tokens[theme], ...applied.vars[theme] })

const bare = (token: string): string => (token.startsWith('--') ? token.slice(2) : token)
const ratio = (n: number): string => `${(Math.floor(n * 10) / 10).toFixed(1)}:1` // rounded down: 4.46 never reads as 4.5

// One measured pair. got null: a colour there could not be read (see-through or missing), which counts as failing.
export type Measure = { what: string; theme: Theme; got: number | null; min: number; used: string | null }
const fails = (m: Measure): boolean => m.got === null || m.got < m.min

// Every contrast pair the gate looks at, measured with the look applied: the named ones, then the stylesheet's own.
export function measureLook(house: House, applied: AppliedLook): Measure[] {
  return THEMES.flatMap((theme) => {
    const tokens = effectiveTokens(house, applied, theme)
    const done = new Set<string>() // token pairs already measured in this theme
    const named = HOUSE_CHECKS.map((c): Measure => {
      done.add(`${c.text}|${c.on}`)
      return { what: c.what, theme, got: pairContrast(tokens, `var(${c.on})`, `var(${c.text})`), min: c.min, used: null }
    })
    const overlays = HOUSE_OVERLAYS.flatMap((o) => o.on.map(([where, surface]): Measure => {
      const [text, under] = [hex6(resolveValue(tokens, `var(${o.text})`)), hex6(resolveValue(tokens, `var(${surface})`))]
      const fill = under ? drawnOn(tokens, `var(${o.over})`, under) : null
      return { what: `${o.what} ${where}`, theme, got: text && fill ? contrast(text, fill) : null, min: TEXT_MIN, used: null }
    }))
    const tinted = HOUSE_TINTED.map((c): Measure => {
      const [text, under] = [hex6(resolveValue(tokens, `var(${c.text})`)), hex6(resolveValue(tokens, `var(${c.on})`))]
      return { what: c.what, theme, got: text && under ? contrast(text, over(text, STATUS_TINT / 100, under)) : null, min: TEXT_MIN, used: null }
    })
    const fromCss = house.fills.flatMap((p): Measure[] => {
      const [text, on] = [tokenOf(tokens, p.text), tokenOf(tokens, p.fill)]
      const got = pairContrast(tokens, p.fill, p.text)
      // Skipped: measured above under its name or by an earlier rule; or not two plain colours (inherit, color-mix),
      // which the CSS test skips too.
      if (done.has(`${text}|${on}`) || got === null) return []
      done.add(`${text}|${on}`)
      return [{ what: `"${bare(text)}" text on "${bare(on)}"`, theme, got, min: TEXT_MIN, used: p.selector }]
    })
    return [...named, ...overlays, ...tinted, ...fromCss]
  })
}

// The pair closest to its limit, as "4.6:1 (needs 4.5:1): Quiet text on a hovered row, dark theme".
export function tightestPair(measures: Measure[]): string {
  const m = [...measures].filter((x) => x.got !== null).sort((a, b) => a.got! / a.min - b.got! / b.min)[0]
  return m ? `${ratio(m.got!)} (needs ${m.min}:1): ${m.what}, ${m.theme} theme` : 'nothing measured'
}

// Why a look is refused: one line per failing pair, naming both themes when both fail. Empty: it passes.
export function gateLook(house: House, applied: AppliedLook, measures: Measure[] = measureLook(house, applied)): string[] {
  const low = new Map<string, Measure[]>()
  for (const m of measures.filter(fails)) low.set(m.what, [...(low.get(m.what) ?? []), m])
  const lines = [...low].map(([what, ms]) => {
    const got = ms.map((m) => `${m.got === null ? 'not readable' : ratio(m.got)} in the ${m.theme} theme`).join(' and ')
    return `${what} is ${got}; needs ${ms[0].min}:1${ms[0].used ? ` (used by ${ms[0].used})` : ''}`
  })
  const alike = THEMES.flatMap((theme) => {
    const tokens = effectiveTokens(house, applied, theme)
    return HOUSE_DISTINCT.flatMap((d) => {
      const [a, b] = [hex6(resolveValue(tokens, `var(${d.a})`)), hex6(resolveValue(tokens, `var(${d.b})`))]
      // Not two plain colours: the contrast checks above already refuse the look (every colour here is in one).
      return a && b && colourDistance(a, b) < DISTINCT_MIN ? [`${d.what} look too alike in the ${theme} theme: "${bare(d.a)}" and "${bare(d.b)}" must differ more`] : []
    })
  })
  return [...lines, ...alike]
}

// A look file's text, checked all the way: the format (look.ts), then the house rules above.
// - ok: it may be used and saved.
// - look and applied are set whenever the format is right, also for a look the house refuses, so it can be previewed
//   next to the reasons.
// - tightest: the pair closest to its limit, for the editor.
export type LookCheck = { ok: boolean; look: Look | null; applied: AppliedLook | null; problems: string[]; tightest: string | null }
export function checkLook(house: House, text: string): LookCheck {
  const parsed = parseLook(text)
  if (!parsed.ok) return { ok: false, look: null, applied: null, problems: parsed.problems, tightest: null }
  const applied = appliedLook(parsed.look)
  const measures = measureLook(house, applied)
  const problems = gateLook(house, applied, measures)
  return { ok: problems.length === 0, look: parsed.look, applied, problems, tightest: tightestPair(measures) }
}
