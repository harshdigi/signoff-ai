// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { join } from '../../shared/path'
import { existsSync } from 'fs'
import { afterEach, describe, expect, it } from 'vitest'
import { ensureCoreCopy, MINE, NO_PUSH, onMine, replayMine } from '../core-copy'
import { commitFile, git, newRepo, tempDir } from './core-fixtures'
import { clear } from './any-system'

// SIGNOFF-59 step 6: the private copy is a clone with `mine` at the app's commit, never pushed, replayed on releases.
const roots: string[] = []
afterEach(() => {
  for (const r of roots.splice(0)) clear(r)
})
function source(): { root: string; src: string; c1: string; c2: string } {
  const root = tempDir('core-copy-')
  roots.push(root)
  const src = newRepo(join(root, 'source repo'))
  const c1 = commitFile(src, 'README.md', 'one\ntwo\nthree\n')
  const c2 = commitFile(src, 'app.ts', 'export const a = 1\n')
  return { root, src, c1, c2 }
}

describe('private copy', () => {
  it('clones once, with mine at the build commit; a push fails', async () => {
    const { root, src, c1 } = source()
    const dir = join(root, 'data/core')
    expect(await ensureCoreCopy(dir, src, { commit: c1, source: src, dirty: false })).toEqual({ created: true, base: c1, note: null })
    expect(git(dir, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe(MINE)
    expect(git(dir, 'rev-parse', 'HEAD')).toBe(c1)
    expect(git(dir, 'remote', 'get-url', '--push', 'origin')).toBe(NO_PUSH)
    expect(git(dir, 'remote', 'get-url', 'origin')).toBe(src)
    expect(() => git(dir, 'push', 'origin', MINE)).toThrow()
    expect(git(src, 'branch', '--list', MINE)).toBe('')
    expect(await ensureCoreCopy(dir, src, { commit: c1, source: src, dirty: false })).toEqual({ created: false, base: null, note: null })
    // A new source in Settings: later fetches read from it; pushing still fails.
    expect(await ensureCoreCopy(dir, join(root, 'elsewhere'), { commit: c1, source: src, dirty: false })).toEqual({ created: false, base: null, note: null })
    expect(git(dir, 'remote', 'get-url', 'origin')).toBe(join(root, 'elsewhere'))
    expect(git(dir, 'remote', 'get-url', '--push', 'origin')).toBe(NO_PUSH)
  })

  it('an unknown build commit, or one not in the source, starts at the default branch and says so', async () => {
    const { root, src, c2 } = source()
    const unknown = await ensureCoreCopy(join(root, 'a/core'), src, { commit: null, source: null, dirty: false })
    expect(unknown.base).toBe(c2)
    expect(unknown.note).toBe(`this app's commit is unknown (not built from git); your copy starts at the default branch of ${src} (${c2.slice(0, 12)})`)
    const missing = await ensureCoreCopy(join(root, 'b/core'), src, { commit: 'f'.repeat(40), source: null, dirty: false })
    expect(missing.base).toBe(c2)
    expect(missing.note).toContain(`this app's commit ffffffffffff is not in ${src}`)
  })

  it('replay: your commits move onto the new release when they apply cleanly', async () => {
    const { root, src, c1 } = source()
    const dir = join(root, 'core')
    await ensureCoreCopy(dir, src, { commit: c1, source: src, dirty: false })
    commitFile(dir, 'mine.ts', 'export const mine = 1\n', 'my change')
    const c3 = commitFile(src, 'release.ts', 'export const r = 3\n')
    expect(await replayMine(dir, c1, c3)).toEqual({ ok: true, onto: c3 })
    expect(git(dir, 'log', '--format=%s', `${c3}..${MINE}`)).toBe('my change')
    expect(await onMine(dir, c3)).toBe(true)
  })

  it('replay: a conflict is aborted; mine and the files stay as they were', async () => {
    const { root, src, c1 } = source()
    const dir = join(root, 'core')
    await ensureCoreCopy(dir, src, { commit: c1, source: src, dirty: false })
    const before = commitFile(dir, 'README.md', 'one\nMINE\nthree\n', 'my change')
    const c3 = commitFile(src, 'README.md', 'one\nRELEASE\nthree\n')
    expect(await replayMine(dir, c1, c3)).toEqual({ ok: false, onto: c3, reason: 'your changes conflict with the new release in README.md' })
    expect(git(dir, 'rev-parse', MINE)).toBe(before)
    expect(git(dir, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe(MINE)
    expect(git(dir, 'status', '--porcelain')).toBe('')
    expect(existsSync(join(dir, '.git/rebase-merge')) || existsSync(join(dir, '.git/rebase-apply'))).toBe(false)
    expect(await onMine(dir, c3)).toBe(false)
  })

  it('replay with no release commit given goes onto the default branch', async () => {
    const { root, src, c1 } = source()
    const dir = join(root, 'core')
    await ensureCoreCopy(dir, src, { commit: c1, source: src, dirty: false })
    const c3 = commitFile(src, 'release.ts', 'x\n')
    expect(await replayMine(dir, c1, null)).toEqual({ ok: true, onto: c3 })
  })

  it('a base ref starts mine at that branch or commit; one not in the source is an error', async () => {
    const { root, src, c1 } = source()
    git(src, 'checkout', '-q', '-b', 'my-work')
    const w = commitFile(src, 'work.ts', 'w\n')
    expect(await ensureCoreCopy(join(root, 'a/core'), src, { commit: c1, source: src, dirty: true }, 'my-work')).toEqual({ created: true, base: w, note: null })
    expect(await ensureCoreCopy(join(root, 'b/core'), src, { commit: null, source: null, dirty: false }, c1)).toEqual({ created: true, base: c1, note: null })
    await expect(ensureCoreCopy(join(root, 'c/core'), src, { commit: c1, source: src, dirty: false }, 'nope')).rejects.toThrow(`core base ref "nope" is not a branch or commit in ${src}`)
  })
})
