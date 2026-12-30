// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { join } from '../path'
import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'
import { declared, fillPairs, pairContrast, parseCss, surfacePairs, themeTokens, THEMES, tokenOf } from '../css-tokens'
import { PLAIN_APPLIED } from '../look'
import { checkLook, gateLook, HOUSE_CHECKS, HOUSE_DISTINCT, HOUSE_OVERLAYS, houseOf, measureLook, TEXT_MIN, tightestPair, UI_MIN } from '../look-gate'

// SIGNOFF-61: the house keeps the keys. A look that would blur a card, Approve, Decline or the always-ask line is
// refused, with the failing pairs. The stylesheets are read from disk here; the app bundles the same text.
const assets = join(__dirname, '../../renderer/src/assets')
const FILES = ['main.css', 'ide.css', 'looks.css', 'visuals.css'].map((file) => ({ file, css: readFileSync(join(assets, file), 'utf8') }))
const house = houseOf(FILES)
const look = (tokens: { dark?: Record<string, string>; light?: Record<string, string> }, over: Record<string, unknown> = {}): string =>
  JSON.stringify({ look: 1, name: 'Test', base: 'both', tokens, ...over })
const refused = (text: string): string[] => {
  const c = checkLook(house, text)
  expect(c.ok).toBe(c.problems.length === 0)
  return c.problems
}

describe('the look gate', () => {
  it('the house look passes, with nothing closer to a limit than the stylesheet test allows', () => {
    expect(gateLook(house, PLAIN_APPLIED)).toEqual([])
    expect(tightestPair(measureLook(house, PLAIN_APPLIED))).toBe('4.6:1 (needs 4.5:1): Error text on its tint, light theme')
  })
  it('measures every named pair in both themes, and every text-on-fill rule of the stylesheets', () => {
    const ms = measureLook(house, PLAIN_APPLIED)
    for (const theme of THEMES) for (const c of HOUSE_CHECKS) expect(ms.some((m) => m.theme === theme && m.what === c.what && m.got !== null), `${c.what} ${theme}`).toBe(true)
    // The same pairs css-tokens.test.ts checks: each measurable one is covered, under its tokens or a house name.
    const rules = FILES.flatMap((f) => parseCss(f.file, f.css))
    const tokens = themeTokens(rules)
    const measurable = fillPairs(rules).filter((p) => pairContrast(tokens.light, p.fill, p.text) !== null)
    expect(measurable.length).toBeGreaterThan(40)
    expect(house.fills.length).toBeGreaterThan(20)
    expect(house.fills.length).toBeLessThan(measurable.length) // one per fill and text value
    expect([TEXT_MIN, UI_MIN]).toEqual([4.5, 3])
    expect(new Set(HOUSE_CHECKS.map((c) => c.what)).size).toBe(HOUSE_CHECKS.length)
    for (const d of HOUSE_DISTINCT) for (const t of [d.a, d.b]) expect(HOUSE_CHECKS.some((c) => c.text === t || c.on === t), t).toBe(true)
  })

  it('refuses low-contrast text on Approve, naming the pair and the ratio', () => {
    // Pale text on the marigold button, in both themes.
    expect(refused(look({ dark: { 'on-brand': '#D9A21B' }, light: { 'on-brand': '#D9A21B' } }))).toEqual([
      'Text on Approve is 1.4:1 in the light theme and 1.4:1 in the dark theme; needs 4.5:1',
      'Text on Approve (hover) is 1.6:1 in the light theme and 1.6:1 in the dark theme; needs 4.5:1',
      'Text on Approve (pressed) is 1.2:1 in the light theme and 1.2:1 in the dark theme; needs 4.5:1',
      // The count inside a "needs you" chip is the same two colours the other way round: found from the stylesheet.
      '"brand" text on "on-brand" is 1.4:1 in the light theme and 1.4:1 in the dark theme; needs 4.5:1 (used by .status-chip .status-n)'
    ])
  })
  it('refuses a card whose text does not read, in the theme where it fails only', () => {
    const got = refused(look({ dark: { sheet: '#D0D0D0' } }))
    expect(got).toContain('Text on a card is 1.3:1 in the dark theme; needs 4.5:1')
    expect(got.some((p) => p.startsWith('The always-ask lock line on a card is '))).toBe(true)
    expect(got.some((p) => p.startsWith('Decline text on a card is '))).toBe(true)
    expect(got.every((p) => !p.includes('light theme'))).toBe(true)
  })
  it('refuses an outline or focus ring under 3:1', () => {
    expect(refused(look({ light: { 'brand-edge': '#FFE9A8' } }))).toEqual([
      'The outline of Approve and of a flag on a card is 1.2:1 in the light theme; needs 3:1',
      'The outline of a flag on the page is 1.2:1 in the light theme; needs 3:1',
      'The outline of a flag on the sidebar is 1.1:1 in the light theme; needs 3:1'
    ])
    expect(refused(look({ dark: { focus: '#2A2A2A' } }))[0]).toBe('The focus ring on a card is 1.0:1 in the dark theme; needs 3:1')
  })
  it('refuses a pair only the stylesheet names, saying which rule uses it', () => {
    // Text on --line is also a pressed button, which the gate names; the grey count pill is only in the stylesheet.
    expect(refused(look({ light: { line: '#3A3A3A' } }))).toEqual([
      'Text on a pressed button is 1.4:1 in the light theme; needs 4.5:1',
      '"ink-2" text on "line" is 1.0:1 in the light theme; needs 4.5:1 (used by .kids)'
    ])
    // The "done" green is also the Signed off stamp and the tally's "done": named on a card, and from the stylesheet
    // wherever else they are drawn (css-tokens.ts SURFACE_TEXT).
    expect(refused(look({ dark: { ok: '#2F6B4A' } }))).toEqual([
      '"Done" text on a card is 2.3:1 in the dark theme; needs 4.5:1',
      '"Done" text on its tint is 2.2:1 in the dark theme; needs 4.5:1',
      'The "live" status chip of a visual is 2.1:1 in the dark theme; needs 4.5:1', // a visual block's "live" takes the same green
      '"ok" text on "page" is 2.6:1 in the dark theme; needs 4.5:1 (used by .stamp)',
      '"ok" text on "desk" is 2.8:1 in the dark theme; needs 4.5:1 (used by .stamp)',
      '"ok" text on "raise" is 2.0:1 in the dark theme; needs 4.5:1 (used by .tally-item.done)'
    ])
  })
  it('refuses Approve and Decline that look alike, though each passes contrast', () => {
    const got = refused(look({ dark: { 'bad-solid': '#FFC53D', 'on-bad': '#1F1600', bad: '#FFC53D' } }))
    expect(got).toEqual([
      'Approve and Decline look too alike in the dark theme: "brand" and "bad-solid" must differ more',
      'Approve and Decline text look too alike in the dark theme: "brand" and "bad" must differ more'
    ])
    expect(refused(look({ light: { brand: '#177A45', 'brand-hover': '#177A45', 'brand-press': '#177A45', 'on-brand': '#FFFFFF', 'brand-edge': '#177A45' } }))).toEqual([
      '"Needs you" and "Done" look too alike in the light theme: "brand" and "ok-solid" must differ more'
    ])
  })
  it('a status may share its colour with another status: each chip keeps its icon and word', () => {
    expect(refused(look({ dark: { ok: '#C8C8C8', parked: '#C8C8C8', accent: '#C8C8C8', focus: '#C8C8C8' } }))).toEqual([])
  })
  it('a look for one theme is only measured where it changes something; the other theme is the house', () => {
    expect(refused(look({ dark: { page: '#101410', desk: '#0C100C' } }, { base: 'dark' }))).toEqual([])
    expect(refused(look({ dark: { ink: '#3A3A3A' } }, { base: 'dark' })).every((p) => p.includes('dark theme') && !p.includes('light theme'))).toBe(true)
  })
  it('a look the format refuses is not measured; one the gate refuses still comes with what to draw', () => {
    expect(checkLook(house, '{"look":1}')).toMatchObject({ ok: false, look: null, applied: null, tightest: null })
    const c = checkLook(house, look({ dark: { sheet: '#D0D0D0' } }))
    expect(c.ok).toBe(false)
    expect(c.applied?.vars.dark).toEqual({ '--sheet': '#D0D0D0' })
    expect(c.look?.name).toBe('Test')
  })
})

// Look part two (SIGNOFF-61): the flag, the sign line, the stamp, the tally, the History button and the empty states
// take a look's colours like everything else, so the gate measures them with a look's tokens.
describe('the look gate and the Sign Here parts', () => {
  const rules = FILES.flatMap((f) => parseCss(f.file, f.css))
  const said = (selector: string, prop: string): string | undefined => declared(rules, selector, prop)
  // Every token pair the gate measures: the named ones, and the stylesheet's (text on a fill, text on a surface).
  const measured = new Set([
    ...HOUSE_CHECKS.map((c) => `${c.text} on ${c.on}`),
    ...house.fills.map((p) => `${tokenOf(house.tokens.light, p.text)} on ${tokenOf(house.tokens.light, p.fill)}`)
  ])
  const missing = (pairs: string[]): string[] => pairs.filter((p) => !measured.has(p))

  it('covers Approve as it is drawn: its text at rest, hovered, pressed and greyed out, and its outline', () => {
    expect([said('button.primary', 'background'), said('button.primary', 'color'), said('button.primary', 'border-color')]).toEqual(['var(--brand)', 'var(--on-brand)', 'var(--brand-edge)'])
    expect(said('button.primary:hover:not(:disabled)', 'background')).toBe('var(--brand-hover)')
    expect(said('button.primary:active:not(:disabled)', 'background')).toBe('var(--brand-press)')
    expect([said('button.primary:disabled', 'background'), said('button.primary:disabled', 'color')]).toEqual(['var(--raise)', 'var(--quiet)'])
    expect(missing(['--on-brand on --brand', '--on-brand on --brand-hover', '--on-brand on --brand-press', '--quiet on --raise', '--brand-edge on --sheet', '--brand-edge on --page', '--brand-edge on --desk'])).toEqual([])
  })
  it('covers Decline as it is drawn: outlined text on a card, the page and the sidebar, its tint when hovered, solid for the last step', () => {
    expect([said('button.danger', 'color'), said('button.danger', 'border-color'), said('button.danger', 'background')]).toEqual(['var(--bad)', 'var(--bad)', 'none'])
    expect([said('button.danger:hover:not(:disabled)', 'background'), said('button.danger:hover:not(:disabled)', 'color')]).toEqual(['var(--bad-tint)', 'var(--bad)'])
    expect([said('.row-confirm-inline button.danger, .row-confirm button.danger', 'background'), said('.row-confirm-inline button.danger, .row-confirm button.danger', 'color')]).toEqual(['var(--bad-solid)', 'var(--on-bad)'])
    expect(missing(['--bad on --sheet', '--bad on --page', '--bad on --desk', '--bad on --bad-tint', '--on-bad on --bad-solid'])).toEqual([])
    // Approve and Decline are also kept apart by colour, whatever the look.
    expect(HOUSE_DISTINCT.filter((d) => d.a === '--brand').map((d) => d.b)).toEqual(expect.arrayContaining(['--bad', '--bad-solid']))
  })
  // SIGNOFF-61 hardening: the chip that hides a secret in a tool's output (chat/Redacted.tsx) sets its own fill and
  // text, at rest and hovered, so a look that makes either unreadable is refused.
  it('covers the masked-secret chip as it is drawn, at rest and hovered', () => {
    expect([said('button.secret-mask', 'background'), said('button.secret-mask', 'color'), said('button.secret-mask', 'border-color')]).toEqual(['var(--raise)', 'var(--ink-2)', 'var(--line-strong)'])
    expect([said('button.secret-mask:hover:not(:disabled)', 'background'), said('button.secret-mask:hover:not(:disabled)', 'color')]).toEqual(['var(--line)', 'var(--ink)'])
    expect(missing(['--ink-2 on --raise', '--ink on --line'])).toEqual([])
  })
  // SIGNOFF-61 sandboxed add-ons: the lines an add-on adds to a card are drawn by the app in its own sunken box. The
  // box sets its fill and text itself; its name line only sets a colour, so it is on the surface list.
  it('covers the lines an add-on adds to a card: the text in its box, and the line that names the add-on', () => {
    expect([said('.addon-card-section', 'background'), said('.addon-card-section', 'color'), said('.addon-card-from', 'color')]).toEqual(['var(--well)', 'var(--ink-2)', 'var(--quiet)'])
    expect(missing(['--ink-2 on --well', '--quiet on --well'])).toEqual([])
    expect(surfacePairs(rules).pairs.filter((p) => p.selector === '.addon-card-from').map((p) => p.fill)).toEqual(['var(--well)'])
    // It is drawn with house tokens only, and a look's colours reach it: one that fades secondary text into the
    // sunken fill is refused, with the pair named.
    const faded = checkLook(house, look({ light: { 'ink-2': '#DADADA' } }))
    expect(faded.ok).toBe(false)
    expect(measureLook(house, faded.applied!).filter((m) => m.theme === 'light' && m.got !== null && m.got < m.min).map((m) => m.what)).toContain('"ink-2" text on "well"')
  })
  it('covers the three stamps wherever one is drawn: a card, the page, the sidebar', () => {
    expect([said('.stamp', 'color'), said('.stamp.declined', 'color'), said('.stamp.claude', 'color')]).toEqual(['var(--ok)', 'var(--bad)', 'var(--accent)'])
    expect(missing(['--ok', '--bad', '--accent'].flatMap((t) => ['--sheet', '--page', '--desk'].map((on) => `${t} on ${on}`)))).toEqual([])
  })
  it('covers the flag, the sign line, the tally, the History button, empty states and the display title', () => {
    expect([said('.flag', 'background'), said('.flag', 'color'), said('.flag', 'border')]).toEqual(['var(--brand)', 'var(--on-brand)', '1px solid var(--brand-edge)'])
    expect([said('.sign-x', 'color'), said('.sign-hint', 'color'), said('.sign-by', 'color')]).toEqual(['var(--brand-ink)', 'var(--quiet)', 'var(--quiet)'])
    expect(missing(['--brand-ink on --sheet', '--quiet on --sheet'])).toEqual([])
    // The tally: needs you is a filled tag; the others are words in their colour on the bar, and on the hover fill.
    expect([said('.tally-item.needs-you', 'background'), said('.tally-item.needs-you', 'color')]).toEqual(['var(--brand)', 'var(--on-brand)'])
    expect(missing(['--accent', '--ok', '--bad'].flatMap((t) => [`${t} on --desk`, `${t} on --raise`]))).toEqual([])
    expect(said('.side-head .head-act', 'color')).toBe('var(--ink-2)')
    expect(said('.empty-state', 'color')).toBe('var(--ink-2)')
    expect(missing(['--ink-2 on --desk', '--ink-2 on --page', '--ink on --desk', '--ink on --page', '--ink on --sheet'])).toEqual([])
    // The swipe under a display title is see-through, so it is measured over each surface.
    expect(said('.swipe', 'background')).toContain('var(--mark)')
    expect(HOUSE_OVERLAYS).toEqual([{ what: 'Text under the highlighter swipe', text: '--ink', over: '--mark', on: [['on a card', '--sheet'], ['on the page', '--page'], ['on the sidebar', '--desk']] }])
    const ms = measureLook(house, PLAIN_APPLIED).filter((m) => m.what.startsWith('Text under the highlighter swipe'))
    expect(ms.length).toBe(6)
    expect(ms.every((m) => m.got !== null && m.got >= TEXT_MIN)).toBe(true)
  })
  it('no listed rule has gone from the stylesheet, and a look that fades one of the new parts is refused by name', () => {
    expect(surfacePairs(rules).missing).toEqual([])
    // A swipe too strong for the text on it, in the dark theme.
    expect(refused(look({ dark: { mark: '#FFC53DE6' } }))).toEqual([
      'Text under the highlighter swipe on a card is 1.5:1 in the dark theme; needs 4.5:1',
      'Text under the highlighter swipe on the page is 1.6:1 in the dark theme; needs 4.5:1',
      'Text under the highlighter swipe on the sidebar is 1.6:1 in the dark theme; needs 4.5:1'
    ])
    // The "Claude decided" stamp and the tally's "working" are the link colour: too dark for the dark desk.
    const faded = refused(look({ dark: { accent: '#2A4E86' } }))
    expect(faded).toEqual(expect.arrayContaining([expect.stringContaining('"accent" text on "desk"'), expect.stringContaining('Link text on a card')]))
  })
})

