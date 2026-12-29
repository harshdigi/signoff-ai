// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { RESULT_ITEM, type Signed } from './autonomy'
import { BoardError, decisionId, now, postDecision, queueMessage } from './board'
import { ACCEPTED, checkerOf, type ResultCard } from './delivery'
import { lensLines, nextStage, nextStep, observed, reviewLensesOf, STAGE_NAMES, stageNeeds, stagesBrief, verifierBrief, whyWaiting, type Caller, type GateState, type Lens, type PieceFact, type Stage, type StageFacts, type Waiting } from './factory'
import { gateRuns, lastHandOver, passedInStore, type GateRun } from './gate'
import { GATE_SETUP_KIND, signedGateCard, openGateSetup, type WaitingJob } from './gate-setup'
import { findingsFactOf } from './review-findings'
import { criterionStatus, requirementVersions, signedRequirement, standingOf, type SignedRequirement } from './requirement'
import { AREA_NAMES, AREAS, type Area, type Hit } from './sensitive'
import { roleReadsOnly } from './team'
import { cases } from './testplan'
import { mainRootOf } from './worktree-place'
import { gateCommands, sameRepo } from '../main/runs'
import type { Store } from '../main/store'
import { listWorkflows, stagesOf, type Workflow } from '../main/workflows'

// Jobs (SIGNOFF-62, step 3): one run of a factory (a team setup with stages) for a ticket.
// - A job starts when a session leads such a setup and has a ticket. One job per ticket at a time.
// - Where a job stands is never stored as a switch. gatherFacts reads the store, shared/factory.ts works out the
//   stage, and observeJob writes down what was seen (jobs.stage, job_events). No function here takes a stage.
// - The gate and the findings belong to the gate lane: they come through FactProviders. Not known never passes.

export type JobState = 'running' | 'waiting_for_you' | 'blocked' | 'done' | 'stopped'
export type Job = { id: string; ticket: string; workflow: string; lead_session: string; stage: string; state: JobState; riskAreas: Area[]; created_at: string; updated_at: string }
export type JobEvent = { id: number; job: string; at: string; stage: string; event: 'started' | 'stage' | 'waits' | 'risk' | 'done' | 'stopped'; by: string; detail: string | null }
// Who saw it: the app, for everything it works out itself.
export const APP = 'app'

const need = (cond: unknown, msg: string): void => {
  if (!cond) throw new BoardError(msg)
}
type JobRow = Omit<Job, 'riskAreas'> & { risk_areas: string }
const toJob = (r: JobRow): Job => {
  const { risk_areas, ...rest } = r
  return { ...rest, riskAreas: JSON.parse(risk_areas) as Area[] }
}
const ended = (j: Pick<Job, 'state'>): boolean => j.state === 'done' || j.state === 'stopped'
type SessionRow = { id: string; title: string | null; ticket: string | null; workflow: string | null; role: string | null; parent_id: string | null; archived: number }
const sessionRow = (db: Store, id: string): SessionRow | undefined =>
  db.prepare('SELECT id, title, ticket, workflow, role, parent_id, archived FROM sessions WHERE id = ?').get(id) as SessionRow | undefined
const nameOf = (s: Pick<SessionRow, 'id' | 'title'>): string => s.title || s.id.slice(0, 8)
const setup = (db: Store, id: string | null): Workflow | undefined => (id ? listWorkflows(db).find((w) => w.id === id) : undefined)
const event = (db: Store, job: string, stage: string, e: JobEvent['event'], by: string, detail: string | null): void => {
  db.prepare('INSERT INTO job_events (job, at, stage, event, by, detail) VALUES (?, ?, ?, ?, ?, ?)').run(job, now(), stage, e, by, detail)
}

export const getJob = (db: Store, id: string): Job | null => {
  const r = db.prepare('SELECT * FROM jobs WHERE id = ?').get(id) as JobRow | undefined
  return r ? toJob(r) : null
}
// The ticket's job that has not ended; null: none.
export const openJob = (db: Store, ticket: string): Job | null => {
  const r = db.prepare("SELECT * FROM jobs WHERE ticket = ? AND state NOT IN ('done', 'stopped')").get(ticket.toUpperCase()) as JobRow | undefined
  return r ? toJob(r) : null
}
// The ticket's job to show: the one that has not ended, else the newest.
export const jobOf = (db: Store, ticket: string): Job | null => {
  const last = db.prepare('SELECT * FROM jobs WHERE ticket = ? ORDER BY created_at DESC, rowid DESC LIMIT 1').get(ticket.toUpperCase()) as JobRow | undefined
  return openJob(db, ticket) ?? (last ? toJob(last) : null)
}
export const openJobs = (db: Store): Job[] => (db.prepare("SELECT * FROM jobs WHERE state NOT IN ('done', 'stopped') ORDER BY created_at, rowid").all() as JobRow[]).map(toJob)
export const jobEvents = (db: Store, job: string): JobEvent[] => db.prepare('SELECT * FROM job_events WHERE job = ? ORDER BY id').all(job) as JobEvent[]

// ---- starting and stopping ----------------------------------------------------------------------------------------
// Why this session cannot start a job with this setup; null: it can, or there is nothing to start.
export function whyNoJob(db: Store, session: string, workflow: string): string | null {
  const s = sessionRow(db, session)
  const w = setup(db, workflow)
  if (!s?.ticket || !w || !stagesOf(w)) return null
  const running = openJob(db, s.ticket)
  if (!running || running.lead_session === session) return null
  const lead = sessionRow(db, running.lead_session)
  return `${running.ticket} already has a job (${setup(db, running.workflow)?.name ?? running.workflow}, led by ${lead ? `"${nameOf(lead)}" ${lead.id}` : running.lead_session}): one job per ticket. That session leads it; signoff job shows where it stands`
}

// Starts the job of a session that leads a setup with stages, for its ticket. by: who asked (a session, or the app).
// - null: nothing to start (the setup has no stages, or the session has no ticket yet, or it is not a lead).
// - The same lead on the same setup: the running job, unchanged.
// - The same lead on another setup: the old job is stopped, then the new one starts.
// - Another lead's job on the ticket: refused.
export function startJob(db: Store, session: string, by: string): Job | null {
  const s = sessionRow(db, session)
  need(s, `no session ${session}`)
  const w = setup(db, s!.workflow)
  const stages = w && stagesOf(w)
  if (!s!.ticket || !w || !stages || s!.role) return null
  const refusal = whyNoJob(db, session, w.id)
  need(!refusal, refusal ?? '')
  const ticket = s!.ticket.toUpperCase()
  return db.transaction((): Job => {
    const running = openJob(db, ticket)
    if (running?.workflow === w.id) return running
    if (running) stopJob(db, running.id, by, `the lead now runs ${w.name}`)
    const n = (db.prepare('SELECT count(*) AS n FROM jobs WHERE ticket = ?').get(ticket) as { n: number }).n + 1
    const id = `${ticket}/J${n}`
    const t = now()
    db.prepare("INSERT INTO jobs (id, ticket, workflow, lead_session, stage, state, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'running', ?, ?)").run(id, ticket, w.id, session, stages[0].id, t, t)
    event(db, id, stages[0].id, 'started', by, `${w.name}, led by "${nameOf(s!)}" (${session})`)
    return getJob(db, id)!
  })()
}

// Starts the job of every lead that should have one and has none: a session started from Workflows gets its ticket
// later, and its job with it. Leads whose ticket already has another lead's job are left alone.
export function startMissingJobs(db: Store): Job[] {
  const staged = listWorkflows(db).filter((w) => stagesOf(w)).map((w) => w.id)
  if (!staged.length) return []
  const leads = db.prepare(`SELECT id, ticket, workflow FROM sessions WHERE archived = 0 AND role IS NULL AND ticket IS NOT NULL AND workflow IN (${staged.map(() => '?').join(', ')})`).all(...staged) as { id: string; ticket: string; workflow: string }[]
  const started: Job[] = []
  for (const l of leads) {
    if (openJob(db, l.ticket) || whyNoJob(db, l.id, l.workflow)) continue
    // A lead whose last job on this setup ended keeps it ended: a new job starts only when asked for (signoff team use).
    if (db.prepare('SELECT 1 FROM jobs WHERE ticket = ? AND lead_session = ? AND workflow = ?').get(l.ticket.toUpperCase(), l.id, l.workflow)) continue
    const job = startJob(db, l.id, APP)
    if (job) started.push(job)
  }
  return started
}

// Stops a job that has not ended. It keeps its stage and its log. Stopping moves nothing forward: a job started
// again works out its stage from the same facts.
export function stopJob(db: Store, id: string, by: string, why: string): void {
  const job = getJob(db, id)
  need(job, `no job ${id}`)
  need(!ended(job!), `${id} is already ${job!.state}`)
  db.transaction(() => {
    db.prepare("UPDATE jobs SET state = 'stopped', updated_at = ? WHERE id = ?").run(now(), id)
    event(db, id, job!.stage, 'stopped', by, why)
  })()
}

// ---- the facts ----------------------------------------------------------------------------------------------------
// The gate and the open findings of one piece, from the review loop's rows (shared/gate.ts, shared/review-findings.ts).
// null: not known, and a stage that needs it does not pass.
export type PieceRef = { session: string; cwd: string | null; branch: string | null }
export type FactProviders = {
  gate: (db: Store, piece: PieceRef) => GateState | null
  findings: (db: Store, piece: PieceRef) => number | null
}
// The repo a piece belongs to, from where it works: a team member that edits code is in a worktree the app made
// (main/teams.ts), and that place names its main checkout. Any other folder is taken as the repo itself.
const repoOf = (piece: Pick<PieceRef, 'cwd'>): string | null => (piece.cwd ? mainRootOf(piece.cwd) ?? piece.cwd : null)

// A piece's gate, from the store alone (no git, so it still reads after the worktree is gone):
// - a later commit whose newest gate runs did not all pass: red;
// - no hand-over yet: not run. A hand-over is recorded only on a green gate, or when the repo has none set;
// - handed over with none set, and the repo has a gate now (a gate card you approved since): not run. The piece goes
//   through it with its next signoff done;
// - a green hand-over counts only while every run behind it carries the app's seal; else it is not known.
// - green, but the repo's gate is not the one on a card you signed (shared/gate-setup.ts signedGateCard): not signed.
// A commit made after the hand-over is not seen here: signoff pass reads the piece's commit and refuses a stale gate.
const gateFromStore = (sealed: ((run: GateRun) => boolean) | undefined, signed: Signed) => (db: Store, piece: PieceRef): GateState | null => {
  const runs = gateRuns(db, piece.session)
  const last = lastHandOver(db, piece.session)
  const newest = runs.at(-1)?.sha
  if (newest && newest !== last?.sha && !passedInStore(db, piece.session, newest)) return 'red'
  if (!last) return 'not run'
  if (last.gate === 'not set') {
    const repo = repoOf(piece)
    return repo && gateCommands(db, repo).length ? 'not run' : 'not set'
  }
  if (!sealed || !passedInStore(db, piece.session, last.sha)) return null
  if (!runs.filter((r) => r.sha === last.sha).every(sealed)) return null
  // Green counts only for a gate you signed: commands set or changed outside a card prove nothing to you.
  const repo = repoOf(piece)
  if (!repo) return null
  return signedGateCard(db, repo, signed) ? 'green' : 'not signed'
}
// Findings that still stand in the way of a pass: open, fixed but not closed, or disputed.
const standingFindings = (db: Store, piece: PieceRef): number => {
  const f = findingsFactOf(db, piece.session)
  return f.open + f.fixed + f.disputed
}

// signed: whether a decision carries your own answer (the app's signature, main/signer.ts).
// sealed: whether a gate run carries the app's seal (main/gate-runner.ts). Not given: no green gate is known.
// providers: stand-ins, for tests.
export type FactSources = { signed: Signed; sealed?: (run: GateRun) => boolean; providers?: FactProviders }

const APPROVED = /^approve/i // the plan card's rule (shared/autonomy.ts planApproved)
export const UNVERIFIED_KIND = 'unverified'
type UnverifiedCard = { plan: string; version: number; criteria: number[] }
type CardRow = { id: string; status: string; answer: string | null; item: string | null; created_at: string }
const answered = (c: Pick<CardRow, 'status'>): boolean => ['answered', 'applied'].includes(c.status)

// The decisions whose signature the facts of a ticket read: its own cards, and the gate cards of any repo (a gate
// card can sit under another ticket; a job's green gate counts only for a gate you signed). The signoff command asks the app about each (it holds
// the key) before it gathers the facts.
export function cardsToCheck(db: Store, ticket: string): string[] {
  return (db.prepare("SELECT id FROM decisions WHERE status IN ('answered', 'applied') AND ((ticket = ? AND (autonomy_item IN ('requirement', ?) OR kind = ?)) OR kind = ?) ORDER BY created_at, rowid").all(ticket.toUpperCase(), RESULT_ITEM, UNVERIFIED_KIND, GATE_SETUP_KIND) as { id: string }[]).map((d) => d.id)
}

type PieceRow = { id: string; title: string | null; role: string; cwd: string | null; branch: string | null }
// The team of a job: the lead's child sessions with a role, removed ones left out.
const pieceRows = (db: Store, lead: string): PieceRow[] =>
  db.prepare('SELECT id, title, role, cwd, branch FROM sessions WHERE parent_id = ? AND role IS NOT NULL AND archived = 0 ORDER BY started_at, rowid').all(lead) as PieceRow[]

// Hand-overs and passes, as shared/team.ts records them today: a board message to the lead, written by finishPiece
// and passPiece under the sender's session. There is no other row. If the gate lane gives them a table, read that here.
type Told = { rowid: number; by: string; text: string }
const toldLead = (db: Store, lead: string): Told[] => db.prepare("SELECT rowid, by, text FROM messages WHERE session_id = ? AND by LIKE 'session %' ORDER BY rowid").all(lead) as Told[]
const handOver = (told: Told[], piece: string): number | null => told.filter((m) => m.by === `session ${piece}` && m.text.includes(`(${piece}) finished`)).at(-1)?.rowid ?? null
// A pass counts when a checker of this team sent it, and it came after the piece's last hand-over.
const passedSince = (told: Told[], piece: string, checkers: string[], since: number): boolean =>
  told.some((m) => m.rowid > since && checkers.includes(m.by.slice('session '.length)) && m.text.startsWith('reviewer passed ') && m.text.includes(`(${piece}):`))

export type Gathered = { facts: StageFacts; signed: SignedRequirement | null; pieces: (PieceFact & PieceRef)[] }
export function gatherFacts(db: Store, job: Job, stages: Stage[], src: FactSources): Gathered {
  const providers = src.providers ?? { gate: gateFromStore(src.sealed, src.signed), findings: standingFindings }
  const plan = job.ticket
  const signed = signedRequirement(db, plan, src.signed)
  const versions = requirementVersions(db, plan)
  const card = (id: string): CardRow | undefined => db.prepare('SELECT id, status, answer, item, created_at FROM decisions WHERE id = ?').get(id) as CardRow | undefined
  const latest = versions.at(-1) && card(versions.at(-1)!.decision)
  const requirementCard = signed || !latest || latest.status === 'withdrawn' ? null : { id: latest.id, state: latest.status === 'open' ? 'waiting' as const : 'turned down' as const }

  // ---- the team
  const lead = sessionRow(db, job.lead_session)
  const builders = stages.filter((s) => s.kind === 'build').map((s) => s.role!)
  const rows = pieceRows(db, job.lead_session)
  const told = toldLead(db, job.lead_session)
  // Whoever may check the work: a role of this team that reads only and does not build.
  const checkers = rows.filter((p) => !builders.includes(p.role) && roleReadsOnly(db, lead?.workflow ?? null, p.role)).map((p) => p.id)
  const pieces = rows.map((p) => ({ session: p.id, title: nameOf(p), role: p.role, builds: builders.includes(p.role), handedOver: handOver(told, p.id) !== null, cwd: p.cwd, branch: p.branch }))
  const built = pieces.filter((p) => p.builds)
  const split = db.prepare("SELECT id FROM decisions WHERE session_id = ? AND kind = 'split' AND status = 'open' ORDER BY created_at DESC, rowid DESC LIMIT 1").get(job.lead_session) as { id: string } | undefined

  // ---- the criteria: a pass the builder checked itself does not count
  const unverified = (db.prepare('SELECT id, status, answer, item, created_at FROM decisions WHERE ticket = ? AND kind = ? ORDER BY created_at, rowid').all(plan, UNVERIFIED_KIND) as CardRow[])
    .map((c) => ({ ...c, card: JSON.parse(c.item ?? '{}') as Partial<UnverifiedCard> }))
    .filter((c) => signed && c.card.version === signed.version)
  const accepted = new Set(unverified.filter((c) => answered(c) && APPROVED.test(c.answer ?? '') && src.signed(c.id)).flatMap((c) => c.card.criteria ?? []))
  const criteria = signed && standingOf(signed, versions, cases(db, plan)).criteria.map(({ criterion, cases: own }) => {
    const builderChecked = own.filter((c) => c.status === 'pass' && checkerOf(c, checkers) === 'the builder').map((c) => c.idx)
    const state = criterionStatus(own.map((c) => (builderChecked.includes(c.idx) ? { ...c, status: 'pending' as const } : c))).state
    return {
      idx: criterion.idx, text: criterion.text, state, cases: own.length, builderChecked, accepted: accepted.has(criterion.idx),
      failing: own.filter((c) => c.status === 'fail').map((c) => c.idx), waiting: own.filter((c) => c.status === 'pending' || c.status === 'blocked').map((c) => c.idx)
    }
  })

  // ---- the result: the newest card that was not withdrawn. One from before this job started does not count.
  const result = db.prepare("SELECT id, status, answer, item, created_at FROM decisions WHERE ticket = ? AND autonomy_item = ? AND status != 'withdrawn' AND created_at >= ? ORDER BY created_at DESC, rowid DESC LIMIT 1").get(plan, RESULT_ITEM, job.created_at) as CardRow | undefined
  const resultAccepted = !!result && !!signed && answered(result) && ACCEPTED.test(result.answer ?? '') && (JSON.parse(result.item ?? '{}') as Partial<ResultCard>).version === signed.version && src.signed(result.id)

  const facts: StageFacts = {
    requirementSigned: !!signed, requirementCard, splitCard: split?.id ?? null,
    pieces: pieces.map(({ session, title, role, builds, handedOver }) => ({ session, title, role, builds, handedOver })),
    gate: Object.fromEntries(built.map((p) => [p.session, providers.gate(db, p)])),
    gateCard: Object.fromEntries(built.map((p) => { const repo = repoOf(p); return [p.session, repo ? openGateSetup(db, repo)?.id ?? null : null] })),
    findings: Object.fromEntries(built.map((p) => [p.session, providers.findings(db, p)])),
    passed: built.filter((p) => { const since = handOver(told, p.session); return since !== null && passedSince(told, p.session, checkers, since) }).map((p) => p.session),
    criteria, unverifiedCard: unverified.find((c) => c.status === 'open')?.id ?? null,
    resultAccepted, resultCard: !result || resultAccepted ? null : { id: result.id, state: result.status === 'open' ? 'waiting' : 'sent back' }
  }
  return { facts, signed, pieces }
}

// The jobs that stand at their gate stage because this repo has no gate set, with the pieces it holds up. Asked
// when you approve the repo's gate card (shared/gate-setup.ts applyGateSetup), before the gate is saved.
export function jobsWaitingForGate(db: Store, repo: string, src: FactSources): WaitingJob[] {
  return openJobs(db).flatMap((job) => {
    const stages = stagesOf(setup(db, job.workflow) ?? {})
    if (!stages) return []
    const { facts, pieces } = gatherFacts(db, job, stages, src)
    if (nextStage(stages, facts)?.kind !== 'gate') return []
    const held = pieces.filter((p) => { const own = repoOf(p); return p.builds && (facts.gate[p.session] === 'not set' || facts.gate[p.session] === 'not signed') && own !== null && sameRepo(own, repo) })
    return held.length ? [{ job: job.id, lead: job.lead_session, pieces: held.map((p) => p.title) }] : []
  })
}

// ---- where a job stands -------------------------------------------------------------------------------------------
export type StageView = { id: string; name: string; needs: string; status: 'done' | 'current' | 'to come' }
export type JobView = {
  job: Job; setup: string; lead: string // the setup's and the lead's names
  stages: StageView[]; current: Stage | null
  state: JobState; waiting: Waiting | null
  lenses: Lens[]
  team: { session: string; role: string }[] // the lead is not in it
  facts: StageFacts | null // null: the job has ended, nothing is worked out any more
}

const stateOf = (w: Waiting | null): JobState => (!w ? 'done' : w.blocked ? 'blocked' : w.on === 'you' ? 'waiting_for_you' : 'running')
const stageViews = (stages: Stage[], at: number): StageView[] =>
  stages.map((s, i) => ({ id: s.id, name: STAGE_NAMES[s.kind], needs: `${stageNeeds(s)}${s.note ? ` ${s.note}` : ''}`, status: i < at ? 'done' : i === at ? 'current' : 'to come' }))

// Where the job stands now, worked out from the facts. Reads only: nothing is written.
// An ended job is shown as it was last seen.
export function jobView(db: Store, job: Job, src: FactSources): JobView {
  const w = setup(db, job.workflow)
  const stages = w ? stagesOf(w) : null
  const lead = sessionRow(db, job.lead_session)
  const base = { job, setup: w?.name ?? job.workflow, lead: lead ? nameOf(lead) : job.lead_session, lenses: reviewLensesOf(job.riskAreas), team: pieceRows(db, job.lead_session).map((p) => ({ session: p.id, role: p.role })) }
  if (ended(job) || !stages) {
    const at = job.state === 'done' ? (stages?.length ?? 0) : (stages ?? []).findIndex((s) => s.id === job.stage)
    // A setup that lost its stages while the job ran: nothing can be worked out, so nothing passes.
    const waiting: Waiting | null = ended(job) ? null : { on: 'you', missing: [`The team setup ${job.workflow} is gone or has no stages now, so the job cannot move. Stop it, or restore the setup.`], card: null, blocked: true }
    return { ...base, stages: stageViews(stages ?? [], at), current: null, state: ended(job) ? job.state : 'blocked', waiting, facts: null }
  }
  const { facts } = gatherFacts(db, job, stages, src)
  const current = nextStage(stages, facts)
  const waiting = current && whyWaiting(current, facts)
  return { ...base, stages: stageViews(stages, current ? stages.indexOf(current) : stages.length), current, state: stateOf(waiting), waiting, facts }
}

// Why a job that has not ended can no longer run; null: it can.
function whyOver(db: Store, job: Job): string | null {
  const lead = sessionRow(db, job.lead_session)
  if (!lead || lead.archived) return 'its lead session was removed'
  if (lead.workflow !== job.workflow) return `its lead ${lead.workflow ? `now runs ${setup(db, lead.workflow)?.name ?? lead.workflow}` : 'works solo now'}`
  return null
}

const waitsLine = (w: Waiting): string => `on ${w.on}: ${w.missing.join(' ')}`

// The app looks at a job and writes down what it sees: the stage, the state, and a line in the log when either
// moved. It is the only writer of both, and it takes no stage from anyone: the facts decide.
// - Entering a stage, the sessions it now waits on are told once (a board message). A session that is not running
//   is not started by this.
export function observeJob(db: Store, id: string, src: FactSources): JobView {
  return db.transaction((): JobView => {
    const job = getJob(db, id)
    need(job, `no job ${id}`)
    if (ended(job!)) return jobView(db, job!, src)
    const over = whyOver(db, job!)
    if (over) {
      stopJob(db, id, APP, over)
      return jobView(db, getJob(db, id)!, src)
    }
    const view = jobView(db, job!, src)
    const stages = stagesOf(setup(db, job!.workflow) ?? {}) ?? []
    const stage = view.current?.id ?? stages.at(-1)?.id ?? job!.stage
    const moved = stage !== job!.stage || (view.state === 'done') !== (job!.state === 'done')
    if (!moved && view.state === job!.state && lastWaits(db, id) === (view.waiting ? waitsLine(view.waiting) : null)) return view
    const was = stages.findIndex((s) => s.id === job!.stage)
    const at = view.current ? stages.indexOf(view.current) : stages.length
    if (view.facts && moved) {
      if (at > was) event(db, id, stage, view.state === 'done' ? 'done' : 'stage', APP, stages.slice(Math.max(was, 0), at).map((s) => `${STAGE_NAMES[s.kind]}: ${observed(s, view.facts!)}`).join('; '))
      else event(db, id, stage, 'stage', APP, `back from ${STAGE_NAMES[stages[was]?.kind] ?? job!.stage}: ${view.waiting?.missing.join(' ') ?? ''}`)
    }
    if (view.waiting && lastWaits(db, id) !== waitsLine(view.waiting)) event(db, id, stage, 'waits', APP, waitsLine(view.waiting))
    db.prepare('UPDATE jobs SET stage = ?, state = ?, updated_at = ? WHERE id = ?').run(stage, view.state, now(), id)
    if (moved && view.current && view.waiting && view.facts) tell(db, job!, view.current, view.waiting, view.facts)
    return { ...view, job: getJob(db, id)! }
  })()
}
// What the log last said the job waits for, within its current stage; null: nothing yet.
function lastWaits(db: Store, job: string): string | null {
  const last = db.prepare("SELECT event, detail FROM job_events WHERE job = ? AND event IN ('waits', 'stage', 'started', 'done') ORDER BY id DESC LIMIT 1").get(job) as { event: string; detail: string | null } | undefined
  return last?.event === 'waits' ? last.detail : null
}
function tell(db: Store, job: Job, stage: Stage, w: Waiting, f: StageFacts): void {
  if (w.blocked || w.on === 'you') return
  const to = w.on === 'the lead' ? [job.lead_session] : f.pieces.filter((p) => `the ${p.role}` === w.on).map((p) => p.session)
  for (const s of to) queueMessage(db, s, `The job for ${job.ticket} is at ${STAGE_NAMES[stage.kind]} and waits on ${w.on}. ${w.missing.join(' ')} Run signoff job for what to do next.`, 'board')
}

// ---- the job chip (a session's tab row) -----------------------------------------------------------------------
// The type and stripOf keep their names from the strip the chip replaced.
// What the window shows for a job. paused: it waits on sessions and none of them runs (after an app restart, say).
// Nothing here starts a session: the chip's panel offers Resume, and you press it.
export type JobStrip = {
  id: string; ticket: string; setup: string; state: JobState | 'paused'
  lead: { session: string; name: string }
  stages: StageView[]
  waits: { on: string; lines: string[]; card: string | null } | null
  notRunning: { session: string; name: string }[] // paused: the sessions to resume
  risk: string[]; lenses: Lens[]
}
// The sessions a running job waits on right now.
export function waitedSessions(view: JobView): string[] {
  const w = view.waiting
  if (!w || view.state !== 'running') return []
  return w.on === 'the lead' ? [view.job.lead_session] : view.team.filter((m) => `the ${m.role}` === w.on).map((m) => m.session)
}
// runs: whether a session runs anywhere (main/chat.ts runsAnywhere).
export function stripOf(db: Store, view: JobView, runs: (session: string) => boolean): JobStrip {
  const waited = waitedSessions(view)
  const paused = waited.length > 0 && waited.every((s) => !runs(s))
  const name = (id: string): string => { const s = sessionRow(db, id); return s ? nameOf(s) : id.slice(0, 8) }
  return {
    id: view.job.id, ticket: view.job.ticket, setup: view.setup, state: paused ? 'paused' : view.state,
    lead: { session: view.job.lead_session, name: view.lead }, stages: view.stages,
    waits: view.waiting && { on: view.waiting.on, lines: view.waiting.missing, card: view.waiting.card },
    notRunning: paused ? waited.map((s) => ({ session: s, name: name(s) })) : [],
    risk: view.job.riskAreas.map((a) => AREA_NAMES[a]), lenses: view.lenses
  }
}
// The job a session's page shows: its ticket's job, when the session leads it or is in its team; null: none.
export function jobFor(db: Store, session: string): Job | null {
  const s = sessionRow(db, session)
  const job = s?.ticket ? jobOf(db, s.ticket) : null
  return job && (job.lead_session === session || s!.parent_id === job.lead_session) ? job : null
}

// ---- risk ---------------------------------------------------------------------------------------------------------
// The sensitive areas matched on the pieces' diffs (the caller matches them: shared/sensitive.ts match). A job's
// areas only grow: one matched once stays, so the review covers it even if a later commit takes the lines out.
export function recordRisk(db: Store, id: string, hits: Hit[]): Area[] {
  return db.transaction((): Area[] => {
    const job = getJob(db, id)
    need(job, `no job ${id}`)
    const found = hits.filter((h): h is Hit & { area: Area } => h.area !== 'claude' && !job!.riskAreas.includes(h.area))
    if (!found.length || ended(job!)) return job!.riskAreas
    const areas = AREAS.filter((a) => job!.riskAreas.includes(a) || found.some((h) => h.area === a))
    db.prepare('UPDATE jobs SET risk_areas = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(areas), now(), id)
    event(db, id, job!.stage, 'risk', APP, found.map((h) => `${AREA_NAMES[h.area]}: ${h.why.join(', ')}`).join('; '))
    return areas
  })()
}

// ---- the "accept as not verified" card ---------------------------------------------------------------------------
// A criterion nobody can verify here (it needs production, a device, a third party): the lead asks you to accept it
// as not verified. Only you answer the card (it is an approval), and the job moves on only with your signature.
export function postUnverified(db: Store, p: { ticket: string; number: string; session: string; criteria: number[]; reason: string; signed: SignedRequirement }): string {
  const plan = p.ticket.toUpperCase()
  need(p.reason.trim(), 'say why nobody can verify it: --reason "..."')
  need(p.criteria.length, 'name the criteria: --criterion N [--criterion M]')
  const standing = standingOf(p.signed, requirementVersions(db, plan), cases(db, plan))
  for (const n of p.criteria) {
    const c = standing.criteria.find((x) => x.criterion.idx === n)
    need(c, `criterion ${n} is not in the signed requirement of ${plan} (version ${p.signed.version} has 1 to ${p.signed.criteria.length})`)
    need(c!.status.state !== 'not met', `criterion ${n} has a failing test case: it is not met. Fix it; only a criterion nobody can check is accepted as not verified`)
  }
  const criteria = [...new Set(p.criteria)].sort((a, b) => a - b)
  const id = decisionId(p.ticket, p.number)
  const old = db.prepare('SELECT kind FROM decisions WHERE id = ?').get(id) as { kind: string | null } | undefined
  need(!old || old.kind === UNVERIFIED_KIND, `${id} is already another decision; give this one its own --id`)
  db.transaction(() => {
    postDecision(db, {
      ticket: p.ticket, number: p.number, session: p.session, action: 'consent',
      question: `Accept ${criteria.length === 1 ? `criterion ${criteria[0]}` : `criteria ${criteria.join(', ')}`} of ${plan} as not verified?`,
      context: [`Why nobody verified ${criteria.length === 1 ? 'it' : 'them'}: ${p.reason.trim()}`, ...criteria.map((n) => `${n}. ${p.signed.criteria.find((c) => c.idx === n)!.text}`), 'Approve: the job moves on without proof for this. The result will list it under "Not verified".']
    })
    const payload: UnverifiedCard = { plan, version: p.signed.version, criteria }
    db.prepare('UPDATE decisions SET kind = ?, item = ? WHERE id = ?').run(UNVERIFIED_KIND, JSON.stringify(payload), id)
  })()
  return id
}

// ---- what a session reads -----------------------------------------------------------------------------------------
const STATE_WORDS: Record<JobState, string> = { running: 'running', waiting_for_you: 'waiting for the user', blocked: 'blocked', done: 'done', stopped: 'stopped' }
const when = (stamp: string): string => stamp.slice(0, 16).replace('T', ' ')

// signoff job: each stage as done, current or to come, what the current one waits for, and what the caller runs next.
// session: the calling session. One outside the job's team gets the stages, and no next command.
export function jobLines(db: Store, view: JobView, session: string): string[] {
  const { job } = view
  const lines = [`${job.id}: ${view.setup}, ${STATE_WORDS[view.state]}. Lead: "${view.lead}" (${job.lead_session}).`]
  view.stages.forEach((s, i) => lines.push(`${i + 1}. [${s.status}] ${s.name}${s.status === 'done' ? '' : `: ${s.needs}`}`))
  if (view.waiting) lines.push(`Waits on ${view.waiting.on === 'you' ? 'the user' : view.waiting.on}:`, ...view.waiting.missing.map((m) => `- ${m}`))
  if (job.riskAreas.length) lines.push(`Risk areas (sensitive rules matched on the diffs): ${job.riskAreas.map((a) => AREA_NAMES[a]).join(', ')}. Review lenses: ${view.lenses.join(', ')}.`)
  const s = sessionRow(db, session)
  const caller: Caller | null = session === job.lead_session ? { session, role: null, ticket: job.ticket } : s?.role && s.parent_id === job.lead_session ? { session, role: s.role, ticket: job.ticket } : null
  if (job.state === 'stopped') lines.push('Stopped: nothing moves. To run it again from where the facts stand: signoff team use --workflow ' + job.workflow)
  else if (!caller) lines.push('This session is not in the job\'s team, so there is nothing for it to run.')
  else if (view.facts) lines.push(`Next for you (${caller.role ?? 'lead'}): ${nextStep(view.current, view.facts, caller)}`)
  return lines
}

export const eventLines = (events: JobEvent[]): string[] => events.map((e) => `${when(e.at)}  ${e.stage}  ${e.event}  (${e.by})${e.detail ? `  ${e.detail}` : ''}`)

// For the result report: each stage the job went through, with its times and who it waited on. The lead adds these
// lines to the report (shared/delivery.ts).
export function jobReportLines(job: Job, events: JobEvent[], names: Record<string, string> = {}): string[] {
  const entered = events.filter((e) => e.event === 'started' || e.event === 'stage')
  const end = events.find((e) => e.event === 'done' || e.event === 'stopped')
  const lines = [`- Job ${job.id}: started ${when(job.created_at)}${end ? `, ${end.event} ${when(end.at)}` : `, ${STATE_WORDS[job.state]}`}`]
  const seen = new Set<string>()
  entered.forEach((e, i) => {
    const until = entered[i + 1] ?? end
    const within = events.filter((x) => x.event === 'waits' && x.id > e.id && (!until || x.id < until.id))
    const on = [...new Set(within.flatMap((x) => /^on ([^:]+):/.exec(x.detail ?? '')?.[1] ?? []))]
    lines.push(`- ${names[e.stage] ?? e.stage}${seen.has(e.stage) ? ' (again)' : ''}: ${when(e.at)} to ${until ? when(until.at) : 'now'}${on.length ? `, waited on ${on.join(', then ')}` : ''}`)
    seen.add(e.stage)
  })
  if (job.riskAreas.length) lines.push(`- Risk areas: ${job.riskAreas.map((a) => AREA_NAMES[a]).join(', ')}; reviewed through: ${reviewLensesOf(job.riskAreas).join(', ')}`)
  return lines
}
// Stage ids to their names, for jobReportLines.
export const stageNamesOf = (db: Store, job: Job): Record<string, string> =>
  Object.fromEntries((stagesOf(setup(db, job.workflow) ?? {}) ?? []).map((s) => [s.id, STAGE_NAMES[s.kind]]))

// ---- briefs: what a session of a job is told (the lead wires these into the team brief, shared/team.ts) --------
// For the lead of a setup with stages; [] for any other session.
export function jobBrief(db: Store, session: string): string[] {
  const s = sessionRow(db, session)
  const w = s && !s.role ? setup(db, s.workflow) : undefined
  const stages = w && stagesOf(w)
  return w && stages ? stagesBrief(w.name, stages) : []
}
// A member's role in its lead's job. checks: the kind of stage its role does, if any.
function memberOf(db: Store, session: string): { s: SessionRow; lead: SessionRow; stages: Stage[]; own: Stage | undefined } | null {
  const s = sessionRow(db, session)
  const lead = s?.role && s.parent_id ? sessionRow(db, s.parent_id) : undefined
  const stages = lead && stagesOf(setup(db, lead.workflow) ?? {})
  return s && lead && stages ? { s, lead, stages, own: stages.find((x) => x.role === s.role) } : null
}
// For the session whose role verifies; [] for any other.
export function verifierBriefFor(db: Store, session: string): string[] {
  const m = memberOf(db, session)
  if (m?.own?.kind !== 'verify') return []
  return verifierBrief({ ticket: m.lead.ticket ?? 'this ticket', lead: `"${nameOf(m.lead)}" ${m.lead.id}`, builders: m.stages.filter((x) => x.kind === 'build').map((x) => x.role!) })
}
// For the session whose role reviews: the lenses its job's risk areas pick; [] for any other, or with no job yet.
export function reviewerLensLines(db: Store, session: string): string[] {
  const m = memberOf(db, session)
  const job = m?.own?.kind === 'review' && m.lead.ticket ? openJob(db, m.lead.ticket) : null
  return job ? lensLines(job.riskAreas, AREA_NAMES) : []
}
