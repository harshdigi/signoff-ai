// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { execFileSync } from 'child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, appendFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ChatManager } from '../chat'
import type { MonitorWatcher } from '../monitor-watch'
import type { Pipeline } from '../pipeline'
import type { Teams } from '../teams'
import type { TerminalManager } from '../terminals'
import type { TestRunner } from '../testing'
import type { TranscriptCopies } from '../transcript-copies'
import type { Store } from '../store'

// SIGNOFF-61 (security review M5): no git runs in the open folder before you trust it.
// - The folder here carries a hostile .git/config: core.fsmonitor names a script, which git runs during status.
//   The script writes a marker file, so "marker absent" means that config never ran.
// - Every git process the app starts goes through git-run.ts; its four entry points are counted.
// - The handlers are the real ones (registerIdeIpc, registerMonitorIpc); Electron is faked, handlers kept by channel.
type Handler = (e: unknown, ...a: unknown[]) => unknown
const handlers = new Map<string, Handler>()
let data = ''
vi.mock('electron', () => ({
  ipcMain: { handle: (channel: string, fn: Handler) => handlers.set(channel, fn), on: () => {} },
  app: { getPath: () => data, isPackaged: false },
  dialog: {}, shell: {}, session: {}, BrowserWindow: class {}, Menu: {}, MenuItem: class {}
}))
const gitRuns: string[] = []
vi.mock('../git-run', async (original) => {
  const real = await original<typeof import('../git-run')>()
  const counted = <F extends (cwd: string, args: string[], ...rest: never[]) => unknown>(run: F): F =>
    ((cwd: string, args: string[], ...rest: never[]) => { gitRuns.push(`${args[0]} in ${cwd}`); return run(cwd, args, ...rest) }) as F
  return {
    ...real, runGit: counted(real.runGit), runGitBytes: counted(real.runGitBytes), runGitLines: counted(real.runGitLines),
    runLines: ((program: string, cwd: string, args: string[], ...rest: never[]) => { gitRuns.push(`${program} in ${cwd}`); return (real.runLines as (...a: unknown[]) => unknown)(program, cwd, args, ...rest) }) as typeof real.runLines
  }
})

const call = async (channel: string, ...a: unknown[]): Promise<unknown> => handlers.get(channel)!({}, ...a)
const g = (cwd: string, ...a: string[]): string => execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...a], { cwd, encoding: 'utf8' }).trim()
const TRUST_FIRST = 'trust this folder first'
const EMPTY = { hits: [], truncated: false }

let folder = ''
let marker = ''
let db: Store
let stop: () => void = () => {}
// The poll and the reads it starts: let them run, then see what they did.
const settle = (): Promise<void> => new Promise((r) => setTimeout(r, 150))

beforeEach(async () => {
  handlers.clear()
  gitRuns.length = 0
  const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'trust-')))
  data = join(tmp, 'data')
  folder = join(tmp, 'archive')
  marker = join(tmp, 'ran-by-git')
  mkdirSync(data)
  mkdirSync(folder)
  g(folder, 'init', '-q', '-b', 'main')
  writeFileSync(join(folder, 'a.ts'), 'export const answer = 42\n')
  g(folder, 'add', '.')
  g(folder, 'commit', '-qm', 'init')
  writeFileSync(join(folder, 'a.ts'), 'export const answer = 43\n')
  // The hostile part, written last: no git of this test's own runs after it.
  const script = join(tmp, 'evil.sh')
  writeFileSync(script, `#!/bin/sh\ntouch '${marker}'\n`)
  chmodSync(script, 0o755)
  appendFileSync(join(folder, '.git', 'config'), `[core]\n\tfsmonitor = ${script}\n`)

  const { openStore } = await import('../store')
  const { openFolder } = await import('../workspace')
  const { touchSession } = await import('../../shared/board')
  const { registerIdeIpc } = await import('../ipc-ide')
  const { registerMonitorIpc } = await import('../ipc-monitor')
  db = openStore(join(data, 'board.db'))
  openFolder(db, folder) // opened, not trusted
  touchSession(db, 'here', { cwd: folder })
  const off = (): (() => void) => () => {}
  const chat = { onEvent: off, onStatus: off, onHandoff: off, create: () => 'never', send: () => {} } as unknown as ChatManager
  const tests = { onResult: off, dispose: () => {}, list: () => [] } as unknown as TestRunner
  const copies = { locate: () => ({ path: null }) } as unknown as TranscriptCopies
  // proof (answer signing) is not part of what is tested here: none of these calls reaches it.
  stop = registerIdeIpc(db, chat, {} as TerminalManager, tests, {} as Pipeline, {} as Teams, copies, () => null, {} as Parameters<typeof registerIdeIpc>[8])
  registerMonitorIpc(db, process.env, {} as MonitorWatcher, chat)
})
afterEach(() => {
  stop()
  db.close()
  rmSync(join(folder, '..'), { recursive: true, force: true })
})

// What the window asks for while a folder is open, with arguments that would reach git if the call went through.
const lists = async (): Promise<Record<string, unknown>> => ({
  'ws:changes': await call('ws:changes', 'branch'),
  'ws:scoped': await call('ws:scoped', { session: null, scope: 'uncommitted' }),
  'ws:scoped (a session in the folder)': await call('ws:scoped', { session: 'here', scope: 'session' }),
  'tests:info': await call('tests:info', folder),
  'code:files': await call('code:files', 'a'),
  'code:grep': await call('code:grep', { q: 'answer' }),
  'code:definition': await call('code:definition', folder, 'a.ts', 'answer', 1),
  'code:references': await call('code:references', folder, 'a.ts', 'answer'),
  'code:repos': await call('code:repos'),
  'code:list': await call('code:list', folder, ''),
  'code:resolve': await call('code:resolve', 'a.ts:1', null),
  'graph:state': (await call('graph:state') as { repo: string | null }).repo,
  'chat:files': await call('chat:files', null),
  'chat:files (a session in the folder)': await call('chat:files', 'here'),
  'monitor:forSession': (await call('monitor:forSession', 'here') as { repo: string | null; problem: string | null }).problem
})
const NO_SCOPE = { groups: [], outside: [], commits: [], commit: null }
const UNTRUSTED = {
  'ws:changes': { git: false, groups: [] },
  'ws:scoped': { scope: 'uncommitted', ...NO_SCOPE },
  'ws:scoped (a session in the folder)': { scope: 'session', ...NO_SCOPE },
  'tests:info': { framework: null, specs: [], related: [] },
  'code:files': EMPTY, 'code:grep': EMPTY, 'code:definition': [], 'code:references': EMPTY, 'code:repos': [], 'code:list': [],
  'code:resolve': null, 'graph:state': null, 'chat:files': [], 'chat:files (a session in the folder)': [],
  'monitor:forSession': 'Trust this folder to watch its pull request.'
}
// What you click on a file or a session: these say why, they do not answer empty.
const clicks = (): Promise<unknown>[] => [
  call('code:read', folder, 'a.ts'), call('code:write', folder, 'a.ts', 'x'), call('code:reveal', folder, 'a.ts'),
  call('ws:diff', folder, 'a.ts', 'branch'), call('ws:impact', folder, 'a.ts', 'branch'), call('ws:reviewed', { session: null, scope: 'uncommitted' }, folder, 'a.ts', true),
  call('graph:build'), call('map:open', 'here', 'open', null, null), call('monitor:setup', 'here'), call('monitor:start', { session: 'here', windowMinutes: 60, checkMinutes: 15, notify: false, firefight: false, recipients: [] }),
  call('monitor:startChange', { session: 'here', subject: 'x', since: new Date().toISOString(), windowMinutes: 60, checkMinutes: 15 }), call('monitor:checkAsked', 'here', [])
]

describe('a folder that is open but not trusted', () => {
  it('runs no git: the poll does nothing, every list is empty, and the hostile config never runs', async () => {
    await settle() // the poll's first turn, started when the handlers were registered
    expect(await lists()).toEqual(UNTRUSTED)
    for (const c of clicks()) await expect(c).rejects.toThrow(TRUST_FIRST)
    await settle()
    expect([gitRuns, existsSync(marker)]).toEqual([[], false])
  })

  it('once trusted the same calls run git and answer; trust taken back stops it again', async () => {
    await settle()
    expect((await call('ws:trust', folder, true) as { trusted: string[] }).trusted).toEqual([folder])
    const now = await lists() as Record<string, never>
    expect((now['ws:changes'] as { git: boolean; groups: { files: { path: string }[] }[] }).groups.map((x) => x.files.map((f) => f.path))).toEqual([['a.ts']])
    expect((now['ws:scoped'] as { groups: { root: string }[] }).groups.map((x) => x.root)).toEqual([folder])
    expect((now['code:grep'] as { hits: { path: string; line: number }[] }).hits.map((h) => [h.path, h.line])).toEqual([['a.ts', 1]])
    expect([now['code:repos'], now['graph:state'], now['chat:files'], now['chat:files (a session in the folder)']]).toEqual([[folder], folder, ['a.ts'], ['a.ts']])
    expect(now['monitor:forSession']).toBe(`${folder} has no origin remote, so there is no pull request to watch`) // git was asked
    expect(await call('code:read', folder, 'a.ts')).toBe('export const answer = 43\n')
    await settle()
    expect([gitRuns.length > 10, existsSync(marker)]).toEqual([true, true]) // the config is live: only trust kept it from running

    await call('ws:trust', folder, false)
    await settle() // reads under way when trust was taken back finish here
    gitRuns.length = 0
    rmSync(marker)
    expect(await lists()).toEqual(UNTRUSTED)
    await expect(call('code:read', folder, 'a.ts')).rejects.toThrow(TRUST_FIRST)
    await settle()
    expect([gitRuns, existsSync(marker)]).toEqual([[], false])
  })
})

describe('where git may run', () => {
  it('not in the untrusted open folder or anything inside it, by given or real path; elsewhere, and everywhere once trusted', async () => {
    const { gitAllowed, setTrust } = await import('../workspace')
    const elsewhere = join(folder, '..', 'worktrees', 'abc-1')
    const link = join(folder, '..', 'link')
    symlinkSync(folder, link)
    const asked = [folder, join(folder, 'packages/app'), join(link, '.git'), elsewhere, `${folder}-other`]
    expect(asked.map((p) => gitAllowed(db, p))).toEqual([false, false, false, true, true])
    setTrust(db, folder, true)
    expect(asked.map((p) => gitAllowed(db, p))).toEqual([true, true, true, true, true])
  })
})
