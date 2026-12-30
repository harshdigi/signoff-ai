// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { join } from '../../shared/path'
import { existsSync, readFileSync } from 'fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CoreManager, type CoreManagerDeps } from '../core-manager'
import { memoryCore, rolledBackRecord, startedMarker, type CoreStateStore } from '../core-state'
import { MINE } from '../core-copy'
import type { CommandRunner } from '../core-build'
import { commitFile, git, newRepo, tempDir, write } from './core-fixtures'
import { clear } from './any-system'

// SIGNOFF-59 step 6: replay on update, rollback records, the started-ok marker and the restart offer.
const roots: string[] = []
afterEach(() => {
  for (const r of roots.splice(0)) clear(r)
})
const noRun: CommandRunner = async () => { throw new Error('no command runs in this test') }

function setup(): { root: string; src: string; c1: string; data: string; state: CoreStateStore; manager: (o: Partial<CoreManagerDeps>) => { m: CoreManager; notices: [string, string][] } } {
  const root = tempDir('core-manager-')
  roots.push(root)
  const src = newRepo(join(root, 'source'))
  const c1 = commitFile(src, 'README.md', 'one\ntwo\n')
  const data = join(root, 'decision-ide')
  const state = memoryCore()
  const manager = (o: Partial<CoreManagerDeps>): { m: CoreManager; notices: [string, string][] } => {
    const notices: [string, string][] = []
    const m = new CoreManager({
      dataDir: data, source: () => src, baseRef: () => null, build: { commit: c1, source: src, dirty: false }, appVersion: '1.0.8', state, run: noRun,
      notice: (k, l) => notices.push([k, l]), notices: () => [], onChanged: () => {}, installed: null, appPid: 1,
      launchInstaller: () => { throw new Error('not in this test') }, log: () => {}, ...o
    })
    return { m, notices }
  }
  return { root, src, c1, data, state, manager }
}

describe('core manager', () => {
  it('a new release with your changes: replayed cleanly, then a build is requested', async () => {
    const { src, data, state, manager } = setup()
    await manager({}).m.ensureCopy()
    commitFile(join(data, 'core'), 'mine.ts', 'x\n', 'my change')
    const c2 = commitFile(src, 'release.ts', 'r\n')
    const { m } = manager({ build: { commit: c2, source: src, dirty: false }, appVersion: '1.0.9' })
    const build = vi.spyOn(m, 'requestBuild').mockImplementation(() => {})
    await m.onStart()
    expect(build).toHaveBeenCalledTimes(1)
    const s = state.read()
    expect([s.base, s.baseVersion, s.needsCustomize]).toEqual([c2, '1.0.9', null])
    expect(s.events.map((e) => [e.what, e.detail])).toEqual([['replay', `1 change moved onto ${c2.slice(0, 12)}`]])
    expect(git(join(data, 'core'), 'log', '--format=%s', `${c2}..${MINE}`)).toBe('my change')
  })

  it('a new release with no changes of yours: replayed, nothing to build', async () => {
    const { src, data, state, manager } = setup()
    await manager({}).m.ensureCopy()
    const c2 = commitFile(src, 'release.ts', 'r\n')
    const { m } = manager({ build: { commit: c2, source: src, dirty: false }, appVersion: '1.0.9' })
    const build = vi.spyOn(m, 'requestBuild').mockImplementation(() => {})
    await m.onStart()
    expect(build).not.toHaveBeenCalled()
    expect(state.read().base).toBe(c2)
    expect(git(join(data, 'core'), 'rev-parse', MINE)).toBe(c2)
  })

  it('a conflict: rebase aborted, the app keeps running, a needs-Customize item and a notice', async () => {
    const { src, data, state, manager } = setup()
    await manager({}).m.ensureCopy()
    const mine = commitFile(join(data, 'core'), 'README.md', 'one\nMINE\n', 'my change')
    const c2 = commitFile(src, 'README.md', 'one\nRELEASE\n')
    const { m, notices } = manager({ build: { commit: c2, source: src, dirty: false }, appVersion: '1.0.9' })
    const build = vi.spyOn(m, 'requestBuild').mockImplementation(() => {})
    await m.onStart()
    expect(build).not.toHaveBeenCalled()
    expect(git(join(data, 'core'), 'rev-parse', MINE)).toBe(mine)
    const s = state.read()
    expect(s.needsCustomize).toMatchObject({ onto: c2, reason: 'your changes conflict with the new release in README.md' })
    expect(s.events.at(-1)?.what).toBe('replay conflict')
    expect(notices).toEqual([[`replay:${c2}`, 'Your changes to the app need Customize Signoff after this update: your changes conflict with the new release in README.md. This app keeps running as it is.']])
    // Resolved by the session (rebased by hand): the next build takes the release as the base.
    git(join(data, 'core'), 'reset', '-q', '--hard', c2)
    commitFile(join(data, 'core'), 'README.md', 'one\nMINE and RELEASE\n', 'my change, resolved')
    const run: CommandRunner = async () => 1
    const after = manager({ build: { commit: c2, source: src, dirty: false }, appVersion: '1.0.9', run }).m
    await after.build()
    expect([state.read().needsCustomize, state.read().base]).toEqual([null, c2])
    expect(state.read().events.map((e) => e.what)).toEqual(['replay conflict', 'replay', 'build failed'])
  })

  it('running a build of your own copy is not an update', async () => {
    const { data, state, manager } = setup()
    await manager({}).m.ensureCopy()
    const own = commitFile(join(data, 'core'), 'mine.ts', 'x\n', 'my change')
    const { m } = manager({ build: { commit: own, source: null, dirty: false }, appVersion: '1.0.8' })
    const build = vi.spyOn(m, 'requestBuild').mockImplementation(() => {})
    await m.onStart()
    expect(build).not.toHaveBeenCalled()
    expect(state.read().events).toEqual([])
  })

  it('a rolled-back record is told once and removed; a pending swap that started writes the marker', async () => {
    const { data, state, manager } = setup()
    write(rolledBackRecord(data), JSON.stringify({ sha: 'abc1234def', reason: 'your build did not start within 90 s', at: 1_700_000_000 }))
    state.write({ ...state.read(), pendingSwap: { sha: 'abc1234def', at: 1 }, staged: { sha: 'abc1234def', path: '/x', at: 1 } })
    const { m, notices } = manager({})
    await m.onStart()
    expect(existsSync(rolledBackRecord(data))).toBe(false)
    expect(notices).toEqual([['rollback:abc1234def', 'Your build was not used: your build did not start within 90 s. The previous app is back.']])
    expect(state.read()).toMatchObject({ pendingSwap: null, staged: null, events: [{ at: 1_700_000_000_000, what: 'rollback', detail: 'abc1234def: your build did not start within 90 s' }] })

    const sha = 'f00dfeed1234'
    state.write({ ...state.read(), pendingSwap: { sha, at: 2 } })
    manager({ build: { commit: 'other', source: null, dirty: false } }).m.startedOk()
    expect(existsSync(startedMarker(data, sha))).toBe(false)
    manager({ build: { commit: sha, source: null, dirty: false } }).m.startedOk()
    expect(readFileSync(startedMarker(data, sha), 'utf8')).toMatch(/^\d+$/)
    expect(state.read().pendingSwap).toBeNull()
    expect(state.read().events.at(-1)).toMatchObject({ what: 'swap', detail: `now running ${sha}` })
  })

  it('restart is offered only for an installed app with a staged build; it writes the installer and records the swap', async () => {
    const { root, data, state, manager } = setup()
    const app = join(data, 'core-builds/abcdef1/Signoff AI.app')
    write(join(app, 'Contents/Info.plist'), 'x')
    state.write({ ...state.read(), staged: { sha: 'abcdef1', path: app, at: 1 } })
    expect(manager({}).m.canRestart()).toBe(false)
    expect(() => manager({}).m.restart()).toThrow('no build of your copy is ready to use')
    write(startedMarker(data, 'abcdef1'), 'old')
    const launched: string[] = []
    const { m } = manager({ installed: join(root, 'Applications/Signoff AI.app'), launchInstaller: (s) => launched.push(s) })
    expect(m.canRestart()).toBe(true)
    m.restart()
    expect(launched).toEqual([join(data, 'core-builds/install.zsh')])
    expect(readFileSync(launched[0], 'utf8')).toContain(`NEW='${app}'`)
    expect(existsSync(startedMarker(data, 'abcdef1'))).toBe(false)
    expect(state.read().pendingSwap?.sha).toBe('abcdef1')
  })

  it('a build from uncommitted changes refuses setup and replay, with the reason in status; a clean build proceeds', async () => {
    const { src, c1, data, state, manager } = setup()
    const dirty = manager({ build: { commit: c1, source: src, dirty: true } }).m
    const reason = `This app was built from uncommitted changes (commit ${c1.slice(0, 12)} + local edits), so a copy from that commit would lose them. Build the app from a committed state, or set Core base ref in Settings to a branch or commit in the source that has them.`
    await expect(dirty.ensureCopy()).rejects.toThrow(reason)
    expect(existsSync(join(data, 'core'))).toBe(false)
    expect(state.read().blocked).toBe(reason)
    expect((await dirty.view([])).blocked).toBe(reason)
    // A build asked for: a failed build at prepare, with the reason as its log.
    const r = await dirty.build()
    expect(r.ok ? null : [r.stage, r.tail]).toEqual(['prepare', [reason]])
    // Clean: made, and the refusal is gone.
    const clean = manager({}).m
    await clean.ensureCopy()
    await clean.onStart()
    expect(state.read().blocked).toBeNull()
    expect(git(join(data, 'core'), 'rev-parse', MINE)).toBe(c1)
    // A release comes out, but the running build is dirty again: no replay.
    commitFile(join(data, 'core'), 'mine.ts', 'x\n', 'my change')
    const c2 = commitFile(src, 'release.ts', 'r\n')
    const again = manager({ build: { commit: c2, source: src, dirty: true }, appVersion: '1.0.9' }).m
    const build = vi.spyOn(again, 'requestBuild').mockImplementation(() => {})
    await again.onStart()
    expect(build).not.toHaveBeenCalled()
    expect([state.read().base, state.read().blocked]).toEqual([c1, reason.replace(c1.slice(0, 12), c2.slice(0, 12))])
    await again.replay(c1, c2)
    expect(state.read().base).toBe(c1)
  })

  it('core base ref: a dirty build may start the copy from a branch; replay follows that branch; an unknown ref is refused', async () => {
    const { src, data, state, manager } = setup()
    git(src, 'checkout', '-q', '-b', 'my-work')
    const w1 = commitFile(src, 'work.ts', 'w1\n')
    git(src, 'checkout', '-q', 'main')
    const dirty = { commit: 'f'.repeat(40), source: src, dirty: true }
    const m = manager({ build: dirty, baseRef: () => 'my-work' }).m
    await m.ensureCopy()
    expect(git(join(data, 'core'), 'rev-parse', MINE)).toBe(w1)
    expect(state.read().base).toBe(w1)
    commitFile(join(data, 'core'), 'mine.ts', 'x\n', 'my change')
    git(src, 'checkout', '-q', 'my-work')
    const w2 = commitFile(src, 'work.ts', 'w2\n')
    const next = manager({ build: dirty, baseRef: () => 'my-work' }).m
    const build = vi.spyOn(next, 'requestBuild').mockImplementation(() => {})
    await next.onStart()
    expect(state.read().base).toBe(w2)
    expect(build).toHaveBeenCalledTimes(1)
    expect(git(join(data, 'core'), 'log', '--format=%s', `${w2}..${MINE}`)).toBe('my change')
    await manager({ build: dirty, baseRef: () => 'no-such-branch' }).m.onStart()
    expect(state.read().blocked).toBe(`Core base ref "no-such-branch" is not a branch or commit in ${src}. Fix it in Settings.`)
    expect(state.read().base).toBe(w2)
  })
})
