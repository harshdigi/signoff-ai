// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { join } from '../../shared/path'
import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'
import { addonAssetUrl, fontChar, iconFor, parseIconTheme, glyphColour, glyphSize } from '../../renderer/src/addons/icon-theme'
import { AddonRegistry, fileIconView } from '../../renderer/src/addons/registry'
import { languageOf } from '../../renderer/src/ide/languages'

// SIGNOFF-59 step 4: VS Code file icon themes in the app's lists.
const family = (id: string): string => `f-${id}`
const theme = parseIconTheme({
  fonts: [{ id: 'g', src: [{ path: './g.woff', format: 'woff' }] }],
  iconDefinitions: { ts: { fontCharacter: '\\E001', fontColor: '#519aba' }, spec: { iconPath: './spec.svg' }, rb: { fontCharacter: '\\E002' }, file: { fontCharacter: '\\E003' }, dir: { iconPath: './dir.svg' }, src: { iconPath: './src.svg' }, tsLight: { fontCharacter: '\\E001', fontColor: '#000000' }, escape: { iconPath: 'signoff-addon://other/x.svg' }, web: { iconPath: 'https://example.com/x.svg' } },
  file: 'file', folder: 'dir', folderNames: { src: 'src' }, fileExtensions: { 'spec.ts': 'spec', ts: 'ts', bad: 'escape', web: 'web' }, fileNames: { gemfile: 'rb' }, languageIds: { ruby: 'rb' },
  light: { fileExtensions: { ts: 'tsLight' } }
}, addonAssetUrl('me', 'signoff-addon://me/icons/'), family)
const opts = { dark: true, languageOf }

describe('icon themes', () => {
  it('a file: whole name, then extensions longest first, then language, then the default', () => {
    expect(iconFor(theme, 'Gemfile', false, opts)).toEqual({ kind: 'glyph', char: '\uE002', font: 'f-g' })
    expect(iconFor(theme, 'src/a.spec.ts', false, opts)).toEqual({ kind: 'img', url: 'signoff-addon://me/icons/spec.svg' })
    expect(iconFor(theme, 'src/a.ts', false, opts)).toEqual({ kind: 'glyph', char: '\uE001', font: 'f-g', color: '#519aba' })
    expect(iconFor(theme, 'app/x.rb', false, opts)).toEqual({ kind: 'glyph', char: '\uE002', font: 'f-g' })
    expect(iconFor(theme, 'README', false, opts)).toEqual({ kind: 'glyph', char: '\uE003', font: 'f-g' })
  })

  it('a folder: its name, then the default; light mode asks the light section first', () => {
    expect(iconFor(theme, 'app/src', true, opts)).toEqual({ kind: 'img', url: 'signoff-addon://me/icons/src.svg' })
    expect(iconFor(theme, 'app/lib', true, opts)).toEqual({ kind: 'img', url: 'signoff-addon://me/icons/dir.svg' })
    expect(iconFor(theme, 'a.ts', false, { ...opts, dark: false })?.kind === 'glyph' && iconFor(theme, 'a.ts', false, { ...opts, dark: false })).toMatchObject({ color: '#000000' })
  })

  it('paths outside the add-on’s own folder are dropped; the base must be its own', () => {
    expect([iconFor(theme, 'x.bad', false, opts), iconFor(theme, 'x.web', false, opts)]).toEqual([{ kind: 'glyph', char: '\uE003', font: 'f-g' }, { kind: 'glyph', char: '\uE003', font: 'f-g' }]) // fall to the default
    expect(theme.fonts).toEqual([{ family: 'f-g', url: 'signoff-addon://me/icons/g.woff', format: 'woff', weight: undefined, style: undefined }])
    expect(() => addonAssetUrl('me', 'signoff-addon://other/')).toThrow('assetBaseUrl must be inside signoff-addon://me/')
    expect(addonAssetUrl('me', 'signoff-addon://me/a')('../../../x.svg')).toBe('signoff-addon://me/x.svg')
  })

  it('no icon without a default; fontChar reads the JSON escape', () => {
    const bare = parseIconTheme({ iconDefinitions: {} }, () => null, family)
    expect([iconFor(bare, 'a.ts', false, opts), fontChar('\\E00A'), fontChar('x')]).toEqual([null, '\uE00A', 'x'])
    expect(() => parseIconTheme({}, () => null, family)).toThrow('an icon theme needs iconDefinitions')
  })

  it('the Seti theme VS Code ships resolves through its languages and extensions', () => {
    const raw = JSON.parse(readFileSync(join(__dirname, '../../../node_modules/@codingame/monaco-vscode-theme-seti-default-extension/resources/vs-seti-icon-theme.json'), 'utf8')) as unknown
    const seti = parseIconTheme(raw, (p) => (p === './seti.woff' ? 'file:///seti.woff' : null), family)
    expect(seti.fonts.map((f) => f.url)).toEqual(['file:///seti.woff'])
    for (const p of ['app/models/user.rb', 'src/main.ts', 'package.json', 'README.md', 'no-extension']) expect(iconFor(seti, p, false, opts)?.kind).toBe('glyph')
    expect(iconFor(seti, 'src', true, opts)).toBeNull() // Seti has no folder icons: the list keeps its own
  })

  // SIGNOFF-61: a theme is data from an add-on (also a data-only one, loaded with no question). Its colour and size
  // go into the style of a row's icon, so only plain literals pass: nothing that reads or stands in for the app's tokens.
  it('a glyph takes a colour literal and a bounded size from the theme, and nothing else', () => {
    expect(['#cc3e44', '#FFF', 'rgb(1, 2, 3)', 'hsl(10 20% 30%)', ' #abcdef '].map(glyphColour)).toEqual(['#cc3e44', '#FFF', 'rgb(1, 2, 3)', 'hsl(10 20% 30%)', '#abcdef'])
    for (const bad of ['var(--brand)', 'var(--page, #000)', 'red; --page: #000', 'url(https://example.com/x)', '#12', 'currentColor', 'inherit', 'color-mix(in srgb, var(--bad) 50%, #000)', '', 7, null, {}]) expect(glyphColour(bad), String(bad)).toBeUndefined()
    expect(['150%', '50%', '200%', '12px', '24px', ' 120% '].map(glyphSize)).toEqual(['150%', '50%', '200%', '12px', '24px', '120%'])
    for (const bad of ['999px', '25px', '7px', '201%', '49%', '10em', '100vw', 'calc(100% + 500px)', 'var(--fs-7)', '12px; position: fixed', '', 12, null]) expect(glyphSize(bad), String(bad)).toBeUndefined()
    const t = parseIconTheme({
      fonts: [{ id: 'g', src: [{ path: 'g.woff', format: 'woff' }] }],
      iconDefinitions: { a: { fontCharacter: '\\E001', fontColor: 'var(--brand)', fontSize: '900px' }, b: { fontCharacter: '\\E002', fontColor: '#00ff00', fontSize: '150%' } },
      file: 'a', fileExtensions: { ok: 'b' }
    }, (p) => `signoff-addon://me/${p}`, family)
    expect([iconFor(t, 'x.none', false, opts), iconFor(t, 'x.ok', false, opts)]).toEqual([{ kind: 'glyph', char: '\uE001', font: 'f-g' }, { kind: 'glyph', char: '\uE002', font: 'f-g', color: '#00ff00', size: '150%' }])
  })

  it('every colour and size the Seti theme sets passes as it is', () => {
    const raw = JSON.parse(readFileSync(join(__dirname, '../../../node_modules/@codingame/monaco-vscode-theme-seti-default-extension/resources/vs-seti-icon-theme.json'), 'utf8')) as { iconDefinitions: Record<string, { fontColor?: string; fontSize?: string }> }
    const defs = Object.values(raw.iconDefinitions)
    expect(defs.filter((d) => d.fontColor).length).toBeGreaterThan(100)
    expect(defs.filter((d) => d.fontColor && glyphColour(d.fontColor) !== d.fontColor)).toEqual([])
    expect(defs.filter((d) => d.fontSize && glyphSize(d.fontSize) !== d.fontSize)).toEqual([])
  })

  it('an add-on’s own icon comes before the theme', () => {
    const r = new AddonRegistry()
    r.add('iconThemes', { addon: 'me', theme })
    r.add('fileIcons', { addon: 'me', provider: (p) => (p.endsWith('.rb') ? { svg: '<svg/>' } : null) })
    expect(fileIconView(r, 'a.rb', false, opts)?.kind).toBe('img')
    expect(fileIconView(r, 'a.ts', false, opts)).toMatchObject({ kind: 'glyph', char: '\uE001' })
  })
})
