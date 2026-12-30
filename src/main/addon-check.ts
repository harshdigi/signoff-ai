// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { dirname, join, resolve } from '../shared/path'
import { relativePath } from '../shared/system-paths'
import { spawnSync } from 'child_process'
import { existsSync, readdirSync, readFileSync, statSync } from 'fs'
import { addonFolders, folderHash, inside, readManifest } from './addon-manifest'
import { addonStatus, approvalReason, type AddonApproval } from './addon-approvals'
import type { AddonStateData } from './addon-state'
import { NOW_BUILT_IN } from './first-party-addons'

// signoff addon check | list (SIGNOFF-59 step 3). Nothing here runs an add-on's code.
const CODE = /\.m?js$/
const CHECK_TIMEOUT_MS = 20_000

// mayBeMissing: no such program means there is no Node, and the syntax check is skipped (node-runner.ts).
export type NodeRunner = { bin: string; env: NodeJS.ProcessEnv; mayBeMissing?: boolean }

// Problems with one add-on, one line each; [] when it is fine.
// - the manifest, as the host reads it: entry exists, permissions known, api supported;
// - every .js / .mjs file parses as an ES module (node --check, the file given as module input);
// - every import names a file inside the add-on's own folder: the window loads nothing else.
export function checkAddon(dir: string, id: string, node: NodeRunner): string[] {
  const folder = join(dir, id)
  if (!existsSync(folder) || !statSync(folder).isDirectory()) return [`no add-on ${id} in ${dir}`]
  const problems: string[] = []
  const m = readManifest(folder, id)
  if (!m.ok) problems.push(`addon.json: ${m.reason}`)
  for (const file of codeFiles(folder)) {
    const rel = relativePath(folder, file)
    const code = readFileSync(file, 'utf8')
    const syntax = syntaxError(code, node)
    if (syntax) problems.push(`${rel}:${syntax}`)
    for (const spec of importsOf(code)) {
      const bad = badImport(folder, file, spec)
      if (bad) problems.push(`${rel}: imports "${spec}": ${bad}`)
    }
  }
  return problems
}

// One line per add-on: id, version and status, or why it is not loaded.
// approvals: the ones that count. Only the app can tell (it holds the key that signs them, addon-approvals.ts), so
// `signoff addon list` asks the running app for these lines; with none given every code add-on reads as waiting.
// builtIn: whether an add-on is one whose work moved into the app (the host knows; first-party-addons.ts).
export function listAddons(dir: string, state: AddonStateData, approvals: Record<string, AddonApproval>, path: string, builtIn: (id: string) => boolean): string[] {
  const folders = addonFolders(dir)
  if (!folders.length) return [`no add-ons in ${dir}`]
  return folders.map((id) => {
    const m = readManifest(join(dir, id), id)
    if (!m.ok) return `${id}  not loaded: ${m.reason}`
    if (builtIn(id)) return `${id}  v${m.manifest.version}  built-in (${NOW_BUILT_IN}; not loaded)`
    const { status, need, adds, addsPrograms } = addonStatus(m.manifest, folderHash(join(dir, id)), state.disabled, approvals[id], path)
    // The status already says "needs-approval": the reason goes in without repeating it.
    const why = approvalReason(need, adds, addsPrograms)?.replace(/^needs approval: /, '')
    return `${id}  v${m.manifest.version}  ${status}${why ? ` (${why})` : ''}`
  })
}

function codeFiles(folder: string): string[] {
  const out: string[] = []
  const walk = (d: string): void => {
    for (const n of readdirSync(d).sort()) {
      if (n.startsWith('.')) continue
      const p = join(d, n)
      if (statSync(p).isDirectory()) walk(p)
      else if (CODE.test(n)) out.push(p)
    }
  }
  walk(folder)
  return out
}

// "<line>: SyntaxError: ..." or null. A plain `node --check file.js` passes broken code when there is no package.json
// (it falls back to CommonJS detection), so the code goes in on stdin as a module.
function syntaxError(code: string, node: NodeRunner): string | null {
  const r = spawnSync(node.bin, ['--input-type=module', '--check'], { input: code, env: node.env, encoding: 'utf8', timeout: CHECK_TIMEOUT_MS })
  if (node.mayBeMissing && (r.error as NodeJS.ErrnoException | undefined)?.code === 'ENOENT') return null
  if (r.error) return ` could not run the syntax check: ${r.error.message}`
  if (r.status === 0) return null
  const line = /\[stdin\]:(\d+)/.exec(r.stderr)?.[1] ?? '?'
  const error = /^(\w*Error: .*)$/m.exec(r.stderr)?.[1] ?? (r.stderr.trim().split('\n')[0] || `exit ${r.status}`)
  return `${line}: ${error}`
}

// Static, re-export and dynamic imports with a literal name. Comments go first: a JSDoc type such as
// {import('../addon-api').SignoffApi} is not an import.
export function importsOf(code: string): string[] {
  const bare = code.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"\\])\/\/.*$/gm, '$1')
  const found = new Set<string>()
  const re = /\b(?:import|export)\b[^'"`;]*?\bfrom\s*['"]([^'"]+)['"]|\bimport\s*['"]([^'"]+)['"]|\bimport\(\s*['"]([^'"]+)['"]\s*\)/g
  for (const m of bare.matchAll(re)) found.add(m[1] ?? m[2] ?? m[3])
  return [...found]
}

function badImport(folder: string, file: string, spec: string): string | null {
  if (!spec.startsWith('./') && !spec.startsWith('../')) return 'an add-on can import only its own files (./name.js)'
  const target = resolve(dirname(file), spec)
  if (!inside(folder, target)) return 'it is outside the add-on folder'
  if (!existsSync(target) || !statSync(target).isFile()) return 'no such file (give the full name, with .js)'
  return null
}
