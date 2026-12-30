// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { dirname, join } from '../shared/path'
import { createHash } from 'crypto'
import { existsSync, readFileSync, statSync } from 'fs'
import { manifestKey, programLine } from './addon-manifest'
import { commandOnPath } from './program-path'
import { writeJsonAtomically } from './json-file'
import { isDataOnly } from '../shared/addon-kind'
import type { AddonManifest, AddonPermission, AddonStatus, LanguageServerSpec } from '../shared/addon-api'
import type { Signer } from './signer'
import type { Store } from './store'

// What you allowed each code add-on to do (SIGNOFF-61, audit C1 and M8).
// - Given only in a macOS dialog drawn by the main process (ipc-addons.ts); the page has no call that approves.
// - Bound to what was shown: the folder's content hash, and for each language server the program's absolute path,
//   its arguments and the SHA-256 of the program file. Anything else waits for a new approval.
// - Every code add-on needs one before its first load, also one that asks for no permission.
// - trustChanges: you ticked "trust changes" for this add-on. A changed folder then loads without a question as
//   long as addon.json is the same (manifestKey). Never offered for an add-on that runs programs.
// - Kept in its own file beside the add-ons folder, and signed by the app (ApprovalSeal below): the file counts
//   only while it is exactly what the app signed last for that add-on. A record written or changed by anything
//   else, or an older signed copy put back, reads as "nothing approved". "Trust changes" is part of what is signed.
export const APPROVALS_FILE = 'addon-approvals.json'
export const MAX_APPROVED_HASHES = 20

export type ApprovedProgram = { server: string; command: string; path: string; args: string[]; sha256: string; addonHash: string }
export type AddonApproval = {
  hashes: string[]                 // folder hashes you allowed (or that loaded under trustChanges), newest last
  manifestKey: string              // addon.json as it was when you allowed it
  permissions: AddonPermission[]
  programs: ApprovedProgram[]
  trustChanges: boolean
  at: string
}
export type ApprovalData = { approvals: Record<string, AddonApproval> }
export type ApprovalStore = { read(): ApprovalData; write(next: ApprovalData): void }
const EMPTY: ApprovalData = { approvals: {} }

export const approvalsFile = (addonsDir: string): string => join(dirname(addonsDir), APPROVALS_FILE)

// Proof that an approval is the one you gave (main/signer.ts; the key never leaves the main process).
// - sign: only after the macOS dialog ('dialog'), or when a version loads under a "trust changes" you signed ('standing').
// - holds: the record is exactly what was signed last for that add-on. Never throws: a malformed record does not hold.
export type ApprovalSeal = { sign(id: string, a: AddonApproval, origin: 'dialog' | 'standing'): void; holds(id: string, a: unknown): boolean }

const isTexts = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string')
// The shape an approval must have before anything reads it: the file is plain JSON anyone could have written.
export function isApproval(a: unknown): a is AddonApproval {
  if (!a || typeof a !== 'object' || Array.isArray(a)) return false
  const r = a as Record<string, unknown>
  return isTexts(r.hashes) && typeof r.manifestKey === 'string' && isTexts(r.permissions) && typeof r.trustChanges === 'boolean' && typeof r.at === 'string'
    && Array.isArray(r.programs) && r.programs.every((p: Record<string, unknown> | null) =>
      !!p && typeof p === 'object' && [p.server, p.command, p.path, p.sha256, p.addonHash].every((x) => typeof x === 'string') && isTexts(p.args))
}

// Everything an approval says, in a fixed order: what the signature covers. Change any of it and it no longer holds.
export const sealedFields = (id: string, a: AddonApproval): string[] => [
  id, a.manifestKey, JSON.stringify(a.permissions), a.trustChanges ? 'trust changes' : 'ask on change', a.at, JSON.stringify(a.hashes),
  JSON.stringify(a.programs.map((p) => [p.server, p.command, p.path, p.args, p.sha256, p.addonHash]))
]

// The app's seal: the install's signer, with the signature kept in the store's signatures table (kind 'addon').
export function signerSeal(signer: Signer, db: Store): ApprovalSeal {
  return {
    sign: (id, a, origin) => signer.seal(db, 'addon', id, origin, sealedFields(id, a)),
    holds: (id, a) => isApproval(a) && signer.sealed(db, 'addon', id, sealedFields(id, a))
  }
}

// The file store. A file that cannot be read counts as "nothing approved": every code add-on then asks again.
export function fileApprovals(file: string): ApprovalStore {
  return {
    read: () => {
      if (!existsSync(file)) return structuredClone(EMPTY)
      try {
        const r = JSON.parse(readFileSync(file, 'utf8')) as Partial<ApprovalData>
        return { approvals: plain(r.approvals) ? r.approvals as ApprovalData['approvals'] : {} }
      } catch (e) {
        console.error(`add-on approvals: ${file} cannot be read, so nothing counts as approved:`, (e as Error).message)
        return structuredClone(EMPTY)
      }
    },
    write: (next) => writeJsonAtomically(file, next)
  }
}
const plain = (v: unknown): boolean => !!v && typeof v === 'object' && !Array.isArray(v)

export function memoryApprovals(): ApprovalStore {
  let data = structuredClone(EMPTY)
  return { read: () => structuredClone(data), write: (next) => { data = structuredClone(next) } }
}

export const sha256File = (file: string): string => createHash('sha256').update(readFileSync(file)).digest('hex')

// A program's hash for lists (not for starting it): kept while the file's size, time and inode stay the same.
const hashed = new Map<string, { stamp: string; sha256: string }>()
function sha256Cached(file: string): string {
  const st = statSync(file)
  const stamp = `${st.size}:${st.mtimeMs}:${st.ino}`
  const have = hashed.get(file)
  if (have?.stamp === stamp) return have.sha256
  const sha256 = sha256File(file)
  hashed.set(file, { stamp, sha256 })
  return sha256
}

// Where a server's command is now, and the hash of that file. null: not installed (not on PATH, or not runnable).
export function resolveProgram(spec: LanguageServerSpec, path: string): { path: string; sha256: string } | null {
  const found = commandOnPath(spec.command, path)
  return found ? { path: found, sha256: sha256File(found) } : null
}

const sameArgs = (a: string[], b: string[]): boolean => a.length === b.length && a.every((x, i) => x === b[i])

// Why this server's program may not start now, or null when it is exactly what you approved.
// fresh: read the file again (before starting it). Lists pass false and reuse a hash while the file looks untouched.
export function programProblem(approval: AddonApproval | undefined, spec: LanguageServerSpec, addonHash: string, path: string, fresh: boolean): string | null {
  const line = programLine(spec)
  const p = approval?.programs.find((x) => x.server === spec.id)
  if (!p) return `${line} is not approved`
  if (p.command !== spec.command || !sameArgs(p.args, spec.args)) return `${line} is not what you approved (${[p.command, ...p.args].join(' ')})`
  if (p.addonHash !== addonHash) return `${line}: the add-on changed since you approved this program`
  const found = commandOnPath(spec.command, path)
  if (!found) return `${spec.command} is not installed or not on your PATH`
  if (found !== p.path) return `${spec.command} is now ${found}, not the ${p.path} you approved`
  let now: string
  try {
    now = fresh ? sha256File(found) : sha256Cached(found)
  } catch (e) {
    return `${found} cannot be read: ${(e as Error).message}`
  }
  return now === p.sha256 ? null : `${found} changed since you approved it`
}

// The program to start for a server: the approved path and arguments. Throws when anything differs from the approval.
export function approvedProgram(approval: AddonApproval | undefined, spec: LanguageServerSpec, addonHash: string, path: string): { path: string; args: string[] } {
  const problem = programProblem(approval, spec, addonHash, path, true)
  if (problem) throw new Error(`${problem}. Review the add-on in Add-ons to allow it.`)
  return { path: approval!.programs.find((x) => x.server === spec.id)!.path, args: [...spec.args] }
}

export type ApprovalNeed = 'none' | 'first' | 'changed' | 'manifest'

// Whether a code add-on at this folder hash waits for you, and why.
// - none: this exact content was allowed, or its code changed and you trust its changes (same addon.json);
// - first: never allowed; changed: files changed since; manifest: addon.json asks for something else now.
export function approvalNeed(m: AddonManifest, hash: string, approval: AddonApproval | undefined): ApprovalNeed {
  if (isDataOnly(m)) return 'none'
  if (!approval) return 'first'
  if (approval.manifestKey !== manifestKey(m)) return 'manifest'
  if (approval.hashes.includes(hash)) return 'none'
  return approval.trustChanges && !m.languageServers?.length ? 'none' : 'changed'
}

// A valid add-on's status: a code add-on waits for you until you allowed exactly this content.
export function addonStatus(m: AddonManifest, hash: string, disabled: string[], approval: AddonApproval | undefined, path: string): {
  status: Exclude<AddonStatus, 'invalid' | 'built-in'>; need: ApprovalNeed; adds: AddonPermission[]; addsPrograms: string[]
} {
  const need = approvalNeed(m, hash, approval)
  const approved = approval?.permissions ?? []
  const adds = need === 'none' ? [] : m.permissions.filter((p) => !approved.includes(p))
  const addsPrograms = isDataOnly(m) ? [] : (m.languageServers ?? []).filter((s) => programProblem(approval, s, hash, path, false) !== null).map(programLine)
  return { status: need !== 'none' ? 'needs-approval' : disabled.includes(m.id) ? 'disabled' : 'ready', need, adds, addsPrograms }
}

export function approvalReason(need: ApprovalNeed, adds: string[], programs: string[]): string | null {
  if (need === 'none') return programs.length ? `will not run until you review it: ${programs.join(', ')}` : null
  const parts = [...(adds.length ? [`adds permission ${adds.join(', ')}`] : []), ...(programs.length ? [`runs ${programs.join(', ')}`] : [])]
  const why = need === 'first' ? 'not allowed yet' : need === 'changed' ? 'its files changed' : 'addon.json changed'
  return `needs approval: ${[why, ...parts].join('; ')}`
}

// What a permission lets an add-on do, as one bullet of the dialog. process.spawn has none of its own: its bullet
// names the programs (below).
export const PERMISSION_WORDS: Record<Exclude<AddonPermission, 'process.spawn'>, string> = {
  'board.read': 'See session titles, the paths of files you open, and what your decision cards say.',
  'files.read': 'Read files in the folder you have open.'
}
export const TRUST_CHANGES_LABEL = 'Trust changes: load new versions of this add-on without asking'

export type ProgramFound = { spec: LanguageServerSpec; found: { path: string; sha256: string } | null }
// detail: what you read first. details: everything technical, shown only after "Details…" (ipc-addons.ts).
export type ApprovalQuestion = { message: string; detail: string; details: string; checkbox: string | null; yes: string; no: string }

// "What it can do": one to four plain bullets, from the permissions it asks for.
export function whatItCanDo(permissions: AddonPermission[], programs: ProgramFound[]): string[] {
  const [sessions, files] = [permissions.includes('board.read'), permissions.includes('files.read')]
  const cannot = !sessions && !files ? 'It cannot see your sessions, files or the network.'
    : !sessions ? 'It cannot see your sessions or the network.'
      : !files ? 'It cannot see your files or the network.' : 'It cannot reach the network.'
  const first = `Add commands, icons and a side panel inside the app. ${cannot}`
  const installed = programs.filter((p) => p.found)
  return [
    first,
    ...(['board.read', 'files.read'] as const).filter((p) => permissions.includes(p)).map((p) => PERMISSION_WORDS[p]),
    ...(installed.length ? [`Run ${installed.map((p) => p.spec.command).join(' and ')} on this computer for ${[...new Set(installed.flatMap((p) => p.spec.languages))].join(', ')} files. It runs as you, like any program you start.`] : [])
  ]
}

// The words of the macOS dialog. Everything the approval covers is in it (the technical part under Details):
// nothing else is stored.
export function approvalQuestion(m: AddonManifest, need: ApprovalNeed, programs: ProgramFound[], hash: string): ApprovalQuestion {
  const missing = programs.filter((p) => !p.found)
  const offerTrust = !programs.length
  const detail = [
    m.description.trim().split('\n')[0] || 'It gives no description.',
    '',
    ...(need === 'changed' ? ['Its files changed since you allowed it.', ''] : need === 'manifest' ? ['What it asks for changed since you allowed it.', ''] : []),
    'What it can do:',
    ...whatItCanDo(m.permissions, programs).map((b) => `• ${b}`),
    ...(missing.length ? ['', `Not installed, so not allowed now: ${missing.map((p) => p.spec.command).join(', ')}. Install ${missing.length > 1 ? 'them' : 'it'} and review this add-on again.`] : [])
  ]
  const details = [
    `${m.name} (${m.id}), version ${m.version}`,
    `Folder hash: ${hash}`,
    `Permissions: ${m.permissions.length ? m.permissions.join(', ') : 'none'}`,
    ...programs.map(({ spec, found }) => (found
      ? `Program ${spec.id}: ${[found.path, ...spec.args].join(' ')}\n   for ${spec.languages.join(', ')} files, file hash (SHA-256) ${found.sha256}`
      : `Program ${spec.id}: ${programLine(spec)} is not installed`)),
    '',
    'It runs its own code in a closed frame inside Signoff AI. It cannot reach the app\'s window, your terminals, Claude\'s permission requests or the network. Lines it adds to a decision card are shown under its name.',
    ...(programs.length ? ['A program it names runs outside the frame, with your account\'s full access. Allow it only if you know it.'] : []),
    ...(offerTrust ? ['Trust changes: Customize Signoff changes this add-on, and so can anything else that writes its folder. You are still asked when addon.json changes.'] : []),
    'If the add-on or a program file changes, you are asked again.'
  ]
  return {
    message: `Allow the add-on "${m.name}"?`,
    detail: detail.join('\n'),
    details: details.join('\n'),
    // Offered only when no program is involved: a program's approval is tied to the add-on's exact content.
    checkbox: offerTrust ? TRUST_CHANGES_LABEL : null,
    yes: 'Allow',
    no: 'Not now'
  }
}

// The approval to store after "Allow": bound to the hash and programs that were shown.
export function approvalFor(m: AddonManifest, hash: string, programs: ProgramFound[], trustChanges: boolean, before: AddonApproval | undefined, now: Date): AddonApproval {
  // Earlier versions stay allowed only while addon.json is the same: a rollback then needs no new question.
  const kept = before && before.manifestKey === manifestKey(m) ? before.hashes.filter((h) => h !== hash) : []
  return {
    hashes: [...kept, hash].slice(-MAX_APPROVED_HASHES),
    manifestKey: manifestKey(m),
    permissions: [...m.permissions],
    programs: programs.flatMap(({ spec, found }) => (found ? [{ server: spec.id, command: spec.command, path: found.path, args: [...spec.args], sha256: found.sha256, addonHash: hash }] : [])),
    trustChanges: trustChanges && !programs.length,
    at: now.toISOString()
  }
}
