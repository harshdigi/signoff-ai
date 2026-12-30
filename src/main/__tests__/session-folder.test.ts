// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { join } from '../../shared/path'
import { execFileSync } from 'child_process'
import { existsSync, mkdirSync, writeFileSync } from 'fs'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { openStore, type Store } from '../store'
import { setParent, touchSession } from '../../shared/board'
import { folderFields, isFallbackFolder, needFolder } from '../../shared/session-folder'
import { moveSession, removeSessionWorktree, restoreSessionFolder, sessionWorktree, unsavedWords } from '../session-folder'
import { readBoard } from '../board-state'
import { removedHere, sessionsHere } from '../../renderer/src/ide/session-list'
import { folderFor } from './any-system'

const home = process.env.HOME
let tmp: string
let db: Store
const g = (cwd: string, ...a: string[]): string => execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...a], { cwd, encoding: 'utf8' }).trim()
const repo = (): string => {
  const root = folderFor('sf-repo-')
  g(root, 'init', '-q', '-b', 'main')
  g(root, 'commit', '-q', '--allow-empty', '-m', 'init')
  return root
}
const row = (id: string): { cwd: string | null; branch: string | null; ticket: string | null } =>
  db.prepare('SELECT cwd, branch, ticket FROM sessions WHERE id = ?').get(id) as { cwd: string | null; branch: string | null; ticket: string | null }

beforeEach(() => {
  tmp = folderFor('sf-')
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
    expect(sessionsHere(list, '/r/app', null).map((x) => x.id)).toEqual(['lead', 'child', 'grandchild', 'local'])
    // The Customize Signoff session is pinned first, wherever it runs; once removed it is not listed.
    const custom = s('custom', '/data/addons')
    expect(sessionsHere([...list, custom], '/r/app', 'custom').map((x) => x.id)).toEqual(['custom', 'lead', 'child', 'grandchild', 'local'])
    expect(sessionsHere([...list, s('custom', '/data/addons', null, true)], '/r/app', 'custom').map((x) => x.id)).toEqual(['lead', 'child', 'grandchild', 'local'])
    expect(sessionsHere([custom, ...list], '/data', 'custom').map((x) => x.id)).toEqual(['custom'])
    // Removed ones are found the same way, so Restore reaches a removed child whose worktree sits outside the folder.
    expect(removedHere([...list, s('swept', '/r/worktrees/app/ka-1', 'lead', true), s('far', '/x', null, true)], '/r/app').map((x) => x.id)).toEqual(['removed-child', 'swept'])
  })
})

describe('a session that works outside the folder it was started in', () => {
  it('stays in the list of the folder it was started in, and shows where it works too', () => {
    const moved = { id: 'moved', cwd: '/worktrees/app/ka-1', start_cwd: '/r/app', parent_id: null, archived: false }
    expect(['/r/app', '/worktrees/app', '/other'].map((folder) => sessionsHere([moved], folder, null).length)).toEqual([1, 1, 0])
  })

  it('a folder you pick for it is where it starts from then on', async () => {
    touchSession(db, 's', { cwd: tmp, start_cwd: tmp })
    const picked = repo()
    await moveSession(db, 's', picked)
    expect(db.prepare('SELECT cwd, start_cwd FROM sessions WHERE id = ?').get('s')).toEqual({ cwd: picked, start_cwd: picked })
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

  it('Pick folder moves the session as register --cwd does: folder, branch and issue key', async () => {
    const { root } = child()
    g(root, 'checkout', '-q', '-b', 'KA-7-other')
    // The CLI's own reading (run and waited for) gives the same fields the app records.
    expect(folderFields(root)).toEqual({ cwd: root, branch: 'KA-7-other', ticket: 'KA-7' })
    let ticked = false
    setImmediate(() => { ticked = true })
    await moveSession(db, 'kid', root)
    expect([row('kid'), ticked]).toEqual([{ cwd: root, branch: 'KA-7-other', ticket: 'KA-7' }, true]) // git did not hold the app
    await expect(moveSession(db, 'kid', join(tmp, 'nope'))).rejects.toThrow('no folder')
  })

  it('a folder outside git moves the session and keeps the branch it had', async () => {
    child()
    const plain = join(tmp, 'plain')
    mkdirSync(plain)
    expect(folderFields(plain, 'ka-9')).toEqual({ cwd: plain, branch: undefined, ticket: 'KA-9' })
    await moveSession(db, 'kid', plain)
    expect(row('kid')).toEqual({ cwd: plain, branch: 'ka-1-work', ticket: null })
  })
})

describe('removing a session removes its worktree', () => {
  const g = (cwd: string, ...a: string[]): string => execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...a], { cwd, encoding: 'utf8' })
  // A repo with a bare remote, so commits can count as pushed, and a worktree the app made for a child session.
  const child = (): { root: string; wt: string } => {
    const root = repo()
    const remote = join(tmp, 'remote.git')
    g(tmp, 'init', '-q', '--bare', remote)
    g(root, 'remote', 'add', 'origin', remote)
    g(root, 'push', '-q', 'origin', 'HEAD')
    const wt = join(root, '.claude/worktrees/abc-1')
    g(root, 'worktree', 'add', '-q', '-b', 'abc-1', wt)
    touchSession(db, 'lead', { cwd: root })
    touchSession(db, 'kid', { cwd: wt, branch: 'abc-1' })
    return { root, wt }
  }

  it('removes a clean worktree the app made; the branch stays', async () => {
    const { root, wt } = child()
    expect(await sessionWorktree(db, 'kid')).toEqual({ path: wt, uncommitted: 0, unpushed: 0, nested: 0 })
    expect(await removeSessionWorktree(db, 'kid', false)).toEqual({ removed: wt, kept: null })
    expect(existsSync(wt)).toBe(false)
    expect(g(root, 'branch', '--list', 'abc-1').trim()).toBe('abc-1')
  })

  it('keeps it with unsaved work unless asked to remove anyway', async () => {
    const { wt } = child()
    writeFileSync(join(wt, 'new.rb'), 'x\n')
    writeFileSync(join(wt, 'a.rb'), 'committed\n')
    g(wt, 'add', 'a.rb')
    g(wt, 'commit', '-qm', 'local only')
    const w = (await sessionWorktree(db, 'kid'))!
    expect([w.uncommitted, w.unpushed, unsavedWords(w)]).toEqual([1, 1, '1 uncommitted file, 1 unpushed commit'])
    expect(await removeSessionWorktree(db, 'kid', false)).toEqual({ removed: null, kept: `kept ${wt}: 1 uncommitted file, 1 unpushed commit` })
    expect(existsSync(wt)).toBe(true)
    expect((await removeSessionWorktree(db, 'kid', true)).removed).toBe(wt)
    expect(existsSync(wt)).toBe(false)
  })

  it('never touches the main checkout, a folder you made, or a worktree another open session runs in', async () => {
    const { root, wt } = child()
    touchSession(db, 'mine', { cwd: tmp })
    touchSession(db, 'twin', { cwd: wt })
    expect([await sessionWorktree(db, 'lead'), await sessionWorktree(db, 'mine'), await sessionWorktree(db, 'kid')]).toEqual([null, null, null])
    expect(await removeSessionWorktree(db, 'kid', true)).toEqual({ removed: null, kept: null })
    expect([existsSync(root), existsSync(wt)]).toEqual([true, true])
  })
})
