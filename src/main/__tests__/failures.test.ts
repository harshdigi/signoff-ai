// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { EventEmitter } from 'events'
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanError, ERROR_MAX, FAILURE_KINDS, FAILURES_A_DAY, ownFrames, WHERE_MAX, type FailureReport } from '../../shared/failures'
import { FAILURE_FIELDS, failureSender } from '../access-service'
import { FROZEN_MS, recording, registerFailureIpc, watchFailures } from '../failure-watch'
import { Failures, FAILURES_FILE, givenNames, RUNNING_FILE } from '../failures'
import { touchSession } from '../../shared/board'
import { openStore } from '../store'

let dir: string, on: boolean, day: string, soon: number
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'failures-')); on = true; day = '2027-01-31'; soon = 0; vi.spyOn(console, 'error').mockImplementation(() => {}); vi.spyOn(console, 'warn').mockImplementation(() => {}) })
const make = (names: () => string[] = () => []): Failures => new Failures({ dir, version: '1.1.0', system: 'darwin 15.1 arm64', enabled: () => on, names, recorded: () => soon++, today: () => day })
const kept = (): string => readFileSync(join(dir, FAILURES_FILE), 'utf8')

describe('what a report says', () => {
  const NAMES = ['mona', 'gift-card-refunds', 'ABC-12', 'Fix the refund', 'shop_service']
  it.each([
    ["ENOENT: no such file or directory, open '/Users/mona/shop_service/secret plan.txt'", 'ENOENT: no such file or directory, open …'],
    ['cannot read /Users/mona/My Secret Client/notes.md', 'cannot read <path>'],
    ['C:\\Users\\Mona Lisa\\work\\a.rb is locked', '<path>'],
    ['Unexpected token \'p\', "please fix the payroll" is not valid JSON', 'Unexpected token …, … is not valid JSON'],
    ['fatal: branch gift-card-refunds of shop_service (ABC-12) by MONA', 'fatal: branch <name> of <name> (<name>) by <name>'],
    ['no answer for mona@shop.test from https://git.shop.test/a?token=1', 'no answer for <email> from <address>'],
    ['pathspec app/models/user.rb did not match', 'pathspec <path>'],
    ["Error invoking remote method 'chat:send': Error: spawn failed", 'Error invoking remote method chat:send: Error: spawn failed'],
    ["Cannot read properties of undefined (reading 'title')", 'Cannot read properties of undefined (reading title)'],
    ["Can't start: it isn't there", "Can't start: it isn't there"],
    ['first line\nmy whole prompt', 'first line'], ['', 'no message']
  ])('%s', (said, sent) => expect(cleanError(said, NAMES)).toBe(sent))
  it('takes out keys, and cuts a long message', () => {
    const key = 'gh' + 'p_' + 'a1B2'.repeat(9)
    expect(cleanError(`bad login ${key}`)).not.toContain('a1B2')
    expect(cleanError('word '.repeat(200)).length).toBeLessThanOrEqual(ERROR_MAX)
  })
  it('where: only the app\'s own code, without the folder it is in', () => {
    const stack = `Error: x at /Users/mona/plan (out/main/fake.js:1:1)
    at send (/Applications/Signoff AI.app/Contents/Resources/app.asar/out/main/index.js:120:14)
    at async Chat.go (file:///Users/mona/x/app.asar/out/renderer/assets/index-Ab1.js:1:99)
    at /Users/mona/shop_service/node_modules/evil/a.js:3:4
    at node:internal/process:1:1`
    expect(ownFrames(stack)).toBe('send (main/index.js:120:14)\nChat.go (renderer/assets/index-Ab1.js:1:99)')
  })
})

describe('keeping them', () => {
  it('on disk at once and already clean; the same one again is counted', () => {
    const f = make(() => ['refunds'])
    for (const file of ['x', 'y']) f.record('chat-start', new Error(`refunds: cannot open '/Users/mona/${file}'`))
    expect(make().view().waiting).toMatchObject([{ kind: 'chat-start', error: '<name>: cannot open …', count: 2, version: '1.1.0', first: day, last: day }])
    expect([kept().includes('mona'), soon]).toEqual([false, 2])
  })
  it('turned off: nothing is recorded, and what waited is deleted', () => {
    const f = make(); f.record('setup', 'a'); f.forgetIfOff()
    expect(f.view().waiting).toHaveLength(1)
    on = false; f.forgetIfOff(); f.record('setup', 'b')
    expect([f.view(), (JSON.parse(kept()) as { waiting: unknown[] }).waiting]).toEqual([{ on: false, waiting: [], sent: [] }, []])
  })
  it('never fails itself: a broken file, no folder, names that cannot be read', () => {
    writeFileSync(join(dir, FAILURES_FILE), '{oops'); expect(make().view().waiting).toEqual([])
    const f = make(() => { throw new Error('locked') }); f.record('app-crash', new Error('secret words'))
    expect(f.view().waiting[0].error).toBe('message left out')
    dir = join(dir, 'gone'); expect(() => make().record('app-crash', null)).not.toThrow()
  })
  it('an app that never closed is noticed at the next start; one that closed is not', () => {
    const a = make(); a.started(); a.closed()
    const c = make(); c.started(); expect(c.view().waiting).toEqual([])
    const d = make(); d.started(); expect(d.view().waiting).toMatchObject([{ kind: 'unclean-exit' }])
    expect(existsSync(join(dir, RUNNING_FILE))).toBe(true)
  })
  it('your names come from your sessions', () => {
    const db = openStore(join(dir, 'b.db')); touchSession(db, 's', { cwd: '/Users/mona/Big Client', ticket: 'ABC-9' })
    expect(givenNames(db)).toEqual(expect.arrayContaining(['Big Client', 'ABC-9', 'mona']))
  })
})

describe('sending them', () => {
  it('once a day each, and what is new since then the next day; at most twenty a day', async () => {
    const f = make(); const got: FailureReport[] = []; const send = async (r: FailureReport): Promise<void> => void got.push(r)
    f.record('setup', 'a'); await f.send(send); f.record('setup', 'a'); await f.send(send)
    expect([got.length, f.view().waiting.length, f.view().sent.length]).toEqual([1, 1, 1])
    day = '2027-02-01'; await f.send(send); expect([got.length, f.view().waiting.length]).toEqual([2, 0])
    for (let i = 0; i < 30; i++) f.record('setup', `step ${'x'.repeat(i + 1)}`)
    await f.send(send); expect(got).toHaveLength(1 + FAILURES_A_DAY)
  })
  it('one that does not get through stays; one more while it is on its way is not lost', async () => {
    const f = make(); f.record('setup', 'a')
    await expect(f.send(async () => { throw new Error('offline') })).rejects.toThrow('offline')
    expect(f.view().waiting).toHaveLength(1)
    await f.send(async () => f.record('setup', 'a')); expect(f.view()).toMatchObject({ waiting: [{ count: 1 }], sent: [{ report: { count: 1 }, day }] })
  })
  it('goes to the first free name of the day, with exactly the cleaned report', async () => {
    const calls: { url: string; body: string }[] = []
    const answer = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status, headers: { date: 'Sun, 31 Jan 2027 10:00:00 GMT' } })
    const fetching = vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, body: String(init?.body ?? '') })
      if (url.includes('securetoken')) return answer(200, { id_token: 't', refresh_token: 'r' })
      if (url.endsWith(':commit')) return answer(calls.filter((c) => c.url.endsWith(':commit')).length === 1 ? 409 : 200, {})
      return answer(200, {})
    })
    const f = make(); f.record('setup', 'a'); f.record('setup', 'b')
    await f.send(failureSender({ firebaseKey: 'k', firebaseProject: 'shop' }, { uid: 'u1', email: 'mona@shop.test', refreshToken: 'r' }, fetching as unknown as typeof fetch))
    const n = Math.floor(Date.parse('2027-01-31T10:00:00Z') / 86400000)
    const sent = calls.filter((c) => c.url.endsWith(':commit')).map((c) => (JSON.parse(c.body) as { writes: { update: { name: string; fields: object } }[] }).writes[0].update)
    expect(sent.map((s) => s.name.split('/').pop())).toEqual([`u1_${n}_0`, `u1_${n}_1`, `u1_${n}_2`])
    expect(Object.keys(sent[0].fields)).toEqual(['email', 'kind', 'error', 'where', 'version', 'system', 'count', 'first', 'last'])
    expect(calls.filter((c) => c.url.includes('securetoken'))).toHaveLength(1)
  })
})

it('the database rules allow the same fields, kinds and lengths, and nobody to read or change them', () => {
  const rules = readFileSync(join(__dirname, '../../../firebase/firestore.rules'), 'utf8')
  const block = rules.slice(rules.indexOf('match /failures/'), rules.indexOf('match /requests/'))
  for (const part of [`hasOnly([${FAILURE_FIELDS.map((f) => `'${f}'`).join(', ')}])`, `in [${Object.keys(FAILURE_KINDS).map((k) => `'${k}'`).join(', ')}]`, `error.size() <= ${ERROR_MAX}`, `where.size() <= ${WHERE_MAX}`]) expect(block).toContain(part)
  expect(block.match(/allow (\w+)/g)).toEqual(['allow create'])
})

describe('what counts as a failure', () => {
  const seen = (f: Failures): string[] => f.view().waiting.map((w) => `${w.kind}: ${w.error}`)
  it('crashes, dead and frozen windows; not a normal end or a command that failed', () => {
    vi.useFakeTimers()
    const app = new EventEmitter(), proc = new EventEmitter(), page = new EventEmitter(), f = make()
    watchFailures(app as never, proc as never, f)
    proc.emit('uncaughtExceptionMonitor', new TypeError('boom')); proc.emit('unhandledRejection', new Error('late'))
    for (const reason of ['clean-exit', 'killed', 'oom']) app.emit('render-process-gone', {}, {}, { reason, exitCode: 5 })
    for (const reason of ['abnormal-exit', 'crashed']) app.emit('child-process-gone', {}, { type: 'GPU', reason, exitCode: 1 })
    app.emit('browser-window-created', {}, Object.assign(new EventEmitter(), { webContents: page }))
    page.emit('unresponsive'); vi.advanceTimersByTime(FROZEN_MS - 1); page.emit('responsive'); vi.advanceTimersByTime(FROZEN_MS)
    expect(seen(f)).toEqual(['app-crash: TypeError: boom', 'app-crash: late', "window-crash: The window's process ended: oom (5)", 'app-crash: A helper process ended: GPU, crashed (1)'])
    page.emit('unresponsive'); vi.advanceTimersByTime(FROZEN_MS)
    expect(seen(f).at(-1)).toContain('window-frozen'); vi.useRealTimers()
  })
  it('a chat that cannot start fails as before and is recorded; a refusal you are told about is not', async () => {
    const f = make(); const refusal = new Error('open a folder first')
    const call = (e: Error): (() => Promise<never>) => recording(f, async () => { throw e }, (x) => x === refusal)
    await expect(call(new Error('spawn failed'))()).rejects.toThrow('spawn failed'); await expect(call(refusal)()).rejects.toThrow('open a folder')
    expect(() => recording(f, () => { throw new Error('at once') })()).toThrow('at once')
    expect(seen(f)).toEqual(['chat-start: spawn failed', 'chat-start: at once'])
  })
  it('from the window: text only, whatever it sends', () => {
    const ipc = new EventEmitter(), f = make(); registerFailureIpc(ipc as never, f)
    ipc.emit('failure:window', {}, { a: 1 }, undefined); ipc.emit('failure:setup', {}, 'Install git', 1)
    expect(seen(f)).toEqual(['window-error: [object Object]', 'setup: Install git ended with code 1'])
  })
})
