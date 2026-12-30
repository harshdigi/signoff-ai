// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { join } from '../../shared/path'
import { mkdirSync, writeFileSync } from 'fs'
import { beforeEach, describe, expect, it } from 'vitest'
import type { BoardState, Session } from '../../renderer/src/board/types'
import { consentWords, decisionStamp } from '../../renderer/src/board/sign-off'
import { jobInputs } from '../../renderer/src/ide/job-view'
import { checksLine, checksTitle } from '../../renderer/src/ide/workflow-guide'
import { GATE_SETUP_KIND, postGateSetup } from '../../shared/gate-setup'
import { sourceProblem } from '../gate-candidates'
import { GATE_SETUP_TICKET, gateSetupPrompt, gateStatus, startGateSetup } from '../gate-setup-session'
import { addRun, gateCommands } from '../runs'
import { saveSettings } from '../settings'
import { openFolder, setTrust } from '../workspace'
import { teamRepo, type TeamRepo } from './gate-fixture'

// The Workflows tab's checks block (SIGNOFF-62): which open repos have a gate, and the session your click starts to
// propose one. A temp git repo; a stand-in for the chat (nothing is started).
let t: TeamRepo
let chat: { created: { cwd: string; ticket?: string | null; title?: string }[]; sent: { session: string; text: string }[]; create(cwd: string, o: { ticket?: string | null; title?: string }): string; send(session: string, text: string): void }
const MAKEFILE = 'test:\n\tbin/rails test\n\nlint:\n\tbin/rubocop\n'
const propose = (number: string): string => postGateSetup(t.db, { ticket: 'ABC-12', number, session: 'lead', repo: t.repo, commands: ['test :: make test'], found: ['test :: Makefile:1'] }, sourceProblem)

beforeEach(() => {
  t = teamRepo()
  writeFileSync(join(t.repo, 'Makefile'), MAKEFILE)
  chat = {
    created: [], sent: [],
    create(cwd, o) { this.created.push({ cwd, ...o }); return `s${this.created.length}` },
    send(session, text) { this.sent.push({ session, text }) }
  }
})

describe('the checks of the open repo(s)', () => {
  it('none set, some set, and a gate card that waits, for the open repo or a worktree of it', async () => {
    expect(await gateStatus(t.db, t.repo)).toEqual([{ repo: t.repo, name: 'shop_service', commands: [], card: null }])
    const card = propose('D7')
    expect((await gateStatus(t.db, t.repo))[0]).toMatchObject({ commands: [], card })
    for (const [label, command] of [['test', 'make test'], ['lint', 'make lint'], ['types', 'bin/typecheck']]) addRun(t.db, t.repo, { label, command, group: 'gate' })
    addRun(t.db, t.repo, { label: 'Server', command: 'bin/dev', group: 'launch' })
    const set = await gateStatus(t.db, t.worktree) // a worktree is open: the gate is its repo's
    expect(set).toEqual([{ repo: t.repo, name: 'shop_service', commands: gateCommands(t.db, t.repo), card }])
    expect([checksLine(set[0]), checksTitle(set[0])]).toEqual(['Checks: 3 set', 'test: make test\nlint: make lint\ntypes: bin/typecheck'])
    expect(checksLine({ ...set[0], commands: [] })).toBe('Checks: none set')
    expect(checksTitle({ ...set[0], commands: [] })).toBe('No gate is set for this repo: a factory job waits at its Gate stage until one is approved.')
  })

  it('a folder of repos lists each repo inside it once; a folder git does not know lists none', async () => {
    expect(await gateStatus(t.db, t.dir)).toEqual([{ repo: t.repo, name: 'shop_service', commands: [], card: null }])
    const plain = join(t.dir, 'notes')
    mkdirSync(plain)
    expect(await gateStatus(t.db, plain)).toEqual([])
  })
})

describe('Set up checks: the session your click starts', () => {
  it('is told to suggest, confirm, propose one card and change nothing, with what the app already knows', () => {
    const text = gateSetupPrompt({ repo: '/work/shop_service', number: 'D3', set: [], framework: 'rspec', sensitive: ['Payments and money', 'Database changes'] })
    expect(text.split('\n')).toEqual([
      'Set up the checks of this repo (/work/shop_service): its gate.',
      'A gate is the repo\'s own checks: tests, lint, types, build. Signoff AI runs them on each piece\'s commit before a reviewer reads it.',
      'None is set today.',
      '1. Run: signoff gate suggest   (the checks its files name, each with the place that names it; nothing is run)',
      '2. Read the CI config and the repo\'s own docs (README, CONTRIBUTING, CLAUDE.md) to confirm which of them the repo really runs, and which cannot run on a developer\'s machine.',
      '3. Propose them as one card:',
      '   signoff gate propose --ticket CHECKS --id D3 --command "label :: command" --found "label :: path:line" [--command ... --found ...] [--skipped "command :: why it is left out"] --context "..."',
      '   Its --context lines say what you found, they change nothing: the test framework (Signoff AI detects: rspec), the CI system, and the sensitive areas this repo\'s rules cover today (Payments and money, Database changes).',
      '4. Wait for the answer: signoff wait --ticket CHECKS --id D3. Only the user approves it, and Signoff AI saves the gate when they do. If they ask for a change, propose again with a new --id.',
      'Change nothing else: no file of the repo, no CI file, no CLAUDE.md, no sensitive rule, no setting. Run none of the checks. Propose only commands a file in the repo names.'
    ])
    const again = gateSetupPrompt({ repo: '/work/shop_service', number: 'D4', set: [{ label: 'test', command: 'make test' }], framework: null, sensitive: [] })
    expect(again).toContain('Set today: test (make test). Your card replaces them.')
    expect(again).toContain('(Signoff AI detects: none it knows)')
    expect(again).toContain('cover today (none).')
  })

  it('starts in a repo of the open, trusted folder only, under a card number nobody used, and saves nothing', async () => {
    await expect(startGateSetup(t.db, chat, t.repo)).rejects.toThrow('open a folder first')
    openFolder(t.db, t.repo)
    await expect(startGateSetup(t.db, chat, t.repo)).rejects.toThrow('trust this folder first')
    setTrust(t.db, t.repo, true)
    await expect(startGateSetup(t.db, chat, t.dir)).rejects.toThrow(`${t.dir} is not a repo of the open folder`)
    expect(chat.created).toEqual([])
    saveSettings(t.db, { sensitiveRules: { default: [{ area: 'money', paths: ['app/payments/**'], words: [] }], folders: {} } })
    t.db.prepare("INSERT INTO decisions (id, ticket, number, question, options, evidence, refs, level, status, created_at, updated_at) VALUES ('CHECKS/D1', 'CHECKS', 'D1', 'q', '[]', '[]', '[]', 'ask', 'answered', 't', 't')").run()
    expect(await startGateSetup(t.db, chat, t.repo)).toBe('s1')
    expect(chat.created).toEqual([{ cwd: t.repo, ticket: GATE_SETUP_TICKET, title: 'Checks · shop_service' }])
    expect(chat.sent).toHaveLength(1)
    expect(chat.sent[0].session).toBe('s1')
    expect(chat.sent[0].text).toContain('signoff gate propose --ticket CHECKS --id D2 ')
    expect(chat.sent[0].text).toContain('(Signoff AI detects: none it knows)')
    expect(chat.sent[0].text).toContain('cover today (Payments and money).')
    expect([gateCommands(t.db, t.repo), t.db.prepare('SELECT count(*) AS n FROM decisions WHERE kind = ?').get(GATE_SETUP_KIND)]).toEqual([[], { n: 0 }])
  })
})

describe('the gate card in the window', () => {
  it('says what it is, turns down with a comment, and is stamped like a requirement you want changed', () => {
    expect(consentWords('gate-setup')).toEqual({ yes: 'Approve', no: 'Change', label: 'Gate', comment: 'What should change? Claude proposes the gate again for you to approve.' })
    const card = { status: 'answered', level: 'ask', answered_at: 't', answered_by: 'board', kind: 'gate-setup' }
    expect(decisionStamp({ ...card, answer: 'Approve' })).toMatchObject({ kind: 'signed', word: 'Signed off', who: 'You' })
    expect(decisionStamp({ ...card, answer: 'Change: leave the build out' })).toMatchObject({ kind: 'declined', word: 'Changes asked', who: 'You' })
  })

  it('a job\'s chip asks again when a gate card changes, whatever ticket it was posted under', () => {
    const s = { id: 'lead', ticket: 'ABC-12', workflow: 'feature', parent_id: null } as unknown as Session
    const board = (decisions: unknown[]): BoardState => ({ decisions, tests: [], sessions: [] }) as unknown as BoardState
    const none = jobInputs(board([{ id: 'XYZ-1/D1', ticket: 'XYZ-1', kind: null, status: 'open', answer: null }]), s)
    const posted = jobInputs(board([{ id: 'CHECKS/D1', ticket: 'CHECKS', kind: 'gate-setup', status: 'open', answer: null }]), s)
    const approved = jobInputs(board([{ id: 'CHECKS/D1', ticket: 'CHECKS', kind: 'gate-setup', status: 'answered', answer: 'Approve' }]), s)
    expect(new Set([none, posted, approved]).size).toBe(3)
  })
})
