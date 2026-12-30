// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { join } from '../../shared/path'
import { readdirSync, readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'
import { linesOf } from '../addon-frame/bootstrap.js'
import {
  ADDON_EVENT_NAMES, cardLines, decisionFor, eventFor, FRAME_LAYER_Z_INDEX, FRAME_METHODS, iconResult, MAX_CARD_LINE_CHARS, MAX_CARD_LINES, MAX_MESSAGE_BYTES, MAX_SVG_CHARS, measure, NOT_PLAIN,
  parseFrameMessage, RATE_LIMIT, RateLimiter
} from '../../renderer/src/addons/frame-protocol'
import { fakeEl } from './addon-frame-rig'

// SIGNOFF-61: what the app's page accepts from an add-on's frame. Everything else is refused before it is used.
const reason = (raw: unknown): string => { const p = parseFrameMessage(raw); return p.ok ? 'ok' : `${p.fatal ? 'FATAL ' : ''}${p.reason}` }
const call = (m: unknown, a: unknown, n: unknown = 1): unknown => ({ t: 'call', n, m, a })

describe('messages from a frame', () => {
  it('takes each known call with well-formed arguments, as it is', () => {
    const good: [string, unknown[]][] = [
      ['commands.register', [1, 'my.hi', 'Mine: hi']], ['keys.bind', [2, 'cmd+shift+h', 'my.hi']], ['views.registerSide', [3, { id: 'v', title: 'View' }]],
      ['settings.set', ['key', { any: ['json', 1, null] }]], ['settings.set', ['key', undefined]], ['events.on', [4, 'fileOpened']],
      ['fileIcons.register', [5]], ['fileIcons.registerTheme', [6, { iconDefinitions: {} }, 'signoff-addon://me/h/icons/']], ['fileIcons.useBuiltinTheme', [7, 'seti']],
      ['editor.registerTheme', [8, 'Dark', { colors: {} }, 'dark']], ['editor.registerTheme', [9, 'Plain', {}, null]],
      ['editor.registerLanguage', [10, { id: 'toml', extensions: ['.toml'], textmate: { scopeName: 'source.toml', grammar: {} }, monarch: { tokenizer: { root: [[/\d+/, 'number']] } } }]],
      ['decisions.registerCardSection', [11]], ['card.update', [11, 'T/1', [{ kind: 'text', text: 'x' }]]],
      ['files.read', ['/repo', 'a.ts']], ['process.checkLanguageServers', []], ['dispose', [1]]
    ]
    expect(good.map(([m]) => m).filter((m, i, all) => all.indexOf(m) === i).sort()).toEqual([...FRAME_METHODS].sort())
    for (const [m, a] of good) expect(parseFrameMessage(call(m, a)), m).toMatchObject({ ok: true, msg: { t: 'call', n: 1, m, a } })
    for (const t of ['ready', 'pong', 'stopped']) expect(parseFrameMessage({ t })).toEqual({ ok: true, msg: { t }, size: 8 + 2 + t.length * 2 })
    expect(parseFrameMessage({ t: 'error', e: 'x'.repeat(900) })).toMatchObject({ ok: true, msg: { t: 'error', e: 'x'.repeat(500) } })
    expect(parseFrameMessage({ t: 'failed', e: { not: 'text' } })).toMatchObject({ ok: true, msg: { t: 'failed', e: 'an error it did not describe' } })
    expect(parseFrameMessage({ t: 'iconsDone', n: 3, r: [null, { svg: '<svg/>' }] })).toMatchObject({ ok: true, msg: { t: 'iconsDone', n: 3, r: [null, { svg: '<svg/>' }] } })
  })

  it('refuses what is malformed: no type, no number, not a list, an unknown type', () => {
    for (const raw of [null, undefined, 1, 'call', [], {}, { t: 1 }, { n: 1, m: 'dispose', a: [1] }]) expect(reason(raw), JSON.stringify(raw)).toBe('a message without a type')
    expect(reason({ t: 'eval', code: 'x' })).toBe('unknown message type eval')
    for (const n of [0, -1, 1.5, '1', null, NaN, Infinity, 2 ** 60]) expect(reason(call('dispose', [1], n)), String(n)).toBe('a call without a number')
    expect(reason(call('dispose', { 0: 1 }))).toBe('dispose: arguments must be a list')
    expect(reason(call('dispose', 'x'))).toBe('dispose: arguments must be a list')
    expect(reason({ t: 'iconsDone', n: 1, r: 'x' })).toBe('a malformed icon answer')
    expect(reason({ t: 'iconsDone', n: 1, r: new Array(201).fill(null) })).toBe('a malformed icon answer')
  })

  it('refuses a method that is not on the list, however it is spelled', () => {
    for (const m of ['terminal.spawnShell', 'chat.answer', 'board.answer', 'addons.approve', 'addons.review', 'process.spawn', 'files.write', 'window.api', '__proto__', 'constructor', 'toString', 'Files.Read', ' files.read', 'files.read\0', '']) {
      expect(reason(call(m, [])), m).toBe(`unknown method ${m.slice(0, 60)}`)
    }
    // Not text at all, including an object that cannot even be turned into text: refused, never thrown.
    for (const m of [null, 1, ['files.read'], { toString: 'files.read' }]) expect(reason(call(m, []))).toBe('unknown method (object)'.replace('object', typeof m))
    // The answer names the call, so the frame's promise for it is rejected.
    expect(parseFrameMessage(call('nope', [], 7))).toMatchObject({ ok: false, reason: 'unknown method nope', fatal: false, n: 7 })
  })

  it('refuses wrong arguments for a known method', () => {
    const bad: [string, unknown[], string][] = [
      ['commands.register', [1, 'id'], 'commands.register needs an id and a title (text, not too long)'],
      ['commands.register', [1, 'id', 'T'.repeat(121)], 'commands.register needs an id and a title (text, not too long)'],
      ['commands.register', ['1', 'id', 'T'], 'commands.register needs an id and a title (text, not too long)'],
      ['commands.register', [1, 'id', { toString: 'T' }], 'commands.register needs an id and a title (text, not too long)'],
      ['keys.bind', [1, 'cmd+k'], 'keys.bind needs a chord and a command id'],
      ['views.registerSide', [1, { id: 'v', title: 'V', render: 'x' }, 'extra'], 'views.registerSide needs an id and a title'],
      ['views.registerSide', [1, { id: 'v' }], 'views.registerSide needs an id and a title'],
      ['settings.set', [1, 2], 'settings.set needs a key'],
      ['events.on', [1, 'keydown'], 'events.on needs one of the events sessionStarted, turnEnded, reviewPosted, fileOpened'],
      ['fileIcons.registerTheme', [1, 'theme', 'signoff-addon://me/'], 'fileIcons.registerTheme needs a theme object and your asset folder URL'],
      ['editor.registerTheme', [1, 'N', {}, 'both'], 'editor.registerTheme needs a name, a theme object and use: "dark" or "light"'],
      ['editor.registerLanguage', [1, { id: 'x', extensions: '.x' }], 'editor.registerLanguage needs a language: extensions must be a list of file endings'],
      ['editor.registerLanguage', [1, { id: 'x', extensions: [], textmate: { grammar: {} } }], 'editor.registerLanguage needs a language: textmate needs a scopeName and a grammar object'],
      ['card.update', [1, 'T/1', 'lines'], 'card.update needs a section, a card and lines'],
      ['files.read', ['/repo'], 'files.read needs a root and a path'],
      ['files.read', ['/repo', 'a.ts', 'other-addon'], 'files.read needs a root and a path'],
      ['files.read', ['/repo', { path: 'a.ts' }], 'files.read needs a root and a path'],
      ['process.checkLanguageServers', ['other-addon'], 'process.checkLanguageServers takes nothing'],
      ['dispose', [], 'dispose needs what to dispose']
    ]
    for (const [m, a, why] of bad) expect(reason(call(m, a)), `${m} ${JSON.stringify(a)}`).toBe(why)
  })

  it('refuses an oversized message outright, and anything that is not plain data', () => {
    expect(MAX_MESSAGE_BYTES).toBe(4 * 1024 * 1024)
    const big = 'x'.repeat(MAX_MESSAGE_BYTES / 2 + 1) // two bytes a character, as it sits in memory
    expect(reason(call('settings.set', ['k', big]))).toBe('FATAL a message larger than 4 MB')
    expect(reason({ t: 'error', e: big })).toBe('FATAL a message larger than 4 MB')
    expect(reason(call('settings.set', ['k', new Array(600_000).fill(1)]))).toBe('FATAL a message larger than 4 MB')
    // Many small strings, and nesting without end.
    expect(reason(call('settings.set', ['k', Object.fromEntries(Array.from({ length: 200_000 }, (_, i) => [`key${i}`, 'value']))]))).toBe('FATAL a message larger than 4 MB')
    let deep: unknown = 1
    for (let i = 0; i < 100; i++) deep = [deep]
    expect(reason(call('settings.set', ['k', deep]))).toBe('FATAL a message larger than 4 MB')
    expect(measure('abcd')).toBe(8)
    expect(measure({ a: [1, 'xy', null, true] }, 1000)).toBe(8 + 2 + 8 + 8 + 4 + 4 + 4)
    for (const v of [new Map([[1, 2]]), new Set([1]), new Date(0), new Uint8Array(4), new ArrayBuffer(4), 10n, () => 1, Symbol('x'), new (class X { a = 1 })()]) {
      expect(measure(v), String(v)).toBe(NOT_PLAIN)
      expect(reason(call('settings.set', ['k', v]))).toBe('only plain data can be sent to the app (no Map, Set, Date, binary data)')
    }
  })

  it('without board.read an event and a card keep their ids and timing, and lose what they say', () => {
    expect(eventFor('sessionStarted', { session: 's1', title: 'Secret project' }, false)).toEqual({ session: 's1', title: null })
    expect(eventFor('fileOpened', { root: '/Users/me/shop', path: 'a.ts' }, false)).toEqual({ root: '', path: '' })
    expect(eventFor('turnEnded', { session: 's1' }, false)).toEqual({ session: 's1' })
    expect(eventFor('reviewPosted', { review: 'R-1', session: null }, false)).toEqual({ review: 'R-1', session: null })
    const d = { id: 'T/1', question: 'Q?', options: ['A', 'B'], status: 'open', session: 's1', answer: 'A' }
    expect(decisionFor(d, false)).toEqual({ id: 'T/1', question: '', options: [], status: 'open', session: 's1', answer: null })
    // With it: as they are.
    expect([eventFor('sessionStarted', { session: 's1', title: 'T' }, true), eventFor('fileOpened', { root: '/r', path: 'a.ts' }, true), decisionFor(d, true)]).toEqual([{ session: 's1', title: 'T' }, { root: '/r', path: 'a.ts' }, d])
    // Every event name is handled: a new one must be looked at here before it reaches an add-on.
    expect([...ADDON_EVENT_NAMES].sort()).toEqual(['fileOpened', 'reviewPosted', 'sessionStarted', 'turnEnded'])
  })

  it('card lines are text, cut to size; markup stays text; anything else is dropped', () => {
    expect(cardLines([{ kind: 'heading', text: 'Risk' }, { kind: 'html', text: '<b onclick=x>hi</b>' }, { kind: 'text' }, { text: '   ' }, 'x', null, { kind: 'code', text: 'y'.repeat(999) }]))
      .toEqual([{ kind: 'heading', text: 'Risk' }, { kind: 'text', text: '<b onclick=x>hi</b>' }, { kind: 'code', text: 'y'.repeat(MAX_CARD_LINE_CHARS) }])
    expect(cardLines(Array.from({ length: 50 }, (_, i) => ({ kind: 'item', text: `line ${i}` })))).toHaveLength(MAX_CARD_LINES)
    expect([cardLines('x'), cardLines(null), cardLines({ 0: { text: 'x' } })]).toEqual([[], [], []])
  })

  it('the frame reads an element as lines by its children: headings, code, items, text', () => {
    const el = fakeEl()
    const child = (tag: string, text: string, kids: ReturnType<typeof fakeEl>[] = []): ReturnType<typeof fakeEl> => { const n = fakeEl(tag); n.textContent = text; n.append(...kids); return n }
    el.textContent = '  only   text\n here '
    expect(linesOf(el)).toEqual([{ kind: 'text', text: 'only text here' }])
    el.append(child('h2', 'Title'), child('p', 'Words'), child('pre', 'code()'), child('ul', '', [child('li', 'one'), child('li', 'two')]), child('script', 'alert(1)'), child('div', '   '))
    expect(linesOf(el)).toEqual([
      { kind: 'heading', text: 'Title' }, { kind: 'text', text: 'Words' }, { kind: 'code', text: 'code()' }, { kind: 'item', text: 'one' }, { kind: 'item', text: 'two' }, { kind: 'text', text: 'alert(1)' }
    ])
    const many = fakeEl()
    many.append(...Array.from({ length: 40 }, (_, i) => child('p', `${i} ${'z'.repeat(400)}`)))
    expect([linesOf(many).length, linesOf(many)[0].text.length]).toEqual([MAX_CARD_LINES, MAX_CARD_LINE_CHARS])
    expect([linesOf(null), linesOf({})]).toEqual([[], []])
  })

  it('a file icon answer is inline SVG or a URL of bounded size, else nothing', () => {
    expect([iconResult({ svg: '<svg/>' }), iconResult({ url: 'data:image/png;base64,AA' }), iconResult({ svg: 1, url: 'u' })]).toEqual([{ svg: '<svg/>' }, { url: 'data:image/png;base64,AA' }, { url: 'u' }])
    expect([iconResult(null), iconResult('x'), iconResult({}), iconResult({ svg: 'x'.repeat(MAX_SVG_CHARS + 1) }), iconResult({ html: '<img>' })]).toEqual([null, null, null, null, null])
  })
})

describe('the rate limit', () => {
  it('lets a burst through, then the steady rate; more is throttled, and a flood is named', () => {
    expect(RATE_LIMIT).toEqual({ burst: 600, perSecond: 200, floodDrops: 2000 })
    const cfg = { burst: 5, perSecond: 2, floodDrops: 3 }
    const l = new RateLimiter(0, cfg)
    expect(Array.from({ length: 7 }, () => l.take(0))).toEqual(['ok', 'ok', 'ok', 'ok', 'ok', 'throttled', 'throttled'])
    // Half a second later: one more.
    expect([l.take(500), l.take(500)]).toEqual(['ok', 'throttled'])
    // Still pushing: the fourth drop in a row without a quiet moment is a flood.
    expect(l.take(500)).toBe('flood')
    // It went quiet long enough to refill: earlier drops are forgiven.
    expect(Array.from({ length: 7 }, () => l.take(60_000))).toEqual(['ok', 'ok', 'ok', 'ok', 'ok', 'throttled', 'throttled'])
  })
})

describe('where frames may show', () => {
  it('the frame layer sits below every layer the app floats: menus, dialogs, notices, the cards in them', () => {
    const css = readFileSync(join(__dirname, '..', '..', 'renderer', 'src', 'assets', 'ide.css'), 'utf8')
    const rules = [...css.matchAll(/^([^{}\n]+)\{[^}]*z-index:\s*(-?\d+)/gm)].map((m) => ({ selector: m[1].trim(), z: Number(m[2]) }))
    expect(rules.length).toBeGreaterThan(5)
    // A ::before or ::after drawn behind its own element (the flag's arrow tip) is decoration, not a layer.
    const layers = rules.filter((r) => !/::(before|after)\s*$/.test(r.selector))
    expect(layers.filter((r) => r.z <= FRAME_LAYER_Z_INDEX)).toEqual([])
    expect(rules.filter((r) => r.z <= FRAME_LAYER_Z_INDEX).map((r) => r.selector)).toEqual(['.flag::before'])
    // What the app floats over its content, by name: each is above the frame layer.
    for (const floated of ['.overlay', '.dropdown', '.dropdown.floating', '.need-notices', '.tour']) expect(layers.find((r) => r.selector === floated)?.z, floated).toBeGreaterThan(FRAME_LAYER_Z_INDEX)
    // The layer and its frames are styled inline by the page, so a stylesheet (or a look) cannot raise them.
    const dom = readFileSync(join(__dirname, '..', '..', 'renderer', 'src', 'addons', 'frame-dom.ts'), 'utf8')
    expect(dom).toContain('layer.style.cssText = `position:fixed;inset:0;z-index:${FRAME_LAYER_Z_INDEX};overflow:hidden;pointer-events:none;contain:strict`')
    expect(dom).toContain("iframe.setAttribute('sandbox', 'allow-scripts')")
    expect(dom).not.toMatch(/allow-same-origin|allow-top-navigation|allow-popups|allow-forms|allow-modals/)
  })

  // Looks (shared/look.ts) own the page's tokens: a short list of CSS variables, each checked by the contrast gate.
  // Add-ons, data-only ones included, have no path to them: nothing in the add-on code of the page writes a CSS
  // variable or a stylesheet, and what an add-on's editor theme or icon theme carries goes to the editor and to
  // checked literals (icon-theme.ts glyphColour, glyphSize).
  it('nothing an add-on contributes can set one of the page\'s tokens', () => {
    const dir = join(__dirname, '..', '..', 'renderer', 'src', 'addons')
    for (const f of readdirSync(dir).filter((n) => /\.tsx?$/.test(n) && n !== 'frame-harness-page.ts')) {
      const code = readFileSync(join(dir, f), 'utf8').replace(/\/\/.*$/gm, '')
      expect(code, f).not.toMatch(/setProperty\(|insertRule\(|adoptedStyleSheets|createElement\('style'\)|innerHTML|dangerouslySetInnerHTML|documentElement\.style/)
    }
    // The one place add-on data meets a style: an icon's colour and size, after the checks above.
    const parts = readFileSync(join(dir, 'AddonParts.tsx'), 'utf8')
    expect(parts.match(/style=\{\{[^}]*\}\}/g)).toEqual(['style={{ fontFamily: view.font, color: view.color, fontSize: view.size }}'])
    // And no rule of the app's stylesheets reads a variable an editor theme sets (--vscode-...).
    for (const css of ['main.css', 'ide.css', 'looks.css']) expect(readFileSync(join(__dirname, '..', '..', 'renderer', 'src', 'assets', css), 'utf8'), css).not.toMatch(/var\(\s*--vscode-/)
  })

  it('the app\'s page runs no add-on script: its policy allows the add-on scheme for frames, images and fonts only', () => {
    const html = readFileSync(join(__dirname, '..', '..', 'renderer', 'index.html'), 'utf8')
    const csp = /http-equiv="Content-Security-Policy"\s+content="([^"]+)"/.exec(html)![1]
    const directive = (name: string): string => csp.split(';').map((d) => d.trim()).find((d) => d.startsWith(`${name} `)) ?? ''
    expect([directive('script-src'), directive('style-src'), directive('frame-src')]).toEqual(["script-src 'self' 'wasm-unsafe-eval'", "style-src 'self' 'unsafe-inline'", 'frame-src signoff-addon:'])
    expect(csp.split(';').filter((d) => d.includes('signoff-addon:')).map((d) => d.trim().split(' ')[0])).toEqual(['img-src', 'font-src', 'frame-src'])
    // And nothing in the page's add-on code imports a module by a URL it was given: only the app's own chunks, by name.
    for (const f of ['runtime.ts', 'window-addons.ts', 'frame-dom.ts', 'frame-broker.ts']) expect(readFileSync(join(__dirname, '..', '..', 'renderer', 'src', 'addons', f), 'utf8'), f).not.toMatch(/\bimport\((?!'\.\.\/ide\/)/)
  })
})
