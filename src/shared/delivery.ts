// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { RESULT_ITEM } from './autonomy'
import { BoardError, decisionId, postDecision, withdraw } from './board'
import type { Store } from '../main/store'
import { requirementChanges, type CriterionState, type SignedRequirement, type Standing } from './requirement'
import { AREA_NAMES, type Area, type LabelledPoint } from './sensitive'
import { resultFor, type SpecFile, type SpecRun } from './spec-runs'
import type { TestCase } from './testplan'

// The result report (SIGNOFF-62, step 1): what was asked, whether each point was met, the key decisions, what was
// built, which checks ran, and what nobody verified.
// - Built only from recorded facts (DeliveryFacts). Claude adds one thing: the "what was built" points, each labelled.
// - Every status, the "Not verified" list and the verdict are worked out here by rule. Nothing in them is typed.
// - Anything not run is said to be not run. Plain Markdown, so it can be pasted into a pull request or a ticket.
// - deliveryReport is pure: the caller gathers the facts (main/delivery-facts.ts). postResult puts it on a card.

// A real choice of the ticket (main/story.ts diagramOf), with whose answer it carries as the app's proof says.
// by 'nobody': the row says answered, but not by you in the app and not by Claude for something it may settle.
export type DecisionMade = { id: string; question: string; chosen: string | null; by: 'you' | 'claude' | 'nobody' | 'open'; why: string | null }
export type SensitiveArea = { area: Area | 'claude'; why: string[]; review: string }
export type DeliveryFacts = {
  requirement: SignedRequirement
  earlier: SignedRequirement[] // the versions you approved before this one, oldest first
  standing: Standing // each criterion with its cases, and the cases tied to none
  // Sessions that only read (a reviewer, a verifier): a case one of them recorded was not checked by the builder.
  readers: string[]
  decisions: DecisionMade[]
  settledByClaude: { id: string; question: string; answer: string }[]
  built: LabelledPoint[] | null // null: Claude has not listed it yet
  diffStat: string | null // null: the session has no folder to read
  sensitive: SensitiveArea[]
  specs: SpecFile[] | null // null: the changed spec files could not be listed
  runs: SpecRun[]
  // When the ticket has them, as lines made where each is recorded:
  // - team: the card behind each repo's gate (shared/gate-setup.ts gateSetupLine), then each piece's gate and its
  //   review (shared/gate.ts gateReportLines, shared/review-findings.ts findingsReportLines);
  // - job: the stages of its factory job with their times (shared/jobs.ts jobReportLines);
  // - cost: time, tokens and money as recorded (shared/session-cost.ts costReportLines).
  team?: { checks: string[]; notVerified: string[] }
  job?: string[]
  cost?: string[]
}

export type CaseChecker = 'you' | 'the builder' | 'another session'
export type Verdict = { line: string; criteria: number; met: number; notVerified: number; notMet: number }
export type DeliveredCriterion = { idx: number; text: string; state: CriterionState; cases: { idx: number; status: TestCase['status']; checker: CaseChecker | null }[] }
export type Delivery = { markdown: string; verdict: Verdict; criteria: DeliveredCriterion[]; notVerified: string[] }

const STATE_WORD: Record<CriterionState, string> = { met: 'Met', 'not met': 'Not met', 'not verified': 'Not verified' }
const plural = (n: number, one: string, many = one + 's'): string => `${n} ${n === 1 ? one : many}`
const oneLine = (s: string, max: number): string => { const t = s.split(/\s+/).join(' ').trim(); return t.length > max ? t.slice(0, max - 1) + '…' : t }
// "2026-12-29T10:04:11+05:30" → "2026-12-29 10:04" (the stored local time, as written).
const when = (stamp: string): string => stamp.slice(0, 16).replace('T', ' ')

// Who recorded a case's status; null: nobody yet (pending).
// A case Claude recorded counts as the builder's own check unless its session is one that only reads.
export function checkerOf(c: Pick<TestCase, 'status' | 'verified_by' | 'verified_session'>, readers: string[]): CaseChecker | null {
  if (c.status === 'pending' || !c.verified_by) return null
  if (c.verified_by === 'you') return 'you'
  return c.verified_session && readers.includes(c.verified_session) ? 'another session' : 'the builder'
}

// The one-line verdict, by rule.
export function verdictOf(states: CriterionState[]): Verdict {
  const count = (s: CriterionState): number => states.filter((x) => x === s).length
  const [criteria, met, notVerified, notMet] = [states.length, count('met'), count('not verified'), count('not met')]
  const line = met === criteria ? (criteria === 1 ? 'The one criterion is met' : `All ${criteria} criteria met`) : `${met} of ${criteria} met, ${notVerified} not verified, ${notMet} not met`
  return { line, criteria, met, notVerified, notMet }
}

export function deliveryReport(f: DeliveryFacts): Delivery {
  const r = f.requirement
  const criteria: DeliveredCriterion[] = f.standing.criteria.map((s) => ({
    idx: s.criterion.idx, text: s.criterion.text, state: s.status.state,
    cases: s.cases.map((c) => ({ idx: c.idx, status: c.status, checker: checkerOf(c, f.readers) }))
  }))
  const verdict = verdictOf(criteria.map((c) => c.state))
  const out: string[] = [`# Result: ${r.plan}`, '', `**${verdict.line}.**`, '']

  // ---- Requirement
  out.push('## Requirement', `- Goal: ${r.goal}`, `- Signed by you: ${when(r.signed_at)}, version ${r.version} (${r.decision})`)
  const chain = [...f.earlier, r]
  if (chain.length > 1) {
    out.push(`- Changed ${plural(chain.length - 1, 'time')} since you first signed it:`)
    chain.slice(1).forEach((v, i) => out.push(`  - Version ${v.version}, signed ${when(v.signed_at)}: ${requirementChanges(chain[i], v).join('; ')}`))
  }

  // ---- Was it met
  out.push('', '## Was it met')
  for (const s of f.standing.criteria) {
    out.push(`${s.criterion.idx}. **${STATE_WORD[s.status.state]}**: ${s.criterion.text}`)
    if (!s.cases.length) { out.push('   - No test case is tied to it.'); continue }
    out.push(`   - ${s.status.pass} of ${s.status.cases} passing${s.status.verifiedBy.length ? `, verified by ${s.status.verifiedBy.map((w) => (w === 'you' ? 'you' : 'Claude')).join(' and ')}` : ''}`)
    for (const c of s.cases) {
      const checker = checkerOf(c, f.readers)
      out.push(`   - #${c.idx} ${c.title}: ${c.status}${checker ? `, checked by ${checker}` : ''}${c.evidence ? `. Evidence: ${oneLine(c.evidence, 300)}` : c.status === 'pending' ? '' : '. No evidence recorded'}`)
    }
  }

  // ---- Key decisions
  out.push('', '## Key decisions')
  if (!f.decisions.length) out.push('- No choice between options was put on the board for this ticket.')
  f.decisions.forEach((d, i) => {
    const who = d.by === 'you' ? 'chosen by you' : d.by === 'claude' ? 'chosen by Claude' : d.by === 'open' ? 'still open, waiting for you' : 'its answer was not made in the app, so it does not count'
    out.push(`${i + 1}. ${d.question} ${d.by === 'open' || !d.chosen ? '' : `**${d.chosen}**, `}${who} (${d.id})${d.why ? `. Why: ${oneLine(d.why, 240)}` : ''}`)
  })
  if (f.settledByClaude.length) {
    out.push(`- Claude settled ${plural(f.settledByClaude.length, 'decision')} alone:`)
    for (const d of f.settledByClaude) out.push(`  - ${d.id} ${oneLine(d.question, 120)} → ${oneLine(d.answer, 120)}`)
  } else out.push('- Claude settled no decision alone.')

  // ---- What was built
  out.push('', '## What was built')
  if (!f.built) out.push('- Claude has not listed what was built yet (signoff deliver).')
  else for (const p of f.built) out.push(`- [${p.verified ? `verified ${p.verified}` : 'inferred'}] ${p.text}`)
  out.push('', 'Files changed:', '', '```', (f.diffStat ?? '(not read: the session has no folder)').replace(/^\n+|\s+$/g, '') || '(none)', '```', '')
  if (f.sensitive.length) {
    out.push('Sensitive areas the reviews touched:')
    for (const s of f.sensitive) out.push(`- ${s.area === 'claude' ? 'Marked by Claude' : AREA_NAMES[s.area] ?? s.area} (${s.review}): ${s.why.join(', ')}`)
  } else out.push('No review on this ticket touched a sensitive area.')

  // ---- Checks run
  const all = [...f.standing.criteria.flatMap((s) => s.cases), ...f.standing.untied]
  const tally = (st: TestCase['status']): number => all.filter((c) => c.status === st).length
  out.push('', '## Checks run')
  out.push(all.length ? `- Test plan: ${tally('pass')} of ${plural(all.length, 'case')} passing, ${tally('fail')} failing, ${tally('pending')} pending, ${tally('blocked')} blocked` : '- Test plan: no test cases.')
  const specs = (f.specs ?? []).map((s) => ({ s, run: resultFor(f.runs, s.root, s.file) }))
  const specsNotRun = specs.filter((x) => !x.run)
  if (!f.specs) out.push('- Spec files: not read (the changed files could not be listed).')
  else if (!specs.length) out.push('- Spec files: none changed on this ticket.')
  else {
    out.push(`- Spec files changed: ${specs.length} (${specs.length - specsNotRun.length} run in the app, ${specsNotRun.length} not run)`)
    for (const { s, run } of specs) {
      const label = `\`${s.repo}/${s.file}\``
      if (!run) out.push(`  - ${label}: not run`)
      else if (run.run.status === 'error') out.push(`  - ${label}: could not run (${oneLine((run.run.error ?? '').split('\n').pop() ?? '', 200)})`)
      else {
        const failed = run.examples.filter((e) => e.status === 'failed').length
        out.push(`  - ${label}: ${failed ? `${failed} failing` : 'passing'} (${plural(run.examples.length, 'example')}, ${s.framework ?? run.run.framework})`)
      }
    }
  }
  for (const line of f.team?.checks ?? []) out.push(`- ${line}`)

  // ---- Not verified
  const notVerified: string[] = []
  for (const s of f.standing.criteria.filter((x) => x.status.state === 'not verified')) {
    const waiting = s.cases.filter((c) => c.status !== 'pass')
    notVerified.push(`Criterion ${s.criterion.idx} (${s.criterion.text}): ${s.cases.length ? waiting.map((c) => `#${c.idx} is ${c.status}`).join(', ') : 'no test case is tied to it'}`)
  }
  for (const c of all.filter((x) => x.status === 'pass' && checkerOf(x, f.readers) === 'the builder')) notVerified.push(`#${c.idx} ${c.title}: checked by the builder only`)
  if (f.standing.untied.length) notVerified.push(`Test cases tied to no criterion, so they prove none: ${f.standing.untied.map((c) => `#${c.idx}`).join(', ')}`)
  if (!f.specs) notVerified.push('Spec files: not read')
  for (const { s, run } of specs) {
    if (!run) notVerified.push(`Spec file not run: \`${s.repo}/${s.file}\``)
    else if (run.run.status === 'error') notVerified.push(`Spec file could not run: \`${s.repo}/${s.file}\``)
  }
  for (const p of f.built ?? []) if (!p.verified) notVerified.push(`Inferred, not checked: ${p.text}`)
  if (!f.built) notVerified.push('What was built: not listed yet')
  for (const d of f.decisions.filter((x) => x.by === 'nobody')) notVerified.push(`${d.id}: its answer was not made in the app`)
  for (const x of r.outOfScope) notVerified.push(`Out of scope, so not built and not checked: ${x}`)
  notVerified.push(...(f.team?.notVerified ?? []))
  out.push('', '## Not verified')
  if (notVerified.length) for (const line of notVerified) out.push(`- ${line}`)
  else out.push('- Nothing: no criterion is unverified, no case was checked by the builder alone, every changed spec file ran, and no point is inferred.')

  if (f.job?.length) out.push('', '## How the job ran', ...f.job)
  if (f.cost?.length) out.push('', COST_HEADING, ...f.cost)

  return { markdown: out.join('\n') + '\n', verdict, criteria, notVerified }
}

// Time and cost grow with every turn, so they are left out when a card's text is compared with the report as it is now.
const COST_HEADING = '## Time and cost'
export const withoutCost = (markdown: string): string => markdown.split(`\n${COST_HEADING}\n`)[0].trim()

// ---- the result card ---------------------------------------------------------------------------------------------
export const RESULT_OPTIONS = ['Accept :: the work is done as asked', 'Send back :: with your comment, Claude continues']
// What the card's buttons answer with (renderer board/sign-off.ts cardWords sends these words).
export const ACCEPTED = /^accept/i
// What the card keeps beside its text: which requirement version the report was worked out against, and Claude's
// points as given, so the Result view can show them in a report it works out again.
export type ResultCard = { plan: string; version: number; built: string }

// Posts the report as a card only the user answers (kind 'result'). Your signature covers the report's text.
// - A new --id: a new card. Older result cards of the plan still open are withdrawn ("Replaced by").
// - The same --id while it is still open: the card is replaced. Once answered: refused.
export function postResult(db: Store, p: { ticket: string; number: string; session: string; version: number; built: string; delivery: Delivery }): string {
  const plan = p.ticket.toUpperCase()
  const id = decisionId(p.ticket, p.number)
  const card = db.prepare('SELECT status, autonomy_item FROM decisions WHERE id = ?').get(id) as { status: string; autonomy_item: string | null } | undefined
  if (card && card.autonomy_item !== RESULT_ITEM) throw new BoardError(`${id} is already another decision; give the result its own --id`)
  if (card && card.status !== 'open') throw new BoardError(`${id} is already ${card.status}: a new result goes on a new card (signoff deliver with a new --id)`)
  db.transaction(() => {
    postDecision(db, {
      ticket: p.ticket, number: p.number, session: p.session, action: 'consent', item: RESULT_ITEM, draft: p.delivery.markdown, options: RESULT_OPTIONS,
      question: `Accept the result for ${plan}? ${p.delivery.verdict.line}.`,
      context: ['Signoff AI worked this out from the requirement you signed, the test cases, the decisions and the reviews. Only the points under "What was built" are written by Claude.']
    })
    const payload: ResultCard = { plan, version: p.version, built: p.built }
    db.prepare("UPDATE decisions SET kind = 'result', item = ? WHERE id = ?").run(JSON.stringify(payload), id)
    const older = db.prepare("SELECT id FROM decisions WHERE ticket = ? AND autonomy_item = ? AND status = 'open' AND id != ?").all(plan, RESULT_ITEM, id) as { id: string }[]
    for (const o of older) withdraw(db, o.id, p.session, `Replaced by ${id}`)
  })()
  return id
}
