// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { execFileSync } from 'child_process'
import { chmodSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { adminName, KeptChangeSets, worktreesTouched } from '../kept-change-sets'
import { review } from '../workspace'

// SIGNOFF-60: any change in the folder read every worktree again, about 7 git processes each
// (80 worktrees: 479 processes for a review; 7 when only the changed one is read).
const WORKTREES = 6
const dir = realpathSync(mkdtempSync(join(tmpdir(), 'kept-sets-')))
const root = join(dir, 'repo')
const log = join(dir, 'git.log')
const realPath = process.env.PATH
const worktree = (i: number): string => join(root, '.claude/worktrees', `t-${i}`)
const started = (): number => readFileSync(log, 'utf8').split('\n').filter((l) => l === 'start').length

beforeAll(() => {
  const git = execFileSync('/bin/sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim()
  const g = (cwd: string, ...a: string[]): string => execFileSync(git, ['-c', 'user.email=t@t', '-c', 'user.name=t', ...a], { cwd, encoding: 'utf8' })
  execFileSync('mkdir', ['-p', root, join(dir, 'bin')])
  g(root, 'init', '-q', '-b', 'main')
  writeFileSync(join(root, 'a.rb'), 'one\n')
  g(root, 'add', '.')
  g(root, 'commit', '-qm', 'init')
  for (let i = 1; i < WORKTREES; i++) g(root, 'worktree', 'add', '-q', '-b', `t-${i}`, worktree(i), 'main')
  writeFileSync(join(dir, 'bin/git'), `#!/bin/sh\necho start >> '${log}'\nexec '${git}' "$@"\n`)
  chmodSync(join(dir, 'bin/git'), 0o755)
  process.env.PATH = `${join(dir, 'bin')}:${realPath}`
}, 60_000)
beforeEach(() => writeFileSync(log, ''))
afterAll(() => {
  process.env.PATH = realPath
  rmSync(dir, { recursive: true, force: true })
})

describe('folder review after a change', () => {
  it('reads again only the worktree that changed, and gives the same review', async () => {
    const kept = new KeptChangeSets(() => true)
    await review(root, 'branch', undefined, kept)
    const all = started()
    writeFileSync(join(worktree(2), 'later.rb'), 'y\n')
    kept.expire(worktreesTouched(worktree(2), ['later.rb'], kept.trees()))
    writeFileSync(log, '')
    const after = await review(root, 'branch', undefined, kept)
    const one = started()
    expect(after).toEqual(await review(root, 'branch'))
    expect(after.groups.find((g) => g.root === worktree(2))!.files.map((f) => f.path)).toEqual(['later.rb'])
    expect(all).toBeGreaterThan(WORKTREES * 4)
    expect(one).toBeLessThan(12) // git worktree list, and one worktree's reads
    // Nothing changed: only the worktree list is read.
    writeFileSync(log, '')
    await review(root, 'branch', undefined, kept)
    expect(started()).toBe(1)
  }, 60_000)

  it('a worktree that is not watched is read every time', async () => {
    const kept = new KeptChangeSets((r) => r !== worktree(3))
    await review(root, 'branch', undefined, kept)
    writeFileSync(log, '')
    await review(root, 'branch', undefined, kept)
    expect(started()).toBeGreaterThan(1)
    expect(started()).toBeLessThan(12)
  }, 60_000)

  it('nothing is kept while the main checkout (which holds every worktree\'s refs) is not watched', async () => {
    const kept = new KeptChangeSets((r) => r !== root)
    await review(root, 'branch', undefined, kept)
    const all = started()
    writeFileSync(log, '')
    await review(root, 'branch', undefined, kept)
    expect(started()).toBe(all)
  }, 60_000)

  it('a change while a worktree is being read is not kept as fresh', async () => {
    const kept = new KeptChangeSets(() => true)
    const reading = review(root, 'branch', undefined, kept)
    while (started() < 4) await new Promise((r) => setTimeout(r, 20)) // past the worktree list: the sets are being read
    kept.expire([worktree(4)])
    await reading
    writeFileSync(log, '')
    await review(root, 'branch', undefined, kept)
    expect(started()).toBeGreaterThan(1) // worktree 4 again
    expect(started()).toBeLessThan(12)
  }, 60_000)

  it('a set older than its time is read again, in case a change was missed', async () => {
    const kept = new KeptChangeSets(() => true, 0)
    await review(root, 'branch', undefined, kept)
    const all = started()
    writeFileSync(log, '')
    await review(root, 'branch', undefined, kept)
    expect(started()).toBe(all)
  }, 60_000)

  it('knows which worktrees a changed path touches', () => {
    const trees = [{ root, branch: 'main', base: null }, { root: worktree(1), branch: 't-1', base: 'main' }, { root: worktree(2), branch: 't-2', base: 'origin/main' }]
    const touched = (at: string, files: string[] | null): 'all' | string[] => worktreesTouched(at, files, trees)
    expect(adminName(worktree(1))).toBe('t-1')
    expect(touched(worktree(1), ['app/a.rb'])).toEqual([worktree(1)])
    expect(touched(worktree(1), null)).toEqual([worktree(1)]) // a linked worktree holds only its own files
    expect(touched(root, ['a.rb', '.git/index', '.git/HEAD'])).toEqual([root])
    expect(touched(root, ['.git/worktrees/t-1/index', '.git/worktrees/t-1/HEAD'])).toEqual([worktree(1)])
    expect(touched(root, ['.git/refs/heads/t-2'])).toEqual([worktree(2)])
    expect(touched(root, ['.git/refs/heads/main'])).toEqual([root, worktree(1)]) // on it, or based on it
    expect(touched(root, ['.git/refs/remotes/origin/main'])).toEqual([worktree(2)])
    expect(touched(root, ['.git/worktrees/unknown-one/HEAD'])).toBe('all')
    expect(touched(root, ['.git/packed-refs'])).toBe('all')
    expect(touched(root, ['.git/info/exclude'])).toBe('all')
    expect(touched(root, null)).toBe('all')
  })
})
