// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { join } from '../path'
import { readFileSync } from 'fs'
import { createRequire } from 'module'
import { describe, expect, it } from 'vitest'
import { colourDistance, contrast, parseColour, toHex } from '../colour'
import { parseCss, themeTokens } from '../css-tokens'
import { appliedLook, COLOUR_TOKENS, EDITOR_THEMES, LOOK_ATTRS, LOOK_MAX_BYTES, LOOK_VARS, lookText, MONO_FONTS, parseLook, PLAIN_APPLIED, PLAIN_LOOK, SIZE_TOKENS, tokenValue, UI_FONTS, writableAttr, writableVar, type Look } from '../look'

// SIGNOFF-61: a look is data. What a look file may hold, and what is refused with a reason.
const file = (over: Record<string, unknown> = {}): string => JSON.stringify({ look: 1, name: 'Dusk', base: 'both', ...over })
const problems = (text: string): string[] => {
  const r = parseLook(text)
  return r.ok ? [] : r.problems
}
const good = (text: string): Look => {
  const r = parseLook(text)
  if (!r.ok) throw new Error(r.problems.join('\n'))
  return r.look
}

describe('colours as data', () => {
  it('reads hex, rgb, hsl and oklch literals and writes hex', () => {
    const hex = (s: string): string | null => {
      const c = parseColour(s)
      return c && toHex(c)
    }
    expect(['#fc3', '#FFCC33', 'rgb(255, 204, 51)', 'rgb(255 204 51)', 'rgb(100% 80% 20%)', 'hsl(45, 100%, 60%)', 'hsl(45deg 100% 60%)'].map(hex)).toEqual(Array(7).fill('#FFCC33'))
    expect(hex('#FFC53D80')).toBe('#FFC53D80')
    expect(hex('rgb(255 204 51 / 50%)')).toBe('#FFCC3380')
    expect(hex('rgba(0, 0, 0, 0.5)')).toBe('#00000080')
    expect([hex('oklch(1 0 0)'), hex('oklch(0 0 0)'), hex('oklch(100% 0 0)')]).toEqual(['#FFFFFF', '#000000', '#FFFFFF'])
    // sRGB red is oklch(0.628 0.2577 29.23); a colour outside sRGB is clipped, never refused.
    expect(colourDistance(hex('oklch(0.628 0.2577 29.23)')!, '#FF0000')).toBeLessThan(0.005)
    expect(hex('oklch(0.7 0.5 150)')).toMatch(/^#[0-9A-F]{6}$/)
  })
  it('reads nothing else as a colour', () => {
    for (const s of ['', 'red', 'transparent', 'currentColor', 'inherit', '#12', '#12345', '#gggggg', 'rgb(1 2)', 'rgb(1 2 3 4 5)', 'hsl(10 20 30)', 'rgb(var(--x) 0 0)', 'color-mix(in srgb, red, blue)',
      'rgb(0 0 0) url(x)', 'rgb(calc(1) 0 0)', 'oklch(from red l c h)', 'light-dark(#fff, #000)', '#fff;', 'rgb(0 0 0 / 1 / 1)', '#' + 'f'.repeat(70)]) expect(parseColour(s), s).toBeNull()
  })
  it('measures contrast as WCAG does, and distance as 0 for the same colour', () => {
    expect(contrast('#000000', '#FFFFFF')).toBeCloseTo(21, 5)
    expect(contrast('#FFC53D', '#1F1600')).toBeGreaterThan(11)
    expect(colourDistance('#FFC53D', '#FFC53D')).toBe(0)
    expect(colourDistance('#000000', '#FFFFFF')).toBeCloseTo(1, 2)
  })
})

describe('a look file', () => {
  it('with only the required keys is the house look under another name: every other field has its default', () => {
    expect(good(file())).toEqual({ ...PLAIN_LOOK, name: 'Dusk', author: '', description: '' })
    expect(appliedLook(good(file()))).toEqual(PLAIN_APPLIED)
    expect(PLAIN_APPLIED.vars).toEqual({ light: {}, dark: {} })
    expect(Object.values(PLAIN_APPLIED.attrs)).toEqual(Array(LOOK_ATTRS.length).fill(null))
  })
  it('a full look is read, and its colours and sizes are written back by the app', () => {
    const look = good(file({
      author: 'Asha', description: 'Evening.', base: 'both',
      tokens: { dark: { page: 'rgb(16 20 16)', brand: 'hsl(45, 100%, 60%)', mark: '#ffc53d59', 'r-2': '10px' }, light: { ink: '#123' } },
      fonts: { ui: 'rounded', mono: 'Menlo' }, density: 'compact', rail: { labels: false }, corners: 'round', accentStyle: 'dot',
      editorTheme: { dark: 'Dark 2026' }, panels: { waitingDock: 'top' }
    }))
    expect(look.tokens).toEqual({ dark: { page: '#101410', brand: '#FFCC33', mark: '#FFC53D59', 'r-2': '10px' }, light: { ink: '#112233' } })
    const a = appliedLook(look)
    expect(a.vars.dark).toMatchObject({ '--page': '#101410', '--brand': '#FFCC33', '--r-2': '10px', '--r-1': '6px', '--sp-4': '6px', '--font-ui': UI_FONTS.rounded, '--font-mono': MONO_FONTS.Menlo })
    expect(a.vars.light).toMatchObject({ '--ink': '#112233', '--r-2': '12px', '--font-ui': UI_FONTS.rounded })
    expect(a.vars.light['--page']).toBeUndefined()
    expect(a.attrs).toEqual({ 'data-look-density': 'compact', 'data-look-corners': 'round', 'data-look-accent': 'dot', 'data-look-rail': 'icons', 'data-look-dock': 'top', 'data-look-font': 'set', 'data-look-mono': 'set' })
    expect(a.editorTheme).toEqual({ dark: 'Dark 2026', light: null })
  })
  it('everything the app would write for a look is in the shape the window accepts', () => {
    const a = appliedLook(good(file({ tokens: { dark: { page: '#101410', mark: '#ffc53d59', 'fs-3': '12.5px' } }, fonts: { ui: 'serif', mono: 'Monaco' }, corners: 'sharp', density: 'compact', accentStyle: 'ribbon', rail: { labels: false }, panels: { waitingDock: 'top' } })))
    for (const theme of ['dark', 'light'] as const) for (const [k, v] of Object.entries(a.vars[theme])) expect(writableVar(k, v), `${k}: ${v}`).toBe(true)
    for (const k of LOOK_ATTRS) expect(writableAttr(k, a.attrs[k]!), k).toBe(true)
    expect([writableVar('--page', 'url(x)'), writableVar('--page', '#fff'), writableVar('--code-bg', '#FFFFFF'), writableVar('--font-ui', 'Comic Sans MS'), writableVar('--r-2', '1em'), writableVar('color', '#FFFFFF')]).toEqual(Array(6).fill(false))
    expect(writableAttr('data-look-density', 'huge')).toBe(false)
  })
  it('a look for one theme colours only that theme; its other choices apply in both', () => {
    const a = appliedLook(good(file({ base: 'dark', tokens: { dark: { page: '#101410' } }, corners: 'sharp', editorTheme: { dark: 'Dark+' } })))
    expect(a.vars.dark).toMatchObject({ '--page': '#101410', '--r-2': '2px' })
    expect(a.vars.light).toEqual({ '--r-1': '0px', '--r-2': '2px', '--r-3': '3px', '--r-4': '4px' })
    expect(problems(file({ base: 'dark', tokens: { light: { page: '#fff' } } }))).toEqual(['"base" is "dark", so "tokens.light" would never show. Remove it, or set "base" to "both"'])
  })

  it('refuses an unknown key at any level, saying what is allowed there', () => {
    expect(problems(file({ script: 'alert(1)' }))[0]).toMatch(/^Unknown key "script"\. A look can have: look, name, author, description, base, tokens, fonts, /)
    expect(problems(file({ tokens: { dark: {}, sepia: {} } }))).toEqual(['Unknown key "tokens.sepia". tokens can have: dark, light'])
    expect(problems(file({ rail: { labels: true, width: 20 } }))).toEqual(['Unknown key "rail.width". rail can have: labels'])
    expect(problems(file({ fonts: { ui: 'system', url: 'https://x/f.woff2' } }))).toEqual(['Unknown key "fonts.url". fonts can have: ui, mono'])
    expect(problems(file({ panels: { waitingDock: 'top', css: 'x' } }))).toEqual(['Unknown key "panels.css". panels can have: waitingDock'])
    expect(problems('{"look":1,"name":"x","base":"both","__proto__":{"a":1}}')[0]).toContain('Unknown key "__proto__"')
  })
  it('refuses a token that is not on the whitelist, and house tokens', () => {
    for (const k of ['code-bg', 'shadow-1', 'r-full', 'font-ui', 'dur-1', 'bg', 'panel', 'background', 'z-index', 'content']) {
      expect(problems(file({ tokens: { dark: { [k]: '#000' } } })), k).toEqual([`tokens.dark.${k}: unknown token. A look can set only the tokens listed in docs/looks.md`])
    }
    expect(problems(file({ tokens: { dark: { '--page': '#000' } } }))[0]).toContain('Write "page", without the dashes.')
  })
  it('refuses url(, var( and every way out of one CSS value, naming it', () => {
    const value = (v: string): string => problems(file({ tokens: { dark: { page: v } } }))[0] ?? 'ACCEPTED'
    expect(value('url(https://evil.example/x.png)')).toBe('tokens.dark.page: "url(https://evil.example/x.png)" is not allowed: a look cannot use url(')
    expect(value('var(--brand)')).toContain('a look cannot use var(')
    expect(value('#fff; background: url(x)')).toContain('a look cannot use url(')
    expect(value('#fff;')).toContain('a look cannot use ;')
    expect(value('#fff } body { display: none')).toContain('a look cannot use }')
    expect(value('expression(alert(1))')).toContain('a look cannot use expression')
    expect(value('EXPRESSION(1)')).toContain('a look cannot use expression')
    expect(value('@import "x.css"')).toContain('a look cannot use @import')
    expect(value('red /* */')).toContain('a look cannot use /*')
    expect(value('#fff\\9')).toContain('a look cannot use \\')
    expect(value('</style><script>')).toContain('a look cannot use <')
    expect(value('image-set("x.png" 1x)')).toContain('is not a colour')
    expect(value('rgb(0 0 0) , red')).toContain('is not a colour')
  })
  it('refuses a bad colour, a see-through colour and a size out of range', () => {
    expect(problems(file({ tokens: { dark: { page: 'banana' } } }))).toEqual(['tokens.dark.page: "banana" is not a colour. Use hex, rgb(), hsl() or oklch()'])
    expect(problems(file({ tokens: { dark: { page: 12 } } }))).toEqual(['tokens.dark.page: 12 is not text'])
    expect(problems(file({ tokens: { dark: { sheet: '#00000080' } } }))).toEqual(['tokens.dark.sheet: "#00000080" is see-through. Only "mark" may be; use a solid colour'])
    expect(problems(file({ tokens: { dark: { 'r-2': '99px' } } }))).toEqual(['tokens.dark.r-2: "99px" is outside 0px to 16px'])
    expect(problems(file({ tokens: { dark: { 'r-2': '1em' } } }))[0]).toContain('is not a size')
    expect(problems(file({ tokens: { dark: { 'fs-3': 'calc(100px)' } } }))[0]).toContain('is not a size')
    expect(tokenValue('fs-3', '13px')).toEqual({ value: '13px' })
  })
  it('refuses a file over 64 KB before reading it as JSON', () => {
    const big = file({ description: 'x'.repeat(LOOK_MAX_BYTES) })
    expect(problems(big)).toEqual(['This is 65 KB. A look can be at most 64 KB'])
    expect(problems('{' + ' '.repeat(LOOK_MAX_BYTES))).toEqual(['This is 65 KB. A look can be at most 64 KB'])
  })
  it('refuses what is not a look, a wrong version, and missing or wrong fields', () => {
    expect(problems('not json')[0]).toMatch(/^This is not JSON: /)
    expect(problems('[1]')).toEqual(['A look must be a JSON object: { "look": 1, "name": … }'])
    expect(problems(file({ look: 2 }))).toEqual(['"look" must be 1 (the format version); this says 2'])
    expect(problems(JSON.stringify({ look: 1 }))).toEqual(['"name" must be text, and not empty', '"base" is missing: say which themes this look colours, one of "dark", "light", "both"'])
    expect(problems(file({ name: 'a\nb' }))).toEqual(['"name" must be one line of plain text'])
    expect(problems(file({ name: 'x'.repeat(61) }))).toEqual(['"name" is 61 characters; at most 60'])
    expect(problems(file({ base: 'sepia' }))).toEqual(['"base" must be one of "dark", "light", "both"; this says "sepia"'])
    expect(problems(file({ density: 'tiny', corners: 'spiky', accentStyle: 'star' }))).toHaveLength(3)
    expect(problems(file({ fonts: { ui: 'Comic Sans MS' } }))[0]).toMatch(/^"fonts.ui" must be one of "system", "rounded", /)
    expect(problems(file({ fonts: { mono: "x', url(https://x)" } }))[0]).toContain('"fonts.mono" must be one of')
    expect(problems(file({ rail: { labels: 'yes' } }))).toEqual(['"rail.labels" must be true or false; this says "yes"'])
    expect(problems(file({ editorTheme: { dark: 'Light Modern' } }))[0]).toContain('"editorTheme.dark" must be one of "Dark Modern"')
    expect(problems(file({ editorTheme: { dark: 'My Add-on Theme' } }))[0]).toContain('"editorTheme.dark" must be one of')
    expect(problems(file({ panels: { waitingDock: 'left' } }))).toEqual(['"panels.waitingDock" must be one of "bottom", "top"; this says "left"'])
    expect(problems(file({ tokens: [] }))).toEqual(['"tokens" must be an object'])
  })
  it('lists every problem, up to 20', () => {
    expect(problems(file({ look: 3, base: 'x', nope: 1, tokens: { dark: { page: 'url(x)', zzz: '#000' } } }))).toHaveLength(5)
    const many = Object.fromEntries(COLOUR_TOKENS.map((t) => [t, 'nope']))
    const got = problems(file({ tokens: { dark: many } }))
    expect(got).toHaveLength(21)
    expect(got[20]).toBe(`…and ${COLOUR_TOKENS.length - 20} more`)
  })
  it('written out and read back is the same look', () => {
    const look = good(file({ author: 'Asha', tokens: { dark: { page: '#101410', mark: '#FFC53D59' }, light: { ink: '#112233', 'sp-4': '6px' } }, fonts: { ui: 'serif', mono: 'Monaco' }, density: 'compact', rail: { labels: false }, corners: 'sharp', accentStyle: 'ribbon', editorTheme: { light: 'Light+' }, panels: { waitingDock: 'top' } }))
    expect(good(lookText(look))).toEqual(look)
    expect(lookText(good(lookText(look)))).toBe(lookText(look))
    expect(good(lookText(PLAIN_LOOK))).toEqual(PLAIN_LOOK)
  })
})

describe('the whitelist', () => {
  const css = readFileSync(join(__dirname, '../../renderer/src/assets/main.css'), 'utf8')
  const tokens = themeTokens(parseCss('main.css', css))
  it('names only tokens main.css sets; each colour is a solid hex in both themes (mark alone has alpha)', () => {
    for (const t of COLOUR_TOKENS) {
      for (const theme of ['light', 'dark'] as const) expect(tokens[theme][`--${t}`], `${t} ${theme}`).toMatch(t === 'mark' ? /^#[0-9A-F]{8}$/i : /^#[0-9A-F]{6}$/i)
    }
    expect(COLOUR_TOKENS).toHaveLength(41)
    expect(new Set(COLOUR_TOKENS).size).toBe(COLOUR_TOKENS.length)
  })
  it('each size token is set in main.css, in px, inside its own range', () => {
    for (const [t, [min, max]] of Object.entries(SIZE_TOKENS)) {
      const now = Number(/^(\d+)px$/.exec(tokens.light[`--${t}`] ?? '')?.[1])
      expect(now >= min && now <= max, `${t}: ${tokens.light[`--${t}`]} in ${min}..${max}`).toBe(true)
    }
  })
  it('the font stacks: the system ones are main.css\'s own; none names a file, a URL or a remote font', () => {
    expect(UI_FONTS.system).toBe(tokens.light['--font-ui'])
    expect(MONO_FONTS.system).toBe(tokens.light['--font-mono'])
    for (const stack of [...Object.values(UI_FONTS), ...Object.values(MONO_FONTS)]) expect(stack).toMatch(/^[A-Za-z' ,-]+$/)
  })
  it('house tokens are not on it: code background, shadows, motion, the full radius, the aliases', () => {
    for (const t of ['--code-bg', '--shadow-1', '--shadow-2', '--shadow-3', '--r-full', '--dur-1', '--ease-out', '--bg', '--panel', '--warn', '--k-job']) {
      expect(tokens.light[t], t).toBeDefined()
      expect(LOOK_VARS, t).not.toContain(t)
    }
    expect(LOOK_VARS).toHaveLength(COLOUR_TOKENS.length + Object.keys(SIZE_TOKENS).length + 2)
  })
  it('the editor themes are ones the app ships, of the right kind', () => {
    const req = createRequire(import.meta.url)
    const shipped = (JSON.parse(readFileSync(req.resolve('@codingame/monaco-vscode-theme-defaults-default-extension/resources/package.json'), 'utf8')) as { contributes: { themes: { id?: string; label: string; uiTheme: string }[] } }).contributes.themes
    const kind = new Map(shipped.map((t) => [t.id ?? t.label, t.uiTheme]))
    expect(EDITOR_THEMES.dark.map((t) => kind.get(t))).toEqual(Array(EDITOR_THEMES.dark.length).fill('vs-dark'))
    expect(EDITOR_THEMES.light.map((t) => kind.get(t))).toEqual(Array(EDITOR_THEMES.light.length).fill('vs'))
  })
})
