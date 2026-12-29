// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { existsSync } from 'fs'
import { setRemoved } from '../shared/board'
import { isAppWorktree } from '../shared/worktree-place'
import { forgetAppWorktree, isAppMadeWorktree } from './app-worktrees'
import { defineCheck } from './checks'
import { ghIn } from './monitor-watch'
import type { Store } from './store'
import { ignoredFilesKept, ignoredWords, nestedWorktrees, removeWorktree, tryGit, uncommittedFiles, unpushedCommits } from './workspace'

// Worktrees whose task is done go away; their branches stay. Done: the branch's pull request is merged or closed.
// - Off unless you turn it on (Settings removeDoneWorktrees, default off; the switch is in the Background view).
// - Only worktrees the app made (app-worktrees.ts) that sessions worked in; never a main checkout.
// - Never while a session with that folder runs anywhere.
// - Removed only when nothing would be lost: no uncommitted files, no files git ignores outside the safe folders
//   (.env, local databases), no commits beyond the PR's last commit that are on no remote, no worktrees inside it.
//   Otherwise kept, and the Background view says why.
// - Its sessions are marked removed; Restore in the Sessions list brings them back, and the worktree with them.

export type PullRequest = { number: number; state: 'OPEN' | 'MERGED' | 'CLOSED'; headRefOid: string }
export type DoneKept = { path: string; pr: number; reason: string }
export type Sweep = { removed: { path: string; pr: number }[]; kept: DoneKept[] }
export type SweepDeps = {
  // The branch's latest pull request; null when it has none. Throws when GitHub cannot be asked (no gh, offline).
  pullRequest: (worktree: string, branch: string) => Promise<PullRequest | null>
  runsAnywhere: (session: string) => boolean
  log: (line: string) => void
}
// enabled: the setting, read before every sweep, so turning it on or off needs no restart.
export type SweepTimerDeps = SweepDeps & { enabled: () => boolean }

export const FIRST_SWEEP_MS = 2 * 60_000
export const SWEEP_EVERY_MS = 6 * 60 * 60_000

const message = (e: unknown): string => (e instanceof Error ? e.message : String(e))

export async function pullRequestOf(worktree: string, branch: string): Promise<PullRequest | null> {
  const found = JSON.parse(await ghIn(worktree, ['pr', 'list', '--head', branch, '--state', 'all', '--json', 'number,state,headRefOid', '--limit', '1'])) as PullRequest[]
  return found[0] ?? null
}

export async function sweepDoneWorktrees(db: Store, deps: SweepDeps): Promise<Sweep> {
  const sweep: Sweep = { removed: [], kept: [] }
  const unasked: string[] = []
  for (const [path, sessions] of await appWorktreesOfSessions(db)) {
    if (sessions.some((s) => runsOrUnknown(deps, s.id))) continue
    const branch = await tryGit(path, ['branch', '--show-current'])
    if (!branch) continue
    let pr: PullRequest | null
    try {
      pr = await deps.pullRequest(path, branch)
    } catch (e) {
      unasked.push(`${path}: ${message(e)}`)
      continue
    }
    if (!pr || pr.state === 'OPEN') continue
    const keep = await whyKeep(path, pr)
    if (keep) { sweep.kept.push({ path, pr: pr.number, reason: keep }); continue }
    try {
      await removeWorktree(path, false)
    } catch (e) {
      sweep.kept.push({ path, pr: pr.number, reason: `could not remove it: ${message(e)}` })
      continue
    }
    forgetAppWorktree(db, path)
    for (const s of sessions) if (!s.archived) setRemoved(db, s.id, true)
    deps.log(`removed done worktree ${path} (PR #${pr.number} ${pr.state.toLowerCase()}); branch ${branch} kept`)
    sweep.removed.push({ path, pr: pr.number })
  }
  if (unasked.length) deps.log(`done-worktree sweep: could not ask GitHub about ${unasked.length} worktree(s), left as they are; first: ${unasked[0]}`)
  return sweep
}

// A session whose state cannot be read (tmux fails) counts as running: its worktree stays.
function runsOrUnknown(deps: SweepDeps, session: string): boolean {
  try {
    return deps.runsAnywhere(session)
  } catch {
    return true
  }
}

type SessionAt = { id: string; archived: boolean }

// Worktree root -> the sessions working in it, for every app-made worktree a session's folder is in.
async function appWorktreesOfSessions(db: Store): Promise<Map<string, SessionAt[]>> {
  const rows = db.prepare('SELECT id, cwd, archived FROM sessions WHERE cwd IS NOT NULL').all() as { id: string; cwd: string; archived: number }[]
  const byRoot = new Map<string, SessionAt[]>()
  const rootOf = new Map<string, string | null>()
  for (const r of rows) {
    if (!isAppWorktree(r.cwd) || !existsSync(r.cwd)) continue
    if (!rootOf.has(r.cwd)) rootOf.set(r.cwd, await worktreeRoot(db, r.cwd))
    const root = rootOf.get(r.cwd)
    if (!root) continue
    byRoot.set(root, [...(byRoot.get(root) ?? []), { id: r.id, archived: !!r.archived }])
  }
  return byRoot
}

// The app-made worktree a folder is in; null for anything else, a main checkout above all.
async function worktreeRoot(db: Store, cwd: string): Promise<string | null> {
  const root = await tryGit(cwd, ['rev-parse', '--show-toplevel'])
  return root && (await isAppMadeWorktree(db, root)) ? root : null
}

// Why a done worktree must stay; null when removing it loses nothing.
async function whyKeep(path: string, pr: PullRequest): Promise<string | null> {
  const files = await uncommittedFiles(path)
  if (files === null) return 'git status failed'
  if (files) return `${files} uncommitted file(s)`
  if ((await tryGit(path, ['cat-file', '-e', `${pr.headRefOid}^{commit}`])) === null) return `the PR's last commit ${pr.headRefOid.slice(0, 8)} is not in this clone`
  const beyond = await unpushedCommits(path, [pr.headRefOid])
  if (beyond === null) return 'could not count its commits'
  if (beyond) return `${beyond} commit(s) beyond the PR on no remote`
  const nested = (await nestedWorktrees(path)).length
  if (nested) return `holds other worktrees: ${nested}`
  // Last: a worktree inside this one sits in an ignored folder, and is named above.
  const ignored = await ignoredFilesKept(path)
  return ignored === null || ignored.length ? ignoredWords(ignored) : null
}

// 2 min after start, then every 6 h, and only while the setting is on (deps.enabled). kept: the last sweep's
// done-but-kept worktrees (the Background view); none while it is off.
export function startDoneWorktreeSweep(db: Store, deps: SweepTimerDeps): { kept: () => DoneKept[]; stop: () => void } {
  const ran = defineCheck('done-worktrees', 'Remove worktrees whose pull request is done (when turned on)', '6 h', false)
  let kept: DoneKept[] = []
  let sweeping = false
  const run = (): void => {
    if (!deps.enabled()) { kept = []; return }
    if (sweeping) return
    sweeping = true
    ran()
    sweepDoneWorktrees(db, deps)
      .then((s) => { kept = s.kept }, (e: unknown) => deps.log(`done-worktree sweep failed; the next one tries again: ${message(e)}`))
      .finally(() => { sweeping = false })
  }
  const first = setTimeout(run, FIRST_SWEEP_MS)
  const every = setInterval(run, SWEEP_EVERY_MS)
  return { kept: () => kept, stop: () => { clearTimeout(first); clearInterval(every) } }
}
