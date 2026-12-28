// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import type { AddonManifest } from '../../shared/addon-api'
import { addonFolders, folderHash, readManifest } from '../addon-manifest'
import { createHmac, randomBytes, timingSafeEqual } from 'crypto'
import { approvalFor, isApproval, sealedFields, type ApprovalData, type ApprovalSeal, type ApprovalStore } from '../addon-approvals'
import { isDataOnly } from '../../shared/addon-kind'

// Add-ons written into a temp add-ons folder for the host and runtime tests.
export const tempAddonsDir = (): string => join(realpathSync(mkdtempSync(join(tmpdir(), 'addons-'))), 'addons')

export function writeAddon(dir: string, id: string, code: string, manifest: Partial<AddonManifest> = {}): void {
  mkdirSync(join(dir, id), { recursive: true })
  const m: AddonManifest = { id, name: id, version: '1.0.0', api: 1, entry: 'main.js', permissions: [], description: `test add-on ${id}`, ...manifest }
  writeFileSync(join(dir, id, 'addon.json'), JSON.stringify(m, null, 2))
  if (!m.entry) throw new Error('writeAddon writes a code add-on: it needs an entry')
  writeFileSync(join(dir, id, m.entry), code)
}

// The app's seal on approvals, for tests: a key of its own and the last signature per add-on, as the signer and its
// table keep them (the real pair is tested in addon-approvals.test.ts).
export function testSeal(): ApprovalSeal {
  const key = randomBytes(32)
  const last = new Map<string, Buffer>()
  const mac = (id: string, a: Parameters<typeof sealedFields>[1]): Buffer => createHmac('sha256', key).update(JSON.stringify(sealedFields(id, a))).digest()
  return { sign: (id, a) => void last.set(id, mac(id, a)), holds: (id, a) => isApproval(a) && last.has(id) && timingSafeEqual(last.get(id)!, mac(id, a)) }
}
// With allowsAll below: every well-formed approval holds.
export const anySeal: ApprovalSeal = { sign: () => {}, holds: (_id, a) => isApproval(a) }

// For tests that are not about approvals: a store that reads as if you had allowed every code add-on in the folder
// exactly as it is on disk now (its permissions too; no programs). Nothing is kept.
export function allowsAll(dir: string): ApprovalStore {
  return {
    read: () => {
      const data: ApprovalData = { approvals: {}, asked: {} }
      for (const id of addonFolders(dir)) {
        const m = readManifest(join(dir, id), id)
        if (m.ok && !isDataOnly(m.manifest)) data.approvals[id] = approvalFor(m.manifest, folderHash(join(dir, id)), [], false, undefined, new Date(0))
      }
      return data
    },
    write: () => {}
  }
}

export const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
