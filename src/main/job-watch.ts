// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import type { GateRun } from '../shared/gate'
import { splitPatch } from '../shared/board'
import { jobFor, jobView, observeJob, openJobs, recordRisk, startMissingJobs, stripOf, type FactSources, type Job, type JobStrip } from '../shared/jobs'
import type { Who } from '../shared/proof'
import { addedLines, match, rulesFor, type Hit } from '../shared/sensitive'
import { onStoreChange } from './db-watch'
import { runGit } from './git-run'
import { getSettings } from './settings'
import type { Store } from './store'
import { listWorkflows, stagesOf } from './workflows'

// The app's side of factory jobs (SIGNOFF-62, step 3): it looks at every running job when the store changes and
// writes down what it sees (shared/jobs.ts observeJob). Sessions never write a job's stage.
// - Looking reads the store and, on a stage change, leaves board messages. It never starts or wakes a session:
//   starting Claude spends your money, so a job whose sessions are not running shows as paused until you resume it.
// - Risk: the sensitive rules matched on each building piece's diff, read from git at most every RISK_GAP_MS a job.
export const RISK_GAP_MS = 30_000

export type PieceChanges = { files: string[]; added: string[] }
// What a piece changed since it was cut from `base`: committed or not. New files git does not track yet are not in it.
export async function pieceChanges(cwd: string, base: string): Promise<PieceChanges> {
  const from = (await runGit(cwd, ['merge-base', base, 'HEAD'])).trim()
  const patch = await runGit(cwd, ['diff', from])
  return { files: patch.trim() ? splitPatch(patch).map((c) => c.file) : [], added: addedLines(patch) }
}

export type JobWatchDeps = {
  // Whose answer a decision carries, by the app's own proof (signer.who).
  who: (decision: string) => Who | null
  // Whether a gate run carries the app's seal (gate-runner.ts). Not given: no green gate is known.
  sealed?: (run: GateRun) => boolean
  // Whether a session runs anywhere (chat.ts runsAnywhere).
  runs: (session: string) => boolean
  log: (line: string) => void
  changes?: (cwd: string, base: string) => Promise<PieceChanges>
  now?: () => number
}
export type JobWatch = {
  look(): void
  strip(session: string): JobStrip | null
  risk(job: Job): Promise<void>
  stop(): void
}

export function watchJobs(db: Store, deps: JobWatchDeps): JobWatch {
  const src: FactSources = { signed: (id) => deps.who(id) === 'user', sealed: deps.sealed }
  const changes = deps.changes ?? pieceChanges
  const now = deps.now ?? Date.now
  const riskAt = new Map<string, number>()

  // The areas the rules match on the diffs of the job's building pieces. Rules: the lead's folder (the repo you set
  // them for); the pieces work in worktrees elsewhere.
  const risk = async (job: Job): Promise<void> => {
    const builders = (stagesOf(listWorkflows(db).find((w) => w.id === job.workflow) ?? {}) ?? []).filter((s) => s.kind === 'build').map((s) => s.role)
    const lead = db.prepare('SELECT cwd FROM sessions WHERE id = ?').get(job.lead_session) as { cwd: string | null } | undefined
    const pieces = (db.prepare('SELECT id, role, cwd, base_branch FROM sessions WHERE parent_id = ? AND role IS NOT NULL AND archived = 0 AND cwd IS NOT NULL AND base_branch IS NOT NULL').all(job.lead_session) as { id: string; role: string; cwd: string; base_branch: string }[])
      .filter((p) => builders.includes(p.role))
    const hits: Hit[] = []
    for (const p of pieces) {
      try {
        const c = await changes(p.cwd, p.base_branch)
        hits.push(...match(rulesFor(getSettings(db).sensitiveRules, lead?.cwd ?? p.cwd), c.files, c.added))
      } catch (e) {
        // A worktree that is gone, or a base that no longer exists: said, and the areas found so far stay.
        deps.log(`job ${job.id}: the changes of ${p.id} could not be read for its risk areas: ${(e as Error).message.split('\n')[0]}`)
      }
    }
    if (hits.length) recordRisk(db, job.id, hits)
  }

  const look = (): void => {
    try {
      startMissingJobs(db)
      for (const job of openJobs(db)) {
        observeJob(db, job.id, src)
        if (now() - (riskAt.get(job.id) ?? -Infinity) < RISK_GAP_MS) continue
        riskAt.set(job.id, now())
        void risk(job).catch((e: unknown) => deps.log(`job ${job.id}: its risk areas could not be recorded: ${(e as Error).message}`))
      }
    } catch (e) {
      // Said, and the next store change looks again. The stage shown is never taken from a failed look.
      deps.log(`jobs could not be looked at: ${(e as Error).message}`)
    }
  }

  // What a session's page shows: its job as the app sees it now (looked at first when it still runs).
  const strip = (session: string): JobStrip | null => {
    const job = jobFor(db, session)
    if (!job) return null
    const open = job.state !== 'done' && job.state !== 'stopped'
    return stripOf(db, open ? observeJob(db, job.id, src) : jobView(db, job, src), deps.runs)
  }

  const off = onStoreChange(db, look)
  look()
  return { look, strip, risk, stop: off }
}
