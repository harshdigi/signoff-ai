// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { randomBytes } from 'crypto'
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { dirname, join } from 'path'
import { beforeEach, describe, expect, it } from 'vitest'
import { GATE_SETUP_ITEM, MODES, SIGNED_TEXT_ITEMS, whyNotSelfAnswer } from '../../shared/autonomy'
import { answer, answerFromBoard, popMessages, postDecision, touchSession } from '../../shared/board'
import {
  ALWAYS_PASSES, applyGateSetup, GATE_COMMANDS_MAX, GATE_DOES, GATE_SETUP_KIND, gateSetupLine, gateSetupText, kindOfCommand, kindOfName, namesOf, openGateSetup,
  postGateSetup, whyAlwaysPasses, type GateProposal, type GateSetup, type GateSetupDeps, type WaitingJob
} from '../../shared/gate-setup'
import { onlyTheUserAnswers, recordedByClaude } from '../../shared/proof'
import { settle } from '../../shared/stale'
import { ciSteps, gateCandidates, sourceProblem } from '../gate-candidates'
import { addRun, customRuns, gateCommands } from '../runs'
import { Signer } from '../signer'
import { openStore, type Store } from '../store'

// Setting a repo's gate (SIGNOFF-62): candidates read from the repo's files, one card the user signs, and the app
// saving exactly what was signed. Temp folders and a temp store; made-up shop content.
let dir: string
let repo: string
let db: Store
let signer: Signer
const put = (file: string, text: string, root = repo): void => {
  mkdirSync(dirname(join(root, file)), { recursive: true })
  writeFileSync(join(root, file), text)
}
const told = (session: string): string[] => popMessages(db, session).map((m) => m.text)
const signed = (id: string): boolean => signer.signed(db, 'decision', id)
let waiting: WaitingJob[]
const deps = (): GateSetupDeps => ({ signed, sourceProblem, waitingJobs: () => waiting })
// The user answers a card in the app: recorded, signed, applied (ipc-board.ts board:answer).
const inApp = (id: string, text: string): string[] => db.transaction(() => {
  answerFromBoard(db, id, text)
  signer.sign(db, 'decision', id, 'window')
  return applyGateSetup(db, id, deps())
})()
const PKG = '{\n  "name": "shop_web",\n  "scripts": {\n    "dev": "vite",\n    "test": "vitest run",\n    "test:watch": "vitest",\n    "lint": "eslint .",\n    "lint:fix": "eslint . --fix",\n    "typecheck": "tsc --noEmit",\n    "build": "vite build"\n  }\n}\n'
const CI = [
  'name: ci', 'on: [push]', 'jobs:', '  test:', '    runs-on: ubuntu-latest', '    steps:', '      - uses: actions/checkout@v4', '      - run: npm ci',
  '      - name: Lint', '        run: npx eslint . --max-warnings 0', '      - name: Tests', '        run: |', '          npm ci', '          npm run test:unit -- --coverage',
  '      - run: npm run deploy', '      - run: echo "done"', ''
].join('\n')
const proposal = (p: Partial<GateProposal> = {}): GateProposal => ({
  ticket: 'ABC-12', number: 'D7', session: 'lead', repo,
  commands: ['test :: npm test', 'lint :: npm run lint', 'types :: npm run typecheck'],
  found: ['test :: package.json:5', 'lint :: package.json:7', 'types :: package.json:9'],
  skipped: ['npm run build :: slow, and the tests already compile it'], ...p
})
const post = (p: Partial<GateProposal> = {}): string => postGateSetup(db, proposal(p), sourceProblem)
const SAVED = [{ label: 'test', command: 'npm test' }, { label: 'lint', command: 'npm run lint' }, { label: 'types', command: 'npm run typecheck' }]

beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'gate-setup-')))
  repo = join(dir, 'shop_web')
  mkdirSync(repo)
  put('package.json', PKG)
  db = openStore(join(dir, 'board.db'))
  signer = new Signer(randomBytes(32))
  touchSession(db, 'lead', { cwd: repo, title: 'Gift cards', via: 'chat', ticket: 'ABC-12' })
  touchSession(db, 'other', { cwd: repo, title: 'Checks', via: 'chat', ticket: 'CHECKS' })
  waiting = []
})

describe('gate candidates: the repo\'s own checks, each with the place that names it', () => {
  it('package.json scripts: test, lint, typecheck and build, never one that watches or fixes', () => {
    expect(gateCandidates(repo)).toEqual([
      { label: 'test', command: 'npm test', kind: 'test', source: 'package.json:5' },
      { label: 'lint', command: 'npm run lint', kind: 'lint', source: 'package.json:7' },
      { label: 'typecheck', command: 'npm run typecheck', kind: 'types', source: 'package.json:9' },
      { label: 'build', command: 'npm run build', kind: 'build', source: 'package.json:10' }
    ])
  })

  it('a Makefile, bin/ scripts, a Gemfile, pyproject.toml and go.mod', () => {
    const rails = join(dir, 'shop_service')
    put('Makefile', '.PHONY: test\nsetup:\n\tbundle install\n\ntest:\n\tbin/rails test\n\nlint:\n\tbin/rubocop\n', rails)
    put('bin/rails', '#!/usr/bin/env ruby\nAPP_PATH = File.expand_path("../config/application", __dir__)\nrequire "rails/commands"\n', rails)
    put('bin/rubocop', '#!/usr/bin/env ruby\nload Gem.bin_path("rubocop", "rubocop")\n', rails)
    put('bin/setup', '#!/usr/bin/env ruby\n', rails)
    put('test/order_test.rb', '', rails)
    put('Gemfile', 'source "https://rubygems.org"\ngem "rails"\n\ngroup :development do\n  gem "rubocop", require: false\nend\n', rails)
    expect(gateCandidates(rails)).toEqual([
      { label: 'test', command: 'bin/rails test', kind: 'test', source: 'bin/rails:1' },
      { label: 'test 2', command: 'make test', kind: 'test', source: 'Makefile:5' },
      { label: 'lint', command: 'make lint', kind: 'lint', source: 'Makefile:8' },
      { label: 'rubocop', command: 'bin/rubocop', kind: 'lint', source: 'bin/rubocop:1' },
      { label: 'rubocop 2', command: 'bundle exec rubocop', kind: 'lint', source: 'Gemfile:5' }
    ])

    const specs = join(dir, 'shop_api')
    put('Gemfile', 'source "https://rubygems.org"\n\ngroup :test do\n  gem "rspec-rails"\nend\n', specs)
    put('spec/order_spec.rb', '', specs)
    expect(gateCandidates(specs)).toEqual([{ label: 'rspec', command: 'bundle exec rspec', kind: 'test', source: 'Gemfile:4' }])

    const py = join(dir, 'shop_reports')
    put('pyproject.toml', '[project]\nname = "shop_reports"\n\n[tool.pytest.ini_options]\ntestpaths = ["tests"]\n\n[tool.ruff]\nline-length = 100\n', py)
    expect(gateCandidates(py)).toEqual([
      { label: 'pytest', command: 'pytest', kind: 'test', source: 'pyproject.toml:4' },
      { label: 'ruff', command: 'ruff check .', kind: 'lint', source: 'pyproject.toml:7' }
    ])

    const go = join(dir, 'shop_gateway')
    put('go.mod', 'module example.com/shop_gateway\n\ngo 1.22\n', go)
    expect(gateCandidates(go)).toEqual([{ label: 'go test', command: 'go test ./...', kind: 'test', source: 'go.mod:1' }])
  })

  // Seen on a real repo: build:win, build:mac and build:linux were listed beside build.
  it('a package script that is a variant of a listed one is left out; one with no base stays', () => {
    const app = join(dir, 'shop_variants')
    put('package.json', JSON.stringify({ scripts: { build: 'vite build', 'build:win': 'vite build --win', 'build:mac': 'vite build --mac', 'test:unit': 'vitest run', lint: 'eslint .' } }, null, 2), app)
    expect(gateCandidates(app).map((c) => c.label)).toEqual(['build', 'test:unit', 'lint'])
  })

  // Seen on a real repo: a CI job's shell plumbing was offered as a build command.
  it('a CI line that is shell plumbing, or needs a value only the CI sets, is not a candidate', () => {
    const ci = join(dir, 'shop_plumbing')
    put('.github/workflows/cd.yml', [
      'jobs:', '  deploy:', '    steps:', '      - run: |',
      '          AFFECTED=$(pnpm turbo run build --dry=json | jq -r .packages[])',
      '          if jq -e .scripts.build "$APP_PATH/package.json" > /dev/null; then',
      '          pnpm --filter "$PACKAGE" run build',
      '          fi',
      '          pnpm run build',
      '      - run: npm test -- --shard=${{ matrix.shard }}',
      ''
    ].join('\n'), ci)
    expect(gateCandidates(ci)).toEqual([{ label: 'build', command: 'pnpm run build', kind: 'build', source: '.github/workflows/cd.yml:9' }])
  })

  it('the run lines of CI files that call a test, lint, type or build command, with their own line', () => {
    const ci = join(dir, 'shop_ci')
    put('.github/workflows/ci.yml', CI, ci)
    put('.gitlab-ci.yml', 'stages: [test]\nspecs:\n  stage: test\n  script:\n    - bundle install\n    - bundle exec rspec\n  after_script:\n    - echo done\n', ci)
    put('.circleci/config.yml', 'version: 2.1\njobs:\n  build:\n    steps:\n      - checkout\n      - run:\n          name: Types\n          command: yarn tsc --noEmit\n      - run: yarn build\n', ci)
    expect(gateCandidates(ci)).toEqual([
      { label: 'lint', command: 'npx eslint . --max-warnings 0', kind: 'lint', source: '.github/workflows/ci.yml:10' },
      { label: 'test', command: 'npm run test:unit -- --coverage', kind: 'test', source: '.github/workflows/ci.yml:14' },
      { label: 'test 2', command: 'bundle exec rspec', kind: 'test', source: '.gitlab-ci.yml:6' },
      { label: 'types', command: 'yarn tsc --noEmit', kind: 'types', source: '.circleci/config.yml:8' },
      { label: 'build', command: 'yarn build', kind: 'build', source: '.circleci/config.yml:9' }
    ])
    // A list at the key's own depth, a quoted line, and a line that goes on.
    expect(ciSteps('script:\n- "bin/rails test"\n- bundle exec rspec \\\n    --tag fast\nnext: 1\n', ['script'])).toEqual([{ command: 'bin/rails test', line: 2 }, { command: '--tag fast', line: 4 }])
  })

  it('every candidate passes the check a proposal goes through, nothing is found in an empty repo, and the list is capped', () => {
    for (const c of gateCandidates(repo)) expect(sourceProblem(repo, c.command, c.source), c.command).toBeNull()
    const empty = join(dir, 'notes')
    mkdirSync(empty)
    put('README.md', 'Run the tests with care.\n', empty)
    expect(gateCandidates(empty)).toEqual([])
    const many = join(dir, 'many')
    put('Makefile', Array.from({ length: 30 }, (_, i) => `test-${i}:\n\ttrue\n`).join(''), many)
    expect(gateCandidates(many)).toHaveLength(GATE_COMMANDS_MAX)
  })

  it('what a name or a command line checks', () => {
    expect(['test', 'test:unit', 'spec', 'lint', 'lint-ci', 'typecheck', 'type-check', 'check:types', 'build', 'rubocop'].map(kindOfName)).toEqual(['test', 'test', 'test', 'lint', 'lint', 'types', 'types', 'types', 'build', 'lint'])
    expect(['test:watch', 'lint:fix', 'dev', 'start', 'deploy', 'setup', 'release'].map(kindOfName)).toEqual([null, null, null, null, null, null, null])
    expect(['bin/rails test', 'bundle exec rubocop', 'npx tsc --noEmit', 'go vet ./...', 'docker build .', 'npm ci', 'npm run deploy', 'pytest ${{ matrix.path }}'].map(kindOfCommand)).toEqual(['test', 'lint', 'types', 'lint', 'build', null, null, null])
  })
})

describe('a command must be named by the repo', () => {
  it('the place is a file in the repo, a line in it, and the command or its name near that line', () => {
    expect(sourceProblem(repo, 'npm run lint', 'package.json:7')).toBeNull()
    expect(sourceProblem(repo, 'npm run lint', 'package.json:2')).toBeNull() // within 5 lines
    expect(sourceProblem(repo, 'vitest run', 'package.json:5')).toBeNull() // the command as written
    expect(sourceProblem(repo, 'npm run lint', 'package.json')).toBe('"package.json" is not a place: write path:line, the path from the repo\'s top')
    expect(sourceProblem(repo, 'npm run lint', 'Makefile:1')).toBe('Makefile is not a file in this repo')
    expect(sourceProblem(repo, 'npm run lint', `${repo}/package.json:7`)).toBe(`${repo}/package.json is not a path from the repo's top`)
    expect(sourceProblem(repo, 'npm run lint', 'package.json:40')).toBe('package.json has 13 lines, so line 40 is not in it')
    expect(sourceProblem(repo, 'npm run lint', 'package.json:0')).toBe('package.json has 13 lines, so line 0 is not in it')
    put('notes.md', 'Lint before you push.\n', dir) // beside the repo, not in it
    put('README.md', `${'\n'.repeat(20)}We lint with eslint.\n`)
    expect(sourceProblem(repo, 'npm run lint', '../notes.md:1')).toBe('../notes.md is outside the repo')
    expect(sourceProblem(repo, 'npm run e2e', 'package.json:7')).toBe('package.json:7 does not name it: neither "npm run e2e" nor "e2e" is within 5 lines of that line')
    expect(sourceProblem(repo, 'npm run lint', 'README.md:2')).toBe('README.md:2 does not name it: neither "npm run lint" nor "lint" is within 5 lines of that line')
    // A name counts as a whole word only: "lint" is not named by "linting".
    put('docs.md', 'We are linting soon.\n')
    expect(sourceProblem(repo, 'npm run lint', 'docs.md:1')).toMatch(/does not name it/)
    expect(sourceProblem(join(dir, 'gone'), 'npm run lint', 'package.json:7')).toBe(`the repo ${join(dir, 'gone')} is not there`)
  })

  it('the name the repo gives a command: a runner\'s script, a make target, else the program', () => {
    expect(['npm run lint', 'npm test', 'yarn build', 'pnpm exec vitest', 'make test', 'bundle exec rspec spec/models', 'CI=1 bin/rails test', 'python -m pytest', 'pytest'].map((c) => namesOf(c).name))
      .toEqual(['lint', 'test', 'build', 'vitest', 'test', 'rspec', 'rails', 'pytest', null])
  })

  it('a proposal with no place, a wrong place or a place for no command is refused, and nothing is posted', () => {
    expect(() => post({ found: ['test :: package.json:5', 'lint :: package.json:7'] })).toThrow('types: no place in the repo names it. Say where it was found: --found "types :: path:line"')
    expect(() => post({ found: ['test :: package.json:5', 'lint :: Makefile:1', 'types :: package.json:9'] })).toThrow('lint: Makefile is not a file in this repo. A gate command is one the repo already names: nothing is invented')
    put('notes.md', 'Run npm run lint before you push.\n', dir) // it names the command, but it is beside the repo, not in it
    expect(() => post({ found: ['test :: package.json:5', 'lint :: ../notes.md:1', 'types :: package.json:9'] })).toThrow('lint: ../notes.md is outside the repo. A gate command is one the repo already names: nothing is invented')
    expect(() => post({ found: ['test :: package.json:5', 'lint :: package.json:99', 'types :: package.json:9'] })).toThrow('lint: package.json has 13 lines, so line 99 is not in it.')
    expect(() => post({ commands: ['e2e :: npm run e2e'], found: ['e2e :: package.json:5'] })).toThrow('e2e: package.json:5 does not name it: neither "npm run e2e" nor "e2e" is within 5 lines of that line.')
    expect(() => post({ found: [...proposal().found, 'build :: package.json:10'] })).toThrow('--found names no --command: build')
    expect(() => post({ commands: ['test :: npm test', 'test :: npm run lint'], found: ['test :: package.json:5'] })).toThrow('two commands have the same label')
    expect(() => post({ commands: [] })).toThrow('name the gate commands: --command "label :: command"')
    expect(() => post({ commands: ['npm test'] })).toThrow('--command is "label :: value"; got "npm test"')
    expect(() => post({ commands: Array.from({ length: 13 }, (_, i) => `t${i} :: npm test`) })).toThrow('a gate has 12 commands at most; this names 13')
    expect(db.prepare('SELECT count(*) AS n FROM decisions').get()).toEqual({ n: 0 })
  })

  it('a command that can only pass is refused, in every form on the list', () => {
    expect(ALWAYS_PASSES.map((p) => p.name)).toEqual(['true', ':', 'exit 0', 'echo alone', 'ends in || true', 'ends in ; true'])
    const stuck = ['true', ' : ', 'exit 0', 'exit  0;', 'echo', 'echo all good', 'npm test || true', 'npm test ||true', 'npm test || :', 'npm test || exit 0', 'npm test; true']
    expect(stuck.map(whyAlwaysPasses)).toEqual(['true', ':', 'exit 0', 'exit 0', 'echo alone', 'echo alone', 'ends in || true', 'ends in || true', 'ends in || true', 'ends in || true', 'ends in ; true'])
    expect(['npm test', 'echo start && npm test', 'npm test || exit 1', 'bin/true', 'exit 1'].map(whyAlwaysPasses)).toEqual([null, null, null, null, null])
    put('Makefile', 'test:\n\tnpm test || true\n')
    for (const c of stuck.filter((x) => x.trim())) expect(() => post({ commands: [`test :: ${c}`], found: ['test :: package.json:5'] }), c).toThrow(/^test: ".*" always passes \(.+\), so it checks nothing\. A gate command must be able to fail$/)
    expect(() => post({ commands: ['test :: '], found: [] })).toThrow('--command is "label :: value"')
    // A CI line that swallows its failure is no candidate either.
    put('.github/workflows/ci.yml', 'jobs:\n  t:\n    steps:\n      - run: npm test || true\n')
    expect(gateCandidates(repo).map((c) => c.command)).not.toContain('npm test || true')
  })
})

describe('the gate card', () => {
  it('its text names the repo, every command with its kind and place, what it replaces and what was left out', () => {
    addRun(db, repo, { label: 'old', command: 'make check', group: 'gate' })
    const id = post({ context: ['Test framework: vitest.', 'CI: GitHub Actions.'] })
    expect(id).toBe('ABC-12/D7')
    const d = db.prepare('SELECT question, options, draft, kind, action, autonomy_item, status, context, session_id FROM decisions WHERE id = ?').get(id) as Record<string, string>
    expect(d).toMatchObject({ question: 'Use these 3 commands as the gate of shop_web?', kind: GATE_SETUP_KIND, action: 'consent', autonomy_item: GATE_SETUP_ITEM, status: 'open', session_id: 'lead' })
    expect(JSON.parse(d.options)).toEqual(['Approve :: the app saves these as the repo\'s gate', 'Change :: with your comment, Claude proposes again'])
    expect(JSON.parse(d.context)).toEqual(['Signoff AI checked that the repo names each command at the place shown, and ran none of them. Only your approval saves them: no session can set or change a gate.', 'Test framework: vitest.', 'CI: GitHub Actions.'])
    expect(d.draft.split('\n')).toEqual([
      `Repo: **shop_web** (\`${repo}\`)`, '',
      'The gate, 3 commands:', '',
      '1. **test** (tests): `npm test`, found at `package.json:5`',
      '2. **lint** (lint): `npm run lint`, found at `package.json:7`',
      '3. **types** (types): `npm run typecheck`, found at `package.json:9`', '',
      'Replaces the gate set today:', '', '- **old**: `make check`', '',
      'Left out:', '', '- `npm run build`: slow, and the tests already compile it', '',
      GATE_DOES
    ])
    // Posting saves nothing.
    expect(gateCommands(db, repo)).toEqual([{ label: 'old', command: 'make check' }])
    expect(openGateSetup(db, repo)?.id).toBe(id)
    expect(openGateSetup(db, join(dir, 'elsewhere'))).toBeUndefined()
  })

  it('with nothing set and nothing left out it says so, and a command it does not recognise is shown as such', () => {
    put('bin/verify', '#!/bin/sh\nexec ./scripts/verify-all\n')
    const text = gateSetupText({ repo, commands: [{ label: 'verify', command: 'bin/verify', kind: null, source: 'bin/verify:1' }], replaces: [], skipped: [] })
    expect(text.split('\n')).toEqual([`Repo: **shop_web** (\`${repo}\`)`, '', 'The gate, 1 command:', '', '1. **verify** (kind not recognised): `bin/verify`, found at `bin/verify:1`', '', 'Replaces: none set.', '', 'Left out: nothing.', '', GATE_DOES])
    post({ commands: ['verify :: bin/verify'], found: ['verify :: bin/verify:1'], skipped: [] })
    expect((db.prepare("SELECT draft FROM decisions WHERE id = 'ABC-12/D7'").get() as { draft: string }).draft).toBe(text)
  })

  it('the signature covers its text, and no session answers or settles it in any autonomy mode', () => {
    const id = post()
    expect(SIGNED_TEXT_ITEMS).toContain(GATE_SETUP_ITEM)
    for (const mode of ['ask', 'planFirst', 'factory', 'full'] as const) {
      db.prepare("UPDATE sessions SET mode = 'auto', autonomy = ? WHERE id = 'lead'").run(JSON.stringify({ mode, items: [...MODES[mode].items], plan: MODES[mode].plan }))
      for (const how of ['answer', 'settle'] as const) {
        expect(whyNotSelfAnswer(db, 'lead', id, { how, chatSettledNeedsCard: false, fallback: { mode: 'full', items: [...MODES.full.items], plan: false }, signed: () => true }), `${mode} ${how}`)
          .toEqual({ why: 'only the user approves a repo\'s gate', ordinary: false })
      }
    }
    expect(onlyTheUserAnswers(db, id)).toBe(true)
    // Posting under its item is refused: it is no autonomy item (the CLI's --item goes through this check).
    expect(() => postDecision(db, { ticket: 'ABC-12', number: 'D8', session: 'lead', question: 'Gate?', item: GATE_SETUP_ITEM, byClaude: 'claude (Full auto)', recommend: 'Approve' })).not.toThrow()
    expect(recordedByClaude(db, 'decision', 'ABC-12/D8')).toBe(false) // a row that says Claude settled it counts for nothing
  })
})

describe('your answer on the gate card', () => {
  it('approved: the repo\'s gate becomes exactly the card\'s commands, and the proposing session is told', () => {
    addRun(db, repo, { label: 'old', command: 'make check', group: 'gate' })
    addRun(db, repo, { label: 'Server', command: 'npm run dev', group: 'launch' })
    const id = post()
    expect(inApp(id, 'Approve')).toEqual(['lead'])
    expect(gateCommands(db, repo)).toEqual(SAVED)
    expect(customRuns(db, repo)).toEqual([{ label: 'Server', command: 'npm run dev', group: 'launch' }, ...SAVED.map((c) => ({ ...c, group: 'gate' }))])
    expect(told('lead')).toEqual([
      expect.stringMatching(/^The user answered ABC-12\/D7 .*: Approve\n/),
      'The user approved ABC-12/D7: Signoff AI saved 3 commands as the gate of shop_web (test, lint, types). It runs them on each piece\'s commit at signoff done. Change nothing else for this.'
    ])
    // Answered once: the same answer again sets nothing new, and the card cannot be posted over.
    expect(() => post()).toThrow('ABC-12/D7 is already answered: a new proposal goes on a new card')
  })

  it('approved while a job waits at its gate for this repo: its lead is told too, once when it also proposed', () => {
    touchSession(db, 'lead2', { cwd: repo, title: 'Refunds', via: 'chat', ticket: 'ABC-30' })
    waiting = [{ job: 'ABC-12/J1', lead: 'lead', pieces: ['API', 'Page'] }, { job: 'ABC-30/J1', lead: 'lead2', pieces: ['Refund API'] }, { job: 'ABC-40/J1', lead: 'removed', pieces: ['x'] }]
    expect(inApp(post({ session: 'other', ticket: 'CHECKS', number: 'D1' }), 'Approve')).toEqual(['other', 'lead', 'lead2'])
    expect(told('other')[1]).toMatch(/^The user approved CHECKS\/D1: Signoff AI saved 3 commands as the gate of shop_web/)
    expect(told('lead')).toEqual(['The gate of shop_web is set (CHECKS/D1: test, lint, types). Your job ABC-12/J1 waited for it. Each piece goes through it now: tell "API", "Page" to run signoff done again.'])
    expect(told('lead2')).toEqual(['The gate of shop_web is set (CHECKS/D1: test, lint, types). Your job ABC-30/J1 waited for it. Each piece goes through it now: tell "Refund API" to run signoff done again.'])
  })

  it('turned down: nothing changes, and the session reads your comment', () => {
    addRun(db, repo, { label: 'old', command: 'make check', group: 'gate' })
    const id = post()
    expect(inApp(id, 'Change: leave typecheck out, it takes ten minutes')).toEqual([])
    expect(gateCommands(db, repo)).toEqual([{ label: 'old', command: 'make check' }])
    expect(told('lead')).toEqual([expect.stringMatching(/^The user answered ABC-12\/D7 .*: Change: leave typecheck out, it takes ten minutes\n/)])
  })

  it('an answer nobody signed saves nothing: a row a session wrote, a settle, an answer recorded as Claude\'s', () => {
    const id = post()
    db.prepare("UPDATE decisions SET status = 'answered', answer = 'Approve', answered_by = 'board', answered_at = '2026-12-29T10:00:00+05:30' WHERE id = ?").run(id)
    expect(() => applyGateSetup(db, id, deps())).toThrow('ABC-12/D7: only the user\'s own answer in Signoff AI sets a repo\'s gate')
    db.prepare("UPDATE decisions SET status = 'open', answer = NULL, answered_by = NULL, answered_at = NULL WHERE id = ?").run(id)
    answer(db, id, 'Approve', 'claude (Full auto)')
    expect([recordedByClaude(db, 'decision', id), signer.who(db, 'decision', id)]).toEqual([false, null])
    expect(() => applyGateSetup(db, id, deps())).toThrow('only the user\'s own answer')
    db.prepare("UPDATE decisions SET status = 'open', answer = NULL, answered_by = NULL, answered_at = NULL WHERE id = ?").run(id)
    settle(db, id, 'lead', 'Approve', false)
    expect(() => applyGateSetup(db, id, deps())).toThrow('only the user\'s own answer')
    expect(gateCommands(db, repo)).toEqual([])
    // Still open: not answered, so nothing to apply.
    db.prepare("UPDATE decisions SET status = 'open', answer = NULL WHERE id = ?").run(id)
    expect(() => applyGateSetup(db, id, deps())).toThrow('ABC-12/D7 is not answered')
    // Any other card: nothing, no error.
    postDecision(db, { ticket: 'ABC-12', number: 'D9', session: 'lead', question: 'Round up?', options: ['Up', 'Down'] })
    expect(applyGateSetup(db, 'ABC-12/D9', deps())).toEqual([])
  })

  it('a card changed after posting saves nothing, and your answer is not recorded', () => {
    const tamper: [string, (id: string) => void][] = [
      ['its text', (id) => db.prepare("UPDATE decisions SET draft = replace(draft, 'npm test', 'true') WHERE id = ?").run(id)],
      ['what would be saved', (id) => db.prepare("UPDATE decisions SET item = replace(item, 'npm test', 'true') WHERE id = ?").run(id)],
      ['its item', (id) => db.prepare("UPDATE decisions SET autonomy_item = 'impl.details' WHERE id = ?").run(id)],
      ['every command', (id) => db.prepare('UPDATE decisions SET item = ? WHERE id = ?').run(JSON.stringify({ repo, commands: [], replaces: [], skipped: [] }), id)]
    ]
    tamper.forEach(([what, change], i) => {
      const id = post({ number: `D${20 + i}` })
      change(id)
      expect(() => inApp(id, 'Approve'), what).toThrow(`${id} was changed after the app posted it, so the answer sets nothing. The session proposes the gate again (signoff gate propose) and the app posts the card afresh.`)
      expect(db.prepare('SELECT status, answer FROM decisions WHERE id = ?').get(id), what).toEqual({ status: 'open', answer: null })
    })
    // Text and payload changed together, so the card reads as one piece: each command is still checked again.
    const reword = (id: string, s: GateSetup): void => void db.prepare('UPDATE decisions SET item = ?, draft = ? WHERE id = ?').run(JSON.stringify(s), gateSetupText(s), id)
    const both = post({ number: 'D30' })
    reword(both, { repo, commands: [{ label: 'test', command: 'npm test || true', kind: 'test', source: 'package.json:5' }], replaces: [], skipped: [] })
    expect(() => inApp(both, 'Approve')).toThrow('ABC-12/D30: "npm test || true" always passes (ends in || true), so nothing is saved.')
    const unnamed = post({ number: 'D31' })
    reword(unnamed, { repo, commands: [{ label: 'test', command: 'bin/pass', kind: 'test', source: 'package.json:5' }], replaces: [], skipped: [] })
    expect(() => inApp(unnamed, 'Approve')).toThrow('ABC-12/D31: test is no longer named where the card says (package.json:5 does not name it')
    expect(gateCommands(db, repo)).toEqual([])
    expect(told('lead')).toEqual([])
  })

  it('a newer proposal for the same repo withdraws the older open one, and leaves another repo\'s card alone', () => {
    const web2 = join(dir, 'shop_admin')
    put('package.json', PKG, web2)
    const first = post({ number: 'D7' })
    const elsewhere = post({ number: 'D8', repo: web2 })
    const second = post({ number: 'D9', session: 'other', commands: ['test :: npm test'], found: ['test :: package.json:5'], skipped: [] })
    expect(db.prepare('SELECT id, status, withdrawn_reason FROM decisions ORDER BY id').all()).toEqual([
      { id: first, status: 'withdrawn', withdrawn_reason: 'Replaced by ABC-12/D9' }, { id: elsewhere, status: 'open', withdrawn_reason: null }, { id: second, status: 'open', withdrawn_reason: null }
    ])
    expect(openGateSetup(db, repo)?.id).toBe(second)
    // The same --id while it waits: replaced in place. Another decision's id: refused.
    expect(post({ number: 'D9', commands: ['lint :: npm run lint'], found: ['lint :: package.json:7'] })).toBe(second)
    expect(openGateSetup(db, repo)?.setup.commands.map((c) => c.label)).toEqual(['lint'])
    postDecision(db, { ticket: 'ABC-12', number: 'D10', session: 'lead', question: 'Round up?', options: ['Up', 'Down'] })
    expect(() => post({ number: 'D10' })).toThrow('ABC-12/D10 is already another decision; give the gate its own --id')
  })
})

describe('the result report\'s line on the gate', () => {
  it('names the card you signed while its commands are the gate, and says so when they were set outside a card', () => {
    expect(gateSetupLine(db, repo, signed)).toBeNull() // no gate set: the report says that per piece
    const id = post()
    inApp(id, 'Approve')
    const day = (db.prepare('SELECT answered_at FROM decisions WHERE id = ?').get(id) as { answered_at: string }).answered_at.slice(0, 10)
    expect(gateSetupLine(db, repo, signed)).toBe(`Gate for shop_web: 3 commands, approved by you on ${day} (ABC-12/D7)`)
    // The signature is what counts, not the row.
    expect(gateSetupLine(db, repo, () => false)).toBe('Gate commands were set outside a signed card (shop_web: 3 commands)')
    // Changed afterwards from the terminal or the Run panel: no longer what you signed.
    addRun(db, repo, { label: 'smoke', command: 'bin/smoke', group: 'gate' })
    expect(gateSetupLine(db, repo, signed)).toBe('Gate commands were set outside a signed card (shop_web: 4 commands)')
    const other = join(dir, 'shop_admin')
    mkdirSync(other)
    addRun(db, other, { label: 'test', command: 'make test', group: 'gate' })
    expect(gateSetupLine(db, other, signed)).toBe('Gate commands were set outside a signed card (shop_admin: 1 command)')
  })
})
