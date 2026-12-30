// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
// node-pty's spawn-helper (macOS) arrives without the executable bit; terminals fail without it. Windows has no such bit.
import { chmodSync, existsSync, readdirSync } from 'fs'
import { join } from 'path'

const dir = 'node_modules/node-pty/prebuilds'
for (const d of process.platform === 'win32' ? [] : readdirSync(dir)) {
  const helper = join(dir, d, 'spawn-helper')
  if (existsSync(helper)) chmodSync(helper, 0o755)
}
