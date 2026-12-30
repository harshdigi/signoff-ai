// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { dirname, join } from '../shared/path'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { CoreBuild, type BuildResult, type CommandRunner } from './core-build'
import { commitsOnMine, ensureCoreCopy, hasCopy, onMine, replayMine, fetchedRef, type BuildInfo } from './core-copy'
import { corePaths, rolledBackRecord, startedMarker, withCoreEvent, type CoreCopyData, type CoreStateStore } from './core-state'
import { backupsToPrune, buildsToPrune, prune } from './core-prune'
import { writeInstaller } from './core-installer'
import { whatChanged, type CoreView, type UpkeepNotice } from '../shared/core-copy'
import type { AddonChange } from '../shared/addon-api'

// Your private copy of the app (SIGNOFF-59 step 6): setup, builds, the swap on restart and replay onto new releases.
// - One build at a time. A request while one runs builds once more after it.
// - The swap is only offered for an installed app on macOS (installed is null otherwise, e.g. a dev run).
export const MARKER_WAIT_SECONDS = 90
export const QUIT_WAIT_SECONDS = 30

export type CoreManagerDeps = {
  dataDir: string
  source: () => string
  baseRef: () => string | null   // Settings coreBaseRef; null when empty
  build: BuildInfo
  appVersion: string
  state: CoreStateStore
  run: CommandRunner
  notice: (key: string, line: string) => void
  notices: () => UpkeepNotice[]
  onChanged: () => void
  installed: string | null
  appPid: number
  launchInstaller: (script: string) => void   // runs it detached; the app quits right after
  log: (line: string) => void
}

export class CoreManager {
  readonly paths: ReturnType<typeof corePaths>
  private builder: CoreBuild
  private again = false

  constructor(private d: CoreManagerDeps) {
    this.paths = corePaths(d.dataDir)
    this.builder = new CoreBuild({
      dir: this.paths.dir, builds: this.paths.builds, log: this.paths.log, run: d.run,
      lockHash: () => this.d.state.read().lockHash,
      saveLockHash: (lockHash) => this.update((s) => ({ ...s, lockHash })),
      onProgress: (p) => {
        if (p.state === 'running') this.update((s) => ({ ...s, building: { stage: p.stage, at: Date.now() } }))
        this.d.onChanged()
      }
    })
  }

  // Why setup and replay are refused: this app was built from uncommitted changes and no base ref is set, so a copy
  // from its commit would lose them and building it would downgrade the app. null when they may go ahead.
  blockedReason(): string | null {
    const b = this.d.build
    if (!b.dirty || this.d.baseRef()) return null
    return `This app was built from uncommitted changes (commit ${b.commit?.slice(0, 12) ?? 'unknown'} + local edits), so a copy from that commit would lose them. Build the app from a committed state, or set Core base ref in Settings to a branch or commit in the source that has them.`
  }

  // Records the refusal (status, Add-ons view, signoff core status read it); true when refused.
  private refused(): boolean {
    const blocked = this.blockedReason()
    if (this.d.state.read().blocked !== blocked) this.update((s) => ({ ...s, blocked }))
    return blocked !== null
  }

  // Made on first use (Customize Signoff opens, or a build is asked for). Throws when refused (blockedReason).
  async ensureCopy(): Promise<void> {
    if (!hasCopy(this.paths.dir) && this.refused()) throw new Error(this.blockedReason()!)
    const setup = await ensureCoreCopy(this.paths.dir, this.d.source(), this.d.build, this.d.baseRef())
    if (!setup.created) return
    this.update((s) => ({ ...s, base: setup.base, baseVersion: this.d.appVersion }))
    if (setup.note) {
      this.d.log(`private copy: ${setup.note}`)
      this.d.notice(`copy-base:${setup.base}`, `Your copy of the app: ${setup.note}.`)
    }
  }

  // On start, before the window: a build left half-way is cleared; a rollback is told; a new release is replayed.
  async onStart(): Promise<void> {
    this.update((s) => ({ ...s, building: null }))
    this.readRollback()
    if (this.refused() || !hasCopy(this.paths.dir)) return
    const s = this.d.state.read()
    if (!s.base || s.needsCustomize) return
    // A base ref you set: the copy follows it (its branch tip, fetched), not the app's own commit.
    const ref = this.d.baseRef()
    if (ref) {
      const tip = await fetchedRef(this.paths.dir, ref)
      if (!tip) this.update((x) => ({ ...x, blocked: `Core base ref "${ref}" is not a branch or commit in ${this.d.source()}. Fix it in Settings.` }))
      else if (tip !== s.base) await this.replay(s.base, tip)
      return
    }
    const running = this.d.build.commit
    if (running && (await onMine(this.paths.dir, running))) return
    const changed = running ? running !== s.base : this.d.appVersion !== s.baseVersion
    if (changed) await this.replay(s.base, running)
  }

  async replay(from: string, onto: string | null): Promise<void> {
    if (this.refused()) return
    const r = await replayMine(this.paths.dir, from, onto)
    if (!r.ok) {
      this.update((s) => withCoreEvent({ ...s, needsCustomize: { onto: r.onto, reason: r.reason, at: Date.now() } }, { what: 'replay conflict', detail: `onto ${r.onto.slice(0, 12)}: ${r.reason}` }))
      this.d.notice(`replay:${r.onto}`, `Your changes to the app need Customize Signoff after this update: ${r.reason}. This app keeps running as it is.`)
      this.d.onChanged()
      return
    }
    const ahead = await commitsOnMine(this.paths.dir, r.onto)
    this.update((s) => withCoreEvent({ ...s, base: r.onto, baseVersion: this.d.appVersion, staged: null }, { what: 'replay', detail: `${ahead} change${ahead === 1 ? '' : 's'} moved onto ${r.onto.slice(0, 12)}` }))
    this.d.onChanged()
    // Nothing of yours to build: the release itself is what runs.
    if (ahead > 0) this.requestBuild()
  }

  // Starts a build now, or once more after the running one.
  requestBuild(): void {
    if (process.platform !== 'darwin') return this.d.log('your own copy of the app can be built on a Mac only; nothing was built')
    if (this.builder.busy) {
      this.again = true
      return
    }
    void this.build().catch((e: unknown) => this.d.log(`build of your copy failed to run: ${(e as Error).message}`))
  }

  cancel(): boolean {
    this.again = false
    return this.builder.cancel()
  }

  async build(): Promise<BuildResult> {
    try {
      await this.ensureCopy()
    } catch (e) {
      const at = Date.now()
      const r: BuildResult = { ok: false, sha: null, stage: 'prepare', tail: [(e as Error).message], cancelled: false }
      this.update((s) => withCoreEvent({ ...s, lastBuild: { at, ok: false, sha: null, stage: 'prepare', tail: r.tail, cancelled: false } }, { what: 'build failed', detail: 'at prepare: the copy could not be made' }, at))
      this.d.onChanged()
      return r
    }
    await this.adoptResolvedReplay()
    const r = await this.builder.start()
    const at = Date.now()
    this.update((s) => {
      const next = { ...s, building: null, lastBuild: { at, ok: r.ok, sha: r.sha, stage: r.ok ? null : r.stage, tail: r.ok ? [] : r.tail, cancelled: !r.ok && r.cancelled } }
      return r.ok
        ? withCoreEvent({ ...next, staged: { sha: r.sha, path: r.app, at } }, { what: 'build', detail: `${r.sha.slice(0, 12)} staged` }, at)
        : withCoreEvent(next, { what: 'build failed', detail: r.cancelled ? `stopped at ${r.stage}` : `at ${r.stage}` }, at)
    })
    this.d.onChanged()
    if (this.again) {
      this.again = false
      this.requestBuild()
    }
    return r
  }

  // The session resolved a replay by hand (rebased mine onto the new release): that release is now the base.
  private async adoptResolvedReplay(): Promise<void> {
    const n = this.d.state.read().needsCustomize
    if (!n || !(await onMine(this.paths.dir, n.onto))) return
    this.update((s) => withCoreEvent({ ...s, base: n.onto, baseVersion: this.d.appVersion, needsCustomize: null }, { what: 'replay', detail: `resolved in Customize Signoff, onto ${n.onto.slice(0, 12)}` }))
  }

  canRestart(): boolean {
    const s = this.d.state.read().staged
    return !!s && !!this.d.installed && !this.builder.busy && existsSync(s.path)
  }

  // "Restart to use your build": writes the installer, starts it, and the caller quits the app.
  restart(): void {
    const s = this.d.state.read().staged
    if (!s || !this.d.installed || !this.canRestart()) throw new Error('no build of your copy is ready to use')
    const marker = startedMarker(this.d.dataDir, s.sha)
    rmSync(marker, { force: true })
    const script = join(this.paths.builds, 'install.zsh')
    writeInstaller(script, {
      sha: s.sha, staged: s.path, installed: this.d.installed, appName: 'Signoff AI', dataDir: this.d.dataDir,
      backups: this.backups, marker, rolledBack: rolledBackRecord(this.d.dataDir),
      appPid: this.d.appPid, waitSeconds: MARKER_WAIT_SECONDS, quitSeconds: QUIT_WAIT_SECONDS
    })
    this.update((x) => ({ ...x, pendingSwap: { sha: s.sha, at: Date.now() } }))
    this.d.launchInstaller(script)
  }

  // The window loaded and the store is open: when this is the build being swapped in, tell the installer.
  startedOk(): void {
    const pending = this.d.state.read().pendingSwap
    if (!pending || pending.sha !== this.d.build.commit) return
    mkdirSync(this.paths.builds, { recursive: true })
    writeFileSync(startedMarker(this.d.dataDir, pending.sha), String(Date.now()))
    this.update((s) => withCoreEvent({ ...s, pendingSwap: null, staged: null }, { what: 'swap', detail: `now running ${pending.sha.slice(0, 12)}` }))
    this.d.onChanged()
    void this.pruneOld().catch((e: unknown) => this.d.log(`old backups and builds were not removed: ${(e as Error).message}`))
  }

  // Where the installer puts the app it replaces and a copy of the board (core-installer.ts).
  private get backups(): string {
    return join(dirname(this.d.dataDir), 'signoff-backups')
  }

  // Your build started: all but the newest few backups and staged builds are removed (core-prune.ts). Not awaited by
  // the app; a folder that cannot be removed is logged and left.
  async pruneOld(): Promise<string[]> {
    const removed = [
      ...(await prune(backupsToPrune(this.backups), this.d.log)),
      ...(await prune(buildsToPrune(this.paths.builds, this.d.state.read().staged?.sha ?? null), this.d.log))
    ]
    if (removed.length) this.d.log(`removed old backups and staged builds: ${removed.join(', ')}`)
    return removed
  }

  async view(changes: AddonChange[]): Promise<CoreView> {
    const s = this.d.state.read()
    return {
      exists: hasCopy(this.paths.dir),
      source: this.d.source(),
      base: s.base,
      staged: s.staged ? { sha: s.staged.sha, at: s.staged.at } : null,
      building: s.building,
      lastBuild: s.lastBuild ? { at: s.lastBuild.at, ok: s.lastBuild.ok, stage: s.lastBuild.stage, tail: s.lastBuild.tail, cancelled: s.lastBuild.cancelled } : null,
      needsCustomize: s.needsCustomize?.reason ?? null,
      blocked: s.blocked,
      canRestart: this.canRestart(),
      notices: this.d.notices(),
      history: whatChanged(changes, s.events)
    }
  }

  // The installer put the previous app back: told once, as a notice and in What changed.
  private readRollback(): void {
    const file = rolledBackRecord(this.d.dataDir)
    if (!existsSync(file)) return
    let rec: { sha?: string; reason?: string; at?: number } = {}
    try {
      rec = JSON.parse(readFileSync(file, 'utf8')) as typeof rec
    } catch (e) {
      this.d.log(`rolled-back record unreadable, told without details: ${(e as Error).message}`)
    }
    rmSync(file, { force: true })
    const reason = rec.reason ?? 'unknown reason'
    const at = rec.at ? rec.at * 1000 : Date.now()
    this.update((s) => withCoreEvent({ ...s, pendingSwap: null, staged: null }, { what: 'rollback', detail: `${rec.sha?.slice(0, 12) ?? 'your build'}: ${reason}` }, at))
    this.d.notice(`rollback:${rec.sha ?? at}`, `Your build was not used: ${reason}. The previous app is back.`)
  }

  private update(fn: (s: CoreCopyData) => CoreCopyData): void {
    this.d.state.write(fn(this.d.state.read()))
  }
}

