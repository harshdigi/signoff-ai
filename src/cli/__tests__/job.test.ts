// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { join, tmpdir } from '../../shared/path'
import { spawnSync } from 'child_process'
import { mkdtempSync } from 'fs'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { runAsync, startTestApp, type TestApp } from '../../main/__tests__/test-app'
import { openStore, type Store } from '../../main/store'
import { answer, touchSession } from '../../shared/board'
import { setAutonomy, setDiscuss, ASK } from '../../shared/autonomy'
import { teamBrief } from '../../shared/team'

// SIGNOFF-62, step 3: signoff job and the job a team setup with stages starts, through the bundled CLI
// (npm run build:cli first; `npm test` does it) against a throwaway store.
const CLI = join(__dirname, '../../../out/cli/decide.cjs')
let dir: string
type Ran = { code: number; out: string; err: string }
const env = (session: string, more: Record<string, string> = {}): Record<string, string> => ({ PATH: process.env.PATH!, DECISION_IDE_DB: join(dir, 'board.db'), CLAUDE_CODE_SESSION_ID: session, ...more })
const signoff = (args: string[], session = 'lead'): Ran => {
  const r = spawnSync('node', [CLI, ...args], { encoding: 'utf8', cwd: dir, env: env(session) })
  return { code: r.status ?? -1, out: r.stdout.trim(), err: r.stderr.trim() }
}
// With the app's stand-in running (it answers whose approval a card carries).
const signoffAsync = (args: string[], session = 'lead', more: Record<string, string> = {}): Promise<Ran> => runAsync('node', [CLI, ...args], { cwd: dir, env: env(session, more) })
let app: TestApp | null = null
const running = async (): Promise<TestApp> => (app = await startTestApp(dir, openStore(join(dir, 'board.db'))))
const store = <T>(fn: (db: Store) => T): T => { const db = openStore(join(dir, 'board.db')); try { return fn(db) } finally { db.close() } }
const jobRow = (): unknown => store((db) => db.prepare('SELECT id, workflow, lead_session, stage, state FROM jobs ORDER BY rowid').all())
const REQUIRE = ['require', '--ticket', 'ABC-12', '--id', 'D1', '--goal', 'Customers can pay with a gift card', '--criterion', 'A valid card lowers the total']
const inApp = (a: TestApp, id: string, text: string): void => store((db) => db.transaction(() => { answer(db, id, text, 'board'); a.signer.sign(db, 'decision', id, 'window') })())

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'job-cli-'))
  expect(signoff(['register', '--ticket', 'ABC-12', '--title', 'Gift cards']).code).toBe(0)
})
afterEach(() => { app?.stop(); app = null })

describe('signoff team use: a setup with stages starts a job', () => {
  it('prints the team brief as before, then says the job started; signoff job shows where it stands', () => {
    const r = signoff(['team', 'use', '--workflow', 'feature'])
    const brief = store((db) => teamBrief(db, 'lead'))
    expect(r).toEqual({ code: 0, err: '', out: [...brief, 'Job ABC-12/J1 started. Signoff AI works out its stage from what is recorded; run signoff job to see where it stands and what to run next.'].join('\n') })
    expect(brief[0]).toBe('## Your team: Feature (N implementers + 1 reviewer + 1 verifier)')
    expect(jobRow()).toEqual([{ id: 'ABC-12/J1', workflow: 'feature', lead_session: 'lead', stage: 'requirement', state: 'running' }])
    expect(signoff(['job'])).toEqual({ code: 0, err: '', out: [
      'ABC-12/J1: Feature, running. Lead: "Gift cards" (lead).',
      '1. [current] Requirement: You sign the requirement: the goal and what done means.',
      '2. [to come] Build: Every implementer hands its piece over (signoff done).',
      '3. [to come] Gate: The repo\'s checks are green on each piece\'s current commit.',
      '4. [to come] Review: No finding is open, and the reviewer passed each piece.',
      '5. [to come] Verify: Every criterion is met, each case checked by the verifier, never by the session that built it.',
      '6. [to come] Result: You accept the result card.',
      'Waits on the lead:',
      '- No requirement is posted yet. The lead posts what done means.',
      'Next for you (lead): signoff require --ticket ABC-12 --id D<n> --goal "..." --criterion "..." [--criterion "..."]'
    ].join('\n') })
    expect(signoff(['job', 'events']).out).toMatch(/^\d{4}-\d\d-\d\d \d\d:\d\d {2}requirement {2}started {2}\(session lead\) {2}Feature, led by "Gift cards" \(lead\)$/)
    // The same from outside a session, by ticket.
    expect(signoff(['job', '--ticket', 'abc-12'], '').out.split('\n').at(-1)).toBe('This session is not in the job\'s team, so there is nothing for it to run.')
    expect(signoff(['job'], '')).toMatchObject({ code: 2, err: 'signoff: --ticket is required outside a session' })
  })

  it('a setup without stages: the output is the team brief alone, there is no job, and signoff job says how one starts', () => {
    const r = signoff(['team', 'use', '--workflow', 'parallel'])
    expect(r).toEqual({ code: 0, err: '', out: store((db) => teamBrief(db, 'lead')).join('\n') })
    expect(r.out).not.toContain('Job ')
    expect(jobRow()).toEqual([])
    expect(signoff(['job'])).toEqual({ code: 1, out: '', err: 'signoff: no job for ABC-12. A job starts when a session leads a team setup with stages: signoff team use --workflow <id> (signoff team list shows them)' })
    expect(signoff(['team', 'use', '--workflow', 'solo']).out).toBe('This session works solo now.')
    expect(signoff(['team', 'list']).out.split('\n').filter((l) => !l.startsWith(' ')).map((l) => l.split('  ')[0])).toEqual(['solo', 'implement-review', 'parallel', 'feature', 'bug-fix', 'review-comments', 'refactor', 'investigation'])
  })

  it('no ticket yet: no job, and the session is told to set one', () => {
    store((db) => touchSession(db, 'bare', { title: 'New chat' }))
    const r = signoff(['team', 'use', '--workflow', 'bug-fix'], 'bare')
    expect(r.out.split('\n').at(-1)).toBe('No job yet: this session has no ticket. Set one (signoff register --ticket <KEY>) and the job starts.')
    expect(jobRow()).toEqual([])
  })

  it('one job per ticket: a second lead is refused before its setup changes', () => {
    signoff(['team', 'use', '--workflow', 'feature'])
    signoff(['register', '--ticket', 'ABC-12', '--title', 'Second'], 'other')
    expect(signoff(['team', 'use', '--workflow', 'bug-fix'], 'other')).toEqual({ code: 1, out: '', err: 'signoff: ABC-12 already has a job (Feature, led by "Gift cards" lead): one job per ticket. That session leads it; signoff job shows where it stands' })
    expect(store((db) => db.prepare("SELECT workflow FROM sessions WHERE id = 'other'").get())).toEqual({ workflow: null })
    expect(jobRow()).toHaveLength(1)
  })
})

describe('no command moves a job', () => {
  it('signoff job has no word that sets a stage, and reading it writes nothing', () => {
    signoff(['team', 'use', '--workflow', 'feature'])
    const before = store((db) => [db.prepare('SELECT * FROM jobs').all(), db.prepare('SELECT * FROM job_events').all()])
    const usage = 'signoff: signoff job [--ticket K] | events [--ticket K] | unverified --ticket K --id Dn --criterion N --reason R'
    for (const word of ['set', 'next', 'advance', 'pass', 'done', 'stage', 'move', 'approve', 'accept', 'skip', 'start', 'stop']) expect([word, signoff(['job', word])]).toEqual([word, { code: 2, out: '', err: usage }])
    for (const flag of [['--stage', 'result'], ['--state', 'done'], ['--status', 'done'], ['--done'], ['--force']]) expect([flag[0], signoff(['job', ...flag]).code === 0 ? signoff(['job']).out.split('\n')[1] : 'refused']).toEqual([flag[0], flag[0] === '--stage' ? 'refused' : '1. [current] Requirement: You sign the requirement: the goal and what done means.'])
    signoff(['job']); signoff(['job', 'events'])
    expect(store((db) => [db.prepare('SELECT * FROM jobs').all(), db.prepare('SELECT * FROM job_events').all()])).toEqual(before)
  })

  it('a lead that says it is done, hands over, passes or answers its own cards is still at the requirement', async () => {
    const a = await running()
    signoff(['team', 'use', '--workflow', 'feature'])
    expect(signoff(REQUIRE).code).toBe(0)
    store((db) => { setAutonomy(db, 'lead', { mode: 'factory' }); db.prepare("UPDATE sessions SET mode = 'auto' WHERE id = 'lead'").run() })
    const session = { DECISION_IDE_APP: '1', DECISION_IDE_SESSION: 'lead' }
    const tries: [string[], number][] = [
      [['status', '--state', 'done', '--note', 'all stages done'], 0],
      [['done', '--summary', 'finished everything'], 1],
      [['pass', '--of', 'lead', '--summary', 'looks good'], 1],
      [['answer', '--ticket', 'ABC-12', '--id', 'D1', '--text', 'Approve'], 1],
      [['settle', '--ticket', 'ABC-12', '--id', 'D1', '--text', 'Approve', '--done'], 1],
      [['ack', '--ticket', 'ABC-12', '--id', 'D1'], 1],
      [['deliver', '--ticket', 'ABC-12', '--id', 'D2', '--built-file', 'nope.md'], 1],
      [['job', 'unverified', '--ticket', 'ABC-12', '--id', 'D3', '--criterion', '1', '--reason', 'cannot test'], 1]
    ]
    for (const [args, code] of tries) expect([args[0], (await signoffAsync(args, 'lead', session)).code]).toEqual([args[0], code])
    const job = await signoffAsync(['job'], 'lead', session)
    expect(job.out.split('\n').filter((l) => l.includes('[current]') || l.startsWith('Waits') || l.startsWith('- '))).toEqual([
      '1. [current] Requirement: You sign the requirement: the goal and what done means.', 'Waits on the user:', '- The requirement card ABC-12/D1 waits for your approval.'
    ])
    expect(job.out.split('\n').at(-1)).toBe('Next for you (lead): signoff wait --ticket ABC-12 --id D1   (only the user answers it)')
    expect(jobRow()).toEqual([{ id: 'ABC-12/J1', workflow: 'feature', lead_session: 'lead', stage: 'requirement', state: 'running' }])
    expect(a.log.filter((l) => l.startsWith('not counted'))).toEqual([])
  })

  it('a card that only reads answered moves nothing; your signed approval does, and the stage follows', async () => {
    const a = await running()
    signoff(['team', 'use', '--workflow', 'feature'])
    signoff(REQUIRE)
    // A row written past the app: answered, unsigned. The app counts it as nobody's and opens it again.
    store((db) => answer(db, 'ABC-12/D1', 'Approve', 'board'))
    expect((await signoffAsync(['job'])).out).toContain('1. [current] Requirement')
    expect(store((db) => db.prepare("SELECT status FROM decisions WHERE id = 'ABC-12/D1'").get())).toEqual({ status: 'open' })
    inApp(a, 'ABC-12/D1', 'Approve')
    const out = (await signoffAsync(['job'])).out.split('\n')
    expect(out.slice(1, 3)).toEqual(['1. [done] Requirement', '2. [current] Build: Every implementer hands its piece over (signoff done).'])
    expect(out.slice(-3)).toEqual(['Waits on the lead:', '- No implementer has a piece yet. The lead proposes the split.', 'Next for you (lead): signoff split --ticket ABC-12 --id D<n> --piece "Title :: what to do" [--piece ...]'])
    // signoff job did not write the stage: only the app does, when it looks.
    expect(jobRow()).toEqual([{ id: 'ABC-12/J1', workflow: 'feature', lead_session: 'lead', stage: 'requirement', state: 'running' }])
  })

  it('with the app closed, an approval cannot be checked: it says so and shows no stage', () => {
    signoff(['team', 'use', '--workflow', 'feature'])
    signoff(REQUIRE)
    store((db) => answer(db, 'ABC-12/D1', 'Approve', 'board'))
    expect(signoff(['job'])).toEqual({ code: 1, out: '', err: 'signoff: Signoff AI is not running, and only the app can check the approval on a requirement. Open it, then run this again.' })
    // The log needs no signature.
    expect(signoff(['job', 'events']).code).toBe(0)
  })
})

describe('signoff job unverified', () => {
  it('posts an approval card for criteria of the signed requirement; refused in Discuss, without --id, or with no signed requirement', async () => {
    const a = await running()
    signoff(['team', 'use', '--workflow', 'feature'])
    signoff(REQUIRE)
    const post = ['job', 'unverified', '--ticket', 'ABC-12', '--id', 'D5', '--criterion', '1', '--reason', 'needs the shop\'s card reader']
    expect((await signoffAsync(post)).err).toBe('signoff: the requirement for ABC-12 (ABC-12/D1, version 1) is not approved yet: wait for the user on its card')
    inApp(a, 'ABC-12/D1', 'Approve')
    expect((await signoffAsync(['job', 'unverified', '--ticket', 'ABC-12', '--criterion', '1', '--reason', 'x'])).err).toBe('signoff: --id is required')
    store((db) => setDiscuss(db, 'lead', true, ASK))
    expect((await signoffAsync(post)).err).toBe('signoff: this session is in Discuss mode: nothing is posted. Talk it through in the chat; the user switches to Decide when it is time to act.')
    store((db) => setDiscuss(db, 'lead', false, ASK))
    expect(await signoffAsync(post)).toEqual({ code: 0, err: '', out: 'ABC-12/D5\nwaits for the user: only they accept a criterion as not verified (signoff wait --ticket ABC-12 --id D5)' })
    expect(store((db) => db.prepare("SELECT status, kind, action, question FROM decisions WHERE id = 'ABC-12/D5'").get())).toEqual({ status: 'open', kind: 'unverified', action: 'consent', question: 'Accept criterion 1 of ABC-12 as not verified?' })
  })
})
