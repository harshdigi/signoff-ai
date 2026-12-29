// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import setiFontUrl from '@codingame/monaco-vscode-theme-seti-default-extension/resources/seti.woff?url'
import { parseIconTheme, type IconTheme } from '../addons/icon-theme'
import type { AddonRegistry } from '../addons/registry'

// File icons that ship in the app (SIGNOFF-63): VS Code's Seti theme (MIT), for everyone.
// - Data only: the theme's JSON and its font come from the app bundle. No add-on, no frame, no question.
// - Drawn through the same path an add-on's icon theme uses (addons/icon-theme.ts); an add-on's theme still wins.
// - The JSON is its own small chunk, read on first use; the window's entry chunk does not carry it.
export type FileIconsChoice = 'seti' | 'none'
const SETI_FONT_FAMILY = 'signoff-icons-app-seti'

// The theme as VS Code ships it, and where its one font is.
export async function setiSource(): Promise<{ raw: unknown; assetUrl: (path: string) => string | null }> {
  const raw: unknown = JSON.parse((await import('@codingame/monaco-vscode-theme-seti-default-extension/resources/vs-seti-icon-theme.json?raw')).default)
  return { raw, assetUrl: (path) => (path.replace(/^\.\//, '') === 'seti.woff' ? setiFontUrl : null) }
}

let seti: Promise<IconTheme> | null = null
let wanted: FileIconsChoice | null = null

// Settings → Look → File icons, applied to the window's lists. Called when the settings are read and when they change.
// A theme that cannot be read is logged, and the lists keep their plain marks.
export function applyFileIcons(registry: AddonRegistry, choice: FileIconsChoice): void {
  wanted = choice
  if (choice === 'none') return registry.setAppIconTheme(null)
  seti ??= setiSource().then(({ raw, assetUrl }) => parseIconTheme(raw, assetUrl, () => SETI_FONT_FAMILY))
  seti.then((theme) => { if (wanted === 'seti') registry.setAppIconTheme(theme) }, (e: unknown) => console.error('file icons: the built-in Seti theme could not be read', e))
}
