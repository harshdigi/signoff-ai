// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { describe, expect, it } from 'vitest'
import { BUILT_IN } from '../../main/workflows'
import { checkStages, lensLines, nextStage, nextStep, observed, reviewLensesOf, stageNeeds, stagesBrief, verifierBrief, whyWaiting, type CriterionFact, type PieceFact, type Stage, type StageFacts } from '../factory'
import { AREAS, type Area } from '../sensitive'

// SIGNOFF-62, step 3: the pure stage rules. Facts in, stage out; nothing here takes a stage from a caller.
const stagesOf = (id: string): Stage[] => BUILT_IN.find((w) => w.id === id)!.stages!
const FEATURE = stagesOf('feature')
const stage = (kind: Stage['kind'], stages = FEATURE): Stage => stages.find((s) => s.kind === kind)!
const piece = (session: string, role = 'implementer', handedOver = true): PieceFact => ({ session, title: session.toUpperCase(), role, builds: role === 'implementer' || role === 'investigator', handedOver })
const criterion = (idx: number, state: CriterionFact['state'], o: Partial<CriterionFact> = {}): CriterionFact => ({ idx, text: `criterion ${idx}`, state, cases: 1, failing: [], waiting: [], builderChecked: [], accepted: false, ...o })
// Nothing has happened yet.
const NOTHING: StageFacts = { requirementSigned: false, requirementCard: null, splitCard: null, pieces: [], gate: {}, findings: {}, passed: [], criteria: null, unverifiedCard: null, resultAccepted: false, resultCard: null }
// Everything a feature job needs is there.
const ALL: StageFacts = {
  requirementSigned: true, requirementCard: null, splitCard: null,
  pieces: [piece('api'), piece('page'), piece('rev', 'reviewer', false), piece('ver', 'verifier', false)],
  gate: { api: 'green', page: 'green' }, findings: { api: 0, page: 0 }, passed: ['api', 'page'],
  criteria: [criterion(1, 'met'), criterion(2, 'met')], unverifiedCard: null, resultAccepted: true, resultCard: null
}
const at = (f: StageFacts, stages = FEATURE): string | null => nextStage(stages, f)?.id ?? null

describe('nextStage: the first stage whose needs the facts do not meet', () => {
  it('nothing recorded: the requirement; everything recorded: no stage is left', () => {
    expect([at(NOTHING), at(ALL)]).toEqual(['requirement', null])
  })
  it('one missing fact at a time puts the job in that fact\'s stage, whatever later stages say', () => {
    expect(at({ ...ALL, requirementSigned: false })).toBe('requirement')
    expect(at({ ...ALL, pieces: [piece('api'), piece('page', 'implementer', false)] })).toBe('build')
    expect(at({ ...ALL, gate: { api: 'green', page: 'red' } })).toBe('gate')
    expect(at({ ...ALL, findings: { api: 0, page: 1 } })).toBe('review')
    expect(at({ ...ALL, passed: ['api'] })).toBe('review')
    expect(at({ ...ALL, criteria: [criterion(1, 'met'), criterion(2, 'not verified')] })).toBe('verify')
    expect(at({ ...ALL, resultAccepted: false })).toBe('result')
  })
  it('a fact that turns false later moves the job back: the stage is never kept', () => {
    expect(at({ ...ALL, gate: { api: 'green', page: 'stale' } })).toBe('gate')
  })
  it('takes facts only: there is no argument that names a stage to move to', () => {
    expect(nextStage.length).toBe(2)
    expect(whyWaiting.length).toBe(2)
  })
})

describe('whyWaiting: exactly what is missing, and on whom', () => {
  it('requirement: not posted, waiting for you, turned down', () => {
    expect(whyWaiting(stage('requirement'), NOTHING)).toEqual({ on: 'the lead', missing: ['No requirement is posted yet. The lead posts what done means.'], card: null, blocked: false })
    expect(whyWaiting(stage('requirement'), { ...NOTHING, requirementCard: { id: 'ABC-12/D1', state: 'waiting' } })).toEqual({ on: 'you', missing: ['The requirement card ABC-12/D1 waits for your approval.'], card: 'ABC-12/D1', blocked: false })
    expect(whyWaiting(stage('requirement'), { ...NOTHING, requirementCard: { id: 'ABC-12/D1', state: 'turned down' } })).toEqual({ on: 'the lead', missing: ['You asked for a change on ABC-12/D1. The lead posts a new version of the requirement.'], card: null, blocked: false })
    expect(whyWaiting(stage('requirement'), ALL)).toBeNull()
  })
  it('build: no piece yet (the split, or you on its card), then each piece not handed over', () => {
    const f = { ...ALL, pieces: [] }
    expect(whyWaiting(stage('build'), f)).toEqual({ on: 'the lead', missing: ['No implementer has a piece yet. The lead proposes the split.'], card: null, blocked: false })
    expect(whyWaiting(stage('build'), { ...f, splitCard: 'ABC-12/D2' })).toEqual({ on: 'you', missing: ['The split ABC-12/D2 waits for your approval. It starts one session per piece.'], card: 'ABC-12/D2', blocked: false })
    expect(whyWaiting(stage('build'), { ...ALL, pieces: [piece('api', 'implementer', false), piece('page'), piece('rev', 'reviewer', false)] }))
      .toEqual({ on: 'the implementer', missing: ['"API" is not handed over yet.'], card: null, blocked: false })
  })
  it('build: a reviewer or verifier that is not handed over does not hold it', () => {
    expect(whyWaiting(stage('build'), ALL)).toBeNull()
  })
  it('gate: red, stale and not run each wait on the implementer, with the piece named', () => {
    expect(whyWaiting(stage('gate'), { ...ALL, gate: { api: 'red', page: 'stale' } })).toEqual({ on: 'the implementer', missing: ['The checks fail on "API".', '"PAGE" changed after its checks ran. They must run on its current commit.'], card: null, blocked: false })
    expect(whyWaiting(stage('gate'), { ...ALL, gate: { api: 'green', page: 'not run' } })?.missing).toEqual(['The checks have not run on "PAGE" yet.'])
    expect(whyWaiting(stage('gate'), ALL)).toBeNull()
  })
  it('gate: no checks set up waits on the lead to propose them, then on you once the gate card is posted', () => {
    const unset = { ...ALL, gate: { api: 'green' as const, page: 'not set' as const } }
    expect(whyWaiting(stage('gate'), unset)).toEqual({ on: 'the lead', missing: ['No checks are set up for the repo of "PAGE", so the gate cannot run. The lead proposes them as one card for you to approve.'], card: null, blocked: false })
    expect(whyWaiting(stage('gate'), { ...ALL, gate: { api: 'not set', page: 'not set' } })?.missing).toEqual(['No checks are set up for the repo of "API", "PAGE", so the gate cannot run. The lead proposes them as one card for you to approve.'])
    expect(whyWaiting(stage('gate'), { ...unset, gateCard: { api: null, page: null } })?.on).toBe('the lead')
    expect(whyWaiting(stage('gate'), { ...unset, gateCard: { page: 'ABC-12/D7' } })).toEqual({ on: 'you', missing: ['The gate card ABC-12/D7 waits for your approval: the checks for the repo of "PAGE".'], card: 'ABC-12/D7', blocked: false })
    // A card for a piece whose gate is set counts for nothing here.
    expect(whyWaiting(stage('gate'), { ...ALL, gate: { api: 'green', page: 'red' }, gateCard: { page: 'ABC-12/D7' } })?.on).toBe('the implementer')
  })
  it('gate: a gate that is not known never passes, whether the fact is missing or null', () => {
    for (const gate of [{}, { api: 'green' as const }, { api: 'green' as const, page: null }, { api: null, page: null }]) {
      const w = whyWaiting(stage('gate'), { ...ALL, gate })
      expect([w?.on, w?.blocked, at({ ...ALL, gate })]).toEqual(['the app', true, 'gate'])
    }
    expect(whyWaiting(stage('gate'), { ...ALL, gate: {} })?.missing).toEqual(['The gate on "API" is not known.', 'The gate on "PAGE" is not known.'])
  })
  it('gate and review: with no piece at all they do not pass', () => {
    const f = { ...ALL, pieces: [], gate: {}, findings: {}, passed: [] }
    expect([whyWaiting(stage('gate'), f)?.missing, whyWaiting(stage('review'), f)?.missing]).toEqual([['There is no piece to check yet.'], ['There is no piece to review yet.']])
  })
  it('review: findings that are not known never pass', () => {
    for (const findings of [{}, { api: 0 }, { api: 0, page: null }]) {
      const w = whyWaiting(stage('review'), { ...ALL, findings })
      expect([w?.on, w?.blocked, at({ ...ALL, findings })]).toEqual(['the app', true, 'review'])
    }
  })
  it('review: an open finding waits on the implementer, even when the reviewer already passed the piece', () => {
    expect(whyWaiting(stage('review'), { ...ALL, findings: { api: 2, page: 1 } })).toEqual({ on: 'the implementer', missing: ['"API" has 2 open findings.', '"PAGE" has 1 open finding.'], card: null, blocked: false })
  })
  it('review: no finding open, a piece not passed: it waits on the reviewer', () => {
    expect(whyWaiting(stage('review'), { ...ALL, passed: ['page'] })).toEqual({ on: 'the reviewer', missing: ['"API" is not passed yet.'], card: null, blocked: false })
  })
  it('verify: no case, a case not checked, and a pass only the builder checked each keep a criterion not verified', () => {
    const f = { ...ALL, criteria: [criterion(1, 'not verified', { cases: 0 }), criterion(2, 'not verified', { waiting: [4] }), criterion(3, 'not verified', { builderChecked: [5, 6] }), criterion(4, 'met')] }
    expect(whyWaiting(stage('verify'), f)).toEqual({
      on: 'the verifier', card: null, blocked: false,
      missing: ['Criterion 1 has no test case tied to it.', 'Criterion 2 is not verified: #4 is not checked yet.', 'Criterion 3 is not verified: #5, #6 pass but only the session that built it checked.']
    })
  })
  it('verify: a failing case is not met, and goes back through the lead', () => {
    expect(whyWaiting(stage('verify'), { ...ALL, criteria: [criterion(1, 'not met', { failing: [2] }), criterion(2, 'not verified')] })).toEqual({ on: 'the lead', missing: ['Criterion 1 is not met: #2 fails.'], card: null, blocked: false })
  })
  it('verify: a criterion you accepted as not verified passes; one that is not met never does, accepted or not', () => {
    expect(whyWaiting(stage('verify'), { ...ALL, criteria: [criterion(1, 'met'), criterion(2, 'not verified', { accepted: true })] })).toBeNull()
    expect(whyWaiting(stage('verify'), { ...ALL, criteria: [criterion(1, 'not met', { failing: [1], accepted: true })] })?.on).toBe('the lead')
  })
  it('verify: the accept card waits for you; with no signed requirement there is nothing to verify against', () => {
    expect(whyWaiting(stage('verify'), { ...ALL, criteria: [criterion(1, 'not verified')], unverifiedCard: 'ABC-12/D7' })).toEqual({ on: 'you', missing: ['ABC-12/D7 asks you to accept 1 criterion as not verified.'], card: 'ABC-12/D7', blocked: false })
    expect(whyWaiting(stage('verify'), { ...ALL, criteria: null })?.missing).toEqual(['There is no signed requirement to verify against.'])
  })
  it('verify with no role: it waits on you', () => {
    expect(whyWaiting({ id: 'verify', kind: 'verify' }, { ...ALL, criteria: [criterion(1, 'not verified', { waiting: [1] })] })?.on).toBe('you')
  })
  it('result: not delivered, waiting for you, sent back', () => {
    const f = { ...ALL, resultAccepted: false }
    expect(whyWaiting(stage('result'), f)).toEqual({ on: 'the lead', missing: ['The result is not delivered yet. The lead posts the result card.'], card: null, blocked: false })
    expect(whyWaiting(stage('result'), { ...f, resultCard: { id: 'ABC-12/D9', state: 'waiting' } })).toEqual({ on: 'you', missing: ['The result card ABC-12/D9 waits for you.'], card: 'ABC-12/D9', blocked: false })
    expect(whyWaiting(stage('result'), { ...f, resultCard: { id: 'ABC-12/D9', state: 'sent back' } })?.missing).toEqual(['You sent the result ABC-12/D9 back. The lead continues, then delivers again.'])
  })
})

describe('each built-in factory walks from its first stage to done, one fact at a time', () => {
  // The facts in the order they would be recorded; after each, where the job stands.
  const walk = (id: string, steps: [Partial<StageFacts>, string | null][]): void => {
    let f = NOTHING
    expect(at(f, stagesOf(id))).toBe(stagesOf(id)[0].id)
    for (const [fact, then] of steps) {
      f = { ...f, ...fact }
      expect([Object.keys(fact).join(','), at(f, stagesOf(id))]).toEqual([Object.keys(fact).join(','), then])
    }
  }
  const team = (...p: PieceFact[]): PieceFact[] => p
  it('feature: requirement, build, gate, review, verify, result', () => {
    expect(stagesOf('feature').map((s) => s.kind)).toEqual(['requirement', 'build', 'gate', 'review', 'verify', 'result'])
    walk('feature', [
      [{ requirementSigned: true, criteria: [criterion(1, 'not verified', { cases: 0 })] }, 'build'],
      [{ pieces: team(piece('api', 'implementer', false), piece('page', 'implementer', false), piece('rev', 'reviewer', false), piece('ver', 'verifier', false)) }, 'build'],
      [{ pieces: team(piece('api'), piece('page'), piece('rev', 'reviewer', false), piece('ver', 'verifier', false)) }, 'gate'],
      [{ gate: { api: 'green', page: 'green' } }, 'review'],
      [{ findings: { api: 0, page: 0 } }, 'review'],
      [{ passed: ['api', 'page'] }, 'verify'],
      [{ criteria: [criterion(1, 'met')] }, 'result'],
      [{ resultAccepted: true }, null]
    ])
  })
  it('bug-fix: the same stages with one implementer', () => {
    expect(stagesOf('bug-fix').map((s) => s.kind)).toEqual(['requirement', 'build', 'gate', 'review', 'verify', 'result'])
    walk('bug-fix', [
      [{ requirementSigned: true, criteria: [criterion(1, 'not verified', { cases: 0 })] }, 'build'],
      [{ pieces: team(piece('fix')) }, 'gate'],
      [{ gate: { fix: 'green' } }, 'review'],
      [{ findings: { fix: 0 }, passed: ['fix'] }, 'verify'],
      [{ criteria: [criterion(1, 'met')] }, 'result'],
      [{ resultAccepted: true }, null]
    ])
  })
  it('review-comments: no verify stage, so unverified criteria do not hold it', () => {
    expect(stagesOf('review-comments').map((s) => s.kind)).toEqual(['requirement', 'build', 'gate', 'review', 'result'])
    walk('review-comments', [
      [{ requirementSigned: true, criteria: [criterion(1, 'not verified', { cases: 0 })] }, 'build'],
      [{ pieces: team(piece('fix')) }, 'gate'],
      [{ gate: { fix: 'green' } }, 'review'],
      [{ findings: { fix: 0 }, passed: ['fix'] }, 'result'],
      [{ resultAccepted: true }, null]
    ])
  })
  it('refactor: the six stages', () => {
    expect(stagesOf('refactor').map((s) => s.kind)).toEqual(['requirement', 'build', 'gate', 'review', 'verify', 'result'])
    walk('refactor', [
      [{ requirementSigned: true, criteria: [criterion(1, 'met')] }, 'build'],
      [{ pieces: team(piece('move')) }, 'gate'],
      [{ gate: { move: 'green' } }, 'review'],
      [{ findings: { move: 0 }, passed: ['move'] }, 'result'],
      [{ resultAccepted: true }, null]
    ])
  })
  it('investigation: no gate and no review, so an unknown gate does not hold it; the reviewer verifies', () => {
    expect(stagesOf('investigation').map((s) => [s.kind, s.role])).toEqual([['requirement', undefined], ['build', 'investigator'], ['verify', 'reviewer'], ['result', undefined]])
    walk('investigation', [
      [{ requirementSigned: true, criteria: [criterion(1, 'not verified', { builderChecked: [1] })] }, 'build'],
      [{ pieces: team(piece('logs', 'investigator', false), piece('rev', 'reviewer', false)) }, 'build'],
      [{ pieces: team(piece('logs', 'investigator'), piece('rev', 'reviewer', false)) }, 'verify'],
      [{ criteria: [criterion(1, 'met')] }, 'result'],
      [{ resultAccepted: true }, null]
    ])
    expect(whyWaiting(stage('verify', stagesOf('investigation')), { ...ALL, criteria: [criterion(1, 'not verified', { waiting: [1] })] })?.on).toBe('the reviewer')
  })
  it('every built-in setup with stages passes the stage rules; the three older ones have none', () => {
    for (const w of BUILT_IN.filter((x) => x.stages)) expect(() => checkStages(w.stages!, w.team.map((r) => ({ role: r.role, readsOnly: !!r.readsOnly })))).not.toThrow()
    expect(BUILT_IN.filter((w) => !w.stages).map((w) => w.id)).toEqual(['solo', 'implement-review', 'parallel'])
  })
})

describe('checkStages: what a setup\'s stages must be', () => {
  const TEAM = [{ role: 'implementer', readsOnly: false }, { role: 'reviewer', readsOnly: true }, { role: 'verifier', readsOnly: true }]
  const bad = (stages: Stage[], team = TEAM): string => { try { checkStages(stages, team); return 'ok' } catch (e) { return (e as Error).message } }
  it('whoever reviews or verifies never built the work and cannot edit it', () => {
    expect(bad([{ id: 'build', kind: 'build', role: 'implementer' }, { id: 'review', kind: 'review', role: 'implementer' }])).toBe('stage review: implementer builds, so it cannot review its own work')
    expect(bad([{ id: 'build', kind: 'build', role: 'implementer' }, { id: 'verify', kind: 'verify', role: 'implementer' }])).toBe('stage verify: implementer builds, so it cannot verify its own work')
    expect(bad([{ id: 'build', kind: 'build', role: 'implementer' }, { id: 'verify', kind: 'verify', role: 'checker' }], [...TEAM, { role: 'checker', readsOnly: false }])).toBe('stage verify: checker must read only to verify')
  })
  it('roles must be in the team; order is fixed; ids are unique', () => {
    expect(bad([{ id: 'build', kind: 'build', role: 'nobody' }])).toBe('stage build: needs a role of this team (implementer, reviewer, verifier)')
    expect(bad([{ id: 'gate', kind: 'gate' }])).toBe('a gate or review stage needs a build stage before it')
    expect(bad([{ id: 'result', kind: 'result' }, { id: 'requirement', kind: 'requirement' }])).toBe('stages go in this order, each kind at most once: requirement, build, gate, review, verify, result')
    expect(bad([{ id: 'a', kind: 'requirement' }, { id: 'a', kind: 'result' }])).toBe('two stages have the same id')
    expect(bad([{ id: 'requirement', kind: 'requirement', role: 'reviewer' }])).toBe('stage requirement: a requirement stage has no role')
    expect(bad([{ id: 'build', kind: 'build', role: 'reviewer' }, { id: 'gate', kind: 'gate' }])).toBe('stage gate: a gate checks commits, and no build role here edits code')
    expect(bad([])).toBe('a setup with stages needs at least one stage')
    expect(bad([{ id: 'requirement', kind: 'requirement' }, { id: 'verify', kind: 'verify' }, { id: 'result', kind: 'result' }])).toBe('ok')
  })
})

describe('risk areas pick the review lenses', () => {
  it('always code; security for auth, secrets, money, personal and api; data for a migration', () => {
    expect(reviewLensesOf([])).toEqual(['code'])
    for (const a of ['auth', 'secrets', 'money', 'personal', 'api'] as Area[]) expect([a, reviewLensesOf([a])]).toEqual([a, ['code', 'security']])
    expect(reviewLensesOf(['migration'])).toEqual(['code', 'data'])
    expect(reviewLensesOf(['money', 'migration'])).toEqual(['code', 'security', 'data'])
    // Areas from older rule sets pick no extra lens.
    expect(AREAS.filter((a) => reviewLensesOf([a]).length === 1)).toEqual(['kyc', 'card', 'merchant'])
  })
  it('the reviewer is told one line per lens, and which areas matched', () => {
    expect(lensLines([])).toEqual(['No sensitive area matched on the diff. Review it through one lens:', expect.stringMatching(/^- Code: /)])
    const lines = lensLines(['money', 'migration'], { money: 'Payments and money', migration: 'Database changes' })
    expect(lines[0]).toBe('This change touches: Payments and money, Database changes (matched by the sensitive rules on the diff). Review it through 3 lenses:')
    expect(lines.slice(1).map((l) => l.split(':')[0])).toEqual(['- Code', '- Security', '- Data'])
  })
})

describe('what a session is told', () => {
  it('next step for the lead follows the stage', () => {
    const lead = { session: 'lead', role: null, ticket: 'ABC-12' }
    const step = (f: StageFacts): string => nextStep(nextStage(FEATURE, f), f, lead)
    expect(step(NOTHING)).toBe('signoff require --ticket ABC-12 --id D<n> --goal "..." --criterion "..." [--criterion "..."]')
    expect(step({ ...NOTHING, requirementCard: { id: 'ABC-12/D1', state: 'waiting' } })).toBe('signoff wait --ticket ABC-12 --id D1   (only the user answers it)')
    expect(step({ ...ALL, pieces: [] })).toBe('signoff split --ticket ABC-12 --id D<n> --piece "Title :: what to do" [--piece ...]')
    expect(step({ ...ALL, gate: {} })).toBe('Nothing you can run: it waits on the app. Tell the user.')
    // No checks set up: the lead is told exactly what to run; once its card is posted, to wait for the user.
    const unset = { ...ALL, gate: { api: 'not set' as const, page: 'green' as const } }
    expect(step(unset)).toBe('signoff gate suggest   (the repo\'s own checks, each with the place that names it), then: signoff gate propose --ticket ABC-12 --id D<n> --command "label :: command" --found "label :: path:line" [--command ... --found ...]')
    expect(step({ ...unset, gateCard: { api: 'ABC-12/D7' } })).toBe('signoff wait --ticket ABC-12 --id D7   (only the user answers it)')
    expect(step({ ...ALL, gate: { api: 'red', page: 'green' } })).toBe('signoff wait   (the team reports to you as board messages)')
    expect(step({ ...ALL, findings: { api: 1, page: 0 } })).toBe('signoff wait   (the team reports to you as board messages)')
    expect(step({ ...ALL, resultAccepted: false })).toBe('signoff deliver --ticket ABC-12 --id D<n> --built-file <file>')
    expect(step(ALL)).toBe('Nothing: the job is done.')
  })
  it('next step for a member: its own work when the stage waits on its role, else nothing', () => {
    const as = (session: string, role: string, f: StageFacts): string => nextStep(nextStage(FEATURE, f), f, { session, role, ticket: 'ABC-12' })
    const building = { ...ALL, pieces: [piece('api', 'implementer', false), piece('page'), piece('rev', 'reviewer', false), piece('ver', 'verifier', false)] }
    expect(as('api', 'implementer', building)).toBe('Finish your piece, then: signoff done --summary "<what you did>"')
    expect(as('page', 'implementer', building)).toBe('Nothing for you now: it waits on the implementer.')
    expect(as('ver', 'verifier', building)).toBe('Nothing for you now: it waits on the implementer.')
    expect(as('rev', 'reviewer', { ...ALL, passed: ['api'] })).toBe('Review "PAGE"; when it is good: signoff pass --of page --summary "<why>"')
    expect(as('api', 'implementer', { ...ALL, findings: { api: 1, page: 0 } })).toMatch(/^Fix the open findings on your piece/)
    expect(as('api', 'implementer', { ...ALL, gate: { api: 'red', page: 'green' } })).toMatch(/^Make the checks pass on your branch/)
    expect(as('ver', 'verifier', { ...ALL, criteria: [criterion(1, 'not verified', { waiting: [1] })] })).toMatch(/^signoff requirement .* signoff test set --idx N --status pass\|fail/)
  })
  it('the lead is told the stages, that the app works out the stage, and signoff job', () => {
    const lines = stagesBrief('Bug fix', stagesOf('bug-fix'))
    expect(lines[0]).toBe('## This is a factory job: Bug fix')
    expect(lines).toContain('1. Requirement: You sign the requirement: the goal and what done means. One criterion must say: the failing case is reproduced by a test before the fix.')
    expect(lines.at(-2)).toMatch(/Signoff AI works out the stage .* Nobody can mark a stage done\.$/)
    expect(lines.at(-1)).toMatch(/^Run signoff job at any time, and first thing after a restart/)
  })
  it('the verifier is told to check each criterion itself and record its cases', () => {
    const lines = verifierBrief({ ticket: 'ABC-12', lead: '"Gift cards" lead1', builders: ['implementer'] })
    expect(lines[0]).toBe('You verify ABC-12. You did not build it, and you never edit code.')
    expect(lines.join('\n')).toMatch(/signoff requirement[\s\S]*A case the implementer marked as passing does not count until you have checked it[\s\S]*signoff test set --idx N --status pass\|fail --evidence/)
  })
  it('each stage says what it needs in one line; what met it is written for the log', () => {
    expect(FEATURE.map(stageNeeds)).toEqual([
      'You sign the requirement: the goal and what done means.', 'Every implementer hands its piece over (signoff done).', 'The repo\'s checks are green on each piece\'s current commit.',
      'No finding is open, and the reviewer passed each piece.', 'Every criterion is met, each case checked by the verifier, never by the session that built it.', 'You accept the result card.'
    ])
    expect(FEATURE.map((s) => observed(s, { ...ALL, criteria: [criterion(1, 'met'), criterion(2, 'not verified', { accepted: true })] }))).toEqual([
      'the requirement is signed', '2 pieces handed over', 'checks green on 2 pieces', 'no open finding, 2 pieces passed', '1 criterion met, 1 accepted by you as not verified', 'you accepted the result'
    ])
  })
})
