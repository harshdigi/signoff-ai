// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { join } from '../../shared/path'
import { existsSync, mkdirSync, readdirSync, symlinkSync, utimesSync } from 'fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { backupsToPrune, buildsToPrune, KEEP_LAST, prune } from '../core-prune'
import { CoreManager } from '../core-manager'
import { memoryCore } from '../core-state'
import { fakeApp, tempDir, write } from './core-fixtures'
import { clear } from './any-system'

// SIGNOFF-60: swap backups and staged builds were never removed (26 GB, 65 folders on one Mac).
const roots: string[] = []
afterEach(() => {
  for (const r of roots.splice(0)) clear(r)
})
const temp = (): string => {
  const root = tempDir('core-prune-')
  roots.push(root)
  return root
}
const BACKUPS = ['20261201-090000', '20261205-101500', '20261210-120000', '20261218-181500', '20261223-121000', '20261224-080000']
const SHAS = ['aaaaaaa1', 'bbbbbbb2', 'ccccccc3', 'ddddddd4', 'eeeeeee5']

// A backups folder as the installers leave it, plus things that are not theirs.
function backupsFolder(root: string): string {
  const dir = join(root, 'signoff-backups')
  for (const name of BACKUPS) {
    fakeApp(join(dir, name, 'Signoff AI (installed before).app'), '1.0.7')
    write(join(dir, name, 'board.db'), 'board')
  }
  write(join(dir, 'notes.txt'), 'mine')
  write(join(dir, 'my own copy', 'board.db'), 'kept by hand')
  write(join(dir, '20261201-0900', 'x'), 'not a backup name')
  write(join(dir, '20261202-090000'), 'a file with a backup name')
  write(join(root, 'elsewhere', 'precious.txt'), 'outside')
  symlinkSync(join(root, 'elsewhere'), join(dir, '20261203-090000')) // a link named like a backup
  return dir
}
// Staged builds, the oldest first, plus the installer's own files.
function buildsFolder(root: string): string {
  const dir = join(root, 'decision-ide', 'core-builds')
  SHAS.forEach((sha, i) => {
    fakeApp(join(dir, sha, 'Signoff AI.app'), '1.0.8')
    utimesSync(join(dir, sha), new Date(2026, 11, 1 + i), new Date(2026, 11, 1 + i))
  })
  write(join(dir, 'install.zsh'), '#!/bin/zsh')
  write(join(dir, 'build.log'), 'log')
  write(join(dir, `started-${SHAS[4]}`), '1')
  mkdirSync(join(dir, 'abcdef12')) // named like a commit, holds no staged app
  return dir
}

describe('what would be removed (dry run)', () => {
  it('backups: all but the newest three folders named like a backup, and nothing else', () => {
    const dir = backupsFolder(temp())
    const before = readdirSync(dir).sort()
    expect(backupsToPrune(dir)).toEqual({ dir, keep: ['20261224-080000', '20261223-121000', '20261218-181500'], remove: ['20261210-120000', '20261205-101500', '20261201-090000'] })
    expect(readdirSync(dir).sort()).toEqual(before) // planning removes nothing
  })

  it('staged builds: all but the newest three that hold an app; the one staged now is always kept', () => {
    const dir = buildsFolder(temp())
    expect(buildsToPrune(dir, null)).toEqual({ dir, keep: ['eeeeeee5', 'ddddddd4', 'ccccccc3'], remove: ['bbbbbbb2', 'aaaaaaa1'] })
    expect(buildsToPrune(dir, 'aaaaaaa1')).toEqual({ dir, keep: ['aaaaaaa1', 'eeeeeee5', 'ddddddd4'], remove: ['ccccccc3', 'bbbbbbb2'] })
  })

  it('three or fewer, or no folder at all: nothing to remove', () => {
    const root = temp()
    fakeApp(join(root, 'signoff-backups', BACKUPS[0], 'Signoff AI (installed before).app'), '1.0.7')
    expect(backupsToPrune(join(root, 'signoff-backups')).remove).toEqual([])
    expect(backupsToPrune(join(root, 'no-such-folder'))).toEqual({ dir: join(root, 'no-such-folder'), keep: [], remove: [] })
    expect(buildsToPrune(join(root, 'no-builds'), null).remove).toEqual([])
    expect(KEEP_LAST).toBe(3)
  })
})

describe('removing', () => {
  it('removes exactly the planned folders; files, other folders and links stay, and a link is not followed', async () => {
    const root = temp()
    const dir = backupsFolder(root)
    const removed = await prune(backupsToPrune(dir), () => {})
    expect(removed).toEqual(['20261210-120000', '20261205-101500', '20261201-090000'].map((n) => join(dir, n)))
    expect(readdirSync(dir).sort()).toEqual(['20261201-0900', '20261202-090000', '20261203-090000', '20261218-181500', '20261223-121000', '20261224-080000', 'my own copy', 'notes.txt'])
    expect(existsSync(join(root, 'elsewhere', 'precious.txt'))).toBe(true)
    expect(existsSync(join(dir, '20261224-080000', 'board.db'))).toBe(true)
  })

  it('refuses a plan that names anything but a backup or a staged build directly in its folder', async () => {
    const root = temp()
    const dir = backupsFolder(root)
    for (const name of ['my own copy', '../elsewhere', '20261203-090000', 'notes.txt', '20261224-080000/board.db'])
      await expect(prune({ dir, keep: [], remove: [name] }, () => {})).rejects.toThrow('not a backup or a staged build')
    expect(existsSync(join(root, 'elsewhere', 'precious.txt'))).toBe(true)
    expect(existsSync(join(dir, 'my own copy', 'board.db'))).toBe(true)
  })
})

describe('after your build started', () => {
  it('old backups and staged builds go; before that, and for another build, nothing is removed', async () => {
    const root = temp()
    const data = join(root, 'decision-ide')
    const backups = backupsFolder(root)
    const builds = buildsFolder(root)
    const state = memoryCore()
    const logged: string[] = []
    const manager = (commit: string): CoreManager => new CoreManager({
      dataDir: data, source: () => '', baseRef: () => null, build: { commit, source: null, dirty: false }, appVersion: '1.0.8', state,
      run: async () => { throw new Error('no command runs in this test') }, notice: () => {}, notices: () => [], onChanged: () => {}, installed: null, appPid: 1,
      launchInstaller: () => { throw new Error('not in this test') }, log: (l) => logged.push(l)
    })
    state.write({ ...state.read(), pendingSwap: { sha: SHAS[4], at: 1 }, staged: { sha: SHAS[4], path: join(builds, SHAS[4], 'Signoff AI.app'), at: 1 } })
    manager('some-other-build').startedOk()
    await new Promise((r) => setImmediate(r))
    expect(readdirSync(backups).filter((n) => BACKUPS.includes(n)).length).toBe(6)
    manager(SHAS[4]).startedOk()
    await vi.waitFor(() => expect(logged.some((l) => l.startsWith('removed old backups and staged builds'))).toBe(true))
    expect(readdirSync(backups).filter((n) => BACKUPS.includes(n)).sort()).toEqual(['20261218-181500', '20261223-121000', '20261224-080000'])
    expect(readdirSync(builds).sort()).toEqual(['abcdef12', 'build.log', 'ccccccc3', 'ddddddd4', 'eeeeeee5', 'install.zsh', `started-${SHAS[4]}`])
    expect(existsSync(join(backups, 'my own copy', 'board.db'))).toBe(true)
  })
})
