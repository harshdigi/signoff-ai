// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
/* eslint-disable @typescript-eslint/explicit-function-return-type -- plain JavaScript: a return type cannot be written here */
// Writes the two lists of parts in sbom/ (CycloneDX): npm run sbom, at every release and after a change of packages.
// - full.cdx.json: every package in package-lock.json, as npm lists them.
// - app.cdx.json: the packages THIRD-PARTY-NOTICES.md names (what may ship; npm run notices checks that list), with
//   Electron's own entry (Chromium, Node.js and V8 inside it) kept from the last file.
import { execFileSync } from 'child_process'
import { readFileSync, writeFileSync } from 'fs'
import { dirname, join } from 'path'
import { fileURLToPath } from 'url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const readJson = (file) => JSON.parse(readFileSync(join(root, file), 'utf8'))
const write = (file, bom) => writeFileSync(join(root, file), JSON.stringify(bom, null, 2) + '\n')

const full = JSON.parse(execFileSync('npm', ['sbom', '--package-lock-only', '--sbom-format', 'cyclonedx', '--sbom-type', 'application'], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }))
write('sbom/full.cdx.json', full)

// By its address (purl): a package installed under another name (monaco-editor) keeps its own name there.
const nameOf = (c) => decodeURIComponent(c.purl.replace(/^pkg:npm\//, '').replace(/\?.*$/, ''))
const notices = readFileSync(join(root, 'THIRD-PARTY-NOTICES.md'), 'utf8').split('\n## Packages\n')[1].split('\n## ')[0]
const shipped = new Set([...notices.matchAll(/^\| (\S+) \| (\S+) \|/gm)].map((m) => `${m[1]}@${m[2]}`).filter((p) => !p.startsWith('Package@')))
const electron = readJson('sbom/app.cdx.json').components.find((c) => c.name === 'electron')
if (!shipped.has(nameOf(electron))) throw new Error(`Electron changed: write its Chromium, Node.js and V8 versions into sbom/app.cdx.json by hand first (it still says ${electron.version})`)

const parts = full.components.filter((c) => shipped.has(nameOf(c)) && c.name !== 'electron')
const missing = [...shipped].filter((p) => p !== nameOf(electron) && !parts.some((c) => nameOf(c) === p))
if (missing.length) throw new Error(`in THIRD-PARTY-NOTICES.md but not in package-lock.json: ${missing.join(', ')}`)
const { component } = full.metadata
const refs = new Set([component['bom-ref'], electron['bom-ref'], ...parts.map((c) => c['bom-ref'])])
write('sbom/app.cdx.json', {
  ...full,
  metadata: { ...full.metadata, component: { ...component, description: 'Signoff AI desktop app for macOS, Windows and Linux' } },
  components: [electron, ...parts],
  dependencies: full.dependencies.filter((d) => refs.has(d.ref)).map((d) => ({ ...d, dependsOn: (d.dependsOn ?? []).filter((r) => refs.has(r)) }))
})
console.log(`sbom: ${parts.length + 1} parts in the app, ${full.components.length} in the project, version ${component.version}`)
