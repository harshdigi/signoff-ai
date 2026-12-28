// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import type * as monaco from 'monaco-editor'
import { registerExtension } from '@codingame/monaco-vscode-api/extensions'
import { CustomSchemas, RegisteredMemoryFile, registerExtensionFile } from '@codingame/monaco-vscode-files-service-override'
import { URI } from '@codingame/monaco-vscode-api/vscode/vs/base/common/uri'
import type { ExtensionFiles } from './vscode-contrib'

// Registers an add-on's theme or language (vscode-contrib.ts) as a VS Code extension, its files kept in memory: no
// fetch, so the window's CSP needs nothing new. Call only once the editor services run (onEditorServices).
export function registerExtensionFiles({ manifest, files }: ExtensionFiles): monaco.IDisposable {
  const location = URI.from({ scheme: CustomSchemas.extensionFile, authority: `${manifest.publisher as string}.${manifest.name as string}`, path: '/extension' })
  const parts = Object.entries(files).map(([rel, text]) => registerExtensionFile(new RegisteredMemoryFile(URI.joinPath(location, rel), text)))
  const ext = registerExtension(manifest as Parameters<typeof registerExtension>[0], undefined, { path: '/extension' })
  return {
    dispose: () => {
      void ext.dispose().finally(() => { for (const p of parts) p.dispose() })
    }
  }
}
