// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { join } from '../../shared/path'
import { readFileSync } from 'fs'
import { createRequire } from 'module'
import { describe, expect, it } from 'vitest'
import { contrast, hex6 } from '../../shared/colour'
import { BLOCK_CSS, blockPairs, declared, drawnOn, fillPairs, isDarkRule, pairContrast, parseCss, resolveValue, rootTokens, surfacePairs, SURFACE_TEXT, themeTokens, THEMES, type CssRule, type Theme } from '../../shared/css-tokens'
import { TERM_TOKENS } from '../../renderer/src/components/terminal-screen'

// The colour tokens (assets/main.css, :root) and how main.css, ide.css, looks.css and visuals.css (visual blocks) use them.
// - :root outside any @media is light; :root under prefers-color-scheme: dark holds the dark values.
// - A token whose value names a colour must be set in both; an alias (only var(...)) follows its target.
// - The reading of the CSS and the contrast check are shared/css-tokens.ts: the look gate (shared/look-gate.ts) runs
//   the same check on every look.
const FILES = ['main.css', 'ide.css', 'looks.css', 'visuals.css']
const assets = join(__dirname, '../../renderer/src/assets')

const rules = FILES.flatMap((f) => parseCss(f, readFileSync(join(assets, f), 'utf8')))
const light = new Map(Object.entries(rootTokens(rules, (r) => r.media.length === 0)))
const dark = new Map(Object.entries(rootTokens(rules, isDarkRule)))
const otherRoot = new Map(Object.entries(rootTokens(rules, (r) => r.media.length > 0 && !isDarkRule(r)))) // reduced motion
const tokens = themeTokens(rules)
const HAS_COLOUR = /#[0-9a-f]{3,8}\b|\b(rgb|hsl)a?\(/i
const sorted = (names: Iterable<string>): string[] => [...names].sort()
// A value in one theme, with every var(--x) replaced (null: a name that is not set).
const valueIn = (theme: Theme, value: string): string | null => resolveValue(tokens[theme], value)

describe('css tokens', () => {
  it('every var(--x) the stylesheets use is set', () => {
    // Set on :root for the light theme (dark inherits those), or by a rule for its own subtree (--role, --xy-*).
    const local = new Set(rules.filter((r) => r.selector !== ':root').flatMap((r) => r.decls.map(([k]) => k).filter((k) => k.startsWith('--'))))
    const used = new Set(rules.flatMap((r) => r.decls.flatMap(([, v]) => [...v.matchAll(/var\(\s*(--[\w-]+)/g)].map((m) => m[1]))))
    expect(used.size).toBeGreaterThan(20)
    expect(sorted(used).filter((name) => !light.has(name) && !local.has(name))).toEqual([])
  })

  it('dark and light set the same colour tokens', () => {
    const lightColours = sorted(light.keys()).filter((name) => HAS_COLOUR.test(light.get(name)!))
    expect(lightColours.length).toBeGreaterThan(30)
    expect(sorted(dark.keys())).toEqual(lightColours)
    // Any other :root block (reduced motion) only changes tokens that exist.
    expect(sorted(otherRoot.keys()).filter((name) => !light.has(name))).toEqual([])
  })

  it('the surfaces around the editor are VS Code Modern greys', () => {
    const req = createRequire(import.meta.url)
    const vscode = (file: string): Record<string, string> =>
      (JSON.parse(readFileSync(req.resolve(`@codingame/monaco-vscode-theme-defaults-default-extension/resources/${file}`), 'utf8')) as { colors: Record<string, string> }).colors
    const want = (c: Record<string, string>): string[] => [c['editor.background'], c['sideBar.background'], c['editorGroupHeader.tabsBackground'], c['panel.border']]
    // .editor and .etab.on use --bg; .sidebar --side; .editor-tabs --bar; the dividers --edge.
    const have = (theme: 'light' | 'dark'): (string | null)[] => ['var(--bg)', 'var(--side)', 'var(--bar)', 'var(--edge)'].map((v) => valueIn(theme, v))
    expect(have('dark')).toEqual(want(vscode('dark_modern.json')))
    expect(have('light')).toEqual(want(vscode('light_modern.json')))
  })

  it('text set on a fill by the same rule reads at 4.5:1 in both themes', () => {
    const low: string[] = []
    let checked = 0
    for (const p of fillPairs(rules)) {
      for (const theme of THEMES) {
        const ratio = pairContrast(tokens[theme], p.fill, p.text)
        if (ratio === null) continue // none, inherit, color-mix, a colour with alpha
        checked++
        if (ratio < 4.5) low.push(`${p.file} ${p.selector} ${theme} ${ratio.toFixed(2)}`)
      }
    }
    expect(checked).toBeGreaterThan(40)
    expect(low).toEqual([])
  })
})

// ---- Look, part two (SIGNOFF-61) --------------------------------------------------------------------------------
// The reading and the measuring are shared/css-tokens.ts (surfacePairs, drawnOn, declared), so the look gate runs the
// same checks on every look. What is here is the house's own values, and the parts a look cannot change.
const token = (theme: Theme, name: string): string => hex6(valueIn(theme, `var(${name})`))!
const drawn = (theme: Theme, value: string, backdrop: string): string | null => drawnOn(tokens[theme], value, backdrop)
const rule = (selector: string, prop: string): string | undefined => declared(rules, selector, prop)

describe('look, part two: contrast', () => {
  it('text that takes its fill from the surface under it reads at 4.5:1 on each, in both themes', () => {
    const { pairs, missing } = surfacePairs(rules)
    // A rule on the list that the stylesheet no longer has: fix the list (shared/css-tokens.ts SURFACE_TEXT).
    expect(missing).toEqual([])
    expect(pairs.length).toBeGreaterThan(SURFACE_TEXT.length)
    const low: string[] = []
    for (const p of pairs) for (const theme of THEMES) {
      const ratio = pairContrast(tokens[theme], p.fill, p.text)
      if (ratio === null || ratio < 4.5) low.push(`${p.selector} on ${p.fill} ${theme} ${ratio === null ? 'not a plain colour' : ratio.toFixed(2)}`)
    }
    expect(low).toEqual([])
  })

  it('a display title reads at 4.5:1 under its highlighter swipe', () => {
    expect(rule('.swipe', 'background')).toContain('var(--mark)')
    for (const theme of THEMES) for (const surface of ['--desk', '--page', '--sheet']) {
      const swipe = drawn(theme, 'var(--mark)', token(theme, surface))!
      expect(contrast(token(theme, '--ink'), swipe), `${theme} ${surface}`).toBeGreaterThanOrEqual(4.5)
    }
  })

  it('diff lines: plain text reads on the tint, the tint is light enough for syntax colours, the gutter bar shows', () => {
    expect(rule('.dl-add', 'background')).toBe('var(--diff-add)')
    expect(rule('.dl-del', 'background')).toBe('var(--diff-del)')
    for (const theme of THEMES) {
      const code = token(theme, '--code-bg')
      for (const kind of ['add', 'del']) {
        const tint = drawn(theme, `var(--diff-${kind})`, code)!
        expect(contrast(token(theme, '--ink'), tint), `${theme} ${kind} text`).toBeGreaterThanOrEqual(4.5)
        // A colour that reads at r on plain code reads at r divided by this, at worst, on the tinted line.
        expect(contrast(tint, code), `${theme} ${kind} tint`).toBeLessThanOrEqual(theme === 'dark' ? 1.17 : 1.11)
        expect(contrast(token(theme, `--diff-${kind}-edge`), tint), `${theme} ${kind} bar`).toBeGreaterThanOrEqual(3)
      }
    }
    // The lowest colours of the editor's own themes. Dark+: comments stay at 4.5:1. Light+: types and numbers are
    // 4.59:1 on plain white, so any tint takes them under; 8% keeps them above 4.1 (16% left them at 3.8).
    for (const kind of ['add', 'del']) {
      expect(contrast('#6A9955', drawn('dark', `var(--diff-${kind})`, token('dark', '--code-bg'))!)).toBeGreaterThanOrEqual(4.5)
      for (const colour of ['#267F99', '#098658']) expect(contrast(colour, drawn('light', `var(--diff-${kind})`, token('light', '--code-bg'))!)).toBeGreaterThanOrEqual(4.1)
    }
  })

  it('Map tags and state pills read at 4.5:1 on their own tint', () => {
    const low: string[] = []
    let checked = 0
    for (const theme of THEMES) {
      const panel = token(theme, '--panel')
      for (const r of rules.filter((x) => /^\.map-tag\.[ks]-[\w-]+$/.test(x.selector))) {
        const d = new Map(r.decls)
        const [fg, bg] = [hex6(valueIn(theme, d.get('color')!)), drawn(theme, d.get('background')!, panel)]
        checked++
        if (!fg || !bg || contrast(fg, bg) < 4.5) low.push(`${r.selector} ${theme} ${fg && bg ? contrast(fg, bg).toFixed(2) : 'unreadable value'}`)
      }
      // A state pill: its role word in the role colour, on the pill's fill (its own, or the 12% mix every pill starts with).
      const pill = rule('.map-state', 'background')!
      const lit = rule('.map-state.on, .map-state.play', 'background')!
      for (const r of rules.filter((x) => /^\.map-state\.r-\w+$/.test(x.selector))) {
        const d = new Map(r.decls)
        const role = d.get('--role')!
        const fill = drawn(theme, d.get('background') ?? pill.replace('var(--role)', role), panel)
        const word = hex6(valueIn(theme, role))
        checked++
        if (!fill || !word || contrast(word, fill) < 4.5) low.push(`${r.selector} ${theme} ${fill && word ? contrast(word, fill).toFixed(2) : 'unreadable value'}`)
        // Lit (picked, or playing): the word takes the text colour on the stronger fill.
        const litFill = drawn(theme, lit.replace('var(--role)', role), panel)
        if (!litFill || contrast(token(theme, '--ink'), litFill) < 4.5) low.push(`${r.selector} lit ${theme}`)
      }
    }
    expect(rule('.map-state.on .map-state-role, .map-state.play .map-state-role', 'color')).toBe('var(--ink)')
    expect(checked).toBeGreaterThan(30)
    expect(low).toEqual([])
  })

  it('every colour the terminal prints with reads at 4.5:1 on its background', () => {
    const text = Object.entries(TERM_TOKENS).filter(([k]) => !['background', 'cursorAccent', 'selectionBackground'].includes(k))
    expect(text.length).toBeGreaterThanOrEqual(16)
    const low = text.flatMap(([name, t]) => THEMES.map((theme) => [name, theme, contrast(token(theme, t), token(theme, TERM_TOKENS.background))] as const)).filter(([, , r]) => r < 4.5)
    expect(low).toEqual([])
    expect(rule('.term-host', 'background')).toBe('var(--well)')
    expect(rule('.bottom', 'background')).toBe('var(--well)')
  })
})

// Visual blocks (SIGNOFF-61): their own stylesheet, measured without a list to keep.
describe('visual blocks: contrast', () => {
  it('every text colour of the blocks’ stylesheet reads at 4.5:1 on the sheet a block is drawn on, in both themes', () => {
    const pairs = blockPairs(rules)
    expect(pairs.length).toBeGreaterThan(45)
    expect(pairs.every((p) => p.file === BLOCK_CSS)).toBe(true)
    expect(pairs.find((p) => p.selector === '.vb-ln i')?.fill).toBe('var(--code-bg)') // line numbers sit on the code
    const low: string[] = []
    for (const p of pairs) for (const theme of THEMES) {
      const ratio = pairContrast(tokens[theme], p.fill, p.text)
      if (ratio === null || ratio < 4.5) low.push(`${p.selector} on ${p.fill} ${theme} ${ratio === null ? 'not a plain colour' : ratio.toFixed(2)}`)
    }
    expect(low).toEqual([])
    // A rule with a fill of its own is measured with the other fills, not here.
    expect(pairs.some((p) => p.selector === '.vb-badge')).toBe(false)
    expect(fillPairs(rules).some((p) => p.selector === '.vb-badge')).toBe(true)
  })
  it('the blocks set no colour of their own: every colour is a token', () => {
    const css = readFileSync(join(assets, BLOCK_CSS), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
    expect(css.match(/#[0-9a-fA-F]{3,8}\b|\b(?:rgb|hsl)a?\(/g)).toBeNull()
  })
  it('chart series: six colours in both themes, each 3:1 on a card, neighbours told apart', () => {
    for (const theme of THEMES) {
      const series = [1, 2, 3, 4, 5, 6].map((n) => token(theme, `--chart-${n}`))
      expect(new Set(series).size).toBe(6)
      for (const [i, c] of series.entries()) expect(contrast(c, token(theme, '--sheet')), `${theme} chart-${i + 1}`).toBeGreaterThanOrEqual(3)
    }
  })
})

describe('look, part two: motion and focus', () => {
  it('every animation is switched off under prefers-reduced-motion', () => {
    const selectors = (r: CssRule): string[] => r.selector.split(',').map((x) => x.trim())
    const reduced = (r: CssRule): boolean => r.media.some((m) => m.includes('prefers-reduced-motion'))
    const off = new Set(rules.filter((r) => reduced(r) && new Map(r.decls).get('animation') === 'none').flatMap(selectors))
    const animated = rules.filter((r) => !reduced(r) && !r.media.some((m) => m.startsWith('@keyframes'))).filter((r) => { const a = new Map(r.decls).get('animation'); return !!a && a !== 'none' }).flatMap(selectors)
    expect(animated.length).toBeGreaterThanOrEqual(10)
    expect(animated.filter((x) => !off.has(x))).toEqual([])
    // The stamp is the one overshoot, 320 ms; durations go to 0 with reduced motion.
    expect(light.get('--dur-stamp')).toBe('320ms')
    expect(otherRoot.get('--dur-stamp')).toBe('0ms')
    expect(rule('.stamp.land', 'animation')).toBe('stamp-land var(--dur-stamp) var(--ease-stamp) 180ms both')
  })

  it('no control loses its focus ring', () => {
    // outline: none is allowed only where another ring replaces it.
    const noRing = rules.filter((r) => { const o = new Map(r.decls).get('outline'); return o === 'none' || o === '0' }).map((r) => r.selector)
    expect(noRing.sort()).toEqual(['.composer textarea', '.goto-peek', '.palette input'])
    // The chat box: the ring is drawn on the box around the text.
    expect(rule('.composer-box:has(textarea:focus-visible)', 'border-color')).toBe('var(--focus)')
    expect(rule(':focus-visible', 'outline')).toBe('2px solid var(--focus)')
  })
})

