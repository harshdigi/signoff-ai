// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
// electron-builder afterPack: node-pty's prebuilt spawn-helper ships without the executable bit (npm drops it),
// and without it every terminal fails with "posix_spawnp failed". Mark each copy executable in the packaged app.
const { chmodSync, copyFileSync, existsSync, readdirSync, statSync } = require('fs')
const { join } = require('path')

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) walk(p, out)
    else if (name === 'spawn-helper') out.push(p)
  }
  return out
}

// Linux has no spawn-helper. The signoff client and the session host are one file per CPU there: the ones for this package go in.
const ARCH = { 1: 'x64', 3: 'arm64' } // electron-builder's numbers
function linux(context) {
  const arch = ARCH[context.arch]
  const unpacked = join(context.appOutDir, 'resources/app.asar.unpacked')
  for (const [name, to] of [['signoff-cli', 'resources/decision-protocol/bin/signoff-cli'], ['signoff-host', 'resources/host/signoff-host']]) {
    copyFileSync(join('out/linux-native', arch, name), join(unpacked, to))
    chmodSync(join(unpacked, to), 0o755)
  }
  for (const f of [`node-pty/prebuilds/linux-${arch}/pty.node`, `better-sqlite3/prebuilds/linux-${arch}.node`]) {
    if (!existsSync(join(unpacked, 'node_modules', f))) throw new Error(`afterPack: ${f} is missing; the app would not work`)
  }
  console.log(`  • afterPack: signoff client, session host and native modules for linux-${arch}`)
}

exports.default = async function afterPack(context) {
  if (context.electronPlatformName === 'linux') return linux(context)
  const app = readdirSync(context.appOutDir).find((n) => n.endsWith('.app'))
  const root = app ? join(context.appOutDir, app, 'Contents/Resources/app.asar.unpacked/node_modules/node-pty') : join(context.appOutDir, 'resources/app.asar.unpacked/node_modules/node-pty')
  if (!existsSync(root)) throw new Error(`afterPack: node-pty not found in ${root}`)
  const helpers = walk(root)
  if (!helpers.length) throw new Error('afterPack: no node-pty spawn-helper found; terminals would not start')
  for (const h of helpers) chmodSync(h, 0o755)
  console.log(`  • afterPack: made ${helpers.length} node-pty spawn-helper(s) executable`)
}
