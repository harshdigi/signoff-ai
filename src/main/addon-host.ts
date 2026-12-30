// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { dirname, join } from '../shared/path'
import { existsSync, lstatSync, mkdirSync, readFileSync, rmSync } from 'fs'
import { runGit } from './git-run'
import { addonFolders, folderHash, programLine, readManifest } from './addon-manifest'
import { addonUrl, frameUrl } from './addon-scheme'
import { MAX_SETTINGS_BYTES, withActivity, type AddonStateData, type AddonStateStore } from './addon-state'
import {
  addonStatus, approvalFor, approvalNeed, approvalQuestion, approvalReason, MAX_APPROVED_HASHES, resolveProgram,
  type AddonApproval, type ApprovalData, type ApprovalQuestion, type ApprovalSeal, type ApprovalStore, type ProgramFound
} from './addon-approvals'
import { RepoWatch } from './repo-watch'
import { NEEDS_FIX } from './addon-upkeep'
import { listAddons } from './addon-check'
import { NOW_BUILT_IN, nowBuiltIn, SHIPPED_ADDONS } from './first-party-addons'
import { DEVELOPER_OFF } from './developer-mode'
import { addonKindAllowed, CODE_ADDONS_NEED_DEVELOPER_TOOLS, isDataOnly } from '../shared/addon-kind'
import type { AddonActivity, AddonChange, AddonInfo, AddonManifest, AddonsState, LoadedContributions } from '../shared/addon-api'
export { folderHash }

// The add-on host (SIGNOFF-59 step 1). Add-ons live in one folder, <userData>/addons, which is a local git repo:
// - the window reports an add-on that activated cleanly; the host then commits its folder ("snapshot: <id> <version>");
// - a failed load or 3 crashes switch the add-on off and put back its last snapshot (rollback);
// - Undo puts back the snapshot before the current one (or the last one, when the folder has unloaded edits);
// - the folder is watched (FSEvents, settled), never polled; each change tells the window to list again.
// Two kinds of add-on (SIGNOFF-61, shared/addon-kind.ts):
// - code add-ons run in their own frame, only after you allowed exactly that content in a macOS dialog (review());
//   while developer tools are off they are not listed and every change to them is refused;
// - data-only add-ons (no entry) are listed and applied either way: nothing of theirs runs.
// An add-on whose work moved into the app (first-party-addons.ts) is listed as built in: never loaded, never asked
// about, and removable (removeBuiltIn).
// The app never opens the approval dialog by itself (SIGNOFF-63): review() runs only from a click on Review.
export const MAX_CRASHES = 3
export const MAX_CHANGES = 20
// Commits are the host's own: no signing prompt, none of your hooks, a fixed author.
const GIT_ID = ['-c', 'user.name=Signoff AI', '-c', 'user.email=addons@signoff.invalid', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null']
const SKIP = (file: string): boolean => /(^|\/)\.git(\/|$)/.test(file)

// The macOS dialog (ipc-addons.ts): what was asked, and what you answered. trust: the "trust changes" box.
export type ConfirmApproval = (q: ApprovalQuestion) => Promise<{ ok: boolean; trust: boolean }>
export type ReviewOutcome = { approved: boolean }

export type AddonHostDeps = {
  state: AddonStateStore
  // What you allowed each code add-on to do: its own file, never board.db (addon-approvals.ts).
  approvals: ApprovalStore
  // The app's signature on each approval: a record in that file that the app did not sign counts for nothing.
  seal: ApprovalSeal
  safeMode: () => Promise<boolean>
  onChanged: () => void
  settleMs?: number
  // Add-ons held off until they pass the check after an app update (addon-upkeep.ts); id → reason. None when absent.
  needsFix?: () => Record<string, string>
  // Developer tools (developer-mode.ts): off means no code add-on is listed or changed. Absent: always on.
  allowed?: () => boolean
  // PATH for finding language server programs. Absent: this process's PATH.
  path?: () => string
  // The add-on versions now built into the app, by id. Absent: the ones the app knows (SHIPPED_ADDONS).
  shipped?: Readonly<Record<string, readonly string[]>>
  now?: () => Date
}
export type CrashPhase = 'activate' | 'runtime' | 'abuse'
export type CrashOutcome = { disabled: boolean; rolledBack: boolean; crashes: number }

export class AddonHost {
  private chain: Promise<unknown> = Promise.resolve()
  private watcher: RepoWatch | null = null
  private dialogs: Promise<unknown> = Promise.resolve()
  private unsigned = new Set<string>() // approvals already reported as not the app's, so each is told once

  constructor(readonly dir: string, private deps: AddonHostDeps) {}

  // Made on first use: the folder, a git repo, and a first empty commit to hang snapshots on.
  init(): Promise<void> {
    return this.serial(null, async () => {
      mkdirSync(this.dir, { recursive: true })
      if (existsSync(join(this.dir, '.git'))) return
      await runGit(this.dir, ['init', '-q'])
      await this.git(['commit', '-q', '--allow-empty', '-m', 'start: add-ons folder'])
    })
  }

  watch(): void {
    this.requireAllowed()
    if (this.watcher) return
    this.watcher = new RepoWatch(() => this.deps.onChanged(), this.deps.settleMs, SKIP)
    this.watcher.set([this.dir])
  }

  close(): void {
    this.watcher?.close()
    this.watcher = null
  }

  // Developer tools off: no code add-on is listed, so none loads; `off` says why. Data-only add-ons are listed.
  list(): Promise<AddonsState> {
    const run = this.chain.then(() => this.listNow(), () => this.listNow())
    this.chain = run.catch(() => undefined)
    return run
  }

  // The window started this version cleanly: snapshot it (only if the folder still has that content).
  // A version that loaded because you trust this add-on's changes is remembered, so a rollback to it asks nothing.
  loaded(id: string, hash: string): Promise<void> {
    return this.serial(id, async () => {
      const info = (await this.listNow()).addons.find((a) => a.id === id)
      if (!info?.manifest || info.hash !== hash || info.status !== 'ready') return
      const committed = await this.snapshot(id, `snapshot: ${id} ${info.manifest.version}`)
      this.update((s) => {
        const next = { ...s, crashes: without(s.crashes, id), lastError: without(s.lastError, id) }
        return committed ? withActivity(next, event(id, 'loaded', `version ${info.manifest!.version}`)) : next
      })
      const a = this.approvals()
      const mine = a.approvals[id]
      // Signed again by the app, under the "trust changes" you signed in the dialog: nothing else may add a version.
      if (mine?.trustChanges && !mine.hashes.includes(hash)) this.keep(id, { ...mine, hashes: [...mine.hashes, hash].slice(-MAX_APPROVED_HASHES) }, 'standing')
    })
  }

  // activate threw: off and rolled back at once. A runtime error: counted; MAX_CRASHES switch it off the same way.
  // abuse (it flooded the app, hung, sent a huge message, left its page): off at once, like a failed start.
  crashed(id: string, message: string, phase: CrashPhase): Promise<CrashOutcome> {
    return this.serial(id, async () => {
      const crashes = (this.deps.state.read().crashes[id] ?? 0) + 1
      const what = phase === 'activate' ? 'failed to start' : phase === 'abuse' ? 'broke the rules' : 'error'
      this.update((s) => withActivity({ ...s, crashes: { ...s.crashes, [id]: crashes }, lastError: { ...s.lastError, [id]: message.slice(0, 500) } },
        event(id, 'crashed', `${what}: ${message.slice(0, 200)}`)))
      if (phase === 'runtime' && crashes < MAX_CRASHES) return { disabled: false, rolledBack: false, crashes }
      const why = phase === 'activate' ? 'it failed to start' : phase === 'abuse' ? message.slice(0, 200) : `${crashes} crashes`
      this.update((s) => withActivity({ ...s, disabled: [...new Set([...s.disabled, id])] }, event(id, 'disabled', why)))
      const rolledBack = await this.rollback(id)
      if (rolledBack) this.update((s) => withActivity(s, event(id, 'rolled back', 'to its last good snapshot')))
      return { disabled: true, rolledBack, crashes }
    })
  }

  setEnabled(id: string, on: boolean): Promise<void> {
    return this.serial(id, async () => {
      this.update((s) => withActivity({
        ...s,
        disabled: on ? s.disabled.filter((x) => x !== id) : [...new Set([...s.disabled, id])],
        crashes: on ? without(s.crashes, id) : s.crashes
      }, event(id, on ? 'enabled' : 'disabled', 'by you')))
    })
  }

  // The one way a code add-on is allowed (SIGNOFF-61, audit C1 and M8): you are asked in a macOS dialog, and what is
  // stored is exactly what the dialog showed: the folder's hash, and each program's path, arguments and file hash.
  // - Only from your click on Review: the app never asks by itself, at start or later.
  // - The folder is read again after you answer. If it changed while the dialog was open, nothing is approved.
  // - One dialog at a time; the add-on queue is not held while it is open.
  review(id: string, confirm: ConfirmApproval): Promise<ReviewOutcome> {
    const run = this.dialogs.then(() => this.reviewNow(id, confirm), () => this.reviewNow(id, confirm))
    this.dialogs = run.catch(() => undefined)
    return run
  }

  private async reviewNow(id: string, confirm: ConfirmApproval): Promise<ReviewOutcome> {
    this.requireAllowed()
    const read = (): { manifest: AddonManifest; hash: string } => {
      const m = readManifest(join(this.dir, id), id)
      if (!m.ok) throw new Error(`cannot review ${id}: ${m.reason}`)
      if (isDataOnly(m.manifest)) throw new Error(`${id} has no code: there is nothing to allow`)
      if (this.builtIn(id)) throw new Error(`${id} is now built into Signoff AI: there is nothing to allow. You can remove it.`)
      return { manifest: m.manifest, hash: folderHash(join(this.dir, id)) }
    }
    const shown = read()
    const before = this.approvals()
    const need = approvalNeed(shown.manifest, shown.hash, before.approvals[id])
    const programs: ProgramFound[] = (shown.manifest.languageServers ?? []).map((spec) => ({ spec, found: resolveProgram(spec, this.path()) }))
    const answer = await confirm(approvalQuestion(shown.manifest, need === 'none' ? 'changed' : need, programs, shown.hash))
    if (!answer.ok) {
      this.update((s) => withActivity(s, event(id, 'declined', `version ${shown.manifest.version}`)))
      return { approved: false }
    }
    const after = read()
    if (after.hash !== shown.hash) throw new Error(`${id} changed while you were deciding, so nothing was allowed. Review it again.`)
    // The programs too: the file you were shown must still be the file that is there.
    for (const p of programs) {
      const again = resolveProgram(p.spec, this.path())
      if (again?.path !== p.found?.path || again?.sha256 !== p.found?.sha256) throw new Error(`${programLine(p.spec)} changed while you were deciding, so nothing was allowed. Review it again.`)
    }
    const approval: AddonApproval = approvalFor(shown.manifest, shown.hash, programs, answer.trust, this.approvals().approvals[id], this.deps.now?.() ?? new Date())
    this.keep(id, approval, 'dialog')
    const what = [...shown.manifest.permissions, ...approval.programs.map((p) => `run ${[p.path, ...p.args].join(' ')}`)].join(', ') || 'no permissions'
    this.update((s) => withActivity(s, event(id, 'approved', `${what}${approval.trustChanges ? '; its changes are trusted' : ''}`)))
    return { approved: true }
  }

  // For the main process's own checks of a frame's call (addon-broker.ts): the add-on as it is on disk now, and what
  // you allowed it. Throws unless it is a code add-on that is ready (allowed at this content, switched on, not safe
  // mode). Read from the folder each time, without the list's git work: a frame may call this often.
  async running(id: string): Promise<{ info: Omit<AddonInfo, 'canUndo'> & { manifest: AddonManifest; hash: string }; approval: AddonApproval }> {
    if (await this.deps.safeMode()) throw new Error('add-ons are off (safe mode)')
    const approvals = this.approvals()
    const info = addonFolders(this.dir).includes(id) ? this.evaluate(id, this.deps.state.read(), approvals, this.deps.needsFix?.() ?? {}, this.allowed()) : null
    if (!info?.manifest || !info.hash) throw new Error(`no add-on ${id}`)
    if (info.status !== 'ready') throw new Error(`add-on ${id} is ${info.status}`)
    const approval = approvals.approvals[id]
    if (isDataOnly(info.manifest) || !approval) throw new Error(`add-on ${id} runs no code`)
    return { info: info as Omit<AddonInfo, 'canUndo'> & { manifest: AddonManifest; hash: string }, approval }
  }

  // What you allowed one add-on, when the app's signature on it holds; else undefined (ipc-lsp.ts asks before a
  // language server starts).
  approval(id: string): AddonApproval | undefined {
    return this.approvals().approvals[id]
  }

  // One line per add-on for `signoff addon list` (cli-server.ts asks: only this process can check the signatures).
  lines(): string[] {
    this.requireAllowed()
    return listAddons(this.dir, this.deps.state.read(), this.approvals().approvals, this.path(), (id) => this.builtIn(id))
  }

  // The approvals that count: read from the file, and only those the app signed exactly as they stand.
  // One that does not hold (written by something else, changed, or an older signed copy put back) is dropped, and
  // noted once in Activity.
  private approvals(): ApprovalData {
    const raw = this.deps.approvals.read()
    const approvals: ApprovalData['approvals'] = {}
    // Only for add-ons that are there: whatever else the file names is not read, noted or kept.
    const here = new Set(addonFolders(this.dir))
    for (const [id, a] of Object.entries(raw.approvals)) {
      if (!here.has(id)) continue
      if (this.deps.seal.holds(id, a)) {
        approvals[id] = a
        continue
      }
      const key = `${id} ${JSON.stringify(a)}`
      if (this.unsigned.has(key)) continue
      this.unsigned.add(key)
      console.error(`add-on ${id}: its approval in the approvals file was not made in the app, so it is ignored`)
      this.update((s) => withActivity(s, event(id, 'refused', 'an approval that was not made in the app\'s dialog was ignored')))
    }
    return { approvals }
  }

  // Signs an approval and writes it. Signed first: if the file write fails, the old record no longer holds and
  // the add-on waits for you again, which is the safe side.
  private keep(id: string, approval: AddonApproval, origin: 'dialog' | 'standing'): void {
    const before = this.approvals() // read first: once signed, the record it replaces no longer holds
    this.deps.seal.sign(id, approval, origin)
    this.deps.approvals.write({ approvals: { ...before.approvals, [id]: approval } })
  }

  // A call the main process refused (addon-broker.ts), for the Activity list.
  noteRefused(id: string, detail: string): void {
    this.update((s) => withActivity(s, event(id, 'refused', detail.slice(0, 200))))
  }

  // The JSON contributions of a ready add-on (addon.json contributes), read and parsed here: the page cannot fetch them.
  async data(id: string): Promise<LoadedContributions> {
    const state = await this.list()
    const info = state.addons.find((a) => a.id === id)
    if (state.safeMode || !info?.manifest || !info.hash || info.status !== 'ready') throw new Error(`add-on ${id} is not loaded`)
    const folder = join(this.dir, id)
    const json = (rel: string): unknown => JSON.parse(readFileSync(join(folder, rel), 'utf8'))
    const c = info.manifest.contributes ?? {}
    return {
      themes: (c.themes ?? []).map((t) => ({ name: t.name, data: json(t.path), ...(t.use ? { use: t.use } : {}) })),
      // Fonts and icons sit beside the theme file, in the add-on's own folder.
      iconThemes: (c.iconThemes ?? []).map((t) => ({ theme: json(t.path), assetBaseUrl: addonUrl(id, info.hash!, dirname(t.path) === '.' ? '' : `${dirname(t.path)}/`) })),
      languages: (c.languages ?? []).map((l) => ({
        id: l.id, extensions: l.extensions, ...(l.filenames ? { filenames: l.filenames } : {}),
        ...(l.grammar ? { textmate: { scopeName: l.grammar.scopeName, grammar: json(l.grammar.path) } } : {}),
        ...(l.configuration ? { configuration: json(l.configuration) } : {})
      }))
    }
  }

  undo(id: string): Promise<void> {
    return this.serial(id, async () => {
      if (await this.dirty(id)) {
        if (!(await this.rollback(id))) throw new Error(`nothing to undo for ${id}: it never loaded cleanly`)
        this.update((s) => withActivity({ ...s, crashes: without(s.crashes, id) }, event(id, 'undo', 'back to its last snapshot')))
        return
      }
      const commits = (await runGit(this.dir, ['log', '--format=%H', '--', id])).split('\n').filter(Boolean)
      if (commits.length < 2) throw new Error(`nothing to undo for ${id}: there is no earlier snapshot`)
      await this.restoreTree(id, commits[1])
      const version = readManifest(join(this.dir, id), id)
      await this.snapshot(id, `undo: ${id} back to ${version.ok ? version.manifest.version : commits[1].slice(0, 8)}`)
      this.update((s) => withActivity({ ...s, crashes: without(s.crashes, id) }, event(id, 'undo', `back to ${version.ok ? `version ${version.manifest.version}` : 'an earlier snapshot'}`)))
    })
  }

  // Removes an add-on that is now built into the app: only its own folder inside the add-ons folder, and only while
  // it still is exactly a shipped version. Anything else is refused. Its stored settings are left as they are.
  removeBuiltIn(id: string): Promise<void> {
    return this.serial(id, async () => {
      if (!addonFolders(this.dir).includes(id)) throw new Error(`no add-on ${id}`)
      const folder = join(this.dir, id)
      // A link would make "its folder" some other place.
      if (lstatSync(folder).isSymbolicLink()) throw new Error(`${id} is a link, not a folder: remove it yourself`)
      if (!this.builtIn(id)) throw new Error(`${id} is not one of the add-ons built into Signoff AI, so the app does not remove it`)
      const tracked = await this.inHead(id)
      rmSync(folder, { recursive: true })
      if (tracked) {
        await runGit(this.dir, ['add', '-A', '--', id])
        await this.git(['commit', '-q', '-m', `remove: ${id} (now built into Signoff AI)`, '--', id])
      }
      const before = this.deps.approvals.read()
      if (before.approvals[id]) this.deps.approvals.write({ approvals: without(before.approvals, id) })
      this.update((s) => withActivity({ ...s, disabled: s.disabled.filter((x) => x !== id), crashes: without(s.crashes, id), lastError: without(s.lastError, id) }, event(id, 'removed', 'now built into Signoff AI')))
    })
  }

  // Whether this folder is exactly a shipped version of an add-on whose work is in the app now.
  private builtIn(id: string): boolean {
    return nowBuiltIn(id, join(this.dir, id), this.deps.shipped ?? SHIPPED_ADDONS)
  }

  setSetting(id: string, key: string, value: unknown): Promise<void> {
    return this.serial(id, async () => {
      if (typeof key !== 'string' || !key || key.length > 100) throw new Error('a setting needs a key of at most 100 characters')
      const mine = { ...(this.deps.state.read().settings[id] ?? {}) }
      if (value === undefined) delete mine[key]
      else mine[key] = value
      if (JSON.stringify(mine).length > MAX_SETTINGS_BYTES) throw new Error(`settings of ${id} would pass ${MAX_SETTINGS_BYTES / 1024} KB`)
      this.update((s) => ({ ...s, settings: { ...s.settings, [id]: mine } }))
    })
  }

  // One add-on as it is now, by its folder: no git involved. null: not listed (developer tools are off and it is not
  // a valid data-only add-on).
  private evaluate(id: string, s: AddonStateData, approvals: ApprovalData, held: Record<string, string>, developerOn: boolean): Omit<AddonInfo, 'canUndo'> | null {
    const folder = join(this.dir, id)
    const m = readManifest(folder, id)
    if (!developerOn && !(m.ok && addonKindAllowed(m.manifest, false))) return null
    const base = { id, settings: s.settings[id] ?? {}, crashes: s.crashes[id] ?? 0, lastError: s.lastError[id] ?? null }
    if (!m.ok) return { ...base, status: 'invalid', reason: m.reason, manifest: null, hash: null, entryUrl: null, frameUrl: null, dataOnly: false, trustChanges: false, granted: [], adds: [], addsPrograms: [] }
    const hash = folderHash(folder)
    const dataOnly = isDataOnly(m.manifest)
    // Its work is in the app now: no status of its own, no approval, no URLs to load it from.
    if (this.builtIn(id)) return { ...base, status: 'built-in', reason: NOW_BUILT_IN, manifest: m.manifest, hash, entryUrl: null, frameUrl: null, dataOnly, trustChanges: false, granted: [], adds: [], addsPrograms: [] }
    const { status, need, adds, addsPrograms } = addonStatus(m.manifest, hash, s.disabled, approvals.approvals[id], this.path())
    const fix = status !== 'needs-approval' && held[id] ? `${NEEDS_FIX}: ${held[id]}` : null
    const approved = approvals.approvals[id]?.permissions ?? []
    return {
      ...base, status: fix ? 'disabled' : status, reason: fix ?? approvalReason(need, adds, addsPrograms), manifest: m.manifest, hash,
      granted: status === 'ready' && !fix && !dataOnly ? m.manifest.permissions.filter((p) => approved.includes(p)) : [],
      entryUrl: dataOnly ? null : addonUrl(id, hash, m.manifest.entry!), frameUrl: dataOnly ? null : frameUrl(id, hash), dataOnly,
      trustChanges: approvals.approvals[id]?.trustChanges === true, adds, addsPrograms
    }
  }

  private async listNow(): Promise<AddonsState> {
    const developerOn = this.allowed()
    const s = this.deps.state.read()
    const approvals = this.approvals()
    const held = this.deps.needsFix?.() ?? {}
    const addons: AddonInfo[] = []
    for (const id of addonFolders(this.dir)) {
      const info = this.evaluate(id, s, approvals, held, developerOn)
      if (info) addons.push({ ...info, canUndo: await this.canUndo(id) })
    }
    const listed = { safeMode: await this.deps.safeMode(), dir: this.dir, addons }
    return developerOn
      ? { ...listed, activity: s.activity, changes: await this.changesNow() }
      : { ...listed, activity: [], changes: [], ...(CODE_ADDONS_NEED_DEVELOPER_TOOLS ? { off: DEVELOPER_OFF } : {}) }
  }

  // The versions that went live, newest first: the snapshot and undo commits (messages made in snapshot() callers).
  changes(): Promise<AddonChange[]> {
    if (!this.allowed()) return Promise.resolve([])
    return this.serial(null, () => this.changesNow())
  }

  private async changesNow(): Promise<AddonChange[]> {
    if (!existsSync(join(this.dir, '.git'))) return []
    const log = await runGit(this.dir, ['log', '-n', String(MAX_CHANGES), '--format=%ct%x09%s', '-E', '--grep=^(snapshot|undo): '])
    return log.split('\n').flatMap((line) => {
      const m = /^(\d+)\t(snapshot|undo): (\S+) (.*)$/.exec(line)
      return m ? [{ at: Number(m[1]) * 1000, what: m[2] as AddonChange['what'], id: m[3], detail: m[2] === 'snapshot' ? `version ${m[4]}` : m[4] }] : []
    })
  }

  private async canUndo(id: string): Promise<boolean> {
    if (!existsSync(join(this.dir, '.git'))) return false
    const commits = (await runGit(this.dir, ['log', '--format=%H', '-n', '2', '--', id])).split('\n').filter(Boolean)
    return commits.length >= 2 || (commits.length === 1 && (await this.dirty(id)))
  }

  private async dirty(id: string): Promise<boolean> {
    return (await runGit(this.dir, ['status', '--porcelain', '--untracked-files=all', '--', id])).trim() !== ''
  }

  private async inHead(id: string): Promise<boolean> {
    if (!existsSync(join(this.dir, '.git'))) return false
    return (await runGit(this.dir, ['ls-tree', '--name-only', 'HEAD', '--', id])).trim() !== ''
  }

  // Back to the last snapshot: tracked files as committed, files added since removed. False when there is none.
  private async rollback(id: string): Promise<boolean> {
    if (!(await this.inHead(id))) return false
    await this.restoreTree(id, 'HEAD')
    return true
  }

  // The add-on's folder exactly as it was in `commit`.
  private async restoreTree(id: string, commit: string): Promise<void> {
    const want = new Set((await runGit(this.dir, ['ls-tree', '-r', '--name-only', commit, '--', id])).split('\n').filter(Boolean))
    const have = (await runGit(this.dir, ['ls-files', '--cached', '--others', '--', id])).split('\n').filter(Boolean)
    for (const f of have) if (!want.has(f)) rmSync(join(this.dir, f), { force: true })
    if (want.size) await runGit(this.dir, ['checkout', commit, '--', id])
  }

  // Commits the add-on's folder when it changed. True when a commit was made.
  // No git repo there (developer tools were never on, so init never ran): nothing is committed.
  private async snapshot(id: string, message: string): Promise<boolean> {
    if (!existsSync(join(this.dir, '.git'))) return false
    if (!(await this.dirty(id))) return false
    await runGit(this.dir, ['add', '-A', '--', id])
    await this.git(['commit', '-q', '-m', message, '--', id])
    return true
  }

  private git(args: string[]): Promise<string> {
    return runGit(this.dir, [...GIT_ID, ...args])
  }

  private update(fn: (s: AddonStateData) => AddonStateData): void {
    this.deps.state.write(fn(this.deps.state.read()))
  }

  private allowed(): boolean {
    return this.deps.allowed?.() ?? true
  }

  private requireAllowed(): void {
    if (!this.allowed()) throw new Error(DEVELOPER_OFF)
  }

  private path(): string {
    return this.deps.path?.() ?? process.env.PATH ?? ''
  }

  // Whether this add-on may be changed now: any while developer tools are on, else only a valid data-only one.
  private requireAllowedFor(id: string | null): void {
    if (this.allowed()) return
    const m = id === null ? null : readManifest(join(this.dir, id), id)
    if (!m?.ok || !addonKindAllowed(m.manifest, false)) throw new Error(DEVELOPER_OFF)
  }

  // Every change to add-ons goes through here, one at a time. id: the add-on it is about; null: the folder itself.
  // While developer tools are off, all of them are refused but those about a data-only add-on.
  private serial<T>(id: string | null, fn: () => Promise<T>): Promise<T> {
    const checked = async (): Promise<T> => {
      this.requireAllowedFor(id)
      return fn()
    }
    const run = this.chain.then(checked, checked)
    this.chain = run.catch(() => undefined)
    return run
  }
}

const event = (id: string, what: AddonActivity['what'], detail: string): AddonActivity => ({ at: Date.now(), id, what, detail })
const without = <V>(r: Record<string, V>, k: string): Record<string, V> => {
  const rest = { ...r }
  delete rest[k]
  return rest
}
