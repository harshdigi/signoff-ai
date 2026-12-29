// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import type { Area } from './sensitive'

// Factories (SIGNOFF-62, step 3): a team setup with stages. A job moves through them, from the requirement you sign
// to the result you accept.
// - Pure rules, no store here. The facts come in (StageFacts, filled by shared/jobs.ts); the stage comes out.
// - Nothing here takes a stage from a caller. The stage is always the first one whose needs the facts do not meet.
// - A fact that is not known never meets a need.

// - No store and no Node here, so the window loads this file too (the Workflows tab shows each stage's line).

// A criterion's three states, as shared/requirement.ts works them out (CriterionState; not imported: that file reads
// the store).
type CriterionState = 'met' | 'not met' | 'not verified'

export const STAGE_KINDS = ['requirement', 'build', 'gate', 'review', 'verify', 'result'] as const
export type StageKind = (typeof STAGE_KINDS)[number]
// role: the team role that does the stage's work (build, review, verify). Verify with no role: you verify.
// note: one more line a setup says about the stage (shown in Workflows and told to the lead).
export type Stage = { id: string; kind: StageKind; role?: string; note?: string }

export const STAGE_NAMES: Record<StageKind, string> = { requirement: 'Requirement', build: 'Build', gate: 'Gate', review: 'Review', verify: 'Verify', result: 'Result' }

// What a stage needs, in one line.
export function stageNeeds(s: Stage): string {
  switch (s.kind) {
    case 'requirement': return 'You sign the requirement: the goal and what done means.'
    case 'build': return `Every ${s.role} hands its piece over (signoff done).`
    case 'gate': return 'The repo\'s checks are green on each piece\'s current commit.'
    case 'review': return `No finding is open, and the ${s.role} passed each piece.`
    case 'verify': return `Every criterion is met, each case checked by ${s.role ? `the ${s.role}` : 'you'}, never by the session that built it.`
    case 'result': return 'You accept the result card.'
  }
}

// The rules a setup's stages must meet. team: its roles, with whether each reads only.
export function checkStages(stages: Stage[], team: { role: string; readsOnly: boolean }[]): void {
  const fail = (msg: string): never => { throw new Error(msg) }
  if (!stages.length) fail('a setup with stages needs at least one stage')
  const ids = stages.map((s) => s.id)
  if (new Set(ids).size < ids.length) fail('two stages have the same id')
  const of = (role: string | undefined): { role: string; readsOnly: boolean } | undefined => team.find((r) => r.role === role)
  for (const s of stages) {
    if (!/^[a-z0-9][a-z0-9-]{0,30}$/.test(s.id)) fail(`stage id "${s.id}": 1-31 lowercase letters, digits or dashes`)
    if (!STAGE_KINDS.includes(s.kind)) fail(`stage ${s.id}: unknown kind ${String(s.kind)} (${STAGE_KINDS.join(', ')})`)
    if (s.kind === 'build' || s.kind === 'review') {
      if (!of(s.role)) fail(`stage ${s.id}: needs a role of this team (${team.map((r) => r.role).join(', ') || 'the team has none'})`)
    } else if (s.kind === 'verify') {
      if (s.role !== undefined && !of(s.role)) fail(`stage ${s.id}: ${s.role} is not a role of this team`)
    } else if (s.role !== undefined) fail(`stage ${s.id}: a ${s.kind} stage has no role`)
  }
  const builders = stages.filter((s) => s.kind === 'build').map((s) => s.role!)
  if (!builders.length && stages.some((s) => s.kind === 'gate' || s.kind === 'review')) fail('a gate or review stage needs a build stage before it')
  for (const s of stages) {
    // The trust rule: whoever checks the work never built it, and cannot edit it.
    if ((s.kind === 'review' || s.kind === 'verify') && s.role !== undefined) {
      if (builders.includes(s.role)) fail(`stage ${s.id}: ${s.role} builds, so it cannot ${s.kind} its own work`)
      if (!of(s.role)!.readsOnly) fail(`stage ${s.id}: ${s.role} must read only to ${s.kind}`)
    }
    if (s.kind === 'gate' && builders.every((r) => of(r)!.readsOnly)) fail(`stage ${s.id}: a gate checks commits, and no build role here edits code`)
  }
  // In order, each kind once: the first stage that is not met is where the job stands.
  const order = stages.map((s) => STAGE_KINDS.indexOf(s.kind))
  if (order.some((k, i) => i > 0 && k <= order[i - 1])) fail(`stages go in this order, each kind at most once: ${STAGE_KINDS.join(', ')}`)
}

// ---- the facts ---------------------------------------------------------------------------------------------------
// The gate on one piece, as lane "gate" records it. stale: green or red, but for an older commit.
// not signed: the checks passed, but the repo's gate is not the one on a card you signed (shared/gate-setup.ts).
export type GateState = 'not set' | 'not signed' | 'green' | 'red' | 'stale' | 'not run'
// A piece: a team member's session. builds: its role is the role of a build stage.
export type PieceFact = { session: string; title: string; role: string; builds: boolean; handedOver: boolean }
// state: worked out from the cases tied to the criterion, where a pass checked by the builder does not count.
// builderChecked: those cases. accepted: you accepted it as not verified, on its own card.
export type CriterionFact = { idx: number; text: string; state: CriterionState; cases: number; failing: number[]; waiting: number[]; builderChecked: number[]; accepted: boolean }
export type StageFacts = {
  requirementSigned: boolean
  // The newest requirement card while none is signed. turned down: you answered it with a change.
  requirementCard: { id: string; state: 'waiting' | 'turned down' } | null
  splitCard: string | null // the lead's split, waiting for you
  pieces: PieceFact[]
  // By piece session. Missing or null: not known. Not known never passes.
  gate: Record<string, GateState | null | undefined>
  // By piece session, where the gate is not set: the gate card for the piece's repo that waits for you (shared/gate-setup.ts).
  gateCard?: Record<string, string | null | undefined>
  findings: Record<string, number | null | undefined> // open findings
  passed: string[] // pieces the reviewer passed since their last hand-over
  criteria: CriterionFact[] | null // null: no signed requirement
  unverifiedCard: string | null // "accept as not verified", waiting for you
  resultAccepted: boolean
  resultCard: { id: string; state: 'waiting' | 'sent back' } | null
}

// Who a stage waits on: you, the lead, the app (a fact it cannot read), or a team role ("the implementer").
// blocked: nobody in the team can move it by working (a fact is not known).
export type Waiting = { on: string; missing: string[]; card: string | null; blocked: boolean }
const LEAD = 'the lead'
const YOU = 'you'
const APP = 'the app'
const the = (role: string | undefined): string => (role ? `the ${role}` : YOU)
const named = (p: PieceFact): string => `"${p.title}"`
const plural = (n: number, one: string, many = one + 's'): string => `${n} ${n === 1 ? one : many}`

// What a stage still waits for; null: every need is met.
export function whyWaiting(stage: Stage, f: StageFacts): Waiting | null {
  const wait = (on: string, missing: string[], o: { card?: string | null; blocked?: boolean } = {}): Waiting => ({ on, missing, card: o.card ?? null, blocked: o.blocked ?? false })
  const built = f.pieces.filter((p) => p.builds)
  switch (stage.kind) {
    case 'requirement': {
      if (f.requirementSigned) return null
      const c = f.requirementCard
      if (c?.state === 'waiting') return wait(YOU, [`The requirement card ${c.id} waits for your approval.`], { card: c.id })
      if (c) return wait(LEAD, [`You asked for a change on ${c.id}. The lead posts a new version of the requirement.`])
      return wait(LEAD, ['No requirement is posted yet. The lead posts what done means.'])
    }
    case 'build': {
      const mine = f.pieces.filter((p) => p.role === stage.role)
      if (!mine.length) {
        if (f.splitCard) return wait(YOU, [`The split ${f.splitCard} waits for your approval. It starts one session per piece.`], { card: f.splitCard })
        return wait(LEAD, [`No ${stage.role} has a piece yet. The lead proposes the split.`])
      }
      const open = mine.filter((p) => !p.handedOver)
      return open.length ? wait(the(stage.role), open.map((p) => `${named(p)} is not handed over yet.`)) : null
    }
    case 'gate': {
      if (!built.length) return wait(LEAD, ['There is no piece to check yet.'])
      const unknown = built.filter((p) => f.gate[p.session] == null)
      if (unknown.length) return wait(APP, unknown.map((p) => `The gate on ${named(p)} is not known.`), { blocked: true })
      const unset = built.filter((p) => f.gate[p.session] === 'not set')
      const unsigned = built.filter((p) => f.gate[p.session] === 'not signed')
      // No checks set up, or checks nobody signed: the lead proposes them as one card, and only your approval saves them.
      const noCard = [...unset, ...unsigned]
      const card = noCard.map((p) => f.gateCard?.[p.session]).find((c) => c)
      const pieces = noCard.map(named).join(', ')
      if (card) return wait(YOU, [`The gate card ${card} waits for your approval: the checks for the repo of ${pieces}.`], { card })
      if (unset.length) return wait(LEAD, [`No checks are set up for the repo of ${unset.map(named).join(', ')}, so the gate cannot run. The lead proposes them as one card for you to approve.`])
      if (unsigned.length) return wait(LEAD, [`The checks for the repo of ${unsigned.map(named).join(', ')} were set or changed outside a card you signed, so their result does not count. The lead proposes them as one card for you to approve.`])
      const say: Record<Exclude<GateState, 'green' | 'not set' | 'not signed'>, (p: PieceFact) => string> = {
        red: (p) => `The checks fail on ${named(p)}.`,
        stale: (p) => `${named(p)} changed after its checks ran. They must run on its current commit.`,
        'not run': (p) => `The checks have not run on ${named(p)} yet.`
      }
      const open = built.filter((p) => f.gate[p.session] !== 'green')
      return open.length ? wait(the(open[0].role), open.map((p) => say[f.gate[p.session] as 'red' | 'stale' | 'not run'](p))) : null
    }
    case 'review': {
      if (!built.length) return wait(LEAD, ['There is no piece to review yet.'])
      const unknown = built.filter((p) => f.findings[p.session] == null)
      if (unknown.length) return wait(APP, unknown.map((p) => `The findings on ${named(p)} are not known.`), { blocked: true })
      const open = built.filter((p) => f.findings[p.session]! > 0)
      if (open.length) return wait(the(open[0].role), open.map((p) => `${named(p)} has ${plural(f.findings[p.session]!, 'open finding')}.`))
      const unpassed = built.filter((p) => !f.passed.includes(p.session))
      return unpassed.length ? wait(the(stage.role), unpassed.map((p) => `${named(p)} is not passed yet.`)) : null
    }
    case 'verify': {
      if (!f.criteria) return wait(LEAD, ['There is no signed requirement to verify against.'])
      const cases = (ids: number[]): string => ids.map((i) => `#${i}`).join(', ')
      const notMet = f.criteria.filter((c) => c.state === 'not met')
      // A failing case is the team's to fix: the lead sends it back to whoever built it.
      if (notMet.length) return wait(LEAD, notMet.map((c) => `Criterion ${c.idx} is not met: ${cases(c.failing)} ${c.failing.length === 1 ? 'fails' : 'fail'}.`))
      const open = f.criteria.filter((c) => c.state === 'not verified' && !c.accepted)
      if (!open.length) return null
      if (f.unverifiedCard) return wait(YOU, [`${f.unverifiedCard} asks you to accept ${plural(open.length, 'criterion', 'criteria')} as not verified.`], { card: f.unverifiedCard })
      return wait(the(stage.role), open.map((c) => {
        if (!c.cases) return `Criterion ${c.idx} has no test case tied to it.`
        const parts = [c.waiting.length ? `${cases(c.waiting)} ${c.waiting.length === 1 ? 'is' : 'are'} not checked yet` : '', c.builderChecked.length ? `${cases(c.builderChecked)} ${c.builderChecked.length === 1 ? 'passes' : 'pass'} but only the session that built it checked` : '']
        return `Criterion ${c.idx} is not verified: ${parts.filter(Boolean).join('; ')}.`
      }))
    }
    case 'result': {
      if (f.resultAccepted) return null
      const c = f.resultCard
      if (c?.state === 'waiting') return wait(YOU, [`The result card ${c.id} waits for you.`], { card: c.id })
      if (c) return wait(LEAD, [`You sent the result ${c.id} back. The lead continues, then delivers again.`])
      return wait(LEAD, ['The result is not delivered yet. The lead posts the result card.'])
    }
  }
}

// Where a job stands: the first stage, in order, that still waits for something; null: every stage is met.
export function nextStage(stages: Stage[], f: StageFacts): Stage | null {
  return stages.find((s) => whyWaiting(s, f) !== null) ?? null
}

// What was seen that meets a stage, for the job's log.
export function observed(stage: Stage, f: StageFacts): string {
  const built = f.pieces.filter((p) => p.builds)
  switch (stage.kind) {
    case 'requirement': return 'the requirement is signed'
    case 'build': return `${plural(f.pieces.filter((p) => p.role === stage.role).length, 'piece')} handed over`
    case 'gate': return `checks green on ${plural(built.length, 'piece')}`
    case 'review': return `no open finding, ${plural(built.length, 'piece')} passed`
    case 'verify': {
      const accepted = (f.criteria ?? []).filter((c) => c.state !== 'met' && c.accepted).length
      return `${plural((f.criteria ?? []).filter((c) => c.state === 'met').length, 'criterion', 'criteria')} met${accepted ? `, ${accepted} accepted by you as not verified` : ''}`
    }
    case 'result': return 'you accepted the result'
  }
}

// ---- what to run next ---------------------------------------------------------------------------------------------
// The caller: role null is the lead. ticket: the job's ticket, for the commands.
export type Caller = { session: string; role: string | null; ticket: string }
const number = (card: string): string => card.split('/')[1] ?? card

// The next command for the calling session, given where the job stands. One line; says so when it has nothing to do.
export function nextStep(stage: Stage | null, f: StageFacts, who: Caller): string {
  if (!stage) return 'Nothing: the job is done.'
  const w = whyWaiting(stage, f)!
  const idle = `Nothing for you now: it waits on ${w.on}.`
  const waitCard = (card: string): string => `signoff wait --ticket ${who.ticket} --id ${number(card)}`
  const mine = f.pieces.find((p) => p.session === who.session)
  if (who.role === null) {
    if (w.on === YOU && w.card) return `${waitCard(w.card)}   (only the user answers it)`
    switch (stage.kind) {
      case 'requirement': return `signoff require --ticket ${who.ticket} --id D<n> --goal "..." --criterion "..." [--criterion "..."]${f.requirementCard ? '   (a new --id: a new version)' : ''}`
      case 'build': return w.on === LEAD ? `signoff split --ticket ${who.ticket} --id D<n> --piece "Title :: what to do" [--piece ...]` : 'signoff wait   (the pieces report to you as board messages)'
      case 'verify':
        if (w.on === LEAD && f.criteria) return 'Send the failing cases back to whoever built them (their fix is handed over again), then: signoff wait'
        return `signoff wait   (or, for a criterion nobody can verify: signoff job unverified --ticket ${who.ticket} --id D<n> --criterion N --reason "...")`
      case 'result': return `signoff deliver --ticket ${who.ticket} --id D<n> --built-file <file>${f.resultCard ? '   (a new --id: a new result card)' : ''}`
      case 'gate':
        // No checks set up: read what the repo names, then put them to the user as one card.
        if (w.on === LEAD && f.pieces.some((p) => p.builds && (f.gate[p.session] === 'not set' || f.gate[p.session] === 'not signed'))) return `signoff gate suggest   (the repo's own checks, each with the place that names it), then: signoff gate propose --ticket ${who.ticket} --id D<n> --command "label :: command" --found "label :: path:line" [--command ... --found ...]`
        break
    }
    return w.blocked ? `Nothing you can run: it waits on ${w.on}. Tell the user.` : 'signoff wait   (the team reports to you as board messages)'
  }
  if (w.on !== `the ${who.role}`) return idle
  if (stage.kind === 'build') return mine && !mine.handedOver ? 'Finish your piece, then: signoff done --summary "<what you did>"' : idle
  if (stage.kind === 'gate') return mine && f.gate[mine.session] !== 'green' ? 'Make the checks pass on your branch, commit, then: signoff done --summary "<what you fixed>"' : idle
  if (stage.kind === 'review') {
    if (mine?.builds) return f.findings[mine.session]! > 0 ? 'Fix the open findings on your piece, commit, then: signoff done --summary "<what you fixed>"' : idle
    const next = f.pieces.find((p) => p.builds && !f.passed.includes(p.session))
    return next ? `Review ${named(next)}; when it is good: signoff pass --of ${next.session} --summary "<why>"` : idle
  }
  if (stage.kind === 'verify') return 'signoff requirement   (lists each criterion and its cases), then check each case yourself: signoff test set --idx N --status pass|fail --evidence "<what you ran and saw>"'
  return idle
}

// ---- risk and review lenses -----------------------------------------------------------------------------------------
// Risk comes from the sensitive rules matched on the pieces' diffs (shared/sensitive.ts), never from a model's view.
// A lens is an instruction for the one reviewer, not another session.
export type Lens = 'code' | 'security' | 'data'
const SECURITY_AREAS: readonly Area[] = ['auth', 'secrets', 'money', 'personal', 'api']
export function reviewLensesOf(areas: Area[]): Lens[] {
  return ['code', ...(areas.some((a) => SECURITY_AREAS.includes(a)) ? ['security' as const] : []), ...(areas.includes('migration') ? ['data' as const] : [])]
}
export const LENS_TEXT: Record<Lens, string> = {
  code: 'Code: does the diff do what the requirement says, and only that? Read every changed line; check error paths, names and tests that would fail without the change.',
  security: 'Security: who can call this and with what input? Check access rules, secrets in code or logs, amounts and their rounding, personal data stored or returned, and any change a caller of a public API would notice.',
  data: 'Data: can the migration run on a table with rows, be run twice, and be undone? Check locks on large tables, defaults for old rows, and code that runs before and after it.'
}
// What the reviewer is told for a job with these risk areas.
export function lensLines(areas: Area[], names: Partial<Record<Area, string>> = {}): string[] {
  const lenses = reviewLensesOf(areas)
  return [
    areas.length ? `This change touches: ${areas.map((a) => names[a] ?? a).join(', ')} (matched by the sensitive rules on the diff). Review it through ${lenses.length} lenses:` : 'No sensitive area matched on the diff. Review it through one lens:',
    ...lenses.map((l) => `- ${LENS_TEXT[l]}`)
  ]
}

// ---- briefs (told to sessions; the lead wires them into the team brief) -----------------------------------------
// What the verifier of a job is told.
export function verifierBrief(p: { ticket: string; lead: string; builders: string[] }): string[] {
  return [
    `You verify ${p.ticket}. You did not build it, and you never edit code.`,
    'Read what was asked: signoff requirement   (each criterion, its test cases and where each stands).',
    `For each criterion, check it against the code and the tests yourself. A case the ${p.builders.join(' or ') || 'builder'} marked as passing does not count until you have checked it.`,
    'Record each case you checked: signoff test set --idx N --status pass|fail --evidence "<what you ran or read, and what you saw>".',
    'A criterion with no case: add one and tie it, signoff test add --title "..." --criterion N, then check it.',
    `Never mark a case you did not run or read. When every criterion is checked, tell the lead (${p.lead}): signoff done --summary "<what is met, what is not>".`
  ]
}

// What the lead of a job is told about its stages.
export function stagesBrief(name: string, stages: Stage[]): string[] {
  return [
    `## This is a factory job: ${name}`,
    'The work moves through these stages, in order:',
    ...stages.map((s, i) => `${i + 1}. ${STAGE_NAMES[s.kind]}: ${stageNeeds(s)}${s.note ? ` ${s.note}` : ''}`),
    'Signoff AI works out the stage from what is recorded: the signed requirement, each hand-over, the checks, the findings, the test cases, the accepted result. Nobody can mark a stage done.',
    'Run signoff job at any time, and first thing after a restart: it says where the job stands, what it waits for, and what you run next.'
  ]
}
