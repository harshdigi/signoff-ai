// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { execFileSync } from 'child_process'
import { existsSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openStore, type Store } from '../store'
import { touchSession } from '../../shared/board'
import { addAppWorktree, appWorktrees, isAppMadeWorktree } from '../app-worktrees'
import { FIRST_SWEEP_MS, startDoneWorktreeSweep, SWEEP_EVERY_MS, sweepDoneWorktrees, type PullRequest, type SweepDeps } from '../done-worktrees'
import { removeSessionWorktree, sessionWorktree } from '../session-folder'
import { DEFAULTS } from '../settings'
import { addWorktree, ignoredFilesKept, ignoredWords, removeWorktree, SAFE_IGNORED_FOLDERS } from '../workspace'

const g = (cwd: string, ...a: string[]): string => execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...a], { cwd, encoding: 'utf8' }).trim()
let tmp: string
let root: string
let db: Store

// A repo "app" with a bare remote; .claude/worktrees is ignored, as in the real repos.
beforeEach(() => {
  tmp = realpathSync(mkdtempSync(join(tmpdir(), 'dw-')))
  root = join(tmp, 'app')
  mkdirSync(root)
  g(tmp, 'init', '-q', '--bare', 'remote.git')
  g(root, 'init', '-q', '-b', 'main')
  writeFileSync(join(root, '.gitignore'), '.claude/worktrees/\n')
  g(root, 'add', '.')
  g(root, 'commit', '-qm', 'init')
  g(root, 'remote', 'add', 'origin', join(tmp, 'remote.git'))
  g(root, 'push', '-q', 'origin', 'main')
  db = openStore(join(tmp, 'b.db'))
})

const archived = (id: string): number => (db.prepare('SELECT archived FROM sessions WHERE id = ?').get(id) as { archived: number }).archived

// A worktree for session "kid" with one commit, pushed, whose PR was then squash-merged: the remote branch is
// deleted, so its commits are on no remote. Returns the worktree and the PR's last commit.
async function mergedChild(branch = 'ka-1'): Promise<{ wt: string; head: string }> {
  const wt = await addWorktree(root, branch, 'main')
  writeFileSync(join(wt, 'b.rb'), 'b\n')
  g(wt, 'add', '.')
  g(wt, 'commit', '-qm', 'b')
  g(wt, 'push', '-q', 'origin', branch)
  g(wt, 'push', '-q', 'origin', '--delete', branch)
  touchSession(db, 'kid', { cwd: wt, branch })
  return { wt, head: g(wt, 'rev-parse', 'HEAD') }
}

const deps = (pr: PullRequest | null | Error, running: string[] = []): SweepDeps & { logs: string[]; asked: string[] } => {
  const logs: string[] = []
  const asked: string[] = []
  return {
    logs, asked,
    pullRequest: async (wt, branch) => { asked.push(`${wt} ${branch}`); if (pr instanceof Error) throw pr; return pr },
    runsAnywhere: (s) => running.includes(s),
    log: (l) => logs.push(l)
  }
}

describe('where new worktrees go', () => {
  it('next to the main checkout, also when started from a worktree of it', async () => {
    const first = await addWorktree(root, 'ka-1', 'main')
    expect(first).toBe(join(tmp, 'worktrees/app/ka-1'))
    expect(await addWorktree(first, 'ka-2', 'main')).toBe(join(tmp, 'worktrees/app/ka-2'))
    expect(g(join(tmp, 'worktrees/app/ka-2'), 'branch', '--show-current')).toBe('ka-2')
  })
})

describe('a worktree holding other worktrees is never removed', () => {
  it('keeps it and the one inside, with a session, with force, and in the sweep', async () => {
    const { wt, head } = await mergedChild()
    const inner = join(wt, '.claude/worktrees/inner')
    g(wt, 'worktree', 'add', '-q', '-b', 'inner', inner, 'main')
    expect(await removeSessionWorktree(db, 'kid', true)).toEqual({ removed: null, kept: `kept ${wt}: holds other worktrees: 1` })
    await expect(removeWorktree(wt, true)).rejects.toThrow(`kept ${wt}: holds other worktrees: 1`)
    const sweep = await sweepDoneWorktrees(db, deps({ number: 7, state: 'MERGED', headRefOid: head }))
    expect(sweep).toEqual({ removed: [], kept: [{ path: wt, pr: 7, reason: 'holds other worktrees: 1' }] })
    expect([existsSync(wt), existsSync(inner), archived('kid')]).toEqual([true, true, 0])
  })
})

describe('done-worktree sweep', () => {
  it('removes a merged, clean worktree (commits only on the PR), keeps the branch, marks its session removed', async () => {
    const { wt, head } = await mergedChild()
    const d = deps({ number: 7, state: 'MERGED', headRefOid: head })
    expect(await sweepDoneWorktrees(db, d)).toEqual({ removed: [{ path: wt, pr: 7 }], kept: [] })
    expect([existsSync(wt), g(root, 'branch', '--list', 'ka-1'), archived('kid')]).toEqual([false, 'ka-1', 1])
    expect(d.asked).toEqual([`${wt} ka-1`])
    expect(d.logs).toEqual([`removed done worktree ${wt} (PR #7 merged); branch ka-1 kept`])
  })

  it('a closed PR counts as done too', async () => {
    const { wt, head } = await mergedChild()
    expect((await sweepDoneWorktrees(db, deps({ number: 8, state: 'CLOSED', headRefOid: head }))).removed).toEqual([{ path: wt, pr: 8 }])
  })

  it('keeps a merged worktree with uncommitted files, saying why', async () => {
    const { wt, head } = await mergedChild()
    writeFileSync(join(wt, 'notes.txt'), 'x\n')
    expect(await sweepDoneWorktrees(db, deps({ number: 7, state: 'MERGED', headRefOid: head }))).toEqual({ removed: [], kept: [{ path: wt, pr: 7, reason: '1 uncommitted file(s)' }] })
    expect([existsSync(wt), archived('kid')]).toEqual([true, 0])
  })

  it('keeps one with commits beyond the PR on no remote', async () => {
    const { wt, head } = await mergedChild()
    writeFileSync(join(wt, 'c.rb'), 'c\n')
    g(wt, 'add', '.')
    g(wt, 'commit', '-qm', 'after the PR')
    expect((await sweepDoneWorktrees(db, deps({ number: 7, state: 'MERGED', headRefOid: head }))).kept).toEqual([{ path: wt, pr: 7, reason: '1 commit(s) beyond the PR on no remote' }])
    expect(existsSync(wt)).toBe(true)
  })

  it("keeps one when the PR's last commit is not in this clone", async () => {
    const { wt } = await mergedChild()
    const kept = (await sweepDoneWorktrees(db, deps({ number: 7, state: 'MERGED', headRefOid: '0123456789abcdef0123456789abcdef01234567' }))).kept
    expect(kept).toEqual([{ path: wt, pr: 7, reason: "the PR's last commit 01234567 is not in this clone" }])
  })

  it('leaves worktrees with an open PR, no PR, or when GitHub cannot be asked (logged once)', async () => {
    const { wt, head } = await mergedChild()
    expect(await sweepDoneWorktrees(db, deps({ number: 7, state: 'OPEN', headRefOid: head }))).toEqual({ removed: [], kept: [] })
    expect(await sweepDoneWorktrees(db, deps(null))).toEqual({ removed: [], kept: [] })
    const failing = deps(new Error('gh: not logged in'))
    expect(await sweepDoneWorktrees(db, failing)).toEqual({ removed: [], kept: [] })
    expect(failing.logs).toEqual([`done-worktree sweep: could not ask GitHub about 1 worktree(s), left as they are; first: ${wt}: gh: not logged in`])
    expect([existsSync(wt), archived('kid')]).toEqual([true, 0])
  })

  it('leaves a worktree a session runs in (any session with that folder), without asking GitHub', async () => {
    const { wt, head } = await mergedChild()
    touchSession(db, 'other', { cwd: wt })
    const d = deps({ number: 7, state: 'MERGED', headRefOid: head }, ['other'])
    expect(await sweepDoneWorktrees(db, d)).toEqual({ removed: [], kept: [] })
    expect([existsSync(wt), d.asked]).toEqual([true, []])
    const unreadable: SweepDeps = { ...d, runsAnywhere: () => { throw new Error('tmux failed') } }
    expect(await sweepDoneWorktrees(db, unreadable)).toEqual({ removed: [], kept: [] })
  })

  it('never touches a main checkout or a folder outside the app places', async () => {
    touchSession(db, 'lead', { cwd: root })
    const own = join(tmp, 'mine')
    g(root, 'worktree', 'add', '-q', '-b', 'mine', own, 'main')
    touchSession(db, 'mine', { cwd: own })
    const d = deps({ number: 7, state: 'MERGED', headRefOid: g(root, 'rev-parse', 'HEAD') })
    expect(await sweepDoneWorktrees(db, d)).toEqual({ removed: [], kept: [] })
    expect(d.asked).toEqual([])
  })
})

// SIGNOFF-60: git does not count ignored files as work, so `git worktree remove` would delete a .env or a local
// database without a word. Such a worktree stays, whoever asks.
describe('files git ignores keep a worktree', () => {
  // The repo ignores secrets, a local database folder and the usual build and cache folders.
  const ignoring = (): void => {
    writeFileSync(join(root, '.gitignore'), ['.claude/worktrees/', '.env', '*.key', 'storage/', '.DS_Store', ...SAFE_IGNORED_FOLDERS.map((f) => `${f}/`), ''].join('\n'))
    g(root, 'commit', '-qam', 'ignore')
    g(root, 'push', '-q', 'origin', 'main')
  }
  const put = (wt: string, file: string): void => {
    mkdirSync(join(wt, file, '..'), { recursive: true })
    writeFileSync(join(wt, file), 'x\n')
  }
  const merged = (head: string): ReturnType<typeof deps> => deps({ number: 7, state: 'MERGED', headRefOid: head })

  it('dependencies, caches, logs and build output do not count: the worktree goes', async () => {
    ignoring()
    const { wt, head } = await mergedChild()
    for (const f of SAFE_IGNORED_FOLDERS) put(wt, `${f}/a/file`)
    put(wt, 'packages/api/node_modules/x/index.js')
    put(wt, '.DS_Store')
    mkdirSync(join(wt, 'storage/empty'), { recursive: true }) // an ignored folder with no file in it holds nothing
    expect(await ignoredFilesKept(wt)).toEqual([])
    expect(await sweepDoneWorktrees(db, merged(head))).toEqual({ removed: [{ path: wt, pr: 7 }], kept: [] })
    expect(existsSync(wt)).toBe(false)
  })

  it('a .env, a key or a local database keeps it: in the sweep, when its session is removed, and with force', async () => {
    ignoring()
    const { wt, head } = await mergedChild()
    put(wt, '.env')
    expect(await ignoredFilesKept(wt)).toEqual(['.env'])
    expect(await sweepDoneWorktrees(db, merged(head))).toEqual({ removed: [], kept: [{ path: wt, pr: 7, reason: 'holds files git ignores: .env' }] })
    put(wt, 'config/master.key')
    put(wt, 'storage/dev.sqlite3')
    put(wt, 'node_modules/x/index.js')
    put(wt, 'services/pay/.env')
    expect(await ignoredFilesKept(wt)).toEqual(['.env', 'config/master.key', 'services/pay/.env', 'storage/'])
    const why = 'holds files git ignores: .env, config/master.key, services/pay/.env, … (4 in all)'
    expect((await sweepDoneWorktrees(db, merged(head))).kept).toEqual([{ path: wt, pr: 7, reason: why }])
    // Its commits are on no remote (the PR was squash-merged), which is said first; "remove anyway" covers that,
    // never the ignored files.
    expect(await removeSessionWorktree(db, 'kid', false)).toEqual({ removed: null, kept: `kept ${wt}: 1 unpushed commit` })
    expect(await removeSessionWorktree(db, 'kid', true)).toEqual({ removed: null, kept: `kept ${wt}: ${why}` })
    await expect(removeWorktree(wt, true)).rejects.toThrow(`kept ${wt}: ${why}`)
    expect([existsSync(join(wt, '.env')), existsSync(join(wt, 'storage/dev.sqlite3')), archived('kid')]).toEqual([true, true, 0])
  })

  it('when git cannot list them, the worktree stays', async () => {
    expect(await ignoredFilesKept(join(tmp, 'not-a-repo'))).toBeNull()
    expect(ignoredWords(null)).toBe('could not list the files git ignores')
  })
})

// SIGNOFF-60: the place alone no longer makes a worktree the app's. Git must list it, and the app must have
// recorded making it; worktrees from before the record count while a session from that time points at them.
describe('worktrees the app made', () => {
  const head = (): string => g(root, 'rev-parse', 'HEAD')
  const longAgo = (): Date => new Date('2020-01-01T00:00:00Z')

  it('one made by the app is recorded, removable, and forgotten once removed', async () => {
    appWorktrees(db, longAgo)
    const wt = await addAppWorktree(db, root, 'ka-1', 'main')
    touchSession(db, 'kid', { cwd: wt, branch: 'ka-1' })
    expect([appWorktrees(db).paths, await isAppMadeWorktree(db, wt)]).toEqual([[wt], true])
    expect(await sweepDoneWorktrees(db, deps({ number: 7, state: 'MERGED', headRefOid: head() }))).toEqual({ removed: [{ path: wt, pr: 7 }], kept: [] })
    expect(appWorktrees(db).paths).toEqual([])
  })

  it('a worktree in the same kind of place that the app did not make is left alone', async () => {
    appWorktrees(db, longAgo)
    // Made by hand (or by Claude Code) where the app would put one, with a session that started after the record.
    const wt = await addWorktree(root, 'ka-2', 'main')
    touchSession(db, 'kid', { cwd: wt, branch: 'ka-2' })
    expect(await isAppMadeWorktree(db, wt)).toBe(false)
    expect(await sessionWorktree(db, 'kid')).toBeNull()
    expect(await removeSessionWorktree(db, 'kid', true)).toEqual({ removed: null, kept: null })
    const d = deps({ number: 7, state: 'MERGED', headRefOid: head() })
    expect([await sweepDoneWorktrees(db, d), d.asked, existsSync(wt)]).toEqual([{ removed: [], kept: [] }, [], true])
  })

  it('one from before the record counts while a session from that time points at it', async () => {
    const wt = await addWorktree(root, 'ka-3', 'main')
    touchSession(db, 'kid', { cwd: wt, branch: 'ka-3' })
    appWorktrees(db, () => new Date(Date.now() + 60_000)) // the record starts after that session
    expect(await isAppMadeWorktree(db, wt)).toBe(true)
  })

  it('a folder git does not list as a worktree, or the main checkout, never counts', async () => {
    const wt = await addAppWorktree(db, root, 'ka-4', 'main')
    const plain = join(tmp, 'worktrees/app/plain')
    mkdirSync(plain, { recursive: true })
    touchSession(db, 'plain', { cwd: plain })
    expect([await isAppMadeWorktree(db, plain), await isAppMadeWorktree(db, join(wt, 'sub')), await isAppMadeWorktree(db, root)]).toEqual([false, false, false])
  })
})

// SIGNOFF-60: the sweep is off unless Settings removeDoneWorktrees is on.
describe('the sweep is opt-in', () => {
  afterEach(() => vi.useRealTimers())
  const settled = async (done: () => boolean): Promise<void> => {
    for (const end = Date.now() + 10_000; !done() && Date.now() < end;) await new Promise((r) => setImmediate(r))
  }

  it('is off by default, and the timer removes nothing until it is turned on', async () => {
    expect(DEFAULTS.removeDoneWorktrees).toBe(false)
    const { wt, head } = await mergedChild()
    vi.useFakeTimers({ toFake: ['setTimeout', 'setInterval', 'clearTimeout', 'clearInterval'] })
    let on = false
    const d = deps({ number: 7, state: 'MERGED', headRefOid: head })
    const sweep = startDoneWorktreeSweep(db, { ...d, enabled: () => on })
    vi.advanceTimersByTime(FIRST_SWEEP_MS + SWEEP_EVERY_MS)
    await settled(() => d.asked.length > 0)
    expect([d.asked, existsSync(wt), sweep.kept()]).toEqual([[], true, []])
    on = true
    vi.advanceTimersByTime(SWEEP_EVERY_MS)
    await settled(() => !existsSync(wt))
    expect([d.asked, existsSync(wt)]).toEqual([[`${wt} ka-1`], false])
    sweep.stop()
  }, 20_000)
})
