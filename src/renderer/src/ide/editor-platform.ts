// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import * as monaco from 'monaco-editor'
import editorWorker from 'monaco-editor/esm/vs/editor/editor.worker?worker'
import textMateWorker from '@codingame/monaco-vscode-textmate-service-override/worker?worker'
import type { LanguageRegistry } from './languages'
import { registerGoTo } from './go-to'
import { IExtensionService } from '@codingame/monaco-vscode-api/vscode/vs/workbench/services/extensions/common/extensions.service'
import { IWorkbenchThemeService } from '@codingame/monaco-vscode-api/vscode/vs/workbench/services/themes/common/workbenchThemeService.service'
import { ThemeSettings } from '@codingame/monaco-vscode-api/vscode/vs/workbench/services/themes/common/workbenchThemeService'
import { IConfigurationService } from '@codingame/monaco-vscode-api/vscode/vs/platform/configuration/common/configuration.service'
import { ConfigurationTarget } from '@codingame/monaco-vscode-api/vscode/vs/platform/configuration/common/configuration'
import { planColorTheme } from '../addons/registry'
import { GIT_LANGUAGES } from './git-languages'
import { languageExtension } from './vscode-contrib'
import { registerExtensionFiles, registerLazyExtension } from './vscode-register'
import { GRAMMAR_SOURCES, grammarExtension, plainLanguages } from './language-grammars'

// The editor platform itself: Monaco and VS Code's services. Its own chunk, loaded only by editor-services.ts start().
// - Import this file dynamically only; a static import puts the whole platform back into the window's entry chunk.
export type EditorPlatform = {
  monaco: typeof monaco
  languages: LanguageRegistry
  // Sets workbench.colorTheme through VS Code's theme service; resolves once the theme shows.
  showColorTheme: (c: { name: string; dark: boolean }) => Promise<void>
  registerGoTo: () => void
}

export async function startEditorPlatform(): Promise<EditorPlatform> {
  self.MonacoEnvironment = {
    getWorker: (_module: string, label: string) => (label === 'TextMateWorker' ? new textMateWorker() : new editorWorker())
  }
  const [{ initialize, StandaloneServices, ILanguageService }, textmate, theme, languages, { extensionsReady }] = await Promise.all([
    import('@codingame/monaco-vscode-api'),
    import('@codingame/monaco-vscode-textmate-service-override'),
    import('@codingame/monaco-vscode-theme-service-override'),
    import('@codingame/monaco-vscode-languages-service-override'),
    import('./vscode-extensions')
  ])
  await initialize({ ...textmate.default(), ...theme.default(), ...languages.default() })
  await extensionsReady()
  // The app's own languages, beside the ones VS Code ships:
  // - the git grammars (git-languages.ts);
  // - colouring for the languages the app knows a language server for and VS Code does not ship
  //   (language-grammars.ts): only their manifests now, each grammar when a file of that language opens;
  // - an id and file endings, without colouring, for the few of those the app has no grammar for.
  for (const l of GIT_LANGUAGES) registerExtensionFiles(languageExtension(`app-${l.id}`, l)!)
  for (const source of GRAMMAR_SOURCES) registerLazyExtension(grammarExtension(source))
  for (const l of plainLanguages()) monaco.languages.register({ id: l.id, aliases: [l.name], extensions: l.extensions })
  // The languages and themes are known only once the extension service has read them all.
  await StandaloneServices.get(IExtensionService).whenInstalledExtensionsRegistered()
  // The app picks dark or light: the OS appearance and high contrast must not switch the theme behind its back.
  const config = StandaloneServices.get(IConfigurationService)
  await config.updateValue(ThemeSettings.DETECT_COLOR_SCHEME, false, ConfigurationTarget.MEMORY)
  await config.updateValue(ThemeSettings.DETECT_HC, false, ConfigurationTarget.MEMORY)
  const languageService = StandaloneServices.get(ILanguageService)
  return {
    monaco,
    languages: {
      byPath: (path) => {
        const id = languageService.guessLanguageIdByFilepathOrFirstLine(monaco.Uri.file(path.startsWith('/') ? path : `/${path}`))
        return id && id !== 'unknown' ? id : null
      },
      byName: (name) => languageService.getLanguageIdByLanguageName(name) ?? (languageService.isRegisteredLanguageId(name) ? name : null),
      all: () => languageService.getRegisteredLanguageIds().filter((id) => id !== 'plaintext').map((id) => ({ id, name: languageService.getLanguageName(id) ?? id })).sort((a, b) => a.name.localeCompare(b.name))
    },
    showColorTheme: async (c) => {
      const service = StandaloneServices.get(IWorkbenchThemeService)
      const themes = await service.getColorThemes()
      const plan = planColorTheme(themes.map((t) => t.settingsId), c.name, c.dark)
      if (plan.now !== plan.setting) console.warn(`editor: theme ${plan.setting} is not registered yet; showing ${plan.now} until it is`)
      await service.setColorTheme(themes.find((t) => t.settingsId === plan.now), ConfigurationTarget.MEMORY)
      if (plan.setting !== plan.now) await config.updateValue(ThemeSettings.COLOR_THEME, plan.setting, ConfigurationTarget.MEMORY)
    },
    registerGoTo
  }
}
