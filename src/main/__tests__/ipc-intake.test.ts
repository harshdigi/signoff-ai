// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { execFileSync } from 'child_process'
import { mkdirSync, mkdtempSync, realpathSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { GhIn } from '../intake'
import { openStore, type Store } from '../store'
import { openFolder, setTrust, TRUST_FIRST } from '../workspace'

// SIGNOFF-62 step 4: what the window can ask of intake. Electron is stood in for: its handlers are called directly.
const handlers = new Map<string, (...args: unknown[]) => unknown>()
const opened: string[] = []
vi.mock('electron', () => ({
  ipcMain: { handle: (channel: string, fn: (...args: unknown[]) => unknown) => void handlers.set(channel, fn) },
  shell: { openExternal: async (url: string) => void opened.push(url) }, app: {}, session: {}
}))
const ask = (channel: string, ...args: unknown[]): unknown => handlers.get(channel)!({}, ...args)

let db: Store
let repo: string
let ghCalls: string[][]
let started: { folder: string; key: string; o: { title?: string; brief?: string; hasStartSkill?: boolean } }[]
let stop: () => void
const REPO = 'shop/shop_service'
const ISSUES = [{ number: 12, title: 'Gift cards at checkout', body: 'Pay with a gift card.', url: `https://github.com/${REPO}/issues/12`, updatedAt: '2026-12-28T09:00:00Z', labels: [{ name: 'signoff' }] }]
const gh: GhIn = async (_cwd, args) => { ghCalls.push(args); return JSON.stringify(ISSUES) }

beforeEach(async () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'ipc-intake-')))
  repo = join(dir, 'shop_service')
  mkdirSync(repo)
  execFileSync('git', ['init', '-q'], { cwd: repo })
  execFileSync('git', ['remote', 'add', 'origin', `git@github.com:${REPO}.git`], { cwd: repo })
  db = openStore(join(dir, 'board.db'))
  openFolder(db, repo)
  handlers.clear()
  opened.length = 0
  ghCalls = []
  started = []
  const { registerIntakeIpc } = await import('../ipc-intake')
  stop?.()
  stop = registerIntakeIpc(db, { start: (folder, key, o) => { started.push({ folder, key, o }); return { ticket: { key } as never, session: 'chat-1' } } }, gh, () => true, () => null)
})

afterAll(() => stop?.())

describe('intake, as the window reaches it', () => {
  it('a folder not trusted yet: nothing is listed, nothing runs in it, and Start says to trust it first', async () => {
    expect(await ask('intake:list')).toEqual([])
    expect(() => ask('intake:refresh')).toThrow(TRUST_FIRST)
    await expect(ask('intake:saveRepo', REPO, 'signoff', '')).rejects.toThrow(TRUST_FIRST)
    expect(() => ask('intake:start', REPO, 12)).toThrow(TRUST_FIRST)
    expect([ghCalls, started]).toEqual([[], []])
  })

  it('trusted: a label is saved for a repo of the open folder only; listing asks gh; Start goes to the pipeline once', async () => {
    setTrust(db, repo, true)
    await expect(ask('intake:saveRepo', 'shop/elsewhere', 'signoff', '')).rejects.toThrow('shop/elsewhere is not a repo of the open folder')
    expect(await ask('intake:saveRepo', REPO, 'signoff', '')).toMatchObject([{ repo: REPO, label: 'signoff', prefix: 'GH', state: 'not listed' }])
    // Saving and viewing never ask gh, and never start anything.
    expect(await ask('intake:list')).toMatchObject([{ state: 'not listed' }])
    expect([ghCalls.length, started.length]).toEqual([0, 0])
    expect(await ask('intake:refresh')).toMatchObject([{ state: 'listed', issues: [{ key: 'GH-12', started: false }] }])
    expect([ghCalls.map((c) => c.slice(0, 2)), started.length]).toEqual([[['issue', 'list']], 0])

    expect(ask('intake:start', REPO, 12)).toEqual({ ticket: { key: 'GH-12' }, session: 'chat-1' })
    expect(started.map((s) => [s.folder, s.key, s.o.title, s.o.hasStartSkill])).toEqual([[repo, 'GH-12', 'Gift cards at checkout', true]])
    // The quote's mark is new and random each time, so an issue's author cannot know it.
    ask('intake:start', REPO, 12)
    const marks = started.map((s) => /<issue-text-([0-9a-f]{16})>/.exec(s.o.brief!)![1])
    expect(marks[0]).not.toBe(marks[1])
    // What the window sends is a repo and a number: an issue it names that gh never listed is refused.
    expect(() => ask('intake:start', REPO, 99)).toThrow(`issue 99 of ${REPO} is not in the list; refresh it first`)
  })

  it('opens the issue\'s own page, from the address gh gave', async () => {
    setTrust(db, repo, true)
    await ask('intake:saveRepo', REPO, 'signoff', '')
    await ask('intake:refresh')
    ask('intake:open', REPO, 12)
    expect(opened).toEqual([`https://github.com/${REPO}/issues/12`])
  })
})
