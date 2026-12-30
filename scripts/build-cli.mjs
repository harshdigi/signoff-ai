// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
// Bundles the decide CLI into out/cli/decide.cjs and the status hook into out/cli/hook-activity.cjs (run with node).
// better-sqlite3 stays external (native module).
// Then two small native programs. macOS: one binary for Apple Silicon and Intel, macOS 13 or newer, like
// the app. Linux: the machine's own cc. Windows: gcc (build-windows-native.mjs).
// - signoff-cli: the signoff command, a client of the running app.
// - signoff-host: keeps one Claude session running (src/main/own-host.ts).
import { build } from 'esbuild'
import { execFileSync } from 'child_process'
import { mkdirSync, readFileSync } from 'fs'
import { relative, resolve } from 'path'
import { buildWindowsNative } from './build-windows-native.mjs'

const sqlRaw = {
  name: 'sql-raw',
  setup(b) {
    // The bundle names each module in a comment; a path relative to the project keeps the builder's home folder
    // (/Users/<name>/...) out of the shipped app. The real path rides along in pluginData.
    b.onResolve({ filter: /\.sql\?raw$/ }, (a) => {
      const abs = resolve(a.resolveDir, a.path.replace('?raw', ''))
      return { path: relative(process.cwd(), abs).replaceAll('\\', '/'), namespace: 'sql', pluginData: abs }
    })
    b.onLoad({ filter: /.*/, namespace: 'sql' }, (a) => ({ contents: readFileSync(a.pluginData, 'utf8'), loader: 'text' }))
  }
}

const common = { bundle: true, platform: 'node', format: 'cjs', target: 'node22', external: ['better-sqlite3'], plugins: [sqlRaw], logLevel: 'warning' }
await build({ ...common, entryPoints: ['src/cli/decide.ts'], outfile: 'out/cli/decide.cjs' })
// The status hooks run on every tool call: their own small bundle starts in a fraction of decide's time.
await build({ ...common, entryPoints: ['src/cli/hook-activity-bin.ts'], outfile: 'out/cli/hook-activity.cjs' })

const mac = process.platform === 'darwin'
if (process.platform === 'win32') buildWindowsNative({ cli: 'resources/decision-protocol/bin', host: 'resources/host' })
else {
  mkdirSync('resources/host', { recursive: true })
  for (const [out, source, ...libs] of [['resources/decision-protocol/bin/signoff-cli', 'native/cli/signoff-cli.c'], ['resources/host/signoff-host', 'native/host/signoff-host.c', ...(mac ? [] : ['-lutil'])]]) {
    execFileSync('cc', ['-O2', '-Wall', '-Wextra', ...(mac ? ['-arch', 'arm64', '-arch', 'x86_64', '-mmacosx-version-min=13.0'] : []), '-o', out, source, ...libs], { stdio: 'inherit' })
  }
}
