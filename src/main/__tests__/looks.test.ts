// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { join, slashed } from '../../shared/path'
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from 'fs'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { currentLook, SAFE_MODE_LOOK } from '../ipc-looks'
import { BUILTIN_LOOKS, lookPath, LookStore, MAX_LOOK_FILES, readLookFile } from '../looks'
import { DEFAULTS, getSettings, saveSettings } from '../settings'
import { openStore } from '../store'
import { THEMES } from '../../shared/css-tokens'
import { DEFAULT_LOOK_ID, LOOK_ATTRS, LOOK_FILE_END, LOOK_MAX_BYTES, LOOK_VARS, lookText, parseLook, PLAIN_APPLIED, type AppliedLook } from '../../shared/look'
import { gateLook, houseOf, measureLook, tightestPair } from '../../shared/look-gate'
import { applyLook, clearLook, type LookTargets } from '../../renderer/src/looks/look-apply'
import { clear, folderFor, WINDOWS } from './any-system'

// SIGNOFF-61: looks on this computer. The shipped ones, the looks folder (path guard, no links), saving and
// sharing, which look shows, and how the window puts one on and takes it off.
// The house from the stylesheets on disk: the text look-house.ts bundles (vitest reads a stylesheet import as '').
const ASSETS = join(slashed(__dirname), '../../renderer/src/assets')
const HOUSE_CSS = ['main.css', 'ide.css', 'looks.css', 'visuals.css']
const house = houseOf(HOUSE_CSS.map((f) => ({ file: f, css: readFileSync(join(ASSETS, f), 'utf8') })))
const theHouse = (): typeof house => house
let data = ''
let dir = ''
const store = (): LookStore => new LookStore(dir, theHouse)
const file = (over: Record<string, unknown> = {}): string => JSON.stringify({ look: 1, name: 'Dusk', base: 'both', tokens: { dark: { page: '#101410' } }, ...over })
// The id of a look add() saved; throws when it was refused instead.
const idOf = (r: ReturnType<LookStore['add']>): string => {
  if (!('id' in r)) throw new Error(`refused: ${r.problems.join('; ')}`)
  return r.id
}
const drop = (name: string, text: string): void => {
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, name), text)
}

beforeEach(() => {
  data = folderFor('looks-')
  dir = join(data, 'looks')
})
afterEach(() => clear(data))

describe('the house', () => {
  it('is the tokens of main.css per theme, and the text-on-fill rules of the four stylesheets the app bundles', () => {
    expect(house.tokens.dark['--page']).toBe('#1F1F1F')
    expect(house.tokens.light['--page']).toBe('#FFFFFF')
    expect(new Set(house.fills.map((f) => f.file))).toEqual(new Set(HOUSE_CSS))
    // look-house.ts names the same four files, and refuses to hand out a house with nothing in it.
    const source = readFileSync(join(slashed(__dirname), '../look-house.ts'), 'utf8')
    for (const f of HOUSE_CSS) expect(source).toContain(`../renderer/src/assets/${f}?raw`)
    expect(source).toContain('were not bundled as text')
  })
})

describe('the looks the app ships', () => {
  it('are five, Sign Here first and the default, each from its JSON file through the same check as yours', () => {
    const { looks, ignored } = store().list()
    expect(looks.map((l) => [l.id, l.name, l.builtin])).toEqual([
      ['builtin:sign-here', 'Sign Here', true], ['builtin:ledger', 'Ledger', true], ['builtin:terminal-green', 'Terminal Green', true],
      ['builtin:blossom', 'Blossom', true], ['builtin:graphite-mono', 'Graphite Mono', true]
    ])
    expect(ignored).toEqual([])
    expect(DEFAULTS.look).toBe(DEFAULT_LOOK_ID)
    expect(looks[0].id).toBe(DEFAULT_LOOK_ID)
    expect(looks[0].applied).toEqual(PLAIN_APPLIED) // the default sets nothing
    expect(existsSync(dir)).toBe(false) // listing makes no folder
  })
  for (const b of BUILTIN_LOOKS) {
    it(`${b.stem} passes the gate in both themes`, () => {
      const e = store().get(`builtin:${b.stem}`)
      expect(e.problems).toEqual([])
      expect(e.ok).toBe(true)
      const ms = measureLook(theHouse(), e.applied!)
      for (const theme of THEMES) expect(ms.filter((m) => m.theme === theme && (m.got === null || m.got < m.min))).toEqual([])
      expect(gateLook(theHouse(), e.applied!)).toEqual([])
    })
  }
  it('the four that are not the default each colour both themes, and differ from each other', () => {
    const rest = store().list().looks.slice(1)
    for (const e of rest) {
      expect(e.look!.base).toBe('both')
      expect(Object.keys(e.look!.tokens.dark).length).toBeGreaterThan(30)
      expect(Object.keys(e.look!.tokens.light).length).toBeGreaterThan(30)
    }
    expect(new Set(rest.map((e) => e.applied!.vars.dark['--brand'])).size).toBe(4)
    expect(new Set(rest.map((e) => e.applied!.vars.dark['--page'])).size).toBe(4)
    // The range of the other choices is shown too.
    expect(new Set(rest.map((e) => e.look!.corners)).size).toBe(3)
    expect(new Set(rest.map((e) => e.look!.accentStyle)).size).toBe(3)
    expect(new Set(rest.map((e) => e.look!.density)).size).toBe(2)
    expect(rest.some((e) => !e.look!.rail.labels) && rest.some((e) => e.look!.panels.waitingDock === 'top')).toBe(true)
  })
  it('the closest pair of each, for the record', () => {
    const tight = Object.fromEntries(store().list().looks.map((e) => [e.name, tightestPair(measureLook(theHouse(), e.applied!))]))
    expect(tight).toEqual({
      'Sign Here': '4.6:1 (needs 4.5:1): Error text on its tint, light theme',
      Ledger: '3.2:1 (needs 3:1): Control borders on the sidebar, light theme',
      // Since look part two the tally's items are measured too: hovered, they sit on the hover fill.
      'Terminal Green': '4.6:1 (needs 4.5:1): "bad" text on "raise", light theme',
      Blossom: '4.5:1 (needs 4.5:1): "ok" text on "raise", light theme',
      'Graphite Mono': '4.9:1 (needs 4.5:1): Quiet text on a hovered row, dark theme'
    })
  })
  it('cannot be removed', () => {
    expect(() => store().remove('builtin:ledger')).toThrow('comes with the app and cannot be removed')
  })
})

describe('the path guard', () => {
  it('a look file is a plain name directly in the looks folder', () => {
    expect(lookPath(dir, 'dusk-2')).toBe(join(dir, 'dusk-2' + LOOK_FILE_END))
    for (const bad of ['', '..', '../x', 'a/b', '/etc/passwd', 'a\\b', 'A', 'a b', 'a.b', '.hidden', '-a', 'a\0b', 'x'.repeat(65)]) expect(() => lookPath(dir, bad), JSON.stringify(bad)).toThrow('is not a look\'s file name')
  })
  it('an id that is not builtin:<name> or user:<name> is refused everywhere', () => {
    const s = store()
    for (const id of ['user:../../etc/passwd', 'user:a/b', 'file:x', 'user:', 'ledger', 'user:A', '../x', 'builtin:../ledger']) {
      expect(() => s.get(id), id).toThrow('is not a look')
      expect(() => s.remove(id), id).toThrow('is not a look')
      expect(() => s.text(id), id).toThrow('is not a look')
    }
    expect(() => s.get(42 as unknown as string)).toThrow('is not a look')
    expect(() => s.get('user:nope')).toThrow('There is no look nope in the looks folder')
    expect(() => s.get('builtin:nope')).toThrow('This app has no look called nope')
  })
  it('a link in the folder is never followed: not listed as a look, not read by id', () => {
    const outside = join(data, 'outside.json')
    writeFileSync(outside, file({ name: 'Outside' }))
    drop('real' + LOOK_FILE_END, file({ name: 'Real' }))
    symlinkSync(outside, join(dir, 'linked' + LOOK_FILE_END))
    const { looks, ignored } = store().list()
    expect(looks.filter((l) => !l.builtin).map((l) => l.id)).toEqual(['user:real'])
    expect(ignored).toEqual([`linked${LOOK_FILE_END}: a link; looks are never read through links`])
    expect(store().get('user:linked')).toMatchObject({ ok: false, look: null, applied: null, problems: ['This file cannot be read: it is a link, and looks are never read through links'] })
    expect(() => readLookFile(join(dir, 'linked' + LOOK_FILE_END))).toThrow('it is a link')
    // Removing the link removes the link only.
    store().remove('user:linked')
    expect(readFileSync(outside, 'utf8')).toBe(file({ name: 'Outside' }))
    expect(readdirSync(dir)).toEqual(['real' + LOOK_FILE_END])
  })
  it('a looks folder that is itself a link is refused, for reading and for saving', () => {
    const elsewhere = join(data, 'elsewhere')
    mkdirSync(elsewhere)
    writeFileSync(join(elsewhere, 'x' + LOOK_FILE_END), file())
    symlinkSync(elsewhere, dir)
    expect(() => store().list()).toThrow('The looks folder is a link')
    expect(() => store().get('user:x')).toThrow('The looks folder is a link')
    expect(() => store().add(file())).toThrow('The looks folder is a link')
    expect(readdirSync(elsewhere)).toEqual(['x' + LOOK_FILE_END])
  })
  it('names what it did not read: odd file names, folders, files over the limit', () => {
    drop('My Look' + LOOK_FILE_END, file())
    drop('notes.txt', 'not a look')
    mkdirSync(join(dir, 'folder' + LOOK_FILE_END))
    drop('big' + LOOK_FILE_END, ' '.repeat(LOOK_MAX_BYTES + 1))
    drop('broken' + LOOK_FILE_END, '{ not json')
    const { looks, ignored } = store().list()
    expect(ignored).toEqual([`folder${LOOK_FILE_END}: not a plain file`, `My Look${LOOK_FILE_END}: rename it to lowercase letters, digits and dashes, or add it with Import…`])
    const mine = Object.fromEntries(looks.filter((l) => !l.builtin).map((l) => [l.id, l.problems[0]]))
    expect(mine['user:big']).toBe('This file cannot be read: it is 65 KB, and a look can be at most 64 KB')
    expect(mine['user:broken']).toMatch(/^This is not JSON: /)
    expect(Object.keys(mine)).toEqual(['user:big', 'user:broken'])
  })
  it('reads at most 200 look files and says how many it left', () => {
    mkdirSync(dir)
    for (let i = 0; i < MAX_LOOK_FILES + 3; i++) writeFileSync(join(dir, `l${String(i).padStart(3, '0')}${LOOK_FILE_END}`), file({ name: `L${i}` }))
    const { looks, ignored } = store().list()
    expect(looks.filter((l) => !l.builtin)).toHaveLength(MAX_LOOK_FILES)
    expect(ignored).toEqual(['3 more look files: only the first 200 are read'])
  })
})

describe('saving and sharing', () => {
  it('add saves a look that passes, in the app\'s own words, readable by you only', () => {
    const raw = '{"name":"Dusk",  "look":1, "base":"both", "tokens":{"dark":{"page":"rgb(16 20 16)"}}}'
    const e = store().add(raw)
    expect(e).toMatchObject({ ok: true, id: 'user:dusk', builtin: false, name: 'Dusk' })
    const path = join(dir, 'dusk' + LOOK_FILE_END)
    const saved = readFileSync(path, 'utf8')
    expect(saved).not.toBe(raw)
    expect(saved).toBe(lookText((parseLook(raw) as { look: Parameters<typeof lookText>[0] }).look))
    expect(JSON.parse(saved).tokens.dark.page).toBe('#101410')
    if (!WINDOWS) expect(statSync(path).mode & 0o777).toBe(0o600) // Windows keeps rights another way
    if (!WINDOWS) expect(statSync(dir).mode & 0o777).toBe(0o700) // Windows keeps rights another way
    expect(readdirSync(dir)).toEqual(['dusk' + LOOK_FILE_END]) // no temporary file left
  })
  it('two looks with one name get two files; a name with no letters still gets one', () => {
    const s = store()
    expect([s.add(file()), s.add(file()), s.add(file({ name: 'Dusk!!' })), s.add(file({ name: '★' }))].map(idOf)).toEqual(['user:dusk', 'user:dusk-2', 'user:dusk-3', 'user:look'])
    expect(s.list().looks.filter((l) => !l.builtin).map((l) => l.name)).toEqual(['★', 'Dusk', 'Dusk', 'Dusk!!'])
  })
  it('add refuses a look the format or the gate refuses, and writes nothing', () => {
    const s = store()
    expect(s.add(file({ tokens: { dark: { page: 'url(x)' } } }))).toMatchObject({ ok: false, look: null })
    const low = s.add(file({ tokens: { dark: { 'on-brand': '#D9A21B' } } }))
    expect(low.ok).toBe(false)
    expect(low.problems[0]).toBe('Text on Approve is 1.4:1 in the dark theme; needs 4.5:1')
    expect('id' in low).toBe(false)
    expect(s.add(42 as unknown as string).ok).toBe(false)
    expect(existsSync(dir)).toBe(false)
  })
  it('a look that passed when saved and no longer does is listed as refused, not used', () => {
    drop('old' + LOOK_FILE_END, file({ name: 'Old', tokens: { dark: { sheet: '#D0D0D0' } } }))
    const e = store().get('user:old')
    expect(e.ok).toBe(false)
    expect(e.applied).not.toBeNull() // still drawn, next to the reasons
    expect(e.problems).toContain('Text on a card is 1.3:1 in the dark theme; needs 4.5:1')
  })
  it('export then import gives the same look: the shared text is the whole look', () => {
    const s = store()
    for (const id of ['builtin:ledger', 'builtin:terminal-green', 'builtin:blossom', 'builtin:graphite-mono', 'builtin:sign-here']) {
      const text = s.text(id)
      const out = join(data, 'shared' + LOOK_FILE_END)
      writeFileSync(out, text) // Export…
      const back = idOf(s.add(readFileSync(out, 'utf8'))) // Import… then Add
      const [a, b] = [s.get(id), s.get(back)]
      expect(b.look).toEqual(a.look)
      expect(b.applied).toEqual(a.applied)
      expect(s.text(back)).toBe(text) // and Copy as text of the copy is the same text again
    }
    expect(s.list().looks).toHaveLength(10)
  })
  it('remove deletes one of your looks; the text of a broken one cannot be shared', () => {
    const s = store()
    s.add(file())
    s.remove('user:dusk')
    expect(readdirSync(dir)).toEqual([])
    expect(() => s.remove('user:dusk')).toThrow()
    drop('broken' + LOOK_FILE_END, '{}')
    expect(() => s.text('user:broken')).toThrow('broken cannot be shared')
  })
  it.skipIf(WINDOWS || process.getuid?.() === 0)('a file it cannot open is listed with the reason (root can open every file; Windows has no such file mode)', () => {
    drop('locked' + LOOK_FILE_END, file())
    chmodSync(join(dir, 'locked' + LOOK_FILE_END), 0o000)
    expect(store().get('user:locked').problems[0]).toMatch(/^This file cannot be read: EACCES/)
  })
})

describe('the look that shows', () => {
  const never = (): Promise<boolean> => Promise.resolve(false)
  it('is the chosen one when it passes', async () => {
    const s = store()
    expect(await currentLook({ looks: s, chosen: () => DEFAULT_LOOK_ID, safeMode: never })).toEqual({ id: DEFAULT_LOOK_ID, applied: PLAIN_APPLIED, problem: null })
    const c = await currentLook({ looks: s, chosen: () => 'builtin:ledger', safeMode: never })
    expect(c).toMatchObject({ id: 'builtin:ledger', problem: null })
    expect(c.applied.vars.dark['--brand']).toBe('#FF6B7D')
  })
  it('is the house look, with the reason, when the chosen one is gone, refused or not a look', async () => {
    const s = store()
    expect(await currentLook({ looks: s, chosen: () => 'user:gone', safeMode: never })).toEqual({ id: DEFAULT_LOOK_ID, applied: PLAIN_APPLIED, problem: 'Your look is not shown: There is no look gone in the looks folder' })
    drop('old' + LOOK_FILE_END, file({ name: 'Old', tokens: { dark: { sheet: '#D0D0D0' } } }))
    const c = await currentLook({ looks: s, chosen: () => 'user:old', safeMode: never })
    expect(c.id).toBe(DEFAULT_LOOK_ID)
    expect(c.applied).toEqual(PLAIN_APPLIED)
    expect(c.problem).toMatch(/^The look “Old” is not shown: Text on a card is 1\.3:1 in the dark theme/)
    expect((await currentLook({ looks: s, chosen: () => '../../x', safeMode: never })).problem).toBe('Your look is not shown: "../../x" is not a look')
  })
  it('is the house look in safe mode, whatever is chosen', async () => {
    expect(await currentLook({ looks: store(), chosen: () => 'builtin:ledger', safeMode: () => Promise.resolve(true) })).toEqual({ id: DEFAULT_LOOK_ID, applied: PLAIN_APPLIED, problem: SAFE_MODE_LOOK })
  })
  it('the setting holds an id only; anything else is refused', () => {
    const db = openStore(join(data, 'board.db'))
    expect(getSettings(db).look).toBe('builtin:sign-here')
    expect(saveSettings(db, { look: 'user:dusk-2' }).look).toBe('user:dusk-2')
    for (const bad of ['', 'dusk', 'user:../x', '/etc/passwd', 'user:A', 7 as unknown as string]) expect(() => saveSettings(db, { look: bad }), String(bad)).toThrow('bad look')
    expect(getSettings(db).look).toBe('user:dusk-2')
    db.close()
  })
})

describe('putting a look on the page', () => {
  type Fake = { vars: Map<string, string>; removed: string[]; setProperty: (n: string, v: string) => void; removeProperty: (n: string) => void }
  const style = (): Fake => {
    const vars = new Map<string, string>()
    const removed: string[] = []
    return { vars, removed, setProperty: (n, v) => void vars.set(n, v), removeProperty: (n) => { removed.push(n); vars.delete(n) } }
  }
  const page = (): { t: LookTargets; light: Fake; dark: Fake; attrs: Map<string, string> } => {
    const [light, dark, attrs] = [style(), style(), new Map<string, string>()]
    return { light, dark, attrs, t: { light, dark, root: { setAttribute: (n, v) => void attrs.set(n, v), removeAttribute: (n) => void attrs.delete(n) } } }
  }
  const applied = (id: string): AppliedLook => store().get(id).applied!

  it('sets exactly the look\'s variables, per theme, and its attributes', () => {
    const p = page()
    const look = applied('builtin:terminal-green')
    applyLook(p.t, look)
    expect(Object.fromEntries(p.dark.vars)).toEqual(look.vars.dark)
    expect(Object.fromEntries(p.light.vars)).toEqual(look.vars.light)
    expect(p.dark.vars.get('--page')).toBe('#0A0F0A')
    expect(p.light.vars.get('--page')).toBe('#F6FAF4')
    expect(Object.fromEntries(p.attrs)).toEqual({ 'data-look-density': 'compact', 'data-look-corners': 'sharp', 'data-look-rail': 'icons', 'data-look-font': 'set', 'data-look-mono': 'set' })
    for (const name of [...p.dark.vars.keys(), ...p.light.vars.keys()]) expect(LOOK_VARS, name).toContain(name)
  })
  it('every shipped look only ever writes whitelisted names', () => {
    for (const b of BUILTIN_LOOKS) {
      const p = page()
      applyLook(p.t, applied(`builtin:${b.stem}`))
      for (const name of [...p.dark.vars.keys(), ...p.light.vars.keys()]) expect(LOOK_VARS, name).toContain(name)
      for (const name of p.attrs.keys()) expect(LOOK_ATTRS as readonly string[], name).toContain(name)
    }
  })
  it('switching looks leaves nothing of the last one', () => {
    const p = page()
    applyLook(p.t, applied('builtin:terminal-green'))
    applyLook(p.t, applied('builtin:blossom'))
    expect(Object.fromEntries(p.dark.vars)).toEqual(applied('builtin:blossom').vars.dark)
    expect(Object.fromEntries(p.attrs)).toEqual({ 'data-look-corners': 'round', 'data-look-accent': 'dot', 'data-look-font': 'set' })
    applyLook(p.t, PLAIN_APPLIED) // back to the house: nothing set at all
    expect([p.dark.vars.size, p.light.vars.size, p.attrs.size]).toEqual([0, 0, 0])
  })
  it('taking a look off clears every name a look can set, in both themes, and nothing else', () => {
    const p = page()
    p.dark.vars.set('--not-a-look-var', 'kept')
    p.attrs.set('data-other', 'kept')
    applyLook(p.t, applied('builtin:ledger'))
    p.dark.removed.length = 0
    p.light.removed.length = 0
    clearLook(p.t)
    expect([...p.dark.removed].sort()).toEqual([...LOOK_VARS].sort())
    expect([...p.light.removed].sort()).toEqual([...LOOK_VARS].sort())
    expect(Object.fromEntries(p.dark.vars)).toEqual({ '--not-a-look-var': 'kept' })
    expect(Object.fromEntries(p.attrs)).toEqual({ 'data-other': 'kept' })
  })
  it('a look that sets anything else is a fault: nothing is applied and the look on the page stays', () => {
    const p = page()
    const ledger = applied('builtin:ledger')
    applyLook(p.t, ledger)
    const stray = (vars: Record<string, string>, attrs: Partial<AppliedLook['attrs']> = {}): AppliedLook => ({ ...PLAIN_APPLIED, vars: { light: {}, dark: vars }, attrs: { ...PLAIN_APPLIED.attrs, ...attrs } })
    expect(() => applyLook(p.t, stray({ '--page': 'url(https://x)' }))).toThrow('this look sets what a look may not set: --page')
    expect(() => applyLook(p.t, stray({ '--code-bg': '#000000' }))).toThrow('--code-bg')
    expect(() => applyLook(p.t, stray({ 'background-image': '#000000' }))).toThrow('background-image')
    expect(() => applyLook(p.t, stray({ '--font-ui': 'Evil, url(x)' }))).toThrow('--font-ui')
    expect(() => applyLook(p.t, stray({}, { 'data-look-density': 'huge' }))).toThrow('data-look-density')
    expect(Object.fromEntries(p.dark.vars)).toEqual(ledger.vars.dark)
  })
})
