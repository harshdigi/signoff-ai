// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import * as monaco from 'monaco-editor'
import { ensureEditorServices, setEditorTheme } from './editor-services'
import { editorTheme } from '../addons/registry'
import { addonRegistry } from '../addons/window-addons'

// Code coloured the same way the editor colours it (VS Code's grammars and theme), as HTML (Monaco escapes the text).
// Chat and doc code blocks use it; the first one starts the editor services.
export async function colorize(code: string, language: string, dark: boolean): Promise<string> {
  // The token colours come from the active theme: recorded first, so starting the services applies it.
  const theme = { name: editorTheme(addonRegistry, dark), dark }
  void setEditorTheme(theme)
  await ensureEditorServices()
  await setEditorTheme(theme) // resolves once it shows
  return monaco.editor.colorize(code, language, { tabSize: 2 })
}

// The same, one HTML string per line of the code (Monaco ends each line with <br/>).
export async function colorizeLines(code: string, language: string, dark: boolean): Promise<string[]> {
  const n = code.split('\n').length
  return (await colorize(code, language, dark)).split(/<br\s*\/?>/).slice(0, n)
}
