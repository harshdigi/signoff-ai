// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { execFileSync } from 'child_process'
import { randomBytes } from 'crypto'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path/posix'
import { beforeEach, describe, expect, it } from 'vitest'
import { answer, pendingMessages, touchSession } from '../../shared/board'
import { getJob, jobEvents, openJob, startJob } from '../../shared/jobs'
import { postRequirement } from '../../shared/requirement'
import { finishPiece } from '../../shared/team'
import { chipCard, chipText, jobInputs, panelOf, waitsLine, type JobStrip } from '../../renderer/src/ide/job-view'
import { FACTORY_HINT, flowSteps, stageLines } from '../../renderer/src/ide/workflow-guide'
import type { BoardState, Session } from '../../renderer/src/board/types'
import { pieceChanges, RISK_GAP_MS, watchJobs, type JobWatch, type JobWatchDeps } from '../job-watch'
import { Signer } from '../signer'
import { openStore, type Store } from '../store'
import { BUILT_IN } from '../workflows'
import { folderFor } from './any-system'
import { slashed } from '../../shared/system-paths'

// SIGNOFF-62, step 3: the app's side of a job. It looks when the store changes, reads risk from the pieces' diffs
// in a real git repo, and shows a job whose sessions are not running as paused. It never starts a session.
let db: Store
const signer = new Signer(randomBytes(32))
const inApp = (id: string, text: string): void => db.transaction(() => { answer(db, id, text, 'board'); signer.sign(db, 'decision', id, 'window') })()
let live: Set<string>
let asked: string[]
let logged: string[]
const deps = (more: Partial<JobWatchDeps> = {}): JobWatchDeps => ({
  who: (d) => signer.who(db, 'decision', d), runs: (s) => { asked.push(s); return live.has(s) }, log: (line) => logged.push(line), ...more
})
const lead = (cwd = '/repo'): void => {
  touchSession(db, 'lead', { cwd, title: 'Gift cards', via: 'chat', branch: 'ABC-12-gift-cards', ticket: 'ABC-12' })
  db.prepare("UPDATE sessions SET workflow = 'feature' WHERE id = 'lead'").run()
}
const member = (id: string, role: string, title: string, cwd = `/repo-${id}`, base: string | null = null): void => {
  touchSession(db, id, { cwd, title, via: 'chat', branch: `ABC-12-${id}`, ticket: 'ABC-12' })
  db.prepare('UPDATE sessions SET parent_id = ?, role = ?, base_branch = ? WHERE id = ?').run('lead', role, base, id)
}
let watch: JobWatch | null = null
const watching = (more: Partial<JobWatchDeps> = {}): JobWatch => (watch = watchJobs(db, deps(more)))

beforeEach(() => {
  watch?.stop()
  db = openStore(join(mkdtempSync(join(tmpdir(), 'job-watch-')), 'board.db'))
  live = new Set()
  asked = []
  logged = []
})

describe('the app looks at jobs', () => {
  it('a lead of a staged setup with a ticket gets its job when the app looks; what it sees is written down', () => {
    lead()
    const w = watching()
    expect(getJob(db, 'ABC-12/J1')).toMatchObject({ stage: 'requirement', state: 'running' })
    expect(jobEvents(db, 'ABC-12/J1').map((e) => [e.event, e.by])).toEqual([['started', 'app'], ['waits', 'app']])
    const card = postRequirement(db, { ticket: 'ABC-12', number: 'D1', session: 'lead', goal: 'Pay with a gift card', criteria: ['A valid card lowers the total'] }).decision
    w.look()
    expect(getJob(db, 'ABC-12/J1')).toMatchObject({ stage: 'requirement', state: 'waiting_for_you' })
    inApp(card, 'Approve')
    w.look()
    expect(getJob(db, 'ABC-12/J1')).toMatchObject({ stage: 'build', state: 'running' })
    expect(logged).toEqual([])
  })

  it('a look that fails is said in the log and changes nothing; the next one works', () => {
    lead()
    let broken = false
    const w = watching({ who: (d) => { if (broken) throw new Error('the key could not be read'); return signer.who(db, 'decision', d) } })
    inApp(postRequirement(db, { ticket: 'ABC-12', number: 'D1', session: 'lead', goal: 'Pay with a gift card', criteria: ['A valid card lowers the total'] }).decision, 'Approve')
    broken = true
    w.look()
    expect(logged).toEqual(['jobs could not be looked at: the key could not be read'])
    expect(getJob(db, 'ABC-12/J1')).toMatchObject({ stage: 'requirement', state: 'running' })
    broken = false
    w.look()
    expect(getJob(db, 'ABC-12/J1')).toMatchObject({ stage: 'build' })
  })
})

// What main answers job:get with (stripOf), and what the job chip and its panel say for it (job-chip.test.ts has the
// chip's and the panel's words for every state).
describe('the job a session\'s chip shows', () => {
  const strip = (w: JobWatch, session: string): JobStrip => w.strip(session) as JobStrip
  it('shows on the lead\'s page and its team\'s, not on another session of the ticket', () => {
    lead()
    member('imp', 'implementer', 'API')
    touchSession(db, 'other', { ticket: 'ABC-12', title: 'Side question' })
    touchSession(db, 'none', { title: 'No ticket' })
    live.add('lead')
    const w = watching()
    expect([strip(w, 'lead').id, strip(w, 'imp').id, w.strip('other'), w.strip('none'), w.strip('gone')]).toEqual(['ABC-12/J1', 'ABC-12/J1', null, null, null])
    expect(strip(w, 'lead')).toEqual({
      id: 'ABC-12/J1', ticket: 'ABC-12', setup: 'Feature', state: 'running', lead: { session: 'lead', name: 'Gift cards' },
      stages: [
        { id: 'requirement', name: 'Requirement', needs: 'You sign the requirement: the goal and what done means.', status: 'current' },
        { id: 'build', name: 'Build', needs: 'Every implementer hands its piece over (signoff done).', status: 'to come' },
        { id: 'gate', name: 'Gate', needs: 'The repo\'s checks are green on each piece\'s current commit.', status: 'to come' },
        { id: 'review', name: 'Review', needs: 'No finding is open, and the reviewer passed each piece.', status: 'to come' },
        { id: 'verify', name: 'Verify', needs: 'Every criterion is met, each case checked by the verifier, never by the session that built it.', status: 'to come' },
        { id: 'result', name: 'Result', needs: 'You accept the result card.', status: 'to come' }
      ],
      waits: { on: 'the lead', lines: ['No requirement is posted yet. The lead posts what done means.'], card: null },
      notRunning: [], risk: [], lenses: ['code']
    })
  })

  it('waiting for you: the card to open, and never paused (it does not wait on a session)', () => {
    lead()
    const w = watching()
    postRequirement(db, { ticket: 'ABC-12', number: 'D1', session: 'lead', goal: 'Pay with a gift card', criteria: ['A valid card lowers the total'] })
    const s = strip(w, 'lead')
    expect([s.state, s.waits, s.notRunning]).toEqual(['waiting_for_you', { on: 'you', lines: ['The requirement card ABC-12/D1 waits for your approval.'], card: 'ABC-12/D1' }, []])
    expect(waitsLine(s)).toBe('Waits on you: The requirement card ABC-12/D1 waits for your approval.')
    expect([chipText(s, 0), chipCard(s)]).toEqual(['Feature · 1 of 6 · Requirement · waits for you', 'ABC-12/D1'])
  })

  it('after a restart: a running job whose sessions do not run shows as paused, and nothing is started', () => {
    lead()
    member('api', 'implementer', 'API'); member('page', 'implementer', 'Page'); member('rev', 'reviewer', 'reviewer')
    startJob(db, 'lead', 'session lead')
    inApp(postRequirement(db, { ticket: 'ABC-12', number: 'D1', session: 'lead', goal: 'Pay with a gift card', criteria: ['A valid card lowers the total'] }).decision, 'Approve')
    // The app starts again: no session runs.
    const before = db.prepare('SELECT id, state, tmux, pid FROM sessions ORDER BY id').all()
    const w = watching()
    const s = strip(w, 'lead')
    expect([s.state, s.notRunning, s.waits?.on]).toEqual(['paused', [{ session: 'api', name: 'API' }, { session: 'page', name: 'Page' }], 'the implementer'])
    expect(waitsLine(s)).toBe('Paused: sessions not running (API, Page). Nothing restarts by itself. Waits on the implementer: "API" is not handed over yet. (and 1 more)')
    const p = panelOf(s)
    expect([chipText(s, 0), p.paused, p.waits, p.missing, p.canResume]).toEqual(['Feature · Paused', 'Paused: sessions not running (API, Page). Nothing restarts by itself.', 'Waits on the implementer:', ['"API" is not handed over yet.', '"Page" is not handed over yet.'], true])
    // The store still says running: paused is what the window shows, not a state a job is put in.
    expect(getJob(db, 'ABC-12/J1')!.state).toBe('running')
    // Only asked whether they run. No session row changed, and the watch has nothing that could start one.
    expect([...new Set(asked)].sort()).toEqual(['api', 'page'])
    expect(db.prepare('SELECT id, state, tmux, pid FROM sessions ORDER BY id').all()).toEqual(before)
    for (const file of ['../job-watch.ts', '../ipc-jobs.ts']) {
      const source = readFileSync(join(slashed(__dirname), file), 'utf8')
      expect([file, /\bwake\(|\.restart\(|\.start\(|chat\.create|spawn\(/.test(source), /from '\.\/chat'/.test(source)]).toEqual([file, false, false])
    }
    // You press Resume for one of them: the job is no longer paused.
    live.add('page')
    expect(strip(w, 'lead').state).toBe('running')
  })

  it('the stage change that tells a session leaves a board message and does not start it', () => {
    lead()
    member('api', 'implementer', 'API')
    startJob(db, 'lead', 'session lead')
    const w = watching()
    inApp(postRequirement(db, { ticket: 'ABC-12', number: 'D1', session: 'lead', goal: 'Pay with a gift card', criteria: ['A valid card lowers the total'] }).decision, 'Approve')
    w.look()
    expect(pendingMessages(db, 'api').map((m) => m.text)).toEqual(['The job for ABC-12 is at Build and waits on the implementer. "API" is not handed over yet. Run signoff job for what to do next.'])
    expect(db.prepare("SELECT state, tmux, pid FROM sessions WHERE id = 'api'").get()).toEqual({ state: 'working', tmux: null, pid: null })
  })

  it('asks again when the ticket\'s cards, cases or sessions change, and not for another ticket\'s', () => {
    const s = { id: 'lead', ticket: 'ABC-12', workflow: 'feature', parent_id: null } as Session
    const board = (decisions: unknown[], sessions: unknown[] = []): BoardState => ({ decisions, tests: [], sessions } as unknown as BoardState)
    const d = (ticket: string, status: string): unknown => ({ id: `${ticket}/D1`, ticket, status, answer: null })
    expect(jobInputs(board([d('ABC-12', 'open')]), s)).not.toBe(jobInputs(board([d('ABC-12', 'answered')]), s))
    expect(jobInputs(board([d('XYZ-1', 'open')]), s)).toBe(jobInputs(board([d('XYZ-1', 'answered')]), s))
    expect(jobInputs(board([], [{ id: 'imp', ticket: 'ABC-12', state: 'working' }]), s)).not.toBe(jobInputs(board([], [{ id: 'imp', ticket: 'ABC-12', state: 'done' }]), s))
  })
})

describe('the Workflows tab: a factory lists its stages', () => {
  it('each stage in order, with one line saying what it needs and the setup\'s own note', () => {
    expect(stageLines(BUILT_IN.find((w) => w.id === 'refactor')!.stages!)).toEqual([
      { id: 'requirement', name: 'Requirement', line: 'You sign the requirement: the goal and what done means. The criteria say what must behave the same afterwards.' },
      { id: 'build', name: 'Build', line: 'Every implementer hands its piece over (signoff done).' },
      { id: 'gate', name: 'Gate', line: 'The repo\'s checks are green on each piece\'s current commit. The checks must cover the code being moved.' },
      { id: 'review', name: 'Review', line: 'No finding is open, and the reviewer passed each piece.' },
      { id: 'verify', name: 'Verify', line: 'Every criterion is met, each case checked by the verifier, never by the session that built it.' },
      { id: 'result', name: 'Result', line: 'You accept the result card.' }
    ])
    expect(FACTORY_HINT).toContain('You sign the requirement, the key decisions and the result')
  })
  it('how it runs: a factory with no review stage has nothing to pass or merge; the others read as before', () => {
    const of = (id: string): (typeof BUILT_IN)[number] => BUILT_IN.find((w) => w.id === id)!
    const investigation = flowSteps(of('investigation').team, of('investigation').stages)
    expect(investigation.at(-1)).toBe('The reviewer checks each finished piece against the requirement\'s criteria, and records what it checked.')
    expect(investigation.join(' ')).not.toContain('merge')
    expect(flowSteps(of('feature').team, of('feature').stages).slice(-2)).toEqual([
      'The reviewer reads each finished piece and posts findings. A good piece is passed, which tells the lead to merge it.',
      'The lead merges each branch into its own after asking you (merging makes a commit), then removes the worktree.'
    ])
    expect(flowSteps(of('parallel').team, undefined)).toEqual(flowSteps(of('parallel').team))
  })
})

describe('risk areas come from the pieces\' diffs in git', () => {
  const g = (cwd: string, ...a: string[]): string => execFileSync('git', ['-c', 'user.email=t@t.invalid', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', ...a], { cwd, encoding: 'utf8' })
  // shop_service on branch ABC-12-gift-cards, and one piece in its own worktree cut from it.
  const repo = (): { root: string; piece: string } => {
    const root = folderFor('job-risk-')
    g(root, 'init', '-q', '-b', 'ABC-12-gift-cards')
    mkdirSync(join(root, 'app'))
    writeFileSync(join(root, 'app', 'order.rb'), 'class Order\n  def total\n    1\n  end\nend\n')
    g(root, 'add', '.')
    g(root, 'commit', '-qm', 'first')
    const piece = join(root, '.wt', 'api')
    g(root, 'worktree', 'add', '-q', '-b', 'ABC-12-gift-cards-api', piece, 'ABC-12-gift-cards')
    return { root, piece }
  }
  it('reads what a piece changed since it was cut: committed and not yet committed', async () => {
    const { piece } = repo()
    expect(await pieceChanges(piece, 'ABC-12-gift-cards')).toEqual({ files: [], added: [] })
    mkdirSync(join(piece, 'db', 'migrate'), { recursive: true })
    writeFileSync(join(piece, 'db', 'migrate', '20261229_add_gift_cards.rb'), 'create_table :gift_cards\n')
    g(piece, 'add', '.')
    g(piece, 'commit', '-qm', 'migration')
    writeFileSync(join(piece, 'app', 'order.rb'), 'class Order\n  def total\n    ledger.debit(amount_cents)\n  end\nend\n')
    expect(await pieceChanges(piece, 'ABC-12-gift-cards')).toEqual({ files: ['app/order.rb', 'db/migrate/20261229_add_gift_cards.rb'], added: ['    ledger.debit(amount_cents)', 'create_table :gift_cards'] })
  })
  it('the rules matched on it become the job\'s risk areas, and those pick the lenses in the chip\'s panel', async () => {
    const { root, piece } = repo()
    lead(root)
    member('api', 'implementer', 'API', piece, 'ABC-12-gift-cards')
    member('rev', 'reviewer', 'reviewer', root)
    live.add('api')
    const w = watching()
    await w.risk(openJob(db, 'ABC-12')!)
    expect((w.strip('lead') as JobStrip).lenses).toEqual(['code'])
    mkdirSync(join(piece, 'db', 'migrate'), { recursive: true })
    writeFileSync(join(piece, 'db', 'migrate', '20261229_add_gift_cards.rb'), 'create_table :gift_cards\n')
    g(piece, 'add', '.')
    g(piece, 'commit', '-qm', 'migration')
    writeFileSync(join(piece, 'app', 'order.rb'), 'class Order\n  def total\n    ledger.debit(amount_cents)\n  end\nend\n')
    await w.risk(openJob(db, 'ABC-12')!)
    const s = w.strip('lead') as JobStrip
    expect([s.risk, s.lenses]).toEqual([['Payments and money', 'Database changes'], ['code', 'security', 'data']])
    expect(jobEvents(db, 'ABC-12/J1').filter((e) => e.event === 'risk').map((e) => e.detail)).toEqual(['Payments and money: "ledger.debit(amount_cents)"; Database changes: db/migrate/20261229_add_gift_cards.rb'])
    expect(logged).toEqual([])
  })
  it('a piece whose folder is gone: said in the log, the areas found so far stay; a look reads git at most once per gap', async () => {
    lead()
    member('api', 'implementer', 'API', '/nowhere/api', 'main')
    let reads = 0
    let clock = 1_000_000
    const settled = (): Promise<void> => new Promise((r) => setTimeout(r, 50))
    // Starting the watch looks once, and that look reads git once.
    const w = watching({ now: () => clock, changes: async (cwd, base) => { reads++; return pieceChanges(cwd, base) } })
    await settled()
    expect(logged).toEqual([expect.stringMatching(/^job ABC-12\/J1: the changes of api could not be read for its risk areas: /)])
    expect(getJob(db, 'ABC-12/J1')!.riskAreas).toEqual([])
    const after = reads
    expect(after).toBe(1)
    w.look(); w.look()
    await settled()
    expect(reads).toBe(after)
    clock += RISK_GAP_MS
    w.look()
    await settled()
    expect(reads).toBe(after + 1)
  })
  it('a hand-over is a fact the watch reads like any other', () => {
    lead()
    member('api', 'implementer', 'API')
    const w = watching()
    inApp(postRequirement(db, { ticket: 'ABC-12', number: 'D1', session: 'lead', goal: 'Pay with a gift card', criteria: ['A valid card lowers the total'] }).decision, 'Approve')
    // The repo has no gate set: the hand-over goes through and says so, and a job with a gate stage waits there for
    // the lead to propose one (shared/gate-setup.ts).
    finishPiece(db, 'api', 'built', { state: 'not set', head: 'c0ffee1' })
    w.look()
    expect(getJob(db, 'ABC-12/J1')).toMatchObject({ stage: 'gate', state: 'running' })
  })
})
