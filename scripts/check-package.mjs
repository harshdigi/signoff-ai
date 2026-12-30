// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
// Reads every file of a packaged app.asar back and compares it with the hash written beside it.
// Also refuses files that do not belong in the app.
// A damaged one builds without a word, and the app then ends at once on the user's machine.
// use: node scripts/check-package.mjs <folder of the unpacked app>...
import { createHash } from 'crypto'
import { existsSync, readdirSync } from 'fs'
import { createRequire } from 'module'
import { join } from 'path'

const asar = createRequire(import.meta.url)('@electron/asar')
const find = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
  e.name === 'app.asar' ? [join(dir, e.name)] : e.isDirectory() && e.name !== 'app.asar.unpacked' ? find(join(dir, e.name)) : [])

const BELONGS = ['AUTHORS', 'INSTALL.md', 'LICENSE.md', 'SECURITY.md', 'THIRD-PARTY-NOTICES.md', 'bin', 'node_modules', 'out', 'package.json', 'resources', 'sbom']
const folders = process.argv.slice(2)
if (!folders.length || folders.some((f) => !existsSync(f))) throw new Error(`no packaged app at: ${folders.join(', ') || '(nothing given)'}`)
for (const folder of folders) {
  const archives = find(folder)
  if (!archives.length) throw new Error(`no app.asar in ${folder}`)
  for (const archive of archives) {
    let read = 0
    const strange = [...new Set(asar.listPackage(archive).map((n) => n.split(/[\\/]/)[1]))].filter((n) => !BELONGS.includes(n))
    if (strange.length) throw new Error(`${archive}: these do not belong in the app: ${strange.join(', ')} (electron-builder.yml, files)`)
    for (const name of asar.listPackage(archive)) {
      const file = name.slice(1)
      const info = asar.statFile(archive, file)
      if (info.files || info.link || info.unpacked) continue
      if (createHash('sha256').update(asar.extractFile(archive, file)).digest('hex') !== info.integrity.hash) throw new Error(`${archive}: ${file} is damaged; build the package again`)
      read++
    }
    console.log(`check-package: ${archive}: ${read} files read back, all whole`)
  }
}
