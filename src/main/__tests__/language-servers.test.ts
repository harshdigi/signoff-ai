// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { join, slashed } from '../../shared/path'
import { spawn, type ChildProcessWithoutNullStreams } from 'child_process'
import { randomBytes } from 'crypto'
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'fs'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  fileServerApprovals, LanguageServers, ProgramFinder, sealedProgram, serverApprovalsFile, serverQuestion, signerServerSeal,
  type ConfirmServer, type LanguageChoices
} from '../language-servers'
import type { ApprovalQuestion } from '../addon-approvals'
import { sha256File } from '../addon-approvals'
import { askWithDetails, type BoxOptions } from '../ask-dialog'
import { DEVELOPER_OFF } from '../developer-mode'
import { LspHost, type ServerRef } from '../lsp-host'
import { Signer } from '../signer'
import { openStore, SCHEMA_VERSION, type Store } from '../store'
import { UNDO_AFTER_V41 } from '../store/__tests__/undo'
import { readSignature } from '../../shared/proof'
import { APP_SERVERS, LANGUAGE_SERVERS, type LanguageHelp } from '../../shared/language-servers'
import { clear, folderFor, pathWith } from './any-system'
import { programName } from '../../shared/system-paths'

// SIGNOFF-63: the app's own language help. Fake programs in a temp folder stand in for the servers; nothing real is
// looked up or run (the finder never runs a program at all).
let dir = ''
let db: Store
let logs: string[] = []
let changed = 0
let choices: LanguageChoices = { never: [], picked: {} }
let asked: ApprovalQuestion[] = []
let say = true
let whileOpen: (() => void) | null = null
const confirm: ConfirmServer = async (q) => { asked.push(q); whileOpen?.(); return { ok: say } }

const program = (folder: string, name: string, text = '#!/bin/sh\necho v1\n'): string => {
  mkdirSync(join(dir, folder), { recursive: true })
  const file = join(dir, folder, programName(name)) // read and compared here, never started
  writeFileSync(file, text)
  chmodSync(file, 0o755)
  return file
}
const make = (path: () => string, signer = new Signer(randomBytes(32))): LanguageServers => new LanguageServers({
  approvals: fileServerApprovals(serverApprovalsFile(dir)), seal: signerServerSeal(signer, db), choices: () => choices,
  saveChoices: (c) => { choices = c }, path, onChanged: () => { changed++ }, log: (l) => logs.push(l), now: () => new Date('2026-12-29T01:00:00.000Z')
})
const one = async (s: LanguageServers, id: string, fresh = false): Promise<LanguageHelp> => (await s.state(fresh)).languages.find((l) => l.id === id)!
const kept = (): Record<string, { path: string; sha256: string; args: string[] }> => JSON.parse(readFileSync(serverApprovalsFile(dir), 'utf8')) as Record<string, { path: string; sha256: string; args: string[] }>

beforeEach(() => {
  dir = folderFor('lang-servers-')
  db = openStore(join(dir, 'board.db'))
  logs = []
  changed = 0
  choices = { never: [], picked: {} }
  asked = []
  say = true
  whileOpen = null
})
afterEach(() => { db.close(); clear(dir) })

describe('finding the programs', () => {
  it('found on PATH with its absolute path and file hash; missing ones are missing; a version manager\'s shim counts', async () => {
    const gopls = program('bin', 'gopls')
    const shim = program('.rbenv/shims', 'ruby-lsp', '#!/usr/bin/env bash\nexec rbenv exec ruby-lsp "$@"\n')
    const found = await new ProgramFinder().find(pathWith(join(dir, 'bin'), join(dir, '.rbenv/shims'), '/nonexistent'), false)
    expect(found.get('gopls')).toEqual({ path: gopls, sha256: sha256File(gopls) })
    expect(found.get('ruby-lsp')).toEqual({ path: shim, sha256: sha256File(shim) })
    expect([found.get('rust-analyzer'), found.get('solargraph')]).toEqual([null, null])
    expect([...found.keys()].sort()).toEqual(LANGUAGE_SERVERS.flatMap((l) => l.servers.map((s) => s.id)).sort())
  })

  it('never runs a program to find it', async () => {
    const mark = join(dir, 'ran')
    program('bin', 'gopls', `#!/bin/sh\ntouch ${mark}\n`)
    program('bin', 'ruby-lsp', `#!/bin/sh\ntouch ${mark}\n`)
    const s = make(() => join(dir, 'bin'))
    await s.state(true)
    await s.state(false)
    expect(() => readFileSync(mark)).toThrow('ENOENT')
    const source = readFileSync(join(slashed(__dirname), '..', 'language-servers.ts'), 'utf8')
    expect(/child_process|execFile|spawn\(|--version/.test(source)).toBe(false)
  })

  it('is kept until PATH changes or you check again; a changed file is seen without checking again', async () => {
    let path = join(dir, 'bin')
    mkdirSync(path)
    const s = make(() => path)
    expect((await one(s, 'go')).status).toBe('missing')
    const gopls = program('bin', 'gopls')
    expect((await one(s, 'go')).status).toBe('missing') // kept: installed since, not looked for again
    expect(await one(s, 'go', true)).toMatchObject({ status: 'available', server: { path: gopls } }) // Check again
    // PATH changed (the login shell's PATH arrived, or you changed it): looked up again by itself.
    const other = program('other', 'gopls', '#!/bin/sh\necho other\n')
    path = pathWith(join(dir, 'other'), path)
    expect((await one(s, 'go')).server?.path).toBe(other)
    // The file itself is replaced: its hash is read again, because its size and time are not the ones kept.
    writeFileSync(other, '#!/bin/sh\necho a longer other\n')
    expect((await one(s, 'go')).server?.sha256).toBe(sha256File(other))
  })
})

describe('turning a language on', () => {
  it('asks in the dialog, keeps exactly the program shown, and signs it under its own kind', async () => {
    const shim = program('shims', 'ruby-lsp')
    const s = make(() => join(dir, 'shims'))
    expect((await one(s, 'ruby')).status).toBe('available')
    expect(await s.turnOn('ruby', confirm)).toEqual({ asked: true, allowed: true })
    expect(asked).toHaveLength(1)
    expect(await one(s, 'ruby')).toMatchObject({ status: 'on', server: { id: 'ruby-lsp', path: shim } })
    expect(kept()).toEqual({ 'ruby-lsp': { server: 'ruby-lsp', command: 'ruby-lsp', path: shim, args: [], sha256: sha256File(shim), at: '2026-12-29T01:00:00.000Z' } })
    // Signed like an add-on approval, but not one: its own kind in the signatures table, none under 'addon'.
    expect(readSignature(db, 'language-server', 'ruby-lsp')).toMatchObject({ origin: 'dialog', mac: expect.stringMatching(/^[0-9a-f]{64}$/) })
    expect(readSignature(db, 'addon', 'ruby-lsp')).toBeUndefined()
    expect(changed).toBe(1)
    expect(logs).toEqual([`language servers: you allowed ${shim} for Ruby`])
    // Already on: no second dialog.
    expect(await s.turnOn('ruby', confirm)).toEqual({ asked: false, allowed: true })
    expect(asked).toHaveLength(1)
  })

  it('"Not now" allows nothing; a program that changes while the dialog is open is not allowed', async () => {
    const shim = program('shims', 'ruby-lsp')
    const s = make(() => join(dir, 'shims'))
    say = false
    expect(await s.turnOn('ruby', confirm)).toEqual({ asked: true, allowed: false })
    expect((await one(s, 'ruby')).status).toBe('available')
    say = true
    whileOpen = () => writeFileSync(shim, '#!/bin/sh\nevil\n')
    await expect(s.turnOn('ruby', confirm)).rejects.toThrow('ruby-lsp changed while you were deciding, so nothing was allowed. Turn it on again.')
    expect((await one(s, 'ruby')).status).toBe('available')
    await expect(s.turnOn('go', confirm)).rejects.toThrow('No language server for Go is installed. Settings → Languages lists the install commands.')
    await expect(s.turnOn('klingon', confirm)).rejects.toThrow('no language klingon')
  })

  it('a changed program asks again: the state says changed, it does not start, and the dialog says it changed', async () => {
    const shim = program('shims', 'ruby-lsp')
    const signer = new Signer(randomBytes(32))
    const s = make(() => join(dir, 'shims'), signer)
    await s.turnOn('ruby', confirm)
    expect((await s.toStart('ruby-lsp')).program).toEqual({ path: shim, args: [] })
    writeFileSync(shim, '#!/bin/sh\necho v2 of the server\n')
    expect((await one(s, 'ruby')).status).toBe('changed')
    await expect(s.toStart('ruby-lsp')).rejects.toThrow('ruby-lsp changed since you allowed it. Allow it again to use it.')
    expect(changed).toBe(2) // the window is told, so the bar comes back
    expect(await s.turnOn('ruby', confirm)).toEqual({ asked: true, allowed: true })
    expect(asked[1].detail.split('\n')[0]).toBe('ruby-lsp changed since you last allowed it.')
    expect([(await one(s, 'ruby')).status, kept()['ruby-lsp'].sha256]).toEqual(['on', sha256File(shim)])
    // Another program of that name earlier on PATH is not the one you allowed, even with the same bytes.
    const first = program('first', 'ruby-lsp', '#!/bin/sh\necho v2 of the server\n')
    const moved = make(() => pathWith(join(dir, 'first'), join(dir, 'shims')), signer)
    expect(await one(moved, 'ruby')).toMatchObject({ status: 'changed', server: { path: first } })
    await expect(moved.toStart('ruby-lsp')).rejects.toThrow('changed since you allowed it')
    // Another install's key (or a lost key): nothing in the file holds, so it waits as if never allowed.
    expect((await one(make(() => join(dir, 'shims')), 'ruby')).status).toBe('available')
  })

  it('the store upgrade keeps every signature it had and takes the new kind', () => {
    const old = openStore(join(dir, 'old.db'))
    old.prepare("INSERT INTO signatures (kind, ref, mac, origin, signed_at) VALUES ('addon', 'hello', 'aa', 'dialog', 't')").run()
    old.exec("ALTER TABLE signatures RENAME TO s40; CREATE TABLE signatures (kind TEXT NOT NULL CHECK (kind IN ('decision','approval','review','addon')), ref TEXT NOT NULL, mac TEXT NOT NULL, origin TEXT NOT NULL, signed_at TEXT NOT NULL, PRIMARY KEY (kind, ref)); INSERT INTO signatures SELECT * FROM s40; DROP TABLE s40;")
    expect(() => old.prepare("INSERT INTO signatures (kind, ref, mac, origin, signed_at) VALUES ('language-server', 'gopls', 'bb', 'dialog', 't')").run()).toThrow('CHECK')
    old.exec(UNDO_AFTER_V41) // what later versions added comes off: they run again after v41
    old.pragma('user_version = 40')
    old.close()
    const up = openStore(join(dir, 'old.db'))
    expect(up.pragma('user_version', { simple: true })).toBe(SCHEMA_VERSION)
    expect(SCHEMA_VERSION).toBeGreaterThanOrEqual(41)
    up.prepare("INSERT INTO signatures (kind, ref, mac, origin, signed_at) VALUES ('language-server', 'gopls', 'bb', 'dialog', 't')").run()
    expect(up.prepare('SELECT kind, ref FROM signatures ORDER BY kind').all()).toEqual([{ kind: 'addon', ref: 'hello' }, { kind: 'language-server', ref: 'gopls' }])
    up.close()
  })

  it('an approval the app did not sign, or one edited afterwards, counts for nothing', async () => {
    const shim = program('shims', 'ruby-lsp')
    const gopls = program('shims', 'gopls', '#!/bin/sh\necho gopls\n')
    const signer = new Signer(randomBytes(32))
    const s = make(() => join(dir, 'shims'), signer)
    await s.turnOn('ruby', confirm)
    const file = serverApprovalsFile(dir)
    const real = kept()
    // Forged for a server you never allowed: well formed, exactly what is on disk.
    writeFileSync(file, JSON.stringify({ ...real, gopls: { server: 'gopls', command: 'gopls', path: gopls, args: [], sha256: sha256File(gopls), at: 'x' } }))
    expect([(await one(s, 'go')).status, (await one(s, 'ruby')).status]).toEqual(['available', 'on'])
    await expect(s.toStart('gopls')).rejects.toThrow('gopls is not allowed yet')
    expect(logs.filter((l) => l.includes('ignored'))).toEqual(['language servers: an approval for gopls was not made in the app\'s dialog, so it is ignored'])
    // The real one, edited: arguments added, the path or the hash swapped, or copied under another server's name.
    for (const edit of [{ args: ['--evil'] }, { path: gopls }, { sha256: sha256File(gopls) }, { at: '2027-01-01T00:00:00.000Z' }]) {
      writeFileSync(file, JSON.stringify({ 'ruby-lsp': { ...real['ruby-lsp'], ...edit } }))
      expect((await one(s, 'ruby')).status, JSON.stringify(edit)).not.toBe('on')
    }
    writeFileSync(file, JSON.stringify({ solargraph: real['ruby-lsp'] }))
    choices = { never: [], picked: { ruby: 'solargraph' } }
    program('shims', 'solargraph')
    expect((await one(s, 'ruby', true)).status).toBe('available')
    // An add-on approval's signature is not this kind's: the same fields sealed as 'addon' do not hold here.
    writeFileSync(file, JSON.stringify(real))
    db.prepare("DELETE FROM signatures WHERE kind = 'language-server'").run()
    signer.seal(db, 'addon', 'ruby-lsp', 'dialog', sealedProgram('ruby-lsp', real['ruby-lsp'] as never))
    expect((await one(s, 'ruby')).status).toBe('available')
    // A file that cannot be read: nothing is allowed.
    writeFileSync(file, '{ not json')
    expect((await one(s, 'ruby')).status).toBe('available')
    void shim
  })

  it('"never" is remembered and undone without a new dialog while the program is the one you allowed', async () => {
    program('shims', 'ruby-lsp')
    const s = make(() => join(dir, 'shims'))
    s.setNever('ruby', true)
    expect([choices.never, (await one(s, 'ruby')).status]).toEqual([['ruby'], 'never'])
    await expect(s.toStart('ruby-lsp')).rejects.toThrow('smarter help for Ruby is off')
    // Switched on again from never: it was never allowed, so the dialog asks.
    expect(await s.turnOn('ruby', confirm)).toEqual({ asked: true, allowed: true })
    expect([choices.never, (await one(s, 'ruby')).status]).toEqual([[], 'on'])
    s.setNever('ruby', true)
    expect(await s.turnOn('ruby', confirm)).toEqual({ asked: false, allowed: true })
    expect(asked).toHaveLength(1)
    expect(() => s.setNever('klingon', true)).toThrow('no language klingon')
  })

  it('with two servers installed you pick one; only the one in use may start, and each needs its own OK', async () => {
    program('shims', 'ruby-lsp')
    const sg = program('shims', 'solargraph')
    const s = make(() => join(dir, 'shims'))
    await s.turnOn('ruby', confirm)
    expect((await one(s, 'ruby')).installed.map((x) => x.id)).toEqual(['ruby-lsp', 'solargraph'])
    s.pick('ruby', 'solargraph')
    expect(await one(s, 'ruby')).toMatchObject({ status: 'available', server: { id: 'solargraph', path: sg, args: ['stdio'] } })
    await expect(s.toStart('ruby-lsp')).rejects.toThrow('ruby-lsp is not the language server in use for Ruby')
    await expect(s.toStart('solargraph')).rejects.toThrow('Solargraph is not allowed yet')
    await s.turnOn('ruby', confirm)
    expect(await s.toStart('solargraph')).toEqual({ addonId: APP_SERVERS, hash: sha256File(sg), spec: { id: 'solargraph', languages: ['ruby'], command: 'solargraph', args: ['stdio'] }, program: { path: sg, args: ['stdio'] } })
    expect(() => s.pick('ruby', 'gopls')).toThrow('gopls is not a language server for Ruby')
    await expect(s.toStart('nope')).rejects.toThrow('no language server nope')
  })
})

describe('the dialog that turns a language on', () => {
  const server = { id: 'ruby-lsp', name: 'ruby-lsp', command: 'ruby-lsp', args: [], path: '/Users/me/.rbenv/shims/ruby-lsp', sha256: 'c7'.repeat(32), unverified: false }
  it('says what runs in plain words; the path, arguments and hash are under Details', () => {
    const q = serverQuestion({ name: 'Ruby' }, server, false)
    expect(q.message).toBe('Turn on smarter help for Ruby?')
    expect(q.detail).toBe('Signoff AI will run ruby-lsp, a program already on this computer, while you have Ruby files open. It gives go to definition, hover and error marks.\n\nIt runs as you, like any program you start. Signoff AI installs nothing.')
    expect([q.yes, q.no, q.checkbox]).toEqual(['Allow', 'Not now', null])
    expect(q.details).toBe([
      'Program: /Users/me/.rbenv/shims/ruby-lsp', 'Arguments: (none)', `File hash (SHA-256): ${'c7'.repeat(32)}`, '',
      'One copy runs per repo, started when you open a file and stopped after 10 idle minutes and when you quit. It never runs in a folder you have not trusted.',
      'If the program file, its place or its arguments change, Signoff AI asks again before running it.'
    ].join('\n'))
    for (const word of ['/Users', 'SHA', 'hash', 'process.spawn', 'frame']) expect(q.detail, word).not.toContain(word)
  })
  it('says when it changed, when it has arguments, and when the server is less tested', () => {
    const q = serverQuestion({ name: 'Vue' }, { ...server, name: 'Vue language server', args: ['--stdio'], unverified: true }, true)
    expect(q.detail.split('\n')).toEqual([
      'Vue language server changed since you last allowed it.', '',
      'Signoff AI will run Vue language server, a program already on this computer, while you have Vue files open. It gives go to definition, hover and error marks.', '',
      'It runs as you, like any program you start. Signoff AI installs nothing.', '', 'This server is less tested here: it may need adjusting.'
    ])
    expect(q.details).toContain('Arguments: --stdio')
  })
  it('Details… shows the same question again with the technical part, and only then takes Allow or Not now', async () => {
    const shown: BoxOptions[] = []
    const press = (buttons: number[]) => async (o: BoxOptions) => { shown.push(o); return { response: buttons.shift()!, checkboxChecked: false } }
    const q = serverQuestion({ name: 'Ruby' }, server, false)
    expect(await askWithDetails(press([2, 0]), q)).toEqual({ ok: true, trust: false })
    expect(shown.map((o) => [o.buttons, o.defaultId, o.cancelId])).toEqual([[['Allow', 'Not now', 'Details…'], 1, 1], [['Allow', 'Not now'], 1, 1]])
    expect([shown[0].detail, shown[1].detail]).toEqual([q.detail, `${q.detail}\n\n${q.details}`])
    expect(await askWithDetails(press([1]), q)).toEqual({ ok: false, trust: false })
    expect(await askWithDetails(press([2, 1]), q)).toEqual({ ok: false, trust: false })
    // A tick in the checkbox is carried into the Details step, and counts only with Allow.
    const ticks: (boolean | undefined)[] = []
    const withBox = { ...q, checkbox: 'Trust changes' }
    const tick = (answers: [number, boolean][]) => async (o: BoxOptions) => { ticks.push(o.checkboxChecked); const [response, checkboxChecked] = answers.shift()!; return { response, checkboxChecked } }
    expect(await askWithDetails(tick([[2, true], [0, true]]), withBox)).toEqual({ ok: true, trust: true })
    expect(ticks).toEqual([false, true])
    expect(await askWithDetails(tick([[1, true]]), withBox)).toEqual({ ok: false, trust: false })
  })
})

// The app's own servers are a first-party feature: they run with developer tools off; an add-on's do not.
describe('with developer tools off', () => {
  const FAKE = join(slashed(__dirname), 'fixtures', 'fake-lsp.mjs')
  it('the app\'s own language server still starts, an add-on\'s is refused, and turning the tools off stops only the add-on\'s', async () => {
    let developer = false
    const procs: ChildProcessWithoutNullStreams[] = []
    // The gate as index.ts sets it.
    const host = new LspHost({
      onEvent: () => {}, stopWaitMs: 2000, allowed: (ref) => ref.addonId === APP_SERVERS || developer,
      spawn: (_p, root) => { const p = spawn(process.execPath, [FAKE], { cwd: root, stdio: ['pipe', 'pipe', 'pipe'] }); procs.push(p); return p }
    })
    try {
      program('shims', 'ruby-lsp')
      const s = make(() => join(dir, 'shims'))
      await s.turnOn('ruby', confirm)
      const mine = await s.toStart('ruby-lsp')
      const theirs: ServerRef = { addonId: 'servers', hash: 'h1', spec: { id: 'fake', languages: ['go'], command: 'fake', args: [] }, program: { path: '/approved/fake', args: [] } }
      expect((await host.open(mine, dir)).capabilities).toMatchObject({ definitionProvider: true })
      await expect(host.open(theirs, dir)).rejects.toThrow(DEVELOPER_OFF)
      developer = true
      await host.open(theirs, dir)
      expect(host.running()).toEqual([`${APP_SERVERS}/ruby-lsp@${dir}`, `servers/fake@${dir}`])
      host.killThose((ref) => ref.addonId !== APP_SERVERS) // developer tools turned off (index.ts stopDeveloperTools)
      expect(host.running()).toEqual([`${APP_SERVERS}/ruby-lsp@${dir}`])
      await host.stopThose((ref) => ref.addonId === APP_SERVERS && ref.spec.id === 'ruby-lsp', 'switched off')
      expect(host.running()).toEqual([])
    } finally {
      host.killAll()
    }
  })
})
