// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { execFileSync } from 'child_process'
import { chmodSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { GIT_LIMIT, runGit } from '../git-run'
import { groupCalls } from '../group-calls'
import { SharedReads } from '../shared-reads'
import { review, worktreeChanges } from '../workspace'

// SIGNOFF-55: 79 worktrees started 80 to 190 git processes at once.
const WORKTREES = 80
const dir = realpathSync(mkdtempSync(join(tmpdir(), 'git-load-')))
const root = join(dir, 'repo')
const log = join(dir, 'git.log')
const realPath = process.env.PATH
const worktree = (i: number): string => join(root, '.claude/worktrees', `t-${i}`)

// Each git the app starts writes a line when it starts and one when it ends, in the order they happen.
const processes = (): { started: number; peak: number } => {
  let now = 0
  let peak = 0
  let started = 0
  for (const line of readFileSync(log, 'utf8').split('\n')) {
    if (line === 'start') { started++; peak = Math.max(peak, ++now) }
    if (line === 'end') now--
  }
  return { started, peak }
}

beforeAll(() => {
  const git = execFileSync('/bin/sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim()
  const g = (cwd: string, ...a: string[]): string => execFileSync(git, ['-c', 'user.email=t@t', '-c', 'user.name=t', ...a], { cwd, encoding: 'utf8' })
  execFileSync('mkdir', ['-p', root, join(dir, 'bin')])
  g(root, 'init', '-q', '-b', 'main')
  writeFileSync(join(root, 'a.rb'), 'one\n')
  g(root, 'add', '.')
  g(root, 'commit', '-qm', 'init')
  for (let i = 1; i < WORKTREES; i++) g(root, 'worktree', 'add', '-q', '-b', `t-${i}`, worktree(i), 'main')
  writeFileSync(join(worktree(1), 'new.rb'), 'x\n')
  writeFileSync(join(root, 'a.rb'), 'edited\n')
  // The short sleep lets them overlap where git is very quick (Linux).
  writeFileSync(join(dir, 'bin/git'), `#!/bin/sh\necho start >> '${log}'\n'${git}' "$@"\nrc=$?\nsleep 0.02\necho end >> '${log}'\nexit $rc\n`)
  chmodSync(join(dir, 'bin/git'), 0o755)
  process.env.PATH = `${join(dir, 'bin')}:${realPath}`
}, 120_000)
beforeEach(() => writeFileSync(log, ''))
afterAll(() => {
  process.env.PATH = realPath
  rmSync(dir, { recursive: true, force: true })
})

describe('git processes', () => {
  it(`never go over ${GIT_LIMIT} at once, with ${WORKTREES} worktrees read by three callers`, async () => {
    const [a, b] = await Promise.all([review(root, 'branch'), review(root, 'uncommitted'), review(root, 'branch')])
    expect([a.groups.length, b.groups.length]).toEqual([WORKTREES, WORKTREES])
    expect(processes().peak).toBe(GIT_LIMIT)
  }, 120_000)

  it('a failed git gives its place back', async () => {
    const failed = await Promise.allSettled(Array.from({ length: GIT_LIMIT * 3 }, () => runGit(root, ['no-such-command'])))
    expect(new Set(failed.map((f) => f.status))).toEqual(new Set(['rejected']))
    expect((await runGit(root, ['rev-parse', '--show-toplevel'])).trim()).toBe(root)
  }, 60_000)

  it('a folder that is gone fails and gives its place back', async () => {
    for (let i = 0; i < GIT_LIMIT + 1; i++) await expect(runGit(join(dir, 'gone'), ['status'])).rejects.toThrow()
    expect((await runGit(root, ['rev-parse', '--show-toplevel'])).trim()).toBe(root)
  }, 60_000)
})

describe('one worktree', () => {
  it('reads the same changes as the full review, without reading the others', async () => {
    const all = await review(root, 'branch')
    for (const at of [root, worktree(1)]) {
      writeFileSync(log, '')
      expect(await worktreeChanges(root, at, 'branch')).toEqual(all.groups.find((g) => g.root === at))
      expect(processes().started).toBeLessThan(15)
    }
    expect((await worktreeChanges(root, worktree(1), 'branch'))!.files.map((f) => f.path)).toEqual(['new.rb'])
  }, 120_000)

  it('is undefined for a folder that is not a worktree of the repo', async () => {
    expect(await worktreeChanges(root, dir, 'branch')).toBe(undefined)
  })
})

describe('shared reads', () => {
  // A read that ends when told to.
  const slow = (): { read: () => Promise<string>; end: (v: string) => void; fail: () => void; runs: () => number } => {
    const ends: { ok: (v: string) => void; no: (e: Error) => void }[] = []
    return {
      read: () => new Promise((ok, no) => ends.push({ ok, no })),
      end: (v) => ends.at(-1)!.ok(v),
      fail: () => ends.at(-1)!.no(new Error('git failed')),
      runs: () => ends.length
    }
  }

  it('callers asking at the same time share one run; another key has its own', async () => {
    const reads = new SharedReads<string>(() => {})
    const s = slow()
    const both = [reads.get('repo', 0, s.read), reads.get('repo', 0, s.read)]
    expect(s.runs()).toBe(1)
    s.end('list')
    expect(await Promise.all(both)).toEqual(['list', 'list'])
    void reads.get('other', 0, s.read)
    expect(s.runs()).toBe(2)
  })

  it('a change during a run says to ask again, and the next ask reads again', async () => {
    const stale = vi.fn()
    const reads = new SharedReads<string>(stale)
    const s = slow()
    const first = reads.get('repo', 60_000, s.read)
    reads.expire((key) => key === 'repo')
    s.end('before')
    expect(await first).toBe('before')
    expect(stale).toHaveBeenCalledTimes(1)
    const second = reads.get('repo', 60_000, s.read)
    expect(s.runs()).toBe(2)
    s.end('after')
    expect(await second).toBe('after')
    expect(await reads.get('repo', 60_000, s.read)).toBe('after')
    expect([s.runs(), stale.mock.calls.length]).toEqual([2, 1])
  })

  it('a failed run reaches every caller and is not kept', async () => {
    const reads = new SharedReads<string>(() => {})
    const s = slow()
    const both = [reads.get('repo', 60_000, s.read), reads.get('repo', 60_000, s.read)]
    s.fail()
    expect((await Promise.allSettled(both)).map((r) => r.status)).toEqual(['rejected', 'rejected'])
    const again = reads.get('repo', 60_000, s.read)
    s.end('list')
    expect([await again, s.runs()]).toEqual(['list', 2])
  })
})

describe('grouped calls', () => {
  it('sends the first at once and the rest of a burst as one', () => {
    vi.useFakeTimers()
    const send = vi.fn()
    const g = groupCalls(send, 500)
    for (let i = 0; i < 10; i++) g.call()
    expect(send).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(500)
    expect(send).toHaveBeenCalledTimes(2)
    vi.advanceTimersByTime(5000)
    expect(send).toHaveBeenCalledTimes(2)
    g.call()
    g.call()
    g.stop()
    vi.advanceTimersByTime(5000)
    expect(send).toHaveBeenCalledTimes(3)
    vi.useRealTimers()
  })
})
