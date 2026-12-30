// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
// electron-builder afterPack: node-pty's prebuilt spawn-helper ships without the executable bit (npm drops it),
// and without it every terminal fails with "posix_spawnp failed". Mark each copy executable in the packaged app.
const { chmodSync, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } = require('fs')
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

// Windows: signoff.exe and signoff-host.exe go in (scripts/build-windows-native.mjs), also when packaged on another system.
// - decide.exe: the command's old name, which sessions may still use.
// - The hooks start signoff.exe directly ("args": no shell). Written for a shell, as in the source, they would need Git
//   Bash, and Claude Code also runs without it.
function windows(context) {
  const arch = ARCH[context.arch]
  if (arch !== 'x64') throw new Error(`afterPack: Windows is built for x64 only (ARM PCs run it too), not ${arch}`)
  const unpacked = join(context.appOutDir, 'resources/app.asar.unpacked')
  const plugin = join(unpacked, 'resources/decision-protocol')
  for (const name of readdirSync(join(plugin, 'bin'))) rmSync(join(plugin, 'bin', name))
  for (const name of ['signoff-cli.exe', 'signoff.exe', 'decide.exe']) copyFileSync('out/windows-native/signoff-cli.exe', join(plugin, 'bin', name))
  rmSync(join(unpacked, 'resources/host'), { recursive: true, force: true })
  mkdirSync(join(unpacked, 'resources/host'))
  copyFileSync('out/windows-native/signoff-host.exe', join(unpacked, 'resources/host/signoff-host.exe'))
  const hooksFile = join(plugin, 'hooks/hooks.json')
  writeFileSync(hooksFile, JSON.stringify(directHooks(JSON.parse(readFileSync(hooksFile, 'utf8'))), null, 2) + '\n')
  for (const f of ['node-pty/prebuilds/win32-x64/pty.node', 'node-pty/prebuilds/win32-x64/conpty.node', 'better-sqlite3/prebuilds/win32-x64.node']) {
    if (!existsSync(join(unpacked, 'node_modules', f))) throw new Error(`afterPack: ${f} is missing; the app would not work`)
  }
  console.log('  • afterPack: signoff client, session host and hooks for win32-x64')
}
const SHELL_START = '"${CLAUDE_PLUGIN_ROOT}"/bin/signoff '
function directHooks(file) {
  const direct = (h) => {
    if (!h.command.startsWith(SHELL_START)) throw new Error(`afterPack: a hook does not start signoff: ${h.command}`)
    return { ...h, command: '${CLAUDE_PLUGIN_ROOT}/bin/signoff.exe', args: h.command.slice(SHELL_START.length).split(' ') }
  }
  return { hooks: Object.fromEntries(Object.entries(file.hooks).map(([event, list]) => [event, list.map((e) => ({ ...e, hooks: e.hooks.map(direct) }))])) }
}
exports.directHooks = directHooks

exports.default = async function afterPack(context) {
  if (context.electronPlatformName === 'linux') return linux(context)
  if (context.electronPlatformName === 'win32') return windows(context)
  const app = readdirSync(context.appOutDir).find((n) => n.endsWith('.app'))
  const root = app ? join(context.appOutDir, app, 'Contents/Resources/app.asar.unpacked/node_modules/node-pty') : join(context.appOutDir, 'resources/app.asar.unpacked/node_modules/node-pty')
  if (!existsSync(root)) throw new Error(`afterPack: node-pty not found in ${root}`)
  const helpers = walk(root)
  if (!helpers.length) throw new Error('afterPack: no node-pty spawn-helper found; terminals would not start')
  for (const h of helpers) chmodSync(h, 0o755)
  console.log(`  • afterPack: made ${helpers.length} node-pty spawn-helper(s) executable`)
}
