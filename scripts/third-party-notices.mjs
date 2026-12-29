// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
/* eslint-disable @typescript-eslint/explicit-function-return-type -- plain JavaScript: a return type cannot be written here */
// Writes THIRD-PARTY-NOTICES.md: the licence of every package that ships in the app.
// - node scripts/third-party-notices.mjs           writes the file
// - node scripts/third-party-notices.mjs --check   exits 1 when the file is not what would be written now
// What counts as shipped, read from package.json and node_modules:
// - every package in "dependencies" (kept in the app's node_modules);
// - every package in "devDependencies" that is not a build tool (BUILD_ONLY): the bundler puts those into the
//   window code and the CLI, and Electron is the app's own runtime;
// - everything those need to run ("dependencies" and "optionalDependencies", followed all the way down).
// - files copied into this repository from other projects (COPIED): each folder keeps its own LICENSE and NOTICE.
// A package listed here may not end up in the bundle. One that ships and is missing here is the mistake to avoid,
// so a new build tool must be added to BUILD_ONLY by hand; anything else is listed.
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'fs'
import { dirname, join } from 'path'
import { fileURLToPath } from 'url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const OUT = join(root, 'THIRD-PARTY-NOTICES.md')
// Used only to build, test or check the code. Never in the packaged app.
const BUILD_ONLY = [
  /^@types\//, /^@electron-toolkit\/(eslint-config-.*|tsconfig)$/, /^@vitejs\/plugin-react$/, /^eslint($|-)/, /^prettier$/,
  /^typescript$/, /^vite$/, /^vitest$/, /^electron-builder$/, /^electron-vite$/
]
// The electron package's own npm dependencies only download Electron at install time; they are not in the app.
const RUNTIME_ONLY = ['electron']
const LICENCE_FILE = /^(licen[sc]e|copying|notice)/i
// Not npm packages: files kept in the source tree, with their notices beside them (SIGNOFF-63).
const COPIED = [
  { name: 'VS Code git-base grammars (git commit, git rebase, ignore files)', version: '1.148.0', licence: 'MIT', source: 'https://github.com/microsoft/vscode/tree/1.148.0/extensions/git-base', dir: 'src/renderer/src/ide/vendor/git-base' },
  { name: 'Seti UI file icons (the built-in icon theme, from VS Code theme-seti)', version: '1.148.0', licence: 'MIT', source: 'https://github.com/microsoft/vscode/tree/1.148.0/extensions/theme-seti', dir: 'src/renderer/src/ide/vendor/seti-ui' }
]

const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'))

// The grammars the app ships for languages VS Code does not (scripts/fetch-language-grammars.mjs): one entry per
// source, read from the index that script writes, so this list cannot fall behind the files.
const GRAMMARS = 'src/renderer/src/ide/vendor/grammars'
const copiedGrammars = () => readJson(join(root, GRAMMARS, 'index.json')).map((g) => ({
  name: `${g.languages.map((l) => l.name).join(' and ')} grammar and language configuration (${g.repo}, the ${g.extension} extension)`,
  version: `${g.version}, commit ${g.commit.slice(0, 12)}`, licence: g.licence, source: g.source, dir: `${GRAMMARS}/${g.folder}`
}))

// Where `name` is installed, as Node would find it from `from`: the nearest node_modules going up.
function find(name, from) {
  for (let dir = from; ; dir = dirname(dir)) {
    const at = join(dir, 'node_modules', name)
    if (existsSync(join(at, 'package.json'))) return at
    if (dir === dirname(dir) || dir === root) break
  }
  const top = join(root, 'node_modules', name)
  return existsSync(join(top, 'package.json')) ? top : null
}

const licenceOf = (pkg) => {
  const l = pkg.license ?? pkg.licenses
  if (typeof l === 'string') return l
  if (Array.isArray(l)) return l.map((x) => x.type ?? x).join(' OR ')
  return l?.type ?? 'UNKNOWN'
}

// Where the source is, as a web address: npm allows "owner/repo", git+https, ssh and git@ forms for the same thing.
const sourceOf = (pkg) => {
  const repo = typeof pkg.repository === 'string' ? pkg.repository : pkg.repository?.url
  const at = (repo ?? pkg.homepage ?? `https://www.npmjs.com/package/${pkg.name}`).replace(/^git\+/, '').replace(/\.git$/, '')
  if (/^[\w.-]+\/[\w.-]+$/.test(at)) return `https://github.com/${at}`
  return at.replace(/^github:/, 'https://github.com/').replace(/^(ssh:\/\/git@|git:\/\/(git@)?|git@)github\.com[:/]/, 'https://github.com/')
}

// The build swaps jschardet (LGPL) for the app's own stub, so its code does not ship. Said only while that holds.
const jschardetReplaced = () => /jschardet:\s*resolve\('src\/renderer\/src\/stubs\/jschardet\.ts'\)/.test(readFileSync(join(root, 'electron.vite.config.ts'), 'utf8'))

// The licence and notice files a package ships, joined; '' when it ships none.
function textsOf(dir) {
  return readdirSync(dir).filter((f) => LICENCE_FILE.test(f)).sort()
    .map((f) => readFileSync(join(dir, f), 'utf8').replace(/\r\n/g, '\n').trim()).filter(Boolean).join('\n\n')
}

function shipped() {
  const app = readJson(join(root, 'package.json'))
  const roots = [...Object.keys(app.dependencies ?? {}), ...Object.keys(app.devDependencies ?? {}).filter((n) => !BUILD_ONLY.some((r) => r.test(n)))]
  const seen = new Map() // name@version -> package
  const walk = (name, from, optional) => {
    const dir = find(name, from)
    if (!dir) {
      if (optional) return // an optional package for another platform, not installed here
      throw new Error(`${name} (needed from ${from}) is not installed; run npm ci first`)
    }
    const pkg = readJson(join(dir, 'package.json'))
    const key = `${pkg.name}@${pkg.version}`
    if (seen.has(key)) return
    seen.set(key, { name: pkg.name, version: pkg.version, licence: licenceOf(pkg), source: sourceOf(pkg), text: textsOf(dir) })
    if (RUNTIME_ONLY.includes(pkg.name)) return
    for (const dep of Object.keys(pkg.dependencies ?? {})) walk(dep, dir, false)
    for (const dep of Object.keys(pkg.optionalDependencies ?? {})) walk(dep, dir, true)
  }
  for (const name of roots) walk(name, root, false)
  return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version))
}

const copied = () => [...COPIED, ...copiedGrammars()].map((c) => {
  const text = textsOf(join(root, c.dir))
  if (!text) throw new Error(`${c.dir} has no LICENSE or NOTICE file`)
  return { ...c, text }
})

function render(packages) {
  const byLicence = new Map()
  for (const p of packages) byLicence.set(p.licence, (byLicence.get(p.licence) ?? 0) + 1)
  // Packages with the very same licence text share one copy of it.
  const byText = new Map()
  for (const p of packages) byText.set(p.text, [...(byText.get(p.text) ?? []), p])
  const groups = [...byText.entries()].sort((a, b) => a[1][0].name.localeCompare(b[1][0].name))
  const lines = [
    '# Third-party notices',
    '',
    'Signoff AI is built with the open-source packages below. Each stays under its own licence.',
    'This file is generated: `npm run notices` writes it, and `npm test` fails when it is out of date.',
    'Do not edit it by hand.',
    '',
    '- Electron also carries Chromium, Node.js and V8, each under its own licence. Electron publishes their notices',
    '  with every release as `LICENSES.chromium.html` (https://github.com/electron/electron/releases, the version in',
    '  the table below).',
    '- elkjs is under EPL-2.0 and is used unchanged; its source is at the address listed for it below.',
    '- dompurify is offered under MPL-2.0 or Apache-2.0; Signoff AI uses it under Apache-2.0.',
    '- The list is what may ship: a package here may not end up in the app, but none that ships is left out.',
    ...(jschardetReplaced() && packages.some((p) => p.name === 'jschardet')
      ? ['- jschardet (LGPL-2.1+) is listed because the editor depends on it, but its code is not in the app: the build',
         '  replaces it with Signoff AI\'s own stub (`electron.vite.config.ts`).']
      : []),
    '',
    `## Summary (${packages.length} packages)`,
    '',
    '| Licence | Packages |',
    '|---|---|',
    ...[...byLicence.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([l, n]) => `| ${l} | ${n} |`),
    '',
    '## Packages',
    '',
    '| Package | Version | Licence | Source |',
    '|---|---|---|---|',
    ...packages.map((p) => `| ${p.name} | ${p.version} | ${p.licence} | ${p.source} |`),
    '',
    '## Files copied from other projects',
    '',
    'Kept in the source tree, each folder with its own LICENSE and NOTICE.',
    '',
    '| Files | From version | Licence | Source | Kept in |',
    '|---|---|---|---|---|',
    ...copied().map((c) => `| ${c.name} | ${c.version} | ${c.licence} | ${c.source} | ${c.dir} |`),
    '',
    '## Licence texts',
    ''
  ]
  for (const [text, group] of groups) {
    lines.push(`### ${group.map((p) => `${p.name} ${p.version}`).join(', ')}`, '')
    if (text) lines.push('```text', text.replace(/```/g, "'''"), '```', '')
    else lines.push(`No licence file in the package. Licence named in its package.json: ${[...new Set(group.map((p) => p.licence))].join(', ')}.`, '')
  }
  for (const c of copied()) lines.push(`### ${c.name}`, '', '```text', c.text.replace(/```/g, "'''"), '```', '')
  return lines.join('\n')
}

const wanted = render(shipped())
if (process.argv.includes('--check')) {
  const have = existsSync(OUT) ? readFileSync(OUT, 'utf8') : ''
  if (have !== wanted) {
    console.error('THIRD-PARTY-NOTICES.md is out of date (or missing). Run: npm run notices')
    process.exit(1)
  }
  console.log('THIRD-PARTY-NOTICES.md is up to date')
} else {
  writeFileSync(OUT, wanted)
  console.log(`wrote THIRD-PARTY-NOTICES.md`)
}
