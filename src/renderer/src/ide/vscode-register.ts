// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import type * as monaco from 'monaco-editor'
import { registerExtension } from '@codingame/monaco-vscode-api/extensions'
import { CustomSchemas, RegisteredMemoryFile, RegisteredReadOnlyFile, registerExtensionFile } from '@codingame/monaco-vscode-files-service-override'
import { URI } from '@codingame/monaco-vscode-api/vscode/vs/base/common/uri'
import type { ExtensionFiles } from './vscode-contrib'
import type { LazyExtension } from './language-grammars'

type Manifest = Parameters<typeof registerExtension>[0]
const locationOf = (manifest: Record<string, unknown>): URI =>
  URI.from({ scheme: CustomSchemas.extensionFile, authority: `${manifest.publisher as string}.${manifest.name as string}`, path: '/extension' })
// The extension itself, once its files are in place; disposing it takes the files away too.
function registered(manifest: Record<string, unknown>, parts: monaco.IDisposable[]): monaco.IDisposable {
  const ext = registerExtension(manifest as Manifest, undefined, { path: '/extension' })
  return {
    dispose: () => {
      void ext.dispose().finally(() => { for (const p of parts) p.dispose() })
    }
  }
}

// Registers an add-on's theme or language (vscode-contrib.ts) as a VS Code extension, its files kept in memory: no
// fetch, so the window's CSP needs nothing new. Call only once the editor services run (onEditorServices).
export function registerExtensionFiles({ manifest, files }: ExtensionFiles): monaco.IDisposable {
  const location = locationOf(manifest)
  return registered(manifest, Object.entries(files).map(([rel, text]) => registerExtensionFile(new RegisteredMemoryFile(URI.joinPath(location, rel), text))))
}

// Registers one of the app's own grammar sets (language-grammars.ts). Only the manifest is in memory: each file is
// read when the editor first asks for it, which is when a file of that language opens.
export function registerLazyExtension({ manifest, lazy }: LazyExtension): monaco.IDisposable {
  const location = locationOf(manifest)
  const encoder = new TextEncoder()
  return registered(manifest, Object.entries(lazy).map(([rel, file]) =>
    registerExtensionFile(new RegisteredReadOnlyFile(URI.joinPath(location, rel), async () => encoder.encode(await file.read()), file.bytes))))
}
