// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { join } from '../../shared/path'
import { existsSync, readFileSync, rmSync } from 'fs'
import { afterEach, describe, expect, it } from 'vitest'
import { buildEnv, CoreBuild, spawnRunner, TAIL_LINES, type BuildProgress } from '../core-build'
import { commitFile, fakeCommand, git, newRepo, tempDir, write } from './core-fixtures'
import { clear, pathWith } from './any-system'

// SIGNOFF-59 step 6: the build pipeline of your private copy, with fake npm, electron-builder and codesign.
const roots: string[] = []
afterEach(() => {
  for (const r of roots.splice(0)) clear(r)
})

type Env = { FAIL_ON?: string; SLOW_ON?: string }
function setup(): { repo: string; builds: string; calls: string; bin: string; make: (env?: Env) => { b: CoreBuild; progress: BuildProgress[]; lock: { hash: string | null } } } {
  const root = tempDir('core-build-')
  roots.push(root)
  const repo = newRepo(join(root, 'core'))
  write(join(repo, '.gitignore'), 'node_modules\ndist\n')
  write(join(repo, 'package.json'), '{}')
  commitFile(repo, 'package-lock.json', '{"lock":1}')
  git(repo, 'add', '.gitignore', 'package.json')
  git(repo, 'commit', '-q', '-m', 'files')
  git(repo, 'checkout', '-q', '-b', 'mine')
  const calls = join(root, 'calls.txt')
  const bin = join(root, 'bin')
  // npm: records its arguments; FAIL_ON prints 50 lines and fails; SLOW_ON waits (stopped by cancel).
  fakeCommand(bin, 'npm', `echo "npm $*" >> "$CALLS"
if [ "$*" = "$SLOW_ON" ]; then exec sleep 30; fi
if [ "$*" = "$FAIL_ON" ]; then i=1; while [ $i -le 50 ]; do echo "out $i"; i=$((i+1)); done; exit 3; fi
echo "npm $* ok"`)
  fakeCommand(bin, 'codesign', 'echo "codesign $*" >> "$CALLS"')
  // electron-builder: makes <output>/mac-arm64/Signoff AI.app like the real one.
  fakeCommand(join(repo, 'node_modules/.bin'), 'electron-builder', `echo "electron-builder $*" >> "$CALLS"
for a in "$@"; do case "$a" in -c.directories.output=*) out="\${a#-c.directories.output=}";; esac; done
mkdir -p "$out/mac-arm64/Signoff AI.app/Contents" && echo built > "$out/mac-arm64/Signoff AI.app/Contents/marker"`)
  const builds = join(root, 'core-builds')
  const make = (env: Env = {}): { b: CoreBuild; progress: BuildProgress[]; lock: { hash: string | null } } => {
    const progress: BuildProgress[] = []
    const lock = { hash: null as string | null }
    const run = spawnRunner({ ...process.env, PATH: pathWith(bin, process.env.PATH), CALLS: calls, ...env })
    const b = new CoreBuild({ dir: repo, builds, log: join(builds, 'build.log'), run, lockHash: () => lock.hash, saveLockHash: (h) => { lock.hash = h }, onProgress: (p) => progress.push(p) })
    return { b, progress, lock }
  }
  return { repo, builds, calls, bin, make }
}
const callsOf = (file: string): string[] => (existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n') : [])

describe('core build', () => {
  it('runs every stage in order and stages the app under its commit', async () => {
    const { repo, builds, calls, make } = setup()
    const { b, progress, lock } = make()
    const r = await b.start()
    const sha = git(repo, 'rev-parse', 'HEAD')
    expect(r).toEqual({ ok: true, sha, app: join(builds, sha, 'Signoff AI.app') })
    expect(readFileSync(join(builds, sha, 'Signoff AI.app/Contents/marker'), 'utf8')).toBe('built\n')
    expect(progress.filter((p) => p.state !== 'running').map((p) => `${p.stage}:${p.state}`)).toEqual(
      ['prepare:done', 'install:done', 'typecheck:done', 'test:done', 'build:done', 'package:done', 'verify:done', 'stage:done'])
    const built = join(repo, 'dist/core-build/mac-arm64/Signoff AI.app')
    expect(callsOf(calls)).toEqual([
      'npm ci', 'npm run typecheck', 'npm test', 'npm run build',
      'electron-builder --mac --dir -c.electronDist=node_modules/electron/dist -c.directories.output=dist/core-build',
      `codesign --verify --deep --strict ${built}`
    ])
    expect(lock.hash).toMatch(/^[0-9a-f]{64}$/)
    expect(readFileSync(join(builds, 'build.log'), 'utf8')).toContain('== typecheck\n$ npm run typecheck\nnpm run typecheck ok')
  })

  it('skips npm ci while package-lock.json is unchanged, and runs it once it changes', async () => {
    const { repo, calls, make } = setup()
    const first = make()
    await first.b.start()
    rmSync(calls)
    const again = make()
    again.lock.hash = first.lock.hash
    expect((await again.b.start()).ok).toBe(true)
    expect(callsOf(calls)[0]).toBe('npm run typecheck')
    expect(again.progress.find((p) => p.stage === 'install' && p.state !== 'running')?.state).toBe('skipped')
    rmSync(calls)
    commitFile(repo, 'package-lock.json', '{"lock":2}')
    expect((await again.b.start()).ok).toBe(true)
    expect(callsOf(calls)[0]).toBe('npm ci')
    expect(again.lock.hash).not.toBe(first.lock.hash)
  })

  it.each([['npm run typecheck', 'typecheck'], ['npm test', 'test'], ['npm run build', 'build'], ['npm ci', 'install']] as const)('stops at the first failing stage (%s) and reports it with the last lines', async (cmd, stage) => {
    const { calls, builds, make } = setup()
    const r = await make({ FAIL_ON: cmd.replace(/^npm /, '') }).b.start()
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.stage).toBe(stage)
    expect(r.cancelled).toBe(false)
    expect(r.tail).toHaveLength(TAIL_LINES)
    expect(r.tail.slice(-2)).toEqual(['out 50', `!! ${stage} failed: exit 3`])
    expect(callsOf(calls).at(-1)).toBe(cmd)
    expect(existsSync(join(builds, r.sha!))).toBe(false)
  })

  it('a failed signature check stops before staging', async () => {
    const { bin, builds, make } = setup()
    fakeCommand(bin, 'codesign', 'echo "invalid signature"; exit 1')
    const r = await make().b.start()
    expect(r.ok ? null : [r.stage, r.tail.slice(-2)]).toEqual(['verify', ['invalid signature', '!! verify failed: exit 1']])
    expect(existsSync(join(builds, git(join(builds, '../core'), 'rev-parse', 'HEAD')))).toBe(false)
  })

  it('refuses uncommitted changes and another branch at prepare', async () => {
    const { repo, calls, make } = setup()
    write(join(repo, 'src.ts'), 'x')
    const dirty = await make().b.start()
    expect(dirty.ok ? null : [dirty.stage, dirty.tail.at(-1)]).toEqual(['prepare', '!! prepare failed: uncommitted changes (commit them on mine first): ?? src.ts'])
    rmSync(join(repo, 'src.ts'))
    git(repo, 'checkout', '-q', '-b', 'other')
    const other = await make().b.start()
    expect(other.ok ? null : other.tail.at(-1)).toBe('!! prepare failed: the copy is on other, not mine')
    expect(callsOf(calls)).toEqual([])
  })

  it('one build at a time; cancel stops the running command', async () => {
    const { calls, make } = setup()
    const { b, progress } = make({ SLOW_ON: 'run typecheck' })
    const running = b.start()
    await expect(b.start()).rejects.toThrow('a build of your copy is already running')
    for (let i = 0; i < 100 && !callsOf(calls).includes('npm run typecheck'); i++) await new Promise((r) => setTimeout(r, 50))
    expect(b.cancel()).toBe(true)
    const r = await running
    expect(r.ok ? null : [r.stage, r.cancelled]).toEqual(['typecheck', true])
    expect(callsOf(calls)).toEqual(['npm ci', 'npm run typecheck'])
    expect(progress.at(-1)).toEqual({ stage: 'typecheck', state: 'running' })
    expect(b.busy).toBe(false)
    expect(b.cancel()).toBe(false)
  })

  it('builds without the app\'s own variables, so the copy\'s tests never reach your board', () => {
    expect(buildEnv({ PATH: '/bin', HOME: '/h', DECISION_IDE_DB: '/x/board.db', ELECTRON_RUN_AS_NODE: '1', SIGNOFF_USER_DATA: '/d', CLAUDE_CODE_SESSION_ID: 's' })).toEqual({ PATH: '/bin', HOME: '/h' })
  })
})
