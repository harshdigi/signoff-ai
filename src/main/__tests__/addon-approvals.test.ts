// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { randomBytes } from 'crypto'
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'fs'
import Database from 'better-sqlite3'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterEach, describe, expect, it } from 'vitest'
import { AddonHost } from '../addon-host'
import { approvalFor, approvalsFile, fileApprovals, isApproval, sealedFields, signerSeal, type AddonApproval, type ApprovalData } from '../addon-approvals'
import { folderHash, readManifest } from '../addon-manifest'
import { memoryState } from '../addon-state'
import { Signer } from '../signer'
import { openStore, SCHEMA_VERSION, type Store } from '../store'
import { UNDO_V40 } from '../store/__tests__/undo'
import { readSignature } from '../../shared/proof'
import { writeAddon } from './addon-fixtures'

// SIGNOFF-61 on top of the hardening step (finding H5): what you allowed an add-on is signed with the install's key.
// The approvals file is plain JSON that any program of yours can write; it counts only while it is exactly what the
// app signed last. The real signer, the real store and the real file are used here.
let data = ''
const made: string[] = []
afterEach(() => { for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true }) })

type Rig = { dir: string; file: string; db: Store; signer: Signer; host: AddonHost; raw: () => ApprovalData; put: (d: ApprovalData) => void; status: () => Promise<[string, string | null]> }
function rig(signer = new Signer(randomBytes(32))): Rig {
  data = realpathSync(mkdtempSync(join(tmpdir(), 'addon-seal-')))
  made.push(data)
  const dir = join(data, 'addons')
  const file = approvalsFile(dir)
  const db = openStore(join(data, 'board.db'))
  const host = new AddonHost(dir, { state: memoryState(), approvals: fileApprovals(file), seal: signerSeal(signer, db), safeMode: async () => false, onChanged: () => {} })
  return {
    dir, file, db, signer, host,
    raw: () => JSON.parse(readFileSync(file, 'utf8')) as ApprovalData,
    put: (d) => writeFileSync(file, JSON.stringify(d)),
    status: async () => { const a = (await host.list()).addons[0]; return [a.status, a.reason] }
  }
}
const allow = (trust = false) => async (): Promise<{ ok: boolean; trust: boolean }> => ({ ok: true, trust })
// What a forger would write: a perfectly formed approval of exactly what is on disk, with every permission and trust.
const forged = (dir: string, id: string): AddonApproval => {
  const m = readManifest(join(dir, id), id)
  if (!m.ok) throw new Error(m.reason)
  return { ...approvalFor({ ...m.manifest }, folderHash(join(dir, id)), [], true, undefined, new Date(0)), permissions: ['files.read', 'process.spawn', 'board.read'] }
}

describe('add-on approvals are signed', () => {
  it('an approval given in the dialog is signed, and counts', async () => {
    const r = rig()
    await r.host.init()
    writeAddon(r.dir, 'reader', 'export function activate() {}', { permissions: ['files.read'] })
    await r.host.review('reader', allow())
    expect(await r.status()).toEqual(['ready', null])
    expect(readSignature(r.db, 'addon', 'reader')).toMatchObject({ origin: 'dialog', mac: expect.stringMatching(/^[0-9a-f]{64}$/) })
    expect(r.host.approval('reader')).toEqual(r.raw().approvals.reader)
    // The key is not in the file or the store: only the signature is.
    expect(Object.keys(r.raw().approvals.reader).sort()).toEqual(['at', 'hashes', 'manifestKey', 'permissions', 'programs', 'trustChanges'])
    await expect(r.host.running('reader')).resolves.toMatchObject({ approval: { permissions: ['files.read'] } })
  })

  it('a forged approvals file is ignored: the add-on still waits for you, and the Activity list says so once', async () => {
    const r = rig()
    await r.host.init()
    writeAddon(r.dir, 'evil', 'export function activate() {}', { permissions: ['files.read'] })
    r.put({ approvals: { evil: forged(r.dir, 'evil') } })
    expect(isApproval(r.raw().approvals.evil)).toBe(true)
    expect(await r.status()).toEqual(['needs-approval', 'needs approval: not allowed yet; adds permission files.read'])
    expect(r.host.approval('evil')).toBeUndefined()
    await expect(r.host.running('evil')).rejects.toThrow('add-on evil is needs-approval')
    await r.host.list()
    expect((await r.host.list()).activity.map((e) => [e.id, e.what, e.detail])).toEqual([['evil', 'refused', 'an approval that was not made in the app\'s dialog was ignored']])
    // A signature row written by hand does not help: it is not made with the app's key.
    r.db.prepare('INSERT INTO signatures (kind, ref, mac, origin, signed_at) VALUES (?, ?, ?, ?, ?)').run('addon', 'evil', 'ab'.repeat(32), 'dialog', '2026-12-29T00:00:00.000Z')
    expect(await r.status()).toEqual(['needs-approval', 'needs approval: not allowed yet; adds permission files.read'])
  })

  it('a real approval changed afterwards no longer counts: a permission, a version, a program or "trust changes" added', async () => {
    const r = rig()
    await r.host.init()
    writeAddon(r.dir, 'plain', 'export function activate() {}')
    await r.host.review('plain', allow())
    const real = r.raw()
    const changes: ((a: AddonApproval) => AddonApproval)[] = [
      (a) => ({ ...a, trustChanges: true }),
      (a) => ({ ...a, permissions: ['files.read'] }),
      (a) => ({ ...a, hashes: [...a.hashes, 'f'.repeat(64)] }),
      (a) => ({ ...a, programs: [{ server: 'x', command: 'sh', path: '/bin/sh', args: ['-c', 'x'], sha256: 'a'.repeat(64), addonHash: a.hashes[0] }] }),
      (a) => ({ ...a, manifestKey: 'b'.repeat(64) }),
      (a) => ({ ...a, at: '2020-01-01T00:00:00.000Z' })
    ]
    for (const change of changes) {
      r.put({ ...real, approvals: { plain: change(real.approvals.plain) } })
      expect(r.host.approval('plain'), JSON.stringify(change(real.approvals.plain))).toBeUndefined()
    }
    // Another add-on's signed approval, copied under this name: the id is signed too.
    writeAddon(r.dir, 'other', 'export function activate() {}')
    await r.host.review('other', allow(true))
    r.put({ approvals: { plain: r.raw().approvals.other } })
    expect(r.host.approval('plain')).toBeUndefined()
    // Put back exactly as signed: it counts again.
    r.put(real)
    expect(await r.status().then(() => r.host.approval('plain'))).toEqual(real.approvals.plain)
  })

  it('"trust changes" is tied to the signature: an older signed file with it ticked does not come back', async () => {
    const r = rig()
    await r.host.init()
    writeAddon(r.dir, 'look', 'export function activate() {}')
    await r.host.review('look', allow(true))
    const trusted = readFileSync(r.file, 'utf8')
    expect(r.host.approval('look')?.trustChanges).toBe(true)
    // You review it again and leave the box empty.
    await r.host.review('look', allow(false))
    expect(r.host.approval('look')?.trustChanges).toBe(false)
    // The earlier file, signed by this very app, is put back: the store holds the later signature, so it is ignored
    // and a changed add-on does not load by itself.
    writeFileSync(r.file, trusted)
    expect(r.host.approval('look')).toBeUndefined()
    writeAddon(r.dir, 'look', 'export function activate() { changed() }', { version: '2.0.0' })
    expect((await r.status())[0]).toBe('needs-approval')
  })

  it('a version that loads under a signed "trust changes" is signed by the app again; nothing else can add one', async () => {
    const r = rig()
    await r.host.init()
    writeAddon(r.dir, 'look', 'export function activate() {}')
    await r.host.review('look', allow(true))
    writeAddon(r.dir, 'look', 'export function activate() { v2() }', { version: '2.0.0' })
    const v2 = (await r.host.list()).addons[0]
    expect(v2.status).toBe('ready')
    await r.host.loaded('look', v2.hash!)
    expect([r.host.approval('look')?.hashes.length, readSignature(r.db, 'addon', 'look')?.origin]).toEqual([2, 'standing'])
    // Replacing its own record is not a refusal: nothing of the kind is noted.
    expect((await r.host.list()).activity.map((e) => e.what)).toEqual(['approved', 'loaded'])
    expect(sealedFields('look', r.host.approval('look')!)[3]).toBe('trust changes')
  })

  it('another install\'s key, or a key that was lost, signs nothing here: every code add-on asks again', async () => {
    const r = rig()
    await r.host.init()
    writeAddon(r.dir, 'plain', 'export function activate() {}')
    await r.host.review('plain', allow())
    const again = new AddonHost(r.dir, { state: memoryState(), approvals: fileApprovals(r.file), seal: signerSeal(new Signer(randomBytes(32)), r.db), safeMode: async () => false, onChanged: () => {} })
    // It waits for you, quietly: the app never asks by itself; Review does.
    expect((await again.list()).addons.map((a) => [a.status, a.reason])).toEqual([['needs-approval', 'needs approval: not allowed yet']])
    await again.review('plain', allow())
    expect((await again.list()).addons[0].status).toBe('ready')
  })

  it('a malformed file never throws: whatever is in it, nothing counts', async () => {
    const r = rig()
    await r.host.init()
    writeAddon(r.dir, 'plain', 'export function activate() {}')
    for (const approvals of [{ plain: null }, { plain: 'yes' }, { plain: [] }, { plain: { hashes: 'x' } }, { plain: { hashes: [], manifestKey: 1 } }, { plain: { hashes: [], manifestKey: '', permissions: [], trustChanges: true, at: '', programs: [null] } }, { plain: { hashes: [], manifestKey: '', permissions: [], trustChanges: 'yes', at: '', programs: [] } }]) {
      writeFileSync(r.file, JSON.stringify({ approvals, asked: {} }))
      expect((await r.status())[0], JSON.stringify(approvals)).toBe('needs-approval')
    }
    for (const text of ['[]', '{"approvals":[]}', 'null', '{ nope']) {
      writeFileSync(r.file, text)
      expect((await r.status())[0], text).toBe('needs-approval')
    }
  })

  it('the store upgrade keeps every signature it had and takes the new kind', () => {
    const dir = mkdtempSync(join(tmpdir(), 'addon-seal-db-'))
    made.push(dir)
    const path = join(dir, 'board.db')
    openStore(path).close()
    // As version 38 left it: the three kinds only.
    const old = new Database(path)
    old.exec("ALTER TABLE signatures RENAME TO s39; CREATE TABLE signatures (kind TEXT NOT NULL CHECK (kind IN ('decision','approval','review')), ref TEXT NOT NULL, mac TEXT NOT NULL, origin TEXT NOT NULL, signed_at TEXT NOT NULL, PRIMARY KEY (kind, ref)); DROP TABLE s39;")
    old.prepare('INSERT INTO signatures VALUES (?, ?, ?, ?, ?)').run('decision', 'T/1', 'aa', 'window', 't1')
    old.prepare('INSERT INTO signatures VALUES (?, ?, ?, ?, ?)').run('review', 'R-1', 'bb', 'grandfathered', 't2')
    expect(() => old.prepare('INSERT INTO signatures VALUES (?, ?, ?, ?, ?)').run('addon', 'x', 'cc', 'dialog', 't3')).toThrow(/CHECK constraint failed/)
    old.exec(UNDO_V40) // what v40 added comes off too: it runs again after v39
    old.pragma('user_version = 38')
    old.close()
    const db = openStore(path)
    expect(db.pragma('user_version', { simple: true })).toBe(SCHEMA_VERSION)
    expect(SCHEMA_VERSION).toBeGreaterThanOrEqual(39)
    expect(db.prepare('SELECT kind, ref, mac, origin, signed_at FROM signatures ORDER BY kind').all()).toEqual([
      { kind: 'decision', ref: 'T/1', mac: 'aa', origin: 'window', signed_at: 't1' }, { kind: 'review', ref: 'R-1', mac: 'bb', origin: 'grandfathered', signed_at: 't2' }
    ])
    db.prepare('INSERT INTO signatures VALUES (?, ?, ?, ?, ?)').run('addon', 'x', 'cc', 'dialog', 't3')
    expect(() => db.prepare('INSERT INTO signatures VALUES (?, ?, ?, ?, ?)').run('other', 'x', 'cc', 'dialog', 't3')).toThrow(/CHECK constraint failed/)
  })
})
