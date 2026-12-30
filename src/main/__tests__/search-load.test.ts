// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { execFileSync } from 'child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { allowedRoots, findFiles, forgetAllowedRoots, grep, newSearch, readCode } from '../code-search'
import { lineOf, runGit, runGitLines } from '../git-run'

// SIGNOFF-60: one search in a folder of 33 repos started 66 git processes at once.
const REPOS = 30
const dir = realpathSync(mkdtempSync(join(tmpdir(), 'search-load-')))
const folder = join(dir, 'folder')
const log = join(dir, 'git.log')
const realPath = process.env.PATH
let git = ''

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
const alive = (pid: number): boolean => {
  try { process.kill(pid, 0); return true } catch { return false }
}
const until = async (ok: () => boolean): Promise<void> => {
  for (let i = 0; i < 200 && !ok(); i++) await new Promise((r) => setTimeout(r, 25))
  if (!ok()) throw new Error('timed out waiting')
}

beforeAll(() => {
  git = execFileSync('/bin/sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim()
  mkdirSync(join(dir, 'bin'))
  for (let i = 0; i < REPOS; i++) {
    const root = join(folder, `repo-${String(i).padStart(2, '0')}`)
    mkdirSync(root, { recursive: true })
    execFileSync(git, ['init', '-q'], { cwd: root })
    writeFileSync(join(root, 'invite_link.rb'), `class InviteLink${i}\nend\n`)
  }
  writeFileSync(join(dir, 'bin/git'), `#!/bin/sh\necho start >> '${log}'\n'${git}' "$@"\nrc=$?\necho end >> '${log}'\nexit $rc\n`)
  chmodSync(join(dir, 'bin/git'), 0o755)
  process.env.PATH = `${join(dir, 'bin')}:${realPath}`
}, 120_000)
beforeEach(() => writeFileSync(log, ''))
afterAll(() => {
  process.env.PATH = realPath
  delete process.env.GIT_SLOW
  rmSync(dir, { recursive: true, force: true })
})

describe('search in a folder of repos', () => {
  it(`runs three repos at a time for a whole query, not ${REPOS * 2} processes at once`, async () => {
    const [files, lines] = await Promise.all([findFiles(folder, 'invite'), grep(folder, { q: 'InviteLink' })])
    expect([files.hits.length, lines.hits.length]).toEqual([REPOS, REPOS])
    // One git per repo for each kind, plus each kind asking whether the folder itself is a repo.
    const { started, peak } = processes()
    expect(started).toBe(REPOS * 2 + 2)
    expect([2, 3]).toContain(peak) // a busy machine may never have three at the same moment
  }, 60_000)

  it('gives git grep two threads and no optional locks', async () => {
    writeFileSync(join(dir, 'bin/git'), `#!/bin/sh\necho "$GIT_OPTIONAL_LOCKS $*" >> '${log}'\nexec '${git}' "$@"\n`)
    await grep(join(folder, 'repo-00'), { q: 'InviteLink' })
    expect(readFileSync(log, 'utf8').trim().split('\n')).toEqual(['0 rev-parse --show-toplevel', '0 -c grep.threads=2 grep -n -I --untracked --no-color -F -i -e InviteLink --'])
  }, 60_000)
})

describe('a new search', () => {
  const pids = join(dir, 'pids')
  const started = (): number[] => (existsSync(pids) ? readFileSync(pids, 'utf8').trim().split('\n').filter(Boolean).map(Number) : [])
  // GIT_SLOW=<file>: git writes its pid there and hangs (a search still running when the next one starts).
  beforeAll(() => {
    writeFileSync(join(dir, 'bin/git'), `#!/bin/sh\nif [ -n "$GIT_SLOW" ] && [ "$1" != rev-parse ]; then echo $$ >> "$GIT_SLOW"; exec sleep 60; fi\nexec '${git}' "$@"\n`)
  })

  it('kills the processes of the one before it and starts none of its waiting repos', async () => {
    process.env.GIT_SLOW = pids
    const first = grep(folder, { q: 'InviteLink' }, newSearch('lines'))
    const outcome = first.then(() => 'finished', (e: Error) => e.message)
    await until(() => started().length === 3)
    const running = started()
    delete process.env.GIT_SLOW
    const second = await grep(folder, { q: 'InviteLink' }, newSearch('lines'))
    expect(await outcome).toBe('replaced by a newer search')
    expect(second.hits.length).toBe(REPOS)
    await until(() => !running.some(alive))
    expect(started()).toEqual(running) // none of the other 27 repos was started for the stopped search
  }, 60_000)

  it('of one kind leaves the other kind running', async () => {
    const files = findFiles(folder, 'invite', undefined, newSearch('files'))
    newSearch('lines')
    expect((await files).hits.length).toBe(REPOS)
  }, 60_000)
})

// Each file opened asked git in every repo which roots it may be read from (33 repos: 34 processes, 0.2 s).
describe('the roots a file may be read from', () => {
  const ran = (): number => readFileSync(log, 'utf8').split('\n').filter((l) => l === 'start').length
  beforeAll(() => {
    writeFileSync(join(dir, 'bin/git'), `#!/bin/sh\necho start >> '${log}'\nexec '${git}' "$@"\n`)
  })

  it('are read once and kept: opening more files starts no git', async () => {
    forgetAllowedRoots()
    const roots = await allowedRoots(folder)
    expect([roots.length, ran()]).toEqual([REPOS, REPOS + 1])
    writeFileSync(log, '')
    expect(await readCode(folder, join(folder, 'repo-03'), 'invite_link.rb')).toContain('InviteLink3')
    expect(await allowedRoots(folder)).toBe(roots)
    expect(ran()).toBe(0)
  }, 60_000)

  it('are read again when a repo is added to the folder, a worktree is added, or a repo changes', async () => {
    const before = await allowedRoots(folder)
    const added = join(folder, 'repo-new')
    mkdirSync(added)
    execFileSync(git, ['init', '-q'], { cwd: added })
    expect((await allowedRoots(folder)).includes(added)).toBe(true)
    const repo = join(folder, 'repo-00')
    execFileSync(git, ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'init'], { cwd: repo })
    execFileSync(git, ['worktree', 'add', '-q', '-b', 'side', join(folder, 'side-tree')], { cwd: repo })
    const withTree = await allowedRoots(folder)
    expect(withTree.includes(join(folder, 'side-tree'))).toBe(true)
    expect(await allowedRoots(folder)).toBe(withTree)
    forgetAllowedRoots() // what the repo watch calls
    expect(await allowedRoots(folder)).not.toBe(withTree)
    expect(before.length).toBe(REPOS)
    rmSync(added, { recursive: true, force: true })
    execFileSync(git, ['worktree', 'remove', '--force', join(folder, 'side-tree')], { cwd: repo })
  }, 60_000)

  it('a root not in the kept list is looked for in a fresh one before it is refused', async () => {
    await allowedRoots(folder)
    await expect(readCode(folder, join(dir, 'elsewhere'), 'x.rb')).rejects.toThrow('not a repo of the open folder')
  }, 60_000)
})

describe('the git line', () => {
  it('a call stopped while waiting never starts and gives up no place it did not hold', async () => {
    const line = lineOf(1)
    let release = (): void => {}
    const held = line(() => new Promise<void>((r) => { release = r }))
    const stop = new AbortController()
    let ran = false
    const waiting = line(async () => { ran = true }, stop.signal)
    stop.abort(new Error('not needed'))
    await expect(waiting).rejects.toThrow('not needed')
    release()
    await held
    expect(ran).toBe(false)
    expect(await line(async () => 'next')).toBe('next')
  })

  it('an already stopped call starts nothing', async () => {
    const root = join(folder, 'repo-00')
    await expect(runGit(root, ['status'], { signal: AbortSignal.abort(new Error('too late')) })).rejects.toThrow('too late')
    await expect(runGitLines(root, ['ls-files'], 10, AbortSignal.abort(new Error('too late')))).rejects.toThrow('too late')
  })
})
