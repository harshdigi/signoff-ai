// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { execFileSync } from 'child_process'
import { resolve } from 'path'
import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'

// The commit and source this app is built from (SIGNOFF-59 step 6: your private copy starts there), and whether the
// folder had uncommitted changes (dirty: then the copy refuses to start from that commit, core-manager.ts).
// Not a git checkout, or git missing: commit and source null, dirty false, and the copy starts at the source's
// default branch (core-copy.ts).
const git = (args: string[]): string | null => {
  try {
    return execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() || null
  } catch {
    return null
  }
}
const coreBuild = { commit: git(['rev-parse', 'HEAD']), source: git(['config', '--get', 'remote.origin.url']), dirty: !!git(['status', '--porcelain']) }

export default defineConfig({
  main: { define: { __CORE_BUILD__: JSON.stringify(coreBuild) } },
  preload: {},
  renderer: {
    resolve: {
      alias: {
        '@renderer': resolve('src/renderer/src'),
        // LGPL-2.1, only for VS Code's encoding guess, which the app never uses: see the stub.
        jschardet: resolve('src/renderer/src/stubs/jschardet.ts')
      }
    },
    // The editor services' TextMate worker is an ES module.
    worker: { format: 'es' },
    // The editor services fetch their extension files; a data: URL would need connect-src data:, so none is inlined.
    // Minified (electron-vite leaves the renderer unminified by default): the page parses about half the bytes.
    build: { minify: 'esbuild', assetsInlineLimit: (file: string) => (/\.(json|wasm)$/.test(file) ? false : undefined) },
    plugins: [react()]
  }
})
