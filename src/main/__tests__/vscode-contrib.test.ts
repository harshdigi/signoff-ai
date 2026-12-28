// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { describe, expect, it } from 'vitest'
import { languageExtension, PUBLISHER, themeExtension, toVscodeTheme } from '../../renderer/src/ide/vscode-contrib'

// SIGNOFF-59 step 4: add-on themes and languages as VS Code extensions (the pure part).
describe('add-on themes for VS Code', () => {
  it('a Monaco theme becomes a VS Code color theme: tokens to scopes, colours with #', () => {
    expect(toVscodeTheme('Mine', { base: 'vs-dark', inherit: true, rules: [{ token: 'comment', foreground: '6a9955', fontStyle: 'italic' }, { token: '', foreground: 'ffffff' }], colors: { 'editor.background': '#000000', bad: 1 } }))
      .toEqual({ uiTheme: 'vs-dark', theme: { name: 'Mine', type: 'dark', colors: { 'editor.background': '#000000' }, tokenColors: [{ scope: 'comment', settings: { foreground: '#6a9955', fontStyle: 'italic' } }, { settings: { foreground: '#ffffff' } }] } })
  })

  it('a VS Code theme passes as it is; light ones sit on vs', () => {
    expect(toVscodeTheme('L', { type: 'light', tokenColors: [] })).toEqual({ uiTheme: 'vs', theme: { name: 'L', type: 'light', tokenColors: [] } })
  })

  it('refuses what it cannot read', () => {
    expect(() => toVscodeTheme('x', 'nope')).toThrow('theme x: the data must be an object')
    expect(() => toVscodeTheme('x', { base: 'nope' })).toThrow('theme x: base must be vs, vs-dark, hc-black or hc-light')
    expect(() => toVscodeTheme('x', { type: 'dark', tokenColors: './t.json' })).toThrow('theme x: tokenColors must be the list itself, not a file path')
  })

  it('makes an extension with the theme in memory', () => {
    expect(themeExtension('addon-theme-1', 'Mine', { base: 'vs', rules: [] })).toEqual({
      manifest: { name: 'addon-theme-1', publisher: PUBLISHER, version: '1.0.0', engines: { vscode: '*' }, contributes: { themes: [{ id: 'Mine', label: 'Mine', uiTheme: 'vs', path: './theme.json' }] } },
      files: { 'theme.json': JSON.stringify({ name: 'Mine', type: 'light', colors: {}, tokenColors: [] }) }
    })
  })
})

describe('add-on languages for VS Code', () => {
  const grammar = { scopeName: 'source.toml', patterns: [{ match: '#.*', name: 'comment.line.toml' }] }

  it('a TextMate grammar and a configuration become a language extension', () => {
    expect(languageExtension('addon-language-2', { id: 'toml', extensions: ['.toml'], filenames: ['Pipfile'], textmate: { scopeName: 'source.toml', grammar }, configuration: { comments: { lineComment: '#' } } })).toEqual({
      manifest: { name: 'addon-language-2', publisher: PUBLISHER, version: '1.0.0', engines: { vscode: '*' }, contributes: {
        languages: [{ id: 'toml', extensions: ['.toml'], filenames: ['Pipfile'], configuration: './language-configuration.json' }],
        grammars: [{ language: 'toml', scopeName: 'source.toml', path: './grammar.json' }]
      } },
      files: { 'language-configuration.json': '{"comments":{"lineComment":"#"}}', 'grammar.json': JSON.stringify(grammar) }
    })
  })

  it('a Monarch-only language needs no extension; a bad grammar is refused at once', () => {
    expect(languageExtension('n', { id: 'x', extensions: ['.x'], monarch: {} })).toBeNull()
    expect(() => languageExtension('n', { id: 'x', extensions: [], textmate: { scopeName: '', grammar } })).toThrow('language x: textmate.scopeName is missing')
    expect(() => languageExtension('n', { id: 'x', extensions: [], textmate: { scopeName: 's', grammar: 'g' } })).toThrow('language x: textmate.grammar must be the grammar object')
  })
})
