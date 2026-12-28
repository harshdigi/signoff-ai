// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { readFileSync } from 'fs'
import { createRequire } from 'module'
import { describe, expect, it } from 'vitest'
import { AddonRegistry, DEFAULT_THEMES, editorTheme, planColorTheme } from '../../renderer/src/addons/registry'
import { themeExtension } from '../../renderer/src/ide/vscode-contrib'

// The editor's colour theme is chosen by VS Code's settingsId (workbench.colorTheme): a name VS Code does not know
// leaves the editor on its light default, whatever the app's mode.
type ThemeEntry = { id?: string; label: string; uiTheme: string }
const req = createRequire(import.meta.url)
const shipped = (JSON.parse(readFileSync(req.resolve('@codingame/monaco-vscode-theme-defaults-default-extension/resources/package.json'), 'utf8')) as { contributes: { themes: ThemeEntry[] } }).contributes.themes
// VS Code's settingsId: the theme's id, else its label.
const settingsIds = shipped.map((t) => t.id ?? t.label)

describe('editor theme choice', () => {
  it('the default themes are ones theme-defaults registers, of the right kind', () => {
    const byId = new Map(shipped.map((t) => [t.id ?? t.label, t.uiTheme]))
    expect([byId.get(DEFAULT_THEMES.dark), byId.get(DEFAULT_THEMES.light)]).toEqual(['vs-dark', 'vs'])
  })

  it('an add-on theme is registered under the name editorTheme picks', () => {
    const registry = new AddonRegistry()
    registry.add('themes', { addon: 'a', name: 'Mine', use: 'dark' })
    const manifest = themeExtension('addon-theme-1', 'Mine', { base: 'vs-dark', rules: [] }).manifest as { contributes: { themes: ThemeEntry[] } }
    expect(manifest.contributes.themes.map((t) => t.id ?? t.label)).toEqual([editorTheme(registry, true)])
  })

  it('a registered theme is shown and named in the setting', () => {
    expect(planColorTheme(settingsIds, 'Dark Modern', true)).toEqual({ now: 'Dark Modern', setting: 'Dark Modern' })
    expect(planColorTheme([...settingsIds, 'Mine'], 'Mine', false)).toEqual({ now: 'Mine', setting: 'Mine' })
  })

  it('an add-on theme not registered yet: the mode default now, the setting still names it', () => {
    expect(planColorTheme(settingsIds, 'Mine', true)).toEqual({ now: 'Dark Modern', setting: 'Mine' })
    expect(planColorTheme(settingsIds, 'Mine', false)).toEqual({ now: 'Light Modern', setting: 'Mine' })
  })

  it('the old names are not registered, and a missing default throws', () => {
    expect(settingsIds).not.toContain('Default Dark Modern')
    expect(() => planColorTheme(['Light 2026'], 'Default Dark Modern', true)).toThrow('the editor theme Dark Modern is not registered')
  })
})
