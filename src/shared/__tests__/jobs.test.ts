// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import Database from 'better-sqlite3'
import { randomBytes } from 'crypto'
import { mkdtempSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { beforeEach, describe, expect, it } from 'vitest'
import { Signer } from '../../main/signer'
import { openStore, SCHEMA_VERSION, type Store } from '../../main/store'
import { UNDO_V43 } from '../../main/store/__tests__/undo'
import { BUILT_IN, getWorkflow, saveWorkflow, stagesOf } from '../../main/workflows'
import { whyNotSelfAnswer } from '../autonomy'
import { answer, pendingMessages, popMessages, setRemoved, touchSession, withdraw } from '../board'
import { postResult, type Delivery } from '../delivery'
import type { GateState } from '../factory'
import { applyGateSetup, postGateSetup } from '../gate-setup'
import { cardsToCheck, eventLines, gatherFacts, getJob, jobBrief, jobEvents, jobLines, jobOf, jobReportLines, jobsWaitingForGate, jobView, observeJob, openJob, postUnverified, recordRisk, reviewerLensLines, stageNamesOf, startJob, startMissingJobs, stopJob, stripOf, verifierBriefFor, whyNoJob, type FactProviders, type FactSources, type Job } from '../jobs'
import { postRequirement, signedRequirement, tieCase } from '../requirement'
import { addedLines, match, SUGGESTED } from '../sensitive'
import { settle } from '../stale'
import { finishPiece as finishOnGate, gateApplies, leadWith, passPiece as passOnGate, proposeSplit, teamBrief } from '../team'
import { gateRuns, recordGateRun, type GateFact, type GateRun } from '../gate'
import { addFinding, sendFindings } from '../review-findings'
import { setGateCommands } from '../../main/runs'
import { addCase, setCase } from '../testplan'

// SIGNOFF-62, step 3: jobs against a real store. The stage is worked out from what the store holds. Most tests set the
// gate and the findings through stand-in providers; "facts that are not known never pass" reads the review loop's rows.
let db: Store
const signer = new Signer(randomBytes(32))
const yours = (id: string): boolean => signer.who(db, 'decision', id) === 'user'
// You answer a card in the app: saved and signed in one go (main/ipc-board.ts board:answer).
const inApp = (id: string, text: string): void => db.transaction(() => { answer(db, id, text, 'board'); signer.sign(db, 'decision', id, 'window') })()
// The gate lane's facts, as a test sets them.
let gate: Record<string, GateState>
let findings: Record<string, number>
const standIn: FactProviders = { gate: (_db, p) => gate[p.session] ?? null, findings: (_db, p) => findings[p.session] ?? null }
const src = (): FactSources => ({ signed: yours, providers: standIn })

// The review loop's part of a hand-over (shared/gate.ts): the app ran the piece's gate on its commit and it passed.
// A role that reads only has no gate.
const SHA = 'c0ffee1'
const greenGate = (piece: string): GateFact | null => {
  if (!gateApplies(db, piece)) return null
  if (!gateRuns(db, piece).length) recordGateRun(db, { session_id: piece, repo: '/repo', sha: SHA, label: 'test', command: 'npm test', status: 'passed', output: '', started_at: 't', ended_at: 't' })
  return { state: 'green', sha: SHA, commands: ['test'] }
}
// The repo's gate on a card you signed (shared/gate-setup.ts): what makes a green gate count for a job.
let gateCards = 0
const signedGate = (repo: string): void => {
  const id = postGateSetup(db, { ticket: 'ABC-12', number: `D${60 + ++gateCards}`, session: 'lead', repo, commands: ['test :: npm test'], found: ['test :: package.json:1'] }, () => null)
  inApp(id, 'Approve')
  applyGateSetup(db, id, { signed: yours, sourceProblem: () => null, waitingJobs: () => [] })
}
const finishPiece = (store: Store, piece: string, summary: string): string[] => finishOnGate(store, piece, summary, greenGate(piece))
const passPiece = (store: Store, reviewer: string, piece: string, summary: string): string => passOnGate(store, reviewer, piece, summary, greenGate(piece))

const lead = (workflow: string | null, id = 'lead', ticket: string | null = 'ABC-12'): void => {
  touchSession(db, id, { cwd: '/repo', title: 'Gift cards', via: 'chat', branch: 'ABC-12-gift-cards', ...(ticket ? { ticket } : {}) })
  db.prepare('UPDATE sessions SET workflow = ? WHERE id = ?').run(workflow, id)
}
// A team member, as main/teams.ts makes it when you approve a split.
const member = (id: string, role: string, title = id, of = 'lead'): void => {
  touchSession(db, id, { cwd: `/repo-${id}`, title, via: 'chat', branch: `ABC-12-${id}`, ticket: 'ABC-12' })
  db.prepare('UPDATE sessions SET parent_id = ?, role = ? WHERE id = ?').run(of, role, id)
}
const requirement = (number = 'D1', criteria = ['A valid card lowers the total']): string =>
  postRequirement(db, { ticket: 'ABC-12', number, session: 'lead', goal: 'Customers can pay with a gift card', criteria }).decision
// A test case for criterion `n`, with its status recorded by a session (or by you: session null).
const checked = (n: number, status: 'pass' | 'fail', session: string | null): number => {
  const signed = signedRequirement(db, 'ABC-12', yours)!
  const c = addCase(db, 'ABC-12', { title: `criterion ${n} holds` })
  tieCase(db, 'ABC-12', c.idx, n, signed)
  setCase(db, 'ABC-12', c.idx, { status, by: session ? 'claude' : 'you', session, evidence: 'ran it' })
  return c.idx
}
const DELIVERY: Delivery = { markdown: '# Result: ABC-12\n', verdict: { line: 'The one criterion is met', criteria: 1, met: 1, notVerified: 0, notMet: 0 }, criteria: [], notVerified: [] }
const deliver = (number = 'D9', version = 1): string => postResult(db, { ticket: 'ABC-12', number, session: 'lead', version, built: '- [inferred] gift cards', delivery: DELIVERY })
const start = (workflow = 'feature'): Job => { lead(workflow); return startJob(db, 'lead', 'session lead')! }
const see = (job: Job): string => { const v = observeJob(db, job.id, src()); return `${v.current?.id ?? '-'} ${v.state}` }
const log = (job: Job): string[] => jobEvents(db, job.id).map((e) => `${e.stage} ${e.event}`)

beforeEach(() => {
  db = openStore(join(mkdtempSync(join(tmpdir(), 'jobs-')), 'board.db'))
  gate = {}
  findings = {}
})

describe('a setup without stages runs as before: no job', () => {
  it('the three older built-ins carry no stages, and leading one starts nothing', () => {
    for (const id of ['solo', 'implement-review', 'parallel']) {
      expect([id, 'stages' in getWorkflow(db, id), stagesOf(getWorkflow(db, id))]).toEqual([id, false, null])
      lead(id === 'solo' ? null : id, `lead-${id}`, `ABC-${id.length}`)
      expect([startJob(db, `lead-${id}`, 'session x'), whyNoJob(db, `lead-${id}`, id), jobBrief(db, `lead-${id}`)]).toEqual([null, null, []])
    }
    expect(startMissingJobs(db)).toEqual([])
    expect(db.prepare('SELECT count(*) AS n FROM jobs').get()).toEqual({ n: 0 })
  })
  it('a whole Implement + review round writes no job row, no job event and no extra message', () => {
    lead(null)
    const brief = leadWith(db, 'lead', 'implement-review')
    expect(brief).toEqual(teamBrief(db, 'lead'))
    expect(brief[0]).toBe('## Your team: Implement + review (1 implementer + 1 reviewer)')
    expect(brief).toHaveLength(6)
    proposeSplit(db, { session: 'lead', ticket: 'ABC-12', number: 'D2', pieces: [{ title: 'API', task: 'add it' }] })
    member('imp', 'implementer', 'API')
    member('rev', 'reviewer')
    finishPiece(db, 'imp', 'done')
    passPiece(db, 'rev', 'imp', 'good')
    expect(startMissingJobs(db)).toEqual([])
    expect([db.prepare('SELECT count(*) AS n FROM jobs').get(), db.prepare('SELECT count(*) AS n FROM job_events').get(), jobOf(db, 'ABC-12')]).toEqual([{ n: 0 }, { n: 0 }, null])
    expect(pendingMessages(db, 'lead').map((m) => m.text.split(':')[0])).toEqual(['implementer "API" (imp) finished on branch ABC-12-imp in /repo-imp', 'reviewer passed implementer "API" (imp)'])
    expect([verifierBriefFor(db, 'rev'), reviewerLensLines(db, 'rev')]).toEqual([[], []])
  })
})

describe('starting a job', () => {
  it('a lead of a setup with stages, with a ticket: the job starts at the first stage and says who started it', () => {
    const job = start()
    expect(job).toMatchObject({ id: 'ABC-12/J1', ticket: 'ABC-12', workflow: 'feature', lead_session: 'lead', stage: 'requirement', state: 'running', riskAreas: [] })
    expect(jobEvents(db, job.id).map((e) => [e.stage, e.event, e.by, e.detail])).toEqual([['requirement', 'started', 'session lead', 'Feature, led by "Gift cards" (lead)']])
  })
  it('no ticket yet: nothing starts; once the session has one, the app starts it', () => {
    lead('feature', 'lead', null)
    expect([startJob(db, 'lead', 'session lead'), startMissingJobs(db)]).toEqual([null, []])
    touchSession(db, 'lead', { ticket: 'abc-12' })
    expect(startMissingJobs(db).map((j) => [j.id, j.ticket])).toEqual([['ABC-12/J1', 'ABC-12']])
    expect(jobEvents(db, 'ABC-12/J1')[0].by).toBe('app')
    expect(startMissingJobs(db)).toEqual([])
  })
  it('a team member never starts one, whatever its setup says', () => {
    lead('feature')
    member('imp', 'implementer')
    db.prepare("UPDATE sessions SET workflow = 'feature' WHERE id = 'imp'").run()
    expect(startJob(db, 'imp', 'session imp')).toBeNull()
  })
  it('one job per ticket: the same lead gets the same job, another lead is refused, and the store refuses a second row', () => {
    const job = start()
    expect(startJob(db, 'lead', 'session lead')).toEqual(job)
    lead('bug-fix', 'other')
    const refusal = 'ABC-12 already has a job (Feature, led by "Gift cards" lead): one job per ticket. That session leads it; signoff job shows where it stands'
    expect(whyNoJob(db, 'other', 'bug-fix')).toBe(refusal)
    expect(() => startJob(db, 'other', 'session other')).toThrow(refusal)
    expect(startMissingJobs(db)).toEqual([])
    expect(() => db.prepare("INSERT INTO jobs (id, ticket, workflow, lead_session, stage, state, created_at, updated_at) VALUES ('x', 'ABC-12', 'feature', 'other', 'result', 'running', 't', 't')").run()).toThrow(/UNIQUE constraint failed: jobs.ticket/)
    expect(db.prepare('SELECT count(*) AS n FROM jobs').get()).toEqual({ n: 1 })
  })
  it('the same lead on another setup: the old job stops and the new one starts; an ended job is kept ended', () => {
    const first = start()
    db.prepare("UPDATE sessions SET workflow = 'bug-fix' WHERE id = 'lead'").run()
    const second = startJob(db, 'lead', 'session lead')!
    expect([getJob(db, first.id)!.state, second.id, second.workflow, openJob(db, 'ABC-12')!.id]).toEqual(['stopped', 'ABC-12/J2', 'bug-fix', 'ABC-12/J2'])
    expect(jobEvents(db, first.id).at(-1)).toMatchObject({ event: 'stopped', by: 'session lead', detail: 'the lead now runs Bug fix' })
    stopJob(db, second.id, 'user', 'stopped in the app')
    expect(startMissingJobs(db)).toEqual([])
    expect(startJob(db, 'lead', 'session lead')!.id).toBe('ABC-12/J3')
    expect(() => stopJob(db, second.id, 'user', 'again')).toThrow('ABC-12/J2 is already stopped')
  })
})

describe('the app works out the stage; nobody sets it', () => {
  it('no function that changes a job takes a stage or a state', () => {
    // startJob(db, session, by), stopJob(db, id, by, why), observeJob(db, id, sources), recordRisk(db, id, hits).
    expect([startJob.length, stopJob.length, observeJob.length, recordRisk.length]).toEqual([3, 4, 3, 3])
  })
  it('a row tampered to a later stage is not believed: the view is worked out, and the app writes back what it sees', () => {
    const job = start()
    expect(see(job)).toBe('requirement running')
    db.prepare("UPDATE jobs SET stage = 'result', state = 'done' WHERE id = ?").run(job.id)
    // done is an end state the app does not look at again, so a forged "done" must not come from a session at all:
    // sessions reach the store only through signoff commands, and none writes jobs (cli test). Forged "running":
    db.prepare("UPDATE jobs SET stage = 'result', state = 'running' WHERE id = ?").run(job.id)
    expect(jobView(db, getJob(db, job.id)!, src())).toMatchObject({ current: { id: 'requirement' }, state: 'running' })
    expect(see(job)).toBe('requirement running')
    expect(getJob(db, job.id)).toMatchObject({ stage: 'requirement', state: 'running' })
    expect(jobEvents(db, job.id).at(-2)).toMatchObject({ stage: 'requirement', event: 'stage', detail: 'back from Result: No requirement is posted yet. The lead posts what done means.' })
  })
  it('the log is append-only: a row cannot be changed', () => {
    const job = start()
    expect(() => db.prepare("UPDATE job_events SET detail = 'x' WHERE job = ?").run(job.id)).toThrow('job_events is append-only')
  })
  it('a requirement card that only reads answered, or one a session settled, does not move the job', () => {
    const job = start()
    const card = requirement()
    expect(see(job)).toBe('requirement waiting_for_you')
    // The row says answered, but nobody signed it.
    answer(db, card, 'Approve', 'board')
    expect(see(job)).toBe('requirement running')
    // The session cannot answer or settle it itself.
    const rule = { chatSettledNeedsCard: true, fallback: { mode: 'full' as const, items: [], plan: false }, signed: yours }
    expect(whyNotSelfAnswer(db, 'lead', card, { ...rule, how: 'answer' })?.why).toBe('only the user approves a requirement')
    // Settled "in the chat" anyway (a row written past the command's check): still nobody's signature, so nothing moves.
    settle(db, card, 'lead', 'Approve', true)
    expect(db.prepare('SELECT status, answered_by FROM decisions WHERE id = ?').get(card)).toEqual({ status: 'applied', answered_by: 'chat' })
    expect(see(job)).toBe('requirement running')
    expect(getJob(db, job.id)).toMatchObject({ stage: 'requirement', state: 'running' })
  })
  it('the accept-as-not-verified card is an approval: a session cannot answer it, and an unsigned answer does not count', () => {
    const job = start()
    inApp(requirement('D1', ['Works on a real card reader', 'An expired card is refused']), 'Approve')
    member('imp', 'implementer', 'API'); member('rev', 'reviewer'); member('ver', 'verifier')
    finishPiece(db, 'imp', 'built'); gate.imp = 'green'; findings.imp = 0; passPiece(db, 'rev', 'imp', 'good')
    checked(2, 'pass', 'ver')
    expect(see(job)).toBe('verify running')
    const signed = signedRequirement(db, 'ABC-12', yours)!
    const card = postUnverified(db, { ticket: 'ABC-12', number: 'D5', session: 'lead', criteria: [1], reason: 'needs the shop\'s card reader', signed })
    expect(db.prepare('SELECT kind, action, item, question FROM decisions WHERE id = ?').get(card)).toEqual({ kind: 'unverified', action: 'consent', item: '{"plan":"ABC-12","version":1,"criteria":[1]}', question: 'Accept criterion 1 of ABC-12 as not verified?' })
    expect(see(job)).toBe('verify waiting_for_you')
    expect(whyNotSelfAnswer(db, 'lead', card, { how: 'answer', chatSettledNeedsCard: true, fallback: { mode: 'full', items: [], plan: false }, signed: yours })?.why).toBe('only the user approves or declines an action')
    answer(db, card, 'Approve', 'board')
    expect(see(job)).toBe('verify running')
    signer.sign(db, 'decision', card, 'window')
    expect(see(job)).toBe('result running')
    expect(cardsToCheck(db, 'ABC-12')).toEqual(['ABC-12/D1', 'ABC-12/D5'])
  })
  it('the accept card is refused for a criterion with a failing case, an unknown criterion, or no reason', () => {
    start()
    inApp(requirement(), 'Approve')
    const signed = signedRequirement(db, 'ABC-12', yours)!
    checked(1, 'fail', 'lead')
    const post = (criteria: number[], reason = 'no device'): string => postUnverified(db, { ticket: 'ABC-12', number: 'D5', session: 'lead', criteria, reason, signed })
    expect(() => post([1])).toThrow('criterion 1 has a failing test case: it is not met')
    expect(() => post([3])).toThrow('criterion 3 is not in the signed requirement of ABC-12 (version 1 has 1 to 1)')
    expect(() => post([1], ' ')).toThrow('say why nobody can verify it')
  })
})

describe('facts that are not known never pass', () => {
  // The gate and the findings as shipped: read from the review loop's rows (shared/gate.ts, shared/review-findings.ts).
  const sealedByApp = (run: GateRun): boolean => run.sha === SHA
  it('a green hand-over counts only when the app vouches for its gate runs', () => {
    const job = start()
    inApp(requirement(), 'Approve')
    member('imp', 'implementer', 'API'); member('rev', 'reviewer')
    expect(observeJob(db, job.id, { signed: yours, sealed: sealedByApp }).waiting).toMatchObject({ missing: ['"API" is not handed over yet.'] })
    finishPiece(db, 'imp', 'built')
    // Nobody to vouch for the runs (no seal check given), or a seal that does not fit: not known, blocked on the app.
    for (const sealed of [undefined, (): boolean => false]) {
      const v = observeJob(db, job.id, { signed: yours, sealed })
      expect([v.current?.id, v.state, v.waiting]).toEqual(['gate', 'blocked', { on: 'the app', missing: ['The gate on "API" is not known.'], card: null, blocked: true }])
    }
    // The runs are the app's, but nobody signed this repo's gate: the result does not count, and the lead proposes it.
    const unsigned = observeJob(db, job.id, { signed: yours, sealed: sealedByApp })
    expect([unsigned.current?.id, unsigned.state, unsigned.waiting?.on, unsigned.waiting?.missing]).toEqual(['gate', 'running', 'the lead', ['The checks for the repo of "API" were set or changed outside a card you signed, so their result does not count. The lead proposes them as one card for you to approve.']])
    signedGate('/repo-imp')
    const v = observeJob(db, job.id, { signed: yours, sealed: sealedByApp })
    expect([v.current?.id, v.state]).toEqual(['review', 'running'])
    // The gate is changed in the store afterwards, by anything but a card: it stops counting again.
    setGateCommands(db, '/repo-imp', [{ label: 'test', command: 'true' }])
    expect(observeJob(db, job.id, { signed: yours, sealed: sealedByApp }).current?.id).toBe('gate')
  })
  it('a later commit whose gate failed is red, whatever was handed over before', () => {
    const job = start()
    inApp(requirement(), 'Approve')
    member('imp', 'implementer', 'API'); member('rev', 'reviewer')
    finishPiece(db, 'imp', 'built')
    recordGateRun(db, { session_id: 'imp', repo: '/repo', sha: 'bad5eed', label: 'test', command: 'npm test', status: 'failed', output: '1 failed', started_at: 't', ended_at: 't' })
    const v = observeJob(db, job.id, { signed: yours, sealed: sealedByApp })
    expect([v.current?.id, v.state]).toEqual(['gate', 'running'])
  })
  it('a finding that is open, fixed but not closed, or disputed keeps the job in review', () => {
    const job = start()
    inApp(requirement(), 'Approve')
    member('imp', 'implementer', 'API'); member('rev', 'reviewer')
    finishPiece(db, 'imp', 'built')
    signedGate('/repo-imp')
    addFinding(db, 'rev', { of: 'imp', at: 'app/cart.rb:12', text: 'rounds down', changed: ['app/cart.rb'] })
    sendFindings(db, 'rev', 'imp')
    const v = observeJob(db, job.id, { signed: yours, sealed: sealedByApp })
    expect([v.current?.id, v.waiting?.missing]).toEqual(['review', ['"API" has 1 open finding.']])
  })
})

describe('a job at its gate with no gate set for the repo', () => {
  // The gate as shipped, read from the review loop's rows. The implementer works in a worktree the app made.
  const REPO = '/work/shop_service'
  const real = (): FactSources => ({ signed: yours, sealed: () => true })
  const named = (): null => null // the place check reads files (main/gate-candidates.ts); not what is tested here
  const propose = (number: string, session = 'lead'): string =>
    postGateSetup(db, { ticket: 'ABC-12', number, session, repo: REPO, commands: ['test :: bin/rails test'], found: ['test :: bin/rails:1'] }, named)
  const atGate = (): Job => {
    const job = start()
    inApp(requirement(), 'Approve')
    member('imp', 'implementer', 'API'); member('rev', 'reviewer')
    db.prepare("UPDATE sessions SET cwd = '/work/worktrees/shop_service/ABC-12-api' WHERE id = 'imp'").run()
    observeJob(db, job.id, real())
    finishOnGate(db, 'imp', 'built', { state: 'not set', head: SHA })
    for (const s of ['lead', 'imp', 'rev']) popMessages(db, s)
    return job
  }

  it('waits on the lead, who is told once and reads the exact commands; nothing is blocked on you', () => {
    const job = atGate()
    const v = observeJob(db, job.id, real())
    expect([v.current?.id, v.state, v.waiting]).toEqual(['gate', 'running', { on: 'the lead', missing: ['No checks are set up for the repo of "API", so the gate cannot run. The lead proposes them as one card for you to approve.'], card: null, blocked: false }])
    observeJob(db, job.id, real())
    expect(popMessages(db, 'lead').map((m) => m.text)).toEqual(['The job for ABC-12 is at Gate and waits on the lead. No checks are set up for the repo of "API", so the gate cannot run. The lead proposes them as one card for you to approve. Run signoff job for what to do next.'])
    const lines = jobLines(db, v, 'lead')
    expect(lines.slice(-3)).toEqual([
      'Waits on the lead:', '- No checks are set up for the repo of "API", so the gate cannot run. The lead proposes them as one card for you to approve.',
      'Next for you (lead): signoff gate suggest   (the repo\'s own checks, each with the place that names it), then: signoff gate propose --ticket ABC-12 --id D<n> --command "label :: command" --found "label :: path:line" [--command ... --found ...]'
    ])
    expect(jobLines(db, v, 'imp').at(-1)).toBe('Next for you (implementer): Nothing for you now: it waits on the lead.')
    expect(jobsWaitingForGate(db, REPO, real())).toEqual([{ job: 'ABC-12/J1', lead: 'lead', pieces: ['API'] }])
    expect(jobsWaitingForGate(db, '/work/shop_admin', real())).toEqual([])
  })

  it('once the gate card is posted it waits on you, and the chip gets the card to open, whoever proposed it', () => {
    const job = atGate()
    touchSession(db, 'checks', { cwd: REPO, title: 'Set up checks', via: 'chat', ticket: 'CHECKS' })
    for (const [number, by] of [['D5', 'lead'], ['D6', 'checks']] as const) {
      const card = propose(number, by)
      const v = observeJob(db, job.id, real())
      expect([v.state, v.waiting]).toEqual(['waiting_for_you', { on: 'you', missing: [`The gate card ${card} waits for your approval: the checks for the repo of "API".`], card, blocked: false }])
      expect(stripOf(db, v, () => true).waits).toEqual({ on: 'you', lines: [`The gate card ${card} waits for your approval: the checks for the repo of "API".`], card })
      expect(jobLines(db, v, 'lead').at(-1)).toBe(`Next for you (lead): signoff wait --ticket ABC-12 --id ${number}   (only the user answers it)`)
    }
    // A gate card for another repo is not this job's.
    withdraw(db, 'ABC-12/D6', 'you', 'not now')
    postGateSetup(db, { ticket: 'ABC-12', number: 'D8', session: 'lead', repo: '/work/shop_admin', commands: ['test :: make test'], found: ['test :: Makefile:1'] }, named)
    expect(observeJob(db, job.id, real()).waiting?.on).toBe('the lead')
  })

  it('approved: the piece goes through the new gate with its next hand-over, and the lead hears it from the app', () => {
    const job = atGate()
    const card = propose('D5')
    const deps = { signed: yours, sourceProblem: named, waitingJobs: (repo: string) => jobsWaitingForGate(db, repo, real()) }
    // A card that only reads approved moves nothing: the gate is not saved, so the job still waits on you.
    db.prepare("UPDATE decisions SET status = 'answered', answer = 'Approve', answered_by = 'board' WHERE id = ?").run(card)
    expect(() => applyGateSetup(db, card, deps)).toThrow('only the user\'s own answer')
    expect(observeJob(db, job.id, real()).waiting?.on).toBe('the lead')
    db.prepare("UPDATE decisions SET status = 'open', answer = NULL, answered_by = NULL WHERE id = ?").run(card)
    popMessages(db, 'lead')
    const woken = db.transaction(() => { inApp(card, 'Approve'); return applyGateSetup(db, card, deps) })()
    expect(woken).toEqual(['lead'])
    expect(popMessages(db, 'lead').map((m) => m.text)).toEqual([
      'The user approved ABC-12/D5: Signoff AI saved 1 command as the gate of shop_service (test). It runs them on each piece\'s commit at signoff done. Change nothing else for this.',
      'The gate of shop_service is set (ABC-12/D5: test). Your job ABC-12/J1 waited for it. Each piece goes through it now: tell "API" to run signoff done again.'
    ])
    const v = observeJob(db, job.id, real())
    expect([v.current?.id, v.state, v.waiting]).toEqual(['gate', 'running', { on: 'the implementer', missing: ['The checks have not run on "API" yet.'], card: null, blocked: false }])
    expect(jobLines(db, v, 'imp').at(-1)).toBe('Next for you (implementer): Make the checks pass on your branch, commit, then: signoff done --summary "<what you fixed>"')
    expect(jobsWaitingForGate(db, REPO, real())).toEqual([])
    // Its next hand-over ran the gate: green, sealed by the app, and the job moves on.
    recordGateRun(db, { session_id: 'imp', repo: REPO, sha: 'feed123', label: 'test', command: 'bin/rails test', status: 'passed', output: '', started_at: 't', ended_at: 't' })
    finishOnGate(db, 'imp', 'checks pass', { state: 'green', sha: 'feed123', commands: ['test'] })
    expect(observeJob(db, job.id, real()).current?.id).toBe('review')
  })
})

describe('hand-overs and passes are read from what team.ts recorded', () => {
  it('a pass counts only after the piece\'s last hand-over, and only from a checker of this team', () => {
    const job = start()
    inApp(requirement(), 'Approve')
    member('imp', 'implementer', 'API'); member('rev', 'reviewer'); member('ver', 'verifier')
    const facts = (): { handed: boolean; passed: string[] } => { const f = gatherFacts(db, getJob(db, job.id)!, stagesOf(getWorkflow(db, 'feature'))!, src()).facts; return { handed: f.pieces[0].handedOver, passed: f.passed } }
    expect(facts()).toEqual({ handed: false, passed: [] })
    finishPiece(db, 'imp', 'built')
    expect(facts()).toEqual({ handed: true, passed: [] })
    passPiece(db, 'rev', 'imp', 'good')
    expect(facts()).toEqual({ handed: true, passed: ['imp'] })
    // Handed over again after a fix: the earlier pass was for the earlier work.
    finishPiece(db, 'imp', 'fixed a finding')
    expect(facts()).toEqual({ handed: true, passed: [] })
    // A message that only looks like a pass, from the implementer itself, is not one.
    db.prepare("INSERT INTO messages (id, session_id, text, by, created_at) VALUES ('forged', 'lead', 'reviewer passed implementer \"API\" (imp): fine', 'session imp', 't')").run()
    expect(facts()).toEqual({ handed: true, passed: [] })
    passPiece(db, 'rev', 'imp', 'good now')
    expect(facts()).toEqual({ handed: true, passed: ['imp'] })
  })
})

describe('verify: the builder\'s own check does not count', () => {
  const toVerify = (): Job => {
    const job = start()
    inApp(requirement(), 'Approve')
    member('imp', 'implementer', 'API'); member('rev', 'reviewer'); member('ver', 'verifier')
    finishPiece(db, 'imp', 'built'); gate.imp = 'green'; findings.imp = 0; passPiece(db, 'rev', 'imp', 'good')
    return job
  }
  it('a pass the implementer recorded keeps the criterion not verified; the verifier\'s check meets it', () => {
    const job = toVerify()
    const idx = checked(1, 'pass', 'imp')
    const v = observeJob(db, job.id, src())
    expect([v.current?.id, v.waiting?.on, v.waiting?.missing]).toEqual(['verify', 'the verifier', [`Criterion 1 is not verified: #${idx} passes but only the session that built it checked.`]])
    setCase(db, 'ABC-12', idx, { status: 'pass', by: 'claude', session: 'ver', evidence: 'ran the spec' })
    expect(see(job)).toBe('result running')
  })
  it('a pass the lead recorded, or one with no session on it, does not count either; yours does', () => {
    const job = toVerify()
    const idx = checked(1, 'pass', 'lead')
    expect(see(job)).toBe('verify running')
    db.prepare('UPDATE test_cases SET verified_session = NULL WHERE plan = ? AND idx = ?').run('ABC-12', idx)
    expect(see(job)).toBe('verify running')
    setCase(db, 'ABC-12', idx, { status: 'pass', by: 'you', session: null })
    expect(see(job)).toBe('result running')
  })
  it('the reviewer reads only and did not build, so its check counts; a failing case sends it back through the lead', () => {
    const job = toVerify()
    const idx = checked(1, 'pass', 'rev')
    expect(see(job)).toBe('result running')
    setCase(db, 'ABC-12', idx, { status: 'fail', by: 'claude', session: 'ver', evidence: 'total is wrong' })
    const v = observeJob(db, job.id, src())
    expect([v.current?.id, v.waiting?.on, v.waiting?.missing]).toEqual(['verify', 'the lead', [`Criterion 1 is not met: #${idx} fails.`]])
  })
  it('investigation: the investigators read only but they built the findings, so their own checks do not count', () => {
    const job = start('investigation')
    inApp(requirement('D1', ['The cause of the double charge is named, with file:line']), 'Approve')
    member('inv', 'investigator', 'Logs'); member('rev', 'reviewer')
    finishPiece(db, 'inv', 'found it')
    const idx = checked(1, 'pass', 'inv')
    expect(see(job)).toBe('verify running')
    setCase(db, 'ABC-12', idx, { status: 'pass', by: 'claude', session: 'rev', evidence: 'read app/charge.rb:40' })
    expect(see(job)).toBe('result running')
  })
})

describe('each built-in factory runs end to end on a store, and the log says what was seen', () => {
  // Every step a job takes, in order. After each the app looks: the stage and state it then sees are collected.
  const run = (id: string): { seen: string[]; job: Job } => {
    const w = BUILT_IN.find((x) => x.id === id)!
    const kinds = w.stages!.map((s) => s.kind)
    const builder = w.stages!.find((s) => s.kind === 'build')!.role!
    const verifier = w.stages!.find((s) => s.kind === 'verify')?.role
    const job = start(id)
    const seen = [see(job)]
    const card = requirement(); seen.push(see(job))
    inApp(card, 'Approve'); seen.push(see(job))
    for (const r of w.team) member(r.role === builder ? 'one' : r.role, r.role, r.role === builder ? 'Piece one' : r.role)
    seen.push(see(job))
    finishPiece(db, 'one', 'built'); seen.push(see(job))
    if (kinds.includes('gate')) { gate.one = 'green'; seen.push(see(job)) }
    if (kinds.includes('review')) { findings.one = 0; seen.push(see(job)); passPiece(db, 'reviewer', 'one', 'good'); seen.push(see(job)) }
    if (verifier) { checked(1, 'pass', verifier); seen.push(see(job)) }
    const result = deliver(); seen.push(see(job))
    inApp(result, 'Accept'); seen.push(see(job))
    return { seen, job }
  }
  it('feature', () => {
    const { seen, job } = run('feature')
    expect(seen).toEqual(['requirement running', 'requirement waiting_for_you', 'build running', 'build running', 'gate blocked', 'review blocked', 'review running', 'verify running', 'result running', 'result waiting_for_you', '- done'])
    expect(log(job)).toEqual([
      'requirement started', 'requirement waits', 'requirement waits', 'build stage', 'build waits', 'build waits', 'gate stage', 'gate waits', 'review stage', 'review waits', 'review waits',
      'verify stage', 'verify waits', 'result stage', 'result waits', 'result waits', 'result done'
    ])
    expect(jobEvents(db, job.id).filter((e) => e.event !== 'waits').map((e) => e.detail)).toEqual([
      'Feature, led by "Gift cards" (lead)', 'Requirement: the requirement is signed', 'Build: 1 piece handed over', 'Gate: checks green on 1 piece', 'Review: no open finding, 1 piece passed',
      'Verify: 1 criterion met', 'Result: you accepted the result'
    ])
    expect(jobEvents(db, job.id).every((e) => e.by === (e.event === 'started' ? 'session lead' : 'app'))).toBe(true)
    expect(getJob(db, job.id)).toMatchObject({ stage: 'result', state: 'done' })
  })
  it('bug-fix', () => {
    expect(run('bug-fix').seen).toEqual(['requirement running', 'requirement waiting_for_you', 'build running', 'build running', 'gate blocked', 'review blocked', 'review running', 'verify running', 'result running', 'result waiting_for_you', '- done'])
  })
  it('review-comments: no verify stage', () => {
    const { seen, job } = run('review-comments')
    expect(seen).toEqual(['requirement running', 'requirement waiting_for_you', 'build running', 'build running', 'gate blocked', 'review blocked', 'review running', 'result running', 'result waiting_for_you', '- done'])
    expect(log(job).filter((l) => !l.endsWith('waits'))).toEqual(['requirement started', 'build stage', 'gate stage', 'review stage', 'result stage', 'result done'])
  })
  it('refactor', () => {
    expect(run('refactor').seen).toEqual(['requirement running', 'requirement waiting_for_you', 'build running', 'build running', 'gate blocked', 'review blocked', 'review running', 'verify running', 'result running', 'result waiting_for_you', '- done'])
  })
  it('investigation: no gate, no review; the reviewer verifies', () => {
    const { seen, job } = run('investigation')
    expect(seen).toEqual(['requirement running', 'requirement waiting_for_you', 'build running', 'build running', 'verify running', 'result running', 'result waiting_for_you', '- done'])
    expect(log(job).filter((l) => !l.endsWith('waits'))).toEqual(['requirement started', 'build stage', 'verify stage', 'result stage', 'result done'])
  })
  it('looking again with nothing new writes nothing', () => {
    const job = start()
    see(job)
    const before = [jobEvents(db, job.id).length, getJob(db, job.id)!.updated_at, db.prepare('SELECT total_changes() AS n').get()]
    see(job); see(job)
    expect([jobEvents(db, job.id).length, getJob(db, job.id)!.updated_at, db.prepare('SELECT total_changes() AS n').get()]).toEqual(before)
  })
})

describe('what moves a job back, and what ends it', () => {
  const toResult = (): Job => {
    const job = start()
    inApp(requirement(), 'Approve')
    member('imp', 'implementer', 'API'); member('rev', 'reviewer'); member('ver', 'verifier')
    finishPiece(db, 'imp', 'built'); gate.imp = 'green'; findings.imp = 0; passPiece(db, 'rev', 'imp', 'good')
    checked(1, 'pass', 'ver')
    expect(see(job)).toBe('result running')
    return job
  }
  it('a gate that goes stale moves it back, and the log says from where and why', () => {
    const job = toResult()
    gate.imp = 'stale'
    expect(see(job)).toBe('gate running')
    expect(jobEvents(db, job.id).filter((e) => e.event === 'stage').at(-1)).toMatchObject({ stage: 'gate', detail: 'back from Result: "API" changed after its checks ran. They must run on its current commit.' })
  })
  it('a result sent back, one that only reads accepted, and one for an older requirement version do not finish it', () => {
    const job = toResult()
    const first = deliver('D9')
    inApp(first, 'Send back: the total is wrong for two cards')
    expect(see(job)).toBe('result running')
    const second = deliver('D10')
    answer(db, second, 'Accept', 'board')
    expect(see(job)).toBe('result running')
    // Signed by you in the app: now it counts.
    signer.sign(db, 'decision', second, 'window')
    expect(see(job)).toBe('- done')
  })
  it('a result accepted against an older requirement version does not count', () => {
    const job = toResult()
    inApp(requirement('D2', ['A valid card lowers the total', 'An expired card is refused']), 'Approve')
    const card = deliver('D9', 1)
    inApp(card, 'Accept')
    expect(see(job)).toBe('verify running')
  })
  it('a result accepted before this job started does not count for it', () => {
    const first = toResult()
    inApp(deliver('D9'), 'Accept')
    expect(see(first)).toBe('- done')
    db.prepare("UPDATE decisions SET created_at = '2020-01-01T00:00:00+00:00' WHERE id = 'ABC-12/D9'").run()
    const second = startJob(db, 'lead', 'session lead')!
    expect(second.id).toBe('ABC-12/J2')
    expect(see(second)).toBe('result running')
  })
  it('a done job is not looked at again; the lead leaving its setup, or being removed, stops a running one', () => {
    const done = toResult()
    inApp(deliver(), 'Accept')
    see(done)
    gate.imp = 'red'
    expect(see(done)).toBe('- done')
    const again = startJob(db, 'lead', 'session lead')!
    leadWith(db, 'lead', 'parallel')
    expect(see(again)).toBe('- stopped')
    expect(jobEvents(db, again.id).at(-1)).toMatchObject({ event: 'stopped', by: 'app', detail: 'its lead now runs Parallel build' })
    leadWith(db, 'lead', 'feature')
    const third = startJob(db, 'lead', 'session lead')!
    setRemoved(db, 'lead', true)
    expect(see(third)).toBe('- stopped')
    expect(jobEvents(db, third.id).at(-1)?.detail).toBe('its lead session was removed')
  })
  it('a custom setup that loses its stages mid-job: the job is blocked, not passed', () => {
    saveWorkflow(db, { id: 'mine', name: 'Mine', description: '', team: [{ role: 'implementer', count: 1, does: 'builds' }, { role: 'reviewer', count: 1, does: 'reads', readsOnly: true }], stages: [{ id: 'requirement', kind: 'requirement' }, { id: 'result', kind: 'result' }] })
    const job = start('mine')
    saveWorkflow(db, { id: 'mine', name: 'Mine', description: '', team: [] })
    const v = observeJob(db, job.id, src())
    expect([v.state, v.waiting?.missing]).toEqual(['blocked', ['The team setup mine is gone or has no stages now, so the job cannot move. Stop it, or restore the setup.']])
  })
})

describe('entering a stage tells the sessions it waits on, once', () => {
  it('the verifier hears when the job reaches verify; a second look tells nobody again', () => {
    const job = start()
    inApp(requirement(), 'Approve')
    member('imp', 'implementer', 'API'); member('rev', 'reviewer'); member('ver', 'verifier')
    finishPiece(db, 'imp', 'built'); gate.imp = 'green'; findings.imp = 0
    see(job)
    expect(pendingMessages(db, 'ver')).toEqual([])
    passPiece(db, 'rev', 'imp', 'good')
    see(job); see(job)
    expect(pendingMessages(db, 'ver').map((m) => [m.by, m.text])).toEqual([['board', 'The job for ABC-12 is at Verify and waits on the verifier. Criterion 1 has no test case tied to it. Run signoff job for what to do next.']])
    expect(pendingMessages(db, 'imp')).toEqual([])
  })
  it('a stage that waits on you or on the app tells no session', () => {
    const job = start()
    requirement()
    see(job)
    expect(pendingMessages(db, 'lead')).toEqual([])
  })
})

describe('risk: the sensitive rules on the diffs, never an opinion', () => {
  const PATCH = ['diff --git a/app/payments/refund.rb b/app/payments/refund.rb', '--- a/app/payments/refund.rb', '+++ b/app/payments/refund.rb', '@@ -1 +1,2 @@', ' class Refund', '+  ledger.debit(amount_cents)',
    'diff --git a/db/migrate/20261229_add_gift_cards.rb b/db/migrate/20261229_add_gift_cards.rb', '--- /dev/null', '+++ b/db/migrate/20261229_add_gift_cards.rb', '@@ -0,0 +1 @@', '+create_table :gift_cards'].join('\n')
  it('areas matched on a diff are recorded once, pick the lenses, and are told to the reviewer', () => {
    const job = start()
    member('rev', 'reviewer')
    const hits = match(SUGGESTED, ['app/payments/refund.rb', 'db/migrate/20261229_add_gift_cards.rb'], addedLines(PATCH))
    expect(recordRisk(db, job.id, hits)).toEqual(['money', 'migration'])
    expect(recordRisk(db, job.id, hits)).toEqual(['money', 'migration'])
    expect(jobEvents(db, job.id).filter((e) => e.event === 'risk').map((e) => e.detail)).toEqual(['Payments and money: app/payments/refund.rb, "ledger.debit(amount_cents)"; Database changes: db/migrate/20261229_add_gift_cards.rb'])
    const v = jobView(db, getJob(db, job.id)!, src())
    expect(v.lenses).toEqual(['code', 'security', 'data'])
    expect(reviewerLensLines(db, 'rev')[0]).toBe('This change touches: Payments and money, Database changes (matched by the sensitive rules on the diff). Review it through 3 lenses:')
    expect(reviewerLensLines(db, 'rev')).toHaveLength(4)
  })
  it('an area stays once matched; what Claude marks itself is not an area; a plain diff picks the code lens only', () => {
    const job = start()
    recordRisk(db, job.id, [{ area: 'auth', why: ['app/auth/login.rb'] }, { area: 'claude', why: ['a contract'] }])
    expect(recordRisk(db, job.id, [])).toEqual(['auth'])
    expect(recordRisk(db, job.id, [{ area: 'migration', why: ['db/schema.rb'] }])).toEqual(['auth', 'migration'])
    const plain = start('feature')
    expect(plain.id).toBe(job.id)
    lead('feature', 'lead2', 'ABC-13')
    const other = startJob(db, 'lead2', 'app')!
    expect(recordRisk(db, other.id, match(SUGGESTED, ['app/order.rb'], ['  def total']))).toEqual([])
    expect(jobView(db, other, src()).lenses).toEqual(['code'])
  })
})

describe('what a session reads', () => {
  it('signoff job: every stage, what the current one waits for, the risk, and the caller\'s next command', () => {
    const job = start()
    inApp(requirement(), 'Approve')
    member('imp', 'implementer', 'API'); member('rev', 'reviewer'); member('ver', 'verifier')
    recordRisk(db, job.id, [{ area: 'money', why: ['app/payments/refund.rb'] }])
    const view = observeJob(db, job.id, src())
    expect(jobLines(db, view, 'imp')).toEqual([
      'ABC-12/J1: Feature, running. Lead: "Gift cards" (lead).',
      '1. [done] Requirement',
      '2. [current] Build: Every implementer hands its piece over (signoff done).',
      '3. [to come] Gate: The repo\'s checks are green on each piece\'s current commit.',
      '4. [to come] Review: No finding is open, and the reviewer passed each piece.',
      '5. [to come] Verify: Every criterion is met, each case checked by the verifier, never by the session that built it.',
      '6. [to come] Result: You accept the result card.',
      'Waits on the implementer:',
      '- "API" is not handed over yet.',
      'Risk areas (sensitive rules matched on the diffs): Payments and money. Review lenses: code, security.',
      'Next for you (implementer): Finish your piece, then: signoff done --summary "<what you did>"'
    ])
    expect(jobLines(db, view, 'lead').at(-1)).toBe('Next for you (lead): signoff wait   (the pieces report to you as board messages)')
    expect(jobLines(db, view, 'ver').at(-1)).toBe('Next for you (verifier): Nothing for you now: it waits on the implementer.')
    touchSession(db, 'stranger', {})
    expect(jobLines(db, view, 'stranger').at(-1)).toBe('This session is not in the job\'s team, so there is nothing for it to run.')
  })
  it('a stopped job says how to run it again; the events print one per line', () => {
    const job = start()
    see(job)
    stopJob(db, job.id, 'user', 'stopped in the app')
    const view = jobView(db, getJob(db, job.id)!, src())
    expect([view.state, view.stages.map((s) => s.status), view.facts]).toEqual(['stopped', ['current', 'to come', 'to come', 'to come', 'to come', 'to come'], null])
    expect(jobLines(db, view, 'lead').at(-1)).toBe('Stopped: nothing moves. To run it again from where the facts stand: signoff team use --workflow feature')
    expect(eventLines(jobEvents(db, job.id)).map((l) => l.replace(/^\S+ \S+/, 'T'))).toEqual([
      'T  requirement  started  (session lead)  Feature, led by "Gift cards" (lead)',
      'T  requirement  waits  (app)  on the lead: No requirement is posted yet. The lead posts what done means.',
      'T  requirement  stopped  (user)  stopped in the app'
    ])
  })
  it('the briefs: the lead is told the stages, the verifier how to verify; other sessions nothing', () => {
    start('bug-fix')
    member('imp', 'implementer'); member('rev', 'reviewer'); member('ver', 'verifier')
    expect(jobBrief(db, 'lead')[0]).toBe('## This is a factory job: Bug fix')
    expect(jobBrief(db, 'lead').join('\n')).toMatch(/the failing case is reproduced by a test before the fix[\s\S]*signoff job/)
    expect([jobBrief(db, 'imp'), verifierBriefFor(db, 'imp'), verifierBriefFor(db, 'rev'), verifierBriefFor(db, 'lead')]).toEqual([[], [], [], []])
    expect(verifierBriefFor(db, 'ver')[0]).toBe('You verify ABC-12. You did not build it, and you never edit code.')
    expect(verifierBriefFor(db, 'ver').at(-1)).toMatch(/tell the lead \("Gift cards" lead\): signoff done/)
    expect(reviewerLensLines(db, 'rev')).toEqual(['No sensitive area matched on the diff. Review it through one lens:', expect.stringMatching(/^- Code: /)])
    expect(reviewerLensLines(db, 'ver')).toEqual([])
  })
  it('the report lines: each stage with its times and who it waited on', () => {
    const job = start()
    const card = requirement()
    see(job)
    inApp(card, 'Approve')
    see(job)
    member('imp', 'implementer', 'API'); member('rev', 'reviewer')
    see(job)
    recordRisk(db, job.id, [{ area: 'money', why: ['app/payments/refund.rb'] }])
    const lines = jobReportLines(getJob(db, job.id)!, jobEvents(db, job.id), stageNamesOf(db, job)).map((l) => l.replace(/\d{4}-\d\d-\d\d \d\d:\d\d/g, 'T'))
    expect(lines).toEqual([
      '- Job ABC-12/J1: started T, running',
      '- Requirement: T to T, waited on you',
      '- Build: T to now, waited on the lead, then the implementer',
      '- Risk areas: Payments and money; reviewed through: code, security'
    ])
  })
})

describe('the store', () => {
  it('an upgrade from version 40 adds the two tables and keeps the board; version 41 is the gate lane\'s', () => {
    const path = join(mkdtempSync(join(tmpdir(), 'jobs-v40-')), 'board.db')
    const first = openStore(path)
    touchSession(first, 's1', { ticket: 'ABC-12' })
    first.close()
    const old = new Database(path)
    old.exec(UNDO_V43)
    old.pragma('user_version = 42')
    expect(old.prepare("SELECT name FROM sqlite_master WHERE name IN ('jobs', 'job_events', 'job_events_append_only', 'jobs_one_per_ticket')").all()).toEqual([])
    old.close()
    const up = openStore(path)
    expect(up.pragma('user_version', { simple: true })).toBe(SCHEMA_VERSION)
    expect(SCHEMA_VERSION).toBeGreaterThanOrEqual(43)
    expect((up.prepare("SELECT name FROM sqlite_master WHERE name IN ('jobs', 'job_events', 'job_events_append_only', 'jobs_one_per_ticket') ORDER BY name").all() as { name: string }[]).map((r) => r.name)).toEqual(['job_events', 'job_events_append_only', 'jobs', 'jobs_one_per_ticket'])
    expect(up.prepare('SELECT id, ticket FROM sessions').all()).toEqual([{ id: 's1', ticket: 'ABC-12' }])
    expect((up.prepare("SELECT name FROM pragma_table_info('jobs')").all() as { name: string }[]).map((r) => r.name)).toEqual(['id', 'ticket', 'workflow', 'lead_session', 'stage', 'state', 'risk_areas', 'created_at', 'updated_at'])
    expect((up.prepare("SELECT name FROM pragma_table_info('job_events')").all() as { name: string }[]).map((r) => r.name)).toEqual(['id', 'job', 'at', 'stage', 'event', 'by', 'detail'])
    expect(() => up.prepare("INSERT INTO jobs (id, ticket, workflow, lead_session, stage, state, created_at, updated_at) VALUES ('x', 'T', 'w', 's', 'a', 'finished', 't', 't')").run()).toThrow(/CHECK constraint failed/)
  })
})
