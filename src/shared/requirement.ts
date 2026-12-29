// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { BoardError, decisionId, now, postDecision, withdraw } from './board'
import { REQUIREMENT_ITEM, type Signed } from './autonomy'
import type { Store } from '../main/store'
import type { TestCase } from './testplan'

// The requirement (SIGNOFF-62, step 1): what you asked for, signed by you before the work starts.
// - One per plan (a ticket key), in versions. Each version rides on its own card, a decision only you answer.
// - A version counts when you approved its card in the app (shared/proof.ts) and its rows still say what the card
//   said. The newest such version is "the signed requirement".
// - A change is a new version on a new card. Earlier versions stay readable.
// - A criterion has no stored status. It is worked out from the test cases tied to it (criterionStatus).

export type Criterion = { idx: number; text: string }
export type Requirement = { plan: string; version: number; goal: string; outOfScope: string[]; criteria: Criterion[]; decision: string; created_at: string }
export type SignedRequirement = Requirement & { signed_at: string }

// A criterion stays short enough to check in one go.
export const CRITERION_MAX = 200
export const REQUIREMENT_OPTIONS = ['Approve :: Claude builds to this, and the result is checked against it', 'Change :: with your comment, Claude posts a new version']
// The same rule as the plan card (shared/autonomy.ts planApproved).
const APPROVED = /^approve/i

const need = (cond: unknown, msg: string): void => {
  if (!cond) throw new BoardError(msg)
}
const oneLine = (s: string): string => s.split(/\s+/).join(' ').trim()

// The exact text on a requirement card. Your signature covers it (shared/proof.ts signedFields), and a version's
// rows must still give this text for the version to count.
export function requirementText(r: Pick<Requirement, 'plan' | 'version' | 'goal' | 'outOfScope' | 'criteria'>): string {
  return [
    `# Requirement: ${r.plan} (version ${r.version})`, '',
    `**Goal:** ${r.goal}`, '',
    '## Done means',
    ...r.criteria.map((c) => `${c.idx}. ${c.text}`), '',
    '## Out of scope',
    ...(r.outOfScope.length ? r.outOfScope.map((x) => `- ${x}`) : ['- Nothing listed.'])
  ].join('\n')
}

// Every version of a plan's requirement, oldest first, signed or not.
export function requirementVersions(db: Store, plan: string): Requirement[] {
  const criteria = db.prepare('SELECT version, idx, text FROM requirement_criteria WHERE plan = ? ORDER BY version, idx').all(plan) as { version: number; idx: number; text: string }[]
  const rows = db.prepare('SELECT plan, version, goal, out_of_scope, decision, created_at FROM requirements WHERE plan = ? ORDER BY version').all(plan) as { plan: string; version: number; goal: string; out_of_scope: string; decision: string; created_at: string }[]
  return rows.map((r) => ({
    plan: r.plan, version: r.version, goal: r.goal, outOfScope: JSON.parse(r.out_of_scope) as string[], decision: r.decision, created_at: r.created_at,
    criteria: criteria.filter((c) => c.version === r.version).map((c) => ({ idx: c.idx, text: c.text }))
  }))
}

// What changed from one version to the next, one line each. Criteria are matched by their words.
export function requirementChanges(before: Requirement, after: Requirement): string[] {
  const lines: string[] = []
  if (before.goal !== after.goal) lines.push(`Goal reworded: "${after.goal}"`)
  const diff = (was: string[], is: string[], what: string): void => {
    for (const x of is.filter((t) => !was.includes(t))) lines.push(`Added ${what}: "${x}"`)
    for (const x of was.filter((t) => !is.includes(t))) lines.push(`Removed ${what}: "${x}"`)
  }
  diff(before.criteria.map((c) => c.text), after.criteria.map((c) => c.text), 'criterion')
  diff(before.outOfScope, after.outOfScope, 'out of scope')
  return lines.length ? lines : ['Same words as before']
}

// Posts a requirement as a card for the user (kind 'requirement'), and records it as a version of the plan.
// - A new --id: a new version. Older requirement cards of the plan still open are withdrawn ("Replaced by").
// - The same --id while its card is still open: that version is replaced in place (nobody signed it yet).
// - The same --id once answered: refused. A signed version is never edited.
export function postRequirement(db: Store, p: { ticket: string; number: string; session: string; goal: string; criteria: string[]; outOfScope?: string[] }): Requirement {
  const plan = p.ticket.toUpperCase()
  const id = decisionId(p.ticket, p.number)
  const goal = oneLine(p.goal)
  need(goal, 'a requirement needs a goal: --goal "what the user gets"')
  const criteria = p.criteria.map(oneLine)
  need(criteria.length, 'a requirement needs at least one criterion: --criterion "what must be true when it is done"')
  for (const c of criteria) {
    need(c, 'a criterion is empty')
    need(c.length <= CRITERION_MAX, `keep each criterion short and checkable (${CRITERION_MAX} characters at most); split this one: "${c.slice(0, 60)}…"`)
  }
  need(new Set(criteria.map((c) => c.toLowerCase())).size === criteria.length, 'two criteria say the same thing; each one is listed once')
  const outOfScope = (p.outOfScope ?? []).map(oneLine).filter(Boolean)
  return db.transaction((): Requirement => {
    const versions = requirementVersions(db, plan)
    const mine = versions.find((v) => v.decision === id)
    const card = db.prepare('SELECT status FROM decisions WHERE id = ?').get(id) as { status: string } | undefined
    need(!card || mine, `${id} is already another decision; give the requirement its own --id`)
    need(!card || card.status === 'open', `${id} is already ${card?.status}: its requirement cannot be edited. A change is a new version on a new card: signoff require with a new --id`)
    const earlier = versions.filter((v) => v.decision !== id)
    const version = mine?.version ?? (versions.at(-1)?.version ?? 0) + 1
    const r: Requirement = { plan, version, goal, outOfScope, criteria: criteria.map((text, i) => ({ idx: i + 1, text })), decision: id, created_at: mine?.created_at ?? now() }
    const before = earlier.filter((v) => v.version < version).at(-1)
    postDecision(db, {
      ticket: p.ticket, number: p.number, session: p.session, action: 'consent', item: REQUIREMENT_ITEM, draft: requirementText(r), options: REQUIREMENT_OPTIONS,
      question: version === 1 ? `Approve the requirement for ${plan}?` : `Approve version ${version} of the requirement for ${plan}?`,
      context: before
        ? [`Replaces version ${before.version}.`, ...requirementChanges(before, r)]
        : ['Claude builds to this. At the end the result card shows each point as met, not met or not verified, worked out from its test cases.']
    })
    db.prepare("UPDATE decisions SET kind = 'requirement', item = ? WHERE id = ?").run(JSON.stringify({ plan, version }), id)
    db.prepare('DELETE FROM requirement_criteria WHERE plan = ? AND version = ?').run(plan, version)
    db.prepare(`INSERT INTO requirements (plan, version, goal, out_of_scope, decision, created_at) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(plan, version) DO UPDATE SET goal = excluded.goal, out_of_scope = excluded.out_of_scope`).run(plan, version, goal, JSON.stringify(outOfScope), id, r.created_at)
    const add = db.prepare('INSERT INTO requirement_criteria (plan, version, idx, text) VALUES (?, ?, ?, ?)')
    for (const c of r.criteria) add.run(plan, version, c.idx, c.text)
    for (const v of earlier) {
      const open = (db.prepare('SELECT status FROM decisions WHERE id = ?').get(v.decision) as { status: string } | undefined)?.status === 'open'
      if (open) withdraw(db, v.decision, p.session, `Replaced by ${id} (version ${version} of the requirement)`)
    }
    return r
  })()
}

// The versions you approved, oldest first.
// - signed: whether a decision carries your own answer (the app's signature fits the card as it is now, text included).
// - A row that only says "answered" does not count; nor does a version whose rows no longer give the card's text.
export function approvedRequirements(db: Store, plan: string, signed: Signed): SignedRequirement[] {
  return requirementVersions(db, plan).flatMap((r): SignedRequirement[] => {
    const d = db.prepare('SELECT status, answer, answered_at, draft, autonomy_item FROM decisions WHERE id = ?').get(r.decision) as
      { status: string; answer: string | null; answered_at: string | null; draft: string | null; autonomy_item: string | null } | undefined
    if (!d || !['answered', 'applied'].includes(d.status) || !APPROVED.test(d.answer ?? '') || d.autonomy_item !== REQUIREMENT_ITEM) return []
    if (d.draft !== requirementText(r) || !signed(r.decision)) return []
    return [{ ...r, signed_at: d.answered_at ?? '' }]
  })
}

// The signed requirement: the newest version you approved; null when there is none.
export const signedRequirement = (db: Store, plan: string, signed: Signed): SignedRequirement | null => approvedRequirements(db, plan, signed).at(-1) ?? null

// Why a plan has no signed requirement, with what to run next. For a refusal a session reads.
export function whyNotSigned(db: Store, plan: string): string {
  const latest = requirementVersions(db, plan).at(-1)
  const post = `signoff require --ticket ${plan} --id D<n> --goal "..." --criterion "..." [--criterion "..."]`
  if (!latest) return `no requirement is signed for ${plan}. Post one and wait for the user to approve it: ${post}`
  const status = (db.prepare('SELECT status FROM decisions WHERE id = ?').get(latest.decision) as { status: string } | undefined)?.status
  if (status === 'open') return `the requirement for ${plan} (${latest.decision}, version ${latest.version}) is not approved yet: wait for the user on its card`
  return `no version of the requirement for ${plan} carries the user's approval (the last card, ${latest.decision}, is ${status ?? 'gone'}). Post a new version and wait for it: ${post}`
}

// ---- criteria and test cases -------------------------------------------------------------------------------------
export type CriterionState = 'met' | 'not met' | 'not verified'
export type CriterionStatus = {
  state: CriterionState
  cases: number; pass: number; fail: number; pending: number; blocked: number
  verifiedBy: ('you' | 'claude')[] // who recorded the cases that have a status, you first
}

// A criterion's status, from the test cases tied to it and nothing else. There is no other way to set one.
// - Any case fails: not met.
// - Every case passes (and there is at least one): met.
// - No case, or one still pending or blocked with none failing: not verified.
export function criterionStatus(cases: Pick<TestCase, 'status' | 'verified_by'>[]): CriterionStatus {
  const count = (s: TestCase['status']): number => cases.filter((c) => c.status === s).length
  const [pass, fail, pending, blocked] = [count('pass'), count('fail'), count('pending'), count('blocked')]
  const state: CriterionState = fail ? 'not met' : cases.length && pass === cases.length ? 'met' : 'not verified'
  const verifiedBy = (['you', 'claude'] as const).filter((w) => cases.some((c) => c.status !== 'pending' && c.verified_by === w))
  return { state, cases: cases.length, pass, fail, pending, blocked, verifiedBy }
}

// Ties a test case to a criterion of the signed requirement, or unties it (criterion null).
export function tieCase(db: Store, plan: string, idx: number, criterion: number | null, signed: Requirement | null): void {
  if (criterion !== null) {
    need(signed, `no signed requirement for ${plan}, so there is no criterion to tie a case to`)
    need(signed!.criteria.some((c) => c.idx === criterion), `criterion ${criterion} is not in the signed requirement of ${plan} (version ${signed!.version} has 1 to ${signed!.criteria.length})`)
  }
  const r = db.prepare('UPDATE test_cases SET criterion = ?, criterion_version = ?, updated_at = ? WHERE plan = ? AND idx = ?').run(criterion, criterion === null ? null : signed!.version, now(), plan, idx)
  need(r.changes === 1, `no test case ${idx} in ${plan}`)
}

// The criterion of `signed` a case proves; null: not tied.
// - Tied in this version: as recorded.
// - Tied in an earlier version: carried over only when that criterion is word for word in this one. A reworded
//   criterion loses its cases, so an old pass never proves new words.
export function criterionOf(c: Pick<TestCase, 'criterion' | 'criterion_version'>, signed: Requirement, versions: Requirement[]): number | null {
  if (c.criterion === null || c.criterion_version === null) return null
  if (c.criterion_version === signed.version) return signed.criteria.some((x) => x.idx === c.criterion) ? c.criterion : null
  const then = versions.find((v) => v.version === c.criterion_version)?.criteria.find((x) => x.idx === c.criterion)
  return (then && signed.criteria.find((x) => x.text === then.text)?.idx) ?? null
}

// Where the plan stands against the signed requirement: each criterion with its cases and status, then the cases
// tied to none.
export type CriterionStanding = { criterion: Criterion; status: CriterionStatus; cases: TestCase[] }
export type Standing = { criteria: CriterionStanding[]; untied: TestCase[] }
export function standingOf(signed: Requirement, versions: Requirement[], cases: TestCase[]): Standing {
  const at = new Map(cases.map((c) => [c.idx, criterionOf(c, signed, versions)]))
  return {
    criteria: signed.criteria.map((criterion) => {
      const own = cases.filter((c) => at.get(c.idx) === criterion.idx)
      return { criterion, status: criterionStatus(own), cases: own }
    }),
    untied: cases.filter((c) => at.get(c.idx) === null)
  }
}

// One line per criterion, for a session reading where it stands (signoff requirement).
export function standingLines(signed: SignedRequirement, s: Standing): string[] {
  return [
    `${signed.plan}: requirement version ${signed.version}, approved by the user ${signed.signed_at} (${signed.decision})`,
    `Goal: ${signed.goal}`,
    ...s.criteria.map(({ criterion, status, cases }) =>
      `${criterion.idx}. [${status.state}] ${criterion.text}  (${cases.length ? `${status.pass} of ${status.cases} cases pass: ${cases.map((c) => `#${c.idx} ${c.status}`).join(', ')}` : 'no test case tied to it'})`),
    ...(signed.outOfScope.length ? [`Out of scope: ${signed.outOfScope.join('; ')}`] : []),
    ...(s.untied.length ? [`Not tied to a criterion: ${s.untied.map((c) => `#${c.idx}`).join(', ')}`] : [])
  ]
}
