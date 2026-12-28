// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import type { LanguageContribution } from '../../../shared/addon-api'

// What an add-on's theme or language becomes for VS Code's services: a small extension manifest plus its files
// (vscode-register.ts registers them). Pure, so the tests need no editor.
// - A theme may be a Monaco theme ({ base, inherit, rules, colors }) or a VS Code color theme ({ type, colors, tokenColors }).
//   A Monaco theme's token names become TextMate scopes (a rule for "comment" colours every "comment.*" scope).
//   inherit is not carried over: tokens the theme does not name keep the editor's plain text colour.
// - A language with a TextMate grammar contributes it under its scopeName; Monarch grammars stay Monaco's (no manifest).
export const PUBLISHER = 'signoff-addon'
export type ExtensionFiles = { manifest: Record<string, unknown>; files: Record<string, string> }
type UiTheme = 'vs' | 'vs-dark' | 'hc-black' | 'hc-light'
type TokenColor = { scope?: string | string[]; settings: { foreground?: string; background?: string; fontStyle?: string } }
export type VscodeColorTheme = { name?: string; type?: 'dark' | 'light' | 'hc' | 'hcLight'; colors?: Record<string, string>; tokenColors?: TokenColor[] | string; semanticHighlighting?: boolean }

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const hex = (c: unknown): string | undefined => (typeof c === 'string' && c ? (c.startsWith('#') ? c : `#${c}`) : undefined)
const UI_OF_TYPE: Record<string, UiTheme> = { dark: 'vs-dark', light: 'vs', hc: 'hc-black', hcLight: 'hc-light' }
const TYPE_OF_BASE: Record<string, VscodeColorTheme['type']> = { vs: 'light', 'vs-dark': 'dark', 'hc-black': 'hc', 'hc-light': 'hcLight' }

// The theme as VS Code reads it, and the base it sits on.
export function toVscodeTheme(name: string, data: unknown): { uiTheme: UiTheme; theme: VscodeColorTheme } {
  if (!isObject(data)) throw new Error(`theme ${name}: the data must be an object`)
  if ('tokenColors' in data || ('type' in data && !('base' in data))) {
    if (typeof data.tokenColors === 'string') throw new Error(`theme ${name}: tokenColors must be the list itself, not a file path`)
    const type = (data.type as string | undefined) ?? 'dark'
    if (!UI_OF_TYPE[type]) throw new Error(`theme ${name}: type must be dark, light, hc or hcLight`)
    return { uiTheme: UI_OF_TYPE[type], theme: { ...(data as VscodeColorTheme), name } }
  }
  const base = data.base as string | undefined
  if (!base || !TYPE_OF_BASE[base]) throw new Error(`theme ${name}: base must be vs, vs-dark, hc-black or hc-light`)
  const rules = Array.isArray(data.rules) ? (data.rules as Record<string, unknown>[]) : []
  const tokenColors = rules.filter(isObject).map((r): TokenColor => {
    const settings: TokenColor['settings'] = {}
    if (hex(r.foreground)) settings.foreground = hex(r.foreground)
    if (hex(r.background)) settings.background = hex(r.background)
    if (typeof r.fontStyle === 'string') settings.fontStyle = r.fontStyle
    return typeof r.token === 'string' && r.token ? { scope: r.token, settings } : { settings }
  })
  const colors = isObject(data.colors) ? Object.fromEntries(Object.entries(data.colors).filter(([, v]) => typeof v === 'string')) as Record<string, string> : {}
  return { uiTheme: base as UiTheme, theme: { name, type: TYPE_OF_BASE[base], colors, tokenColors } }
}

export function themeExtension(extName: string, name: string, data: unknown): ExtensionFiles {
  const { uiTheme, theme } = toVscodeTheme(name, data)
  return {
    manifest: manifestOf(extName, { themes: [{ id: name, label: name, uiTheme, path: './theme.json' }] }),
    files: { 'theme.json': JSON.stringify(theme) }
  }
}

// null: nothing for VS Code (no grammar and no configuration); the language is then registered the Monaco way only.
export function languageExtension(extName: string, lang: LanguageContribution): ExtensionFiles | null {
  if (!lang.textmate && lang.configuration === undefined) return null
  if (lang.textmate) {
    if (typeof lang.textmate.scopeName !== 'string' || !lang.textmate.scopeName) throw new Error(`language ${lang.id}: textmate.scopeName is missing`)
    if (!isObject(lang.textmate.grammar)) throw new Error(`language ${lang.id}: textmate.grammar must be the grammar object`)
  }
  if (lang.configuration !== undefined && !isObject(lang.configuration)) throw new Error(`language ${lang.id}: configuration must be an object`)
  const files: Record<string, string> = {}
  const language: Record<string, unknown> = { id: lang.id, extensions: lang.extensions, ...(lang.filenames ? { filenames: lang.filenames } : {}) }
  if (lang.configuration !== undefined) {
    files['language-configuration.json'] = JSON.stringify(lang.configuration)
    language.configuration = './language-configuration.json'
  }
  const grammars = lang.textmate ? [{ language: lang.id, scopeName: lang.textmate.scopeName, path: './grammar.json' }] : []
  if (lang.textmate) files['grammar.json'] = JSON.stringify(lang.textmate.grammar)
  return { manifest: manifestOf(extName, { languages: [language], grammars }), files }
}

const manifestOf = (name: string, contributes: Record<string, unknown>): Record<string, unknown> =>
  ({ name, publisher: PUBLISHER, version: '1.0.0', engines: { vscode: '*' }, contributes })
