// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { gateReportLines, gateRuns, type GateRun } from '../shared/gate'
import { gateSetupLine } from '../shared/gate-setup'
import { findingsReportLines } from '../shared/review-findings'
import { jobEvents, jobOf, jobReportLines, stageNamesOf } from '../shared/jobs'
import { piecesOf } from '../shared/team'
import { RESULT_ITEM } from '../shared/autonomy'
import { ACCEPTED, deliveryReport, withoutCost, type DecisionMade, type Delivery, type DeliveryFacts, type ResultCard, type SensitiveArea } from '../shared/delivery'
import { recordedByClaude, type Who } from '../shared/proof'
import { approvedRequirements, requirementVersions, standingOf, whyNotSigned } from '../shared/requirement'
import { labelledPoints, type Hit } from '../shared/sensitive'
import type { SpecFile, SpecRun } from '../shared/spec-runs'
import { roleReadsOnly } from '../shared/team'
import { cases } from '../shared/testplan'
import { diagramOf, storyOf } from './story'
import type { Store } from './store'

// The facts behind a result report (shared/delivery.ts), read where they are recorded (SIGNOFF-62, step 1).
// - The store: the requirement you signed, the test cases, the decisions, the reviews.
// - The app itself: whose answer a card carries (its signature), and the spec runs it made.
// - git: the files changed.
// One gather for the Result view and for signoff deliver, so the card and the view say the same.
export type SpecChecks = { specs: SpecFile[]; runs: SpecRun[] }
export type DeliverySources = {
  // Whose answer a decision carries, by the app's own proof (signer.who); null: nobody's.
  who: (decision: string) => Who | null
  // The ticket's changed spec files and the runs the app holds; null: they could not be listed.
  specChecks: (session: string) => Promise<SpecChecks | null>
  // The files changed in a folder (story.ts diffStatOf).
  diffStat: (cwd: string) => Promise<string>
  // Whether a gate run carries the app's seal (gate-runner.ts). Not given: no gate run counts as the app's.
  sealed?: (run: GateRun) => boolean
  // The ticket's time and cost as report lines (cost-facts.ts). Not given: the report has no such section.
  costLines?: (plan: string) => Promise<string[]>
}
export type Gathered = { version: number; delivery: Delivery } | { refused: string }

const label = (option: string): string => option.split('::')[0].trim()
const reason = (option: string | null): string | null => (option?.includes('::') ? option.split('::').slice(1).join('::').trim() || null : null)

// built: Claude's labelled points as given to signoff deliver; left out: the ones on the plan's latest result card.
export async function gatherDelivery(db: Store, plan: string, session: string, src: DeliverySources, built?: string): Promise<Gathered> {
  const yours = (decision: string): boolean => src.who(decision) === 'user'
  const approved = approvedRequirements(db, plan, yours)
  const requirement = approved.at(-1)
  if (!requirement) return { refused: whyNotSigned(db, plan) }
  const list = cases(db, plan)
  // A session that only reads cannot have built the change: a case it recorded is not the builder's own check.
  const readers = [...new Set(list.map((c) => c.verified_session).filter((s): s is string => !!s))].filter((id) => {
    const s = db.prepare('SELECT role, parent_id FROM sessions WHERE id = ?').get(id) as { role: string | null; parent_id: string | null } | undefined
    if (!s?.role || !s.parent_id) return false
    const lead = db.prepare('SELECT workflow FROM sessions WHERE id = ?').get(s.parent_id) as { workflow: string | null } | undefined
    return roleReadsOnly(db, lead?.workflow ?? null, s.role)
  })
  // The ticket's real choices (story.ts), with whose answer each carries by proof, not by what the row says.
  const recommended = new Map((db.prepare('SELECT id, recommend FROM decisions WHERE ticket = ?').all(plan) as { id: string; recommend: string | null }[]).map((d) => [d.id, d.recommend]))
  const story = storyOf(db, plan)?.story
  const decisions = diagramOf(db, plan).choices.map((c): DecisionMade => {
    const who = c.chosen === null ? null : src.who(c.id)
    const rec = recommended.get(c.id) ?? null
    // Why: the reason recorded with the recommendation when that option was chosen, else the story's first point.
    const why = (c.chosen !== null && rec && label(rec) === c.chosen ? reason(rec) : null) ?? story?.columns?.find((x) => x.id === c.id)?.why?.[0] ?? null
    return { id: c.id, question: c.question, chosen: c.chosen, by: c.chosen === null ? 'open' : who === 'user' ? 'you' : who === 'claude' ? 'claude' : 'nobody', why }
  })
  const settledByClaude = (db.prepare("SELECT id, question, answer FROM decisions WHERE ticket = ? AND status IN ('answered', 'applied') ORDER BY created_at, rowid").all(plan) as { id: string; question: string; answer: string | null }[])
    .filter((d) => recordedByClaude(db, 'decision', d.id)).map((d) => ({ id: d.id, question: d.question, answer: label(d.answer ?? '') }))
  const sensitive = (db.prepare("SELECT id, sensitive FROM reviews WHERE ticket = ? AND status NOT IN ('replaced', 'dismissed') AND sensitive IS NOT NULL ORDER BY created_at, rowid").all(plan) as { id: string; sensitive: string }[])
    .flatMap((r) => (JSON.parse(r.sensitive) as Hit[]).map((h): SensitiveArea => ({ area: h.area, why: h.why, review: r.id })))
  const cwd = (db.prepare('SELECT cwd FROM sessions WHERE id = ?').get(session) as { cwd: string | null } | undefined)?.cwd ?? null
  const checks = await src.specChecks(session)
  const given = built ?? latestResult(db, plan)?.card.built
  // A team's pieces, under every lead session of the ticket: their gate and their review.
  const leads = (db.prepare('SELECT DISTINCT parent_id AS id FROM sessions WHERE ticket = ? AND role IS NOT NULL AND parent_id IS NOT NULL').all(plan) as { id: string }[]).map((l) => l.id)
  const pieces = leads.flatMap((l) => piecesOf(db, l))
  const gate = gateReportLines(db, pieces.filter((p) => p.editsCode), src.sealed ?? ((): boolean => false))
  const review = findingsReportLines(db, pieces)
  // Who set the gate those runs used: a card you signed, or commands added outside one. One line per repo.
  const repos = [...new Set(pieces.flatMap((p) => gateRuns(db, p.id).map((r) => r.repo)))]
  const gateSetups = repos.map((repo) => gateSetupLine(db, repo, yours)).filter((l): l is string => l !== null)
  const job = jobOf(db, plan)
  const facts: DeliveryFacts = {
    ...(pieces.length ? { team: { checks: [...gateSetups, ...gate.checks, ...review.checks], notVerified: [...gate.notVerified, ...review.notVerified] } } : {}),
    ...(job ? { job: jobReportLines(job, jobEvents(db, job.id), stageNamesOf(db, job)) } : {}),
    ...(src.costLines ? { cost: await src.costLines(plan) } : {}),
    requirement, earlier: approved.slice(0, -1), standing: standingOf(requirement, requirementVersions(db, plan), list), readers, decisions, settledByClaude,
    built: given === undefined ? null : labelledPoints(given), diffStat: cwd ? await src.diffStat(cwd) : null, sensitive, specs: checks?.specs ?? null, runs: checks?.runs ?? []
  }
  return { version: requirement.version, delivery: deliveryReport(facts) }
}

// The plan's newest result card that was not withdrawn.
type ResultRow = { id: string; status: string; answer: string | null; answered_at: string | null; draft: string | null; card: ResultCard }
function latestResult(db: Store, plan: string): ResultRow | null {
  const d = db.prepare("SELECT id, status, answer, answered_at, draft, item FROM decisions WHERE ticket = ? AND autonomy_item = ? AND status != 'withdrawn' ORDER BY created_at DESC, rowid DESC LIMIT 1").get(plan, RESULT_ITEM) as
    (Omit<ResultRow, 'card'> & { item: string | null }) | undefined
  return d?.item ? { ...d, card: JSON.parse(d.item) as ResultCard } : null
}

// What the Result view shows for a session (ipc-ide.ts result:get).
// - plan null: the session has no ticket yet.
// - delivery null: no requirement signed yet. posted: the newest requirement card, when one was posted (it may be
//   waiting for you, or turned down).
// - card: the newest result card. state 'not counted': it reads answered, but not by you in the app.
//   current: its text is the report as worked out now.
export type ResultView = {
  plan: string | null
  delivery: Delivery | null
  posted: { decision: string; version: number; status: string } | null
  card: { id: string; state: 'waiting' | 'accepted' | 'sent back' | 'not counted'; at: string | null; current: boolean } | null
}
export async function resultView(db: Store, session: string, src: DeliverySources): Promise<ResultView> {
  const plan = (db.prepare('SELECT ticket FROM sessions WHERE id = ?').get(session) as { ticket: string | null } | undefined)?.ticket ?? null
  if (!plan) return { plan: null, delivery: null, posted: null, card: null }
  const g = await gatherDelivery(db, plan, session, src)
  if ('refused' in g) {
    const latest = requirementVersions(db, plan).at(-1)
    const status = latest && (db.prepare('SELECT status FROM decisions WHERE id = ?').get(latest.decision) as { status: string } | undefined)?.status
    return { plan, delivery: null, posted: latest && status ? { decision: latest.decision, version: latest.version, status } : null, card: null }
  }
  const r = latestResult(db, plan)
  const state = !r ? null : r.status === 'open' ? 'waiting' as const : src.who(r.id) !== 'user' ? 'not counted' as const : ACCEPTED.test(r.answer ?? '') ? 'accepted' as const : 'sent back' as const
  return { plan, delivery: g.delivery, posted: null, card: r && state ? { id: r.id, state, at: r.answered_at, current: withoutCost(r.draft ?? '') === withoutCost(g.delivery.markdown) } : null }
}
