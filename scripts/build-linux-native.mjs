// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
// Linux: the two native parts that have no ready-made Linux binary, built for Intel and ARM on either machine.
// - node-pty (terminals): into node_modules/node-pty/prebuilds/linux-<arch>, where node-pty looks for it.
// - signoff-cli (the signoff command) and signoff-host (keeps a session running): into out/linux-native/<arch>; scripts/after-pack.cjs puts the right ones in.
// Needs g++ and, for the other CPU, its cross compiler (Debian: g++-x86-64-linux-gnu or g++-aarch64-linux-gnu).
import { execFileSync } from 'child_process'
import { copyFileSync, mkdirSync } from 'fs'

if (process.platform !== 'linux') {
  console.log('build-linux-native: not Linux, nothing built')
  process.exit(0)
}
const GNU = { x64: 'x86_64-linux-gnu', arm64: 'aarch64-linux-gnu' }
for (const [arch, gnu] of Object.entries(GNU)) {
  const env = { ...process.env, CC: `${gnu}-gcc`, CXX: `${gnu}-g++`, LINK: `${gnu}-g++` }
  execFileSync('npx', ['node-gyp', 'rebuild', `--arch=${arch}`], { cwd: 'node_modules/node-pty', env, stdio: ['ignore', 'ignore', 'inherit'] })
  mkdirSync(`node_modules/node-pty/prebuilds/linux-${arch}`, { recursive: true })
  copyFileSync('node_modules/node-pty/build/Release/pty.node', `node_modules/node-pty/prebuilds/linux-${arch}/pty.node`)
  mkdirSync(`out/linux-native/${arch}`, { recursive: true })
  execFileSync(env.CC, ['-O2', '-Wall', '-Wextra', '-o', `out/linux-native/${arch}/signoff-cli`, 'native/cli/signoff-cli.c'], { stdio: 'inherit' })
  execFileSync(env.CC, ['-O2', '-Wall', '-Wextra', '-o', `out/linux-native/${arch}/signoff-host`, 'native/host/signoff-host.c', '-lutil'], { stdio: 'inherit' })
  console.log(`build-linux-native: ${arch}`)
}
