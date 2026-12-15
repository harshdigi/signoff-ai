// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { execFileSync } from 'child_process'
import { existsSync, mkdirSync, mkdtempSync, realpathSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { openStore, type Store } from '../store'
import { setParent, touchSession } from '../../shared/board'
import { isFallbackFolder, moveSession, needFolder } from '../../shared/session-folder'
import { restoreSessionFolder } from '../session-folder'
import { readBoard } from '../board-state'
import { sessionsHere } from '../../renderer/src/ide/session-list'

const home = process.env.HOME
let tmp: string
let db: Store
const g = (cwd: string, ...a: string[]): string => execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...a], { cwd, encoding: 'utf8' }).trim()
const repo = (): string => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'sf-repo-')))
  g(root, 'init', '-q', '-b', 'main')
  g(root, 'commit', '-q', '--allow-empty', '-m', 'init')
  return root
}
const row = (id: string): { cwd: string | null; branch: string | null; ticket: string | null } =>
  db.prepare('SELECT cwd, branch, ticket FROM sessions WHERE id = ?').get(id) as { cwd: string | null; branch: string | null; ticket: string | null }

beforeEach(() => {
  tmp = realpathSync(mkdtempSync(join(tmpdir(), 'sf-')))
  db = openStore(join(tmp, 'b.db'))
})
afterEach(() => { process.env.HOME = home })

describe('fallback folder rule', () => {
  it('$HOME and folders outside git stand in for a recorded folder; the recorded folder itself and other repos do not', () => {
    process.env.HOME = join(tmp, 'home')
    mkdirSync(process.env.HOME)
    const recorded = join(tmp, 'gone-worktree')
    const plain = join(tmp, 'plain')
    mkdirSync(plain)
    const other = repo()
    expect(isFallbackFolder(recorded, process.env.HOME)).toBe(true)
    expect(isFallbackFolder(recorded, plain)).toBe(true)
    expect(isFallbackFolder(recorded, other)).toBe(false)
    expect(isFallbackFolder(plain, plain)).toBe(false)
    expect(isFallbackFolder(null, process.env.HOME)).toBe(false)
  })

  it('a session whose folder is gone is refused before anything starts', () => {
    expect(() => needFolder(join(tmp, 'gone'))).toThrow(`This session's folder is gone: ${join(tmp, 'gone')}. Restore it or pick a folder.`)
    expect(() => needFolder(tmp)).not.toThrow()
    expect(() => needFolder(null)).not.toThrow()
  })
})

describe('folder missing', () => {
  it('the board state says which sessions lost their folder', () => {
    touchSession(db, 'here', { cwd: tmp })
    touchSession(db, 'gone', { cwd: join(tmp, 'gone') })
    touchSession(db, 'none', {})
    expect(Object.fromEntries(readBoard(db).sessions.map((s) => [s.id, s.folderMissing]))).toEqual({ here: false, gone: true, none: false })
  })

  it('the Sessions list keeps a child under its lead even when the child runs outside the folder', () => {
    const s = (id: string, cwd: string | null, parent_id: string | null = null, archived = false): { id: string; cwd: string | null; parent_id: string | null; archived: boolean } => ({ id, cwd, parent_id, archived })
    const list = [
      s('lead', '/r/app'), s('child', '/elsewhere/.claude/worktrees/x', 'lead'), s('grandchild', '/third', 'child'),
      s('removed-child', '/elsewhere', 'lead', true), s('stranger', '/elsewhere'), s('local', '/r/app/sub')
    ]
    expect(sessionsHere(list, '/r/app').map((x) => x.id)).toEqual(['lead', 'child', 'grandchild', 'local'])
  })
})

describe('restore a session folder', () => {
  const child = (): { root: string; wt: string } => {
    const root = repo()
    const wt = join(root, '.claude/worktrees/ka-1-work')
    g(root, 'worktree', 'add', '-q', '-b', 'ka-1-work', wt, 'main')
    touchSession(db, 'lead', { cwd: root })
    touchSession(db, 'kid', { cwd: wt, branch: 'ka-1-work' })
    setParent(db, 'kid', 'lead')
    g(root, 'worktree', 'remove', wt)
    return { root, wt }
  }

  it('adds the worktree again from the parent folder, on its branch; the session keeps its folder', async () => {
    const { wt } = child()
    await restoreSessionFolder(db, 'kid')
    expect([existsSync(wt), g(wt, 'branch', '--show-current'), row('kid').cwd]).toEqual([true, 'ka-1-work', wt])
  })

  it('fails plainly when the branch is gone, and points to Pick folder without a parent folder', async () => {
    const { root } = child()
    g(root, 'branch', '-D', 'ka-1-work')
    await expect(restoreSessionFolder(db, 'kid')).rejects.toThrow(`branch ka-1-work no longer exists in ${root}`)
    setParent(db, 'kid', null)
    await expect(restoreSessionFolder(db, 'kid')).rejects.toThrow('its parent session has no folder to restore from; pick a folder')
  })

  it('Pick folder moves the session as register --cwd does: folder, branch and issue key', () => {
    const { root } = child()
    g(root, 'checkout', '-q', '-b', 'KA-7-other')
    moveSession(db, 'kid', root)
    expect(row('kid')).toEqual({ cwd: root, branch: 'KA-7-other', ticket: 'KA-7' })
    expect(() => moveSession(db, 'kid', join(tmp, 'nope'))).toThrow('no folder')
  })
})
