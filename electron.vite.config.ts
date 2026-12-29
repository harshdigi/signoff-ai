// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { execFileSync } from 'child_process'
import { existsSync, readFileSync } from 'fs'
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

// The account service of the released app (SIGNOFF-68): release-access.json, kept out of git. It holds no secret, but a
// copy built by someone else must not check in with it. No file: the app has no sign-in and sends nothing.
const ACCESS_FIELDS = ['firebaseKey', 'firebaseProject']
const accessService = ((): Record<string, string> | null => {
  const file = resolve('release-access.json')
  if (!existsSync(file)) return null
  const c = JSON.parse(readFileSync(file, 'utf8')) as Record<string, string>
  for (const k of ACCESS_FIELDS) if (typeof c[k] !== 'string' || !c[k]) throw new Error(`release-access.json has no ${k}`)
  return Object.fromEntries(ACCESS_FIELDS.map((k) => [k, c[k]]))
})()
console.log(accessService ? `account service: ${accessService.firebaseProject}` : 'account service: none (no release-access.json)')

export default defineConfig({
  main: { define: { __CORE_BUILD__: JSON.stringify(coreBuild), __ACCESS_SERVICE__: JSON.stringify(accessService) } },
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
