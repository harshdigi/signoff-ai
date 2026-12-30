// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
// Windows: the signoff command and the session host, for 64-bit Intel (Windows on ARM runs them too).
// Needs mingw-w64: gcc on Windows (GitHub's machines have it), x86_64-w64-mingw32-gcc elsewhere (Debian: gcc-mingw-w64-x86-64).
// - Run by itself: into out/windows-native, where scripts/after-pack.cjs takes them from.
// - From build-cli.mjs on Windows: into resources, for development and the tests.
import { execFileSync } from 'child_process'
import { mkdirSync } from 'fs'
import { join, resolve } from 'path'
import { fileURLToPath } from 'url'

export function buildWindowsNative(to) {
  const gcc = process.platform === 'win32' ? 'gcc' : 'x86_64-w64-mingw32-gcc'
  const build = (dir, name, source, libs) => {
    mkdirSync(dir, { recursive: true })
    execFileSync(gcc, ['-O2', '-Wall', '-Wextra', '-Werror', '-static', '-s', '-o', join(dir, `${name}.exe`), source, ...libs], { stdio: 'inherit' })
  }
  build(to.cli, 'signoff-cli', 'native/cli/signoff-cli-win.c', ['-lshell32'])
  build(to.host, 'signoff-host', 'native/host/signoff-host-win.c', ['-lbcrypt', '-lshell32', '-ladvapi32'])
  console.log(`build-windows-native: signoff-cli.exe in ${to.cli}, signoff-host.exe in ${to.host}`)
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) buildWindowsNative({ cli: 'out/windows-native', host: 'out/windows-native' })
