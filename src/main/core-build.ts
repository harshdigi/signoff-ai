// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { dirname, join } from '../shared/path'
import { spawn } from 'child_process'
import { createHash } from 'crypto'
import { createWriteStream, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync } from 'fs'
import { createInterface } from 'readline'
import { MINE, uncommitted } from './core-copy'
import { runGit } from './git-run'
import { shellPathKnown } from './shell-env'
import { APP_BUNDLE } from './core-state'
import type { CoreBuildStage } from '../shared/core-copy'

// Builds your private copy into an app (SIGNOFF-59 step 6). One build at a time; it can be stopped.
// prepare → install (npm ci, only when package-lock.json changed) → typecheck → test → build → package
// (electron-builder --mac --dir, as build:mac:local) → verify (codesign) → stage at <builds>/<sha>/Signoff AI.app.
// The first failing stage stops it; the result names the stage and the last TAIL_LINES lines of the log.
// Never touches /Applications.
export const TAIL_LINES = 40
const OUT = 'dist/core-build'

// Runs one command; resolves its exit code. Every output line goes to onLine.
export type CommandRunner = (cmd: string, args: string[], o: { cwd: string; signal: AbortSignal; onLine: (line: string) => void }) => Promise<number>
export type BuildResult = { ok: true; sha: string; app: string } | { ok: false; sha: string | null; stage: CoreBuildStage; tail: string[]; cancelled: boolean }
export type BuildProgress = { stage: CoreBuildStage; state: 'running' | 'done' | 'skipped' }

export type CoreBuildDeps = {
  dir: string
  builds: string
  log: string
  run: CommandRunner
  lockHash: () => string | null
  saveLockHash: (hash: string) => void
  onProgress: (p: BuildProgress) => void
}

class StageFailed extends Error {
  constructor(readonly stage: CoreBuildStage, message: string) { super(message) }
}

export class CoreBuild {
  private abort: AbortController | null = null

  constructor(private o: CoreBuildDeps) {}

  get busy(): boolean {
    return this.abort !== null
  }

  // True when a build was running and is now told to stop.
  cancel(): boolean {
    if (!this.abort) return false
    this.abort.abort()
    return true
  }

  async start(): Promise<BuildResult> {
    if (this.abort) throw new Error('a build of your copy is already running')
    const abort = new AbortController()
    this.abort = abort
    mkdirSync(dirname(this.o.log), { recursive: true })
    const log = createWriteStream(this.o.log, { flags: 'w' })
    const tail: string[] = []
    const line = (l: string): void => {
      log.write(l + '\n')
      tail.push(l)
      if (tail.length > TAIL_LINES) tail.shift()
    }
    const at: { stage: CoreBuildStage; sha: string | null } = { stage: 'prepare', sha: null }
    const step = async (s: CoreBuildStage, work: () => Promise<'done' | 'skipped'>): Promise<void> => {
      at.stage = s
      if (abort.signal.aborted) throw new StageFailed(s, 'stopped')
      this.o.onProgress({ stage: s, state: 'running' })
      line(`== ${s}`)
      this.o.onProgress({ stage: s, state: await work() })
    }
    const cmd = async (c: string, args: string[]): Promise<'done'> => {
      line(`$ ${[c, ...args].join(' ')}`)
      const code = await this.o.run(c, args, { cwd: this.o.dir, signal: abort.signal, onLine: line })
      if (abort.signal.aborted) throw new StageFailed(at.stage, 'stopped')
      if (code !== 0) throw new StageFailed(at.stage, `exit ${code}`)
      return 'done'
    }
    try {
      await step('prepare', async () => {
        const dirty = await uncommitted(this.o.dir)
        if (dirty.length) throw new StageFailed('prepare', `uncommitted changes (commit them on ${MINE} first): ${dirty.slice(0, 5).join('; ')}`)
        const branch = (await runGit(this.o.dir, ['rev-parse', '--abbrev-ref', 'HEAD'])).trim()
        if (branch !== MINE) throw new StageFailed('prepare', `the copy is on ${branch}, not ${MINE}`)
        at.sha = (await runGit(this.o.dir, ['rev-parse', 'HEAD'])).trim()
        line(`commit ${at.sha}`)
        return 'done'
      })
      const lock = lockHash(this.o.dir)
      await step('install', async () => {
        if (lock && lock === this.o.lockHash() && existsSync(join(this.o.dir, 'node_modules'))) {
          line('package-lock.json unchanged since the last npm ci: skipped')
          return 'skipped'
        }
        await cmd('npm', ['ci'])
        if (lock) this.o.saveLockHash(lock)
        return 'done'
      })
      await step('typecheck', () => cmd('npm', ['run', 'typecheck']))
      await step('test', () => cmd('npm', ['test']))
      await step('build', () => cmd('npm', ['run', 'build']))
      await step('package', async () => {
        rmSync(join(this.o.dir, OUT), { recursive: true, force: true })
        return cmd(join(this.o.dir, 'node_modules/.bin/electron-builder'), ['--mac', '--dir', '-c.electronDist=node_modules/electron/dist', `-c.directories.output=${OUT}`])
      })
      const built = findApp(join(this.o.dir, OUT))
      await step('verify', async () => {
        if (!built) throw new StageFailed('verify', `no ${APP_BUNDLE} under ${OUT}`)
        return cmd('codesign', ['--verify', '--deep', '--strict', built])
      })
      const sha = at.sha!
      const staged = join(this.o.builds, sha, APP_BUNDLE)
      await step('stage', async () => {
        rmSync(dirname(staged), { recursive: true, force: true })
        mkdirSync(dirname(staged), { recursive: true })
        renameSync(built!, staged)
        line(`staged at ${staged}`)
        return 'done'
      })
      return { ok: true, sha, app: staged }
    } catch (e) {
      const failed = e instanceof StageFailed ? e : new StageFailed(at.stage, (e as Error).message)
      line(`!! ${failed.stage} failed: ${failed.message}`)
      return { ok: false, sha: at.sha, stage: failed.stage, tail: [...tail], cancelled: abort.signal.aborted }
    } finally {
      await new Promise<void>((r) => log.end(r))
      this.abort = null
    }
  }
}

const lockHash = (dir: string): string | null => {
  const f = join(dir, 'package-lock.json')
  return existsSync(f) ? createHash('sha256').update(readFileSync(f)).digest('hex') : null
}

// electron-builder writes <out>/mac-arm64/Signoff AI.app (or mac/, mac-universal/).
function findApp(out: string): string | null {
  if (!existsSync(out)) return null
  for (const d of readdirSync(out).filter((n) => n.startsWith('mac')).sort()) {
    const app = join(out, d, APP_BUNDLE)
    if (existsSync(app) && statSync(app).isDirectory()) return app
  }
  return null
}

// The real runner: the command with `env`, its output line by line, killed when the build is stopped.
// A command that cannot start (not on PATH) reports why and exits 127.
export function spawnRunner(env: NodeJS.ProcessEnv): CommandRunner {
  return (cmd, args, o) => shellPathKnown().then(() => new Promise((resolve) => {
    const p = spawn(cmd, args, { cwd: o.cwd, env, stdio: ['ignore', 'pipe', 'pipe'] })
    const kill = (): void => { p.kill('SIGTERM') }
    o.signal.addEventListener('abort', kill, { once: true })
    createInterface({ input: p.stdout }).on('line', o.onLine)
    createInterface({ input: p.stderr }).on('line', o.onLine)
    let settled = false
    const done = (code: number): void => {
      if (settled) return
      settled = true
      o.signal.removeEventListener('abort', kill)
      resolve(code)
    }
    p.on('error', (e) => { o.onLine(`could not run ${cmd}: ${e.message}`); done(127) })
    p.on('close', (code) => done(code ?? 1))
  }))
}

// The build's environment: yours, without the app's own variables, so the copy's tests never reach your board.
export function buildEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(env).filter(([k]) => !/^(DECISION_IDE_|SIGNOFF_|ELECTRON_|CLAUDE_CODE_)/.test(k)))
}
