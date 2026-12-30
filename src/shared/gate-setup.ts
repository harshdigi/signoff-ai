// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { basename } from './path'
import { GATE_SETUP_ITEM, type Signed } from './autonomy'
import { BoardError, decisionId, postDecision, queueMessage, withdraw } from './board'
import type { GateCommand } from './gate'
import { gateCommands, sameRepo, setGateCommands } from '../main/runs'
import type { Store } from '../main/store'

// Setting a repo's gate (SIGNOFF-62): a session proposes the gate commands as one card, and only your signed
// approval saves them.
// - A session reads the repo and names each command with the place in the repo that names it (file:line). The app
//   checks that place before it posts the card, and again before it saves anything.
// - The card's text is built here from what will be saved. Your signature covers that text (shared/proof.ts).
// - Approved: the app replaces the repo's gate commands with exactly the card's. No session writes them
//   (signoff run add --group gate is refused inside a session, cli/decide.ts).
// - A command that can only pass is refused (ALWAYS_PASSES). That list is a guard, not a proof: a script can still
//   be written to pass always, so the card shows every command and where it comes from for you to read.
export const GATE_SETUP_KIND = 'gate-setup'
export const GATE_SETUP_OPTIONS = ['Approve :: the app saves these as the repo\'s gate', 'Change :: with your comment, Claude proposes again']
export const GATE_APPROVED = /^approve/i // the card's Approve button sends this word (renderer board/sign-off.ts)
export const GATE_DOES = 'The app runs these on each piece\'s commit before a reviewer reads it; red stops the hand-over.'
export const GATE_CHECKED = 'Signoff AI checked that the repo names each command at the place shown, and ran none of them. Only your approval saves them: no session can set or change a gate.'
export const GATE_COMMANDS_MAX = 12 // on one card, and in one list of candidates

export type GateKind = 'test' | 'lint' | 'types' | 'build'
// kind null: the app does not recognise what the command checks; the card says so.
export type GateSetupCommand = { label: string; command: string; kind: GateKind | null; source: string }
export type SkippedCommand = { command: string; why: string }
// What a gate card keeps beside its text (decisions.item): what is saved on approval.
// - repo: the main checkout the gate belongs to. replaces: the gate commands set when the card was posted.
export type GateSetup = { repo: string; commands: GateSetupCommand[]; replaces: GateCommand[]; skipped: SkippedCommand[] }

const need = (cond: unknown, msg: string): void => {
  if (!cond) throw new BoardError(msg)
}
const plural = (n: number): string => `${n} command${n === 1 ? '' : 's'}`

// ---- what a command checks, from its name ------------------------------------------------------------------------
// A script that fixes, watches or serves is no check.
const NOT_A_CHECK = /(^|[:_.-])(watch|fix|write|dev|serve|start|ui|debug|update|install|clean|deploy|release|publish)($|[:_.-])/
// A script, target or bin file by its name: test, lint, typecheck, type-check, build and close variants (test:unit, lint-ci).
export function kindOfName(name: string): GateKind | null {
  const n = name.toLowerCase()
  if (NOT_A_CHECK.test(n)) return null
  const parts = n.split(/[:_.-]/)
  if (/type-?check|check[:_-]types/.test(n) || ['types', 'tsc', 'mypy', 'pyright'].some((t) => parts.includes(t))) return 'types'
  if (['lint', 'eslint', 'rubocop', 'ruff', 'flake8', 'stylelint'].some((t) => parts.includes(t))) return 'lint'
  if (['test', 'tests', 'spec', 'specs', 'rspec', 'pytest', 'jest', 'vitest'].includes(parts[0])) return 'test'
  if (['build', 'compile'].includes(parts[0])) return 'build'
  return null
}
// A command line by the tools it calls (a CI step, a command a session names).
const NOT_A_CHECK_COMMAND = /\b(deploy|publish|release|upload|docker\s+(push|login))\b|\$\{\{/
const COMMAND_KINDS: [GateKind, RegExp][] = [
  ['types', /\b(tsc|typecheck|type-check|mypy|pyright|srb tc|steep check)\b/],
  ['lint', /\b(lint|eslint|rubocop|standardrb|ruff|flake8|stylelint|golangci-lint|clippy|go vet)\b/],
  ['test', /\b(tests?|specs?|rspec|pytest|jest|vitest|phpunit|tox)\b/],
  ['build', /\b(build|compile)\b/]
]
export function kindOfCommand(command: string): GateKind | null {
  if (NOT_A_CHECK_COMMAND.test(command)) return null
  return COMMAND_KINDS.find(([, re]) => re.test(command))?.[0] ?? null
}

// ---- commands that can only pass ---------------------------------------------------------------------------------
export const ALWAYS_PASSES: { name: string; test: RegExp }[] = [
  { name: 'true', test: /^true$/ },
  { name: ':', test: /^:$/ },
  { name: 'exit 0', test: /^exit\s+0$/ },
  { name: 'echo alone', test: /^echo(\s[^;&|]*)?$/ },
  { name: 'ends in || true', test: /\|\|\s*(true|:|exit\s+0)$/ },
  { name: 'ends in ; true', test: /;\s*(true|:|exit\s+0)$/ }
]
// Which of them a command is; null: none (it can still be written to pass always: a guard, not a proof).
export function whyAlwaysPasses(command: string): string | null {
  const c = command.trim().replace(/[;\s]+$/, '')
  return ALWAYS_PASSES.find((p) => p.test.test(c))?.name ?? null
}

// ---- where a command is named ------------------------------------------------------------------------------------
// What must stand near the cited line: the command as written, or the name the repo gives it.
// - a runner's script or target: npm run lint is "lint", make test is "test";
// - else the program: bundle exec rspec is "rspec", bin/rails test is "rails".
const WRAPPERS = [['bundle', 'exec'], ['pnpm', 'exec'], ['poetry', 'run'], ['uv', 'run'], ['python', '-m'], ['python3', '-m'], ['npx']]
export function namesOf(command: string): { whole: string; name: string | null } {
  const whole = command.trim()
  let words = whole.split(/\s+/).filter((w) => !/^[A-Za-z_][A-Za-z0-9_]*=/.test(w))
  const wrapper = WRAPPERS.find((w) => w.every((x, i) => words[i] === x))
  if (wrapper) words = words.slice(wrapper.length)
  const runs = /^(npm|pnpm|yarn|bun|make)$/.test(words[0] ?? '') ? words.slice(1).find((w) => w !== 'run' && !w.startsWith('-')) : undefined
  const name = runs ?? basename(words[0] ?? '')
  return { whole, name: name.length > 1 && name !== whole ? name : null }
}
// The check itself reads the repo's files, so it comes from the main process (main/gate-candidates.ts sourceProblem).
// Why a place does not name a command; null: it does.
export type SourceCheck = (repo: string, command: string, source: string) => string | null

// ---- the card ----------------------------------------------------------------------------------------------------
const KIND_WORDS: Record<GateKind, string> = { test: 'tests', lint: 'lint', types: 'types', build: 'build' }
// The text you read and sign: the repo, each command with where it was found, what it replaces, what was left out.
export function gateSetupText(s: GateSetup): string {
  return [
    `Repo: **${basename(s.repo)}** (\`${s.repo}\`)`, '',
    `The gate, ${plural(s.commands.length)}:`, '',
    ...s.commands.map((c, i) => `${i + 1}. **${c.label}** (${c.kind ? KIND_WORDS[c.kind] : 'kind not recognised'}): \`${c.command}\`, found at \`${c.source}\``), '',
    ...(s.replaces.length ? ['Replaces the gate set today:', '', ...s.replaces.map((c) => `- **${c.label}**: \`${c.command}\``)] : ['Replaces: none set.']), '',
    ...(s.skipped.length ? ['Left out:', '', ...s.skipped.map((x) => `- \`${x.command}\`: ${x.why}`)] : ['Left out: nothing.']), '',
    GATE_DOES
  ].join('\n')
}

// "label :: rest", as the flags of signoff gate propose give them.
export function labelled(flag: string, text: string): { label: string; rest: string } {
  const at = text.indexOf('::')
  const [label, rest] = at < 0 ? ['', ''] : [text.slice(0, at).trim(), text.slice(at + 2).trim()]
  need(label && rest, `${flag} is "label :: value"; got "${text}"`)
  return { label, rest }
}

type CardRow = { id: string; status: string; item: string | null }
const setupOf = (row: { item: string | null }): GateSetup => JSON.parse(row.item ?? '{}') as GateSetup
// The gate card of a repo that waits for you; undefined: none.
export function openGateSetup(db: Store, repo: string): { id: string; setup: GateSetup } | undefined {
  const rows = db.prepare("SELECT id, status, item FROM decisions WHERE kind = ? AND status = 'open' ORDER BY created_at DESC, rowid DESC").all(GATE_SETUP_KIND) as CardRow[]
  const row = rows.find((r) => r.item && sameRepo(setupOf(r).repo, repo))
  return row && { id: row.id, setup: setupOf(row) }
}

// Posts the proposal as one card only the user answers. Nothing is saved for the repo here.
// - Every command needs a place in the repo that names it (found: "label :: path:line"), and must be able to fail.
// - A new --id: a new card; an older gate card of the repo that still waits is withdrawn ("Replaced by").
// - The same --id while it is still open: the card is replaced. Once answered: refused.
export type GateProposal = { ticket: string; number: string; session: string; repo: string; commands: string[]; found: string[]; skipped?: string[]; context?: string[] }
export function postGateSetup(db: Store, p: GateProposal, sourceProblem: SourceCheck): string {
  const id = decisionId(p.ticket, p.number)
  const name = basename(p.repo)
  need(p.commands.length, 'name the gate commands: --command "label :: command" [--command ...]')
  need(p.commands.length <= GATE_COMMANDS_MAX, `a gate has ${GATE_COMMANDS_MAX} commands at most; this names ${p.commands.length}`)
  const found = p.found.map((f) => labelled('--found', f))
  const commands = p.commands.map((c): GateSetupCommand => {
    const { label, rest: command } = labelled('--command', c)
    const stuck = whyAlwaysPasses(command)
    need(!stuck, `${label}: "${command}" always passes (${stuck}), so it checks nothing. A gate command must be able to fail`)
    const source = found.find((f) => f.label === label)?.rest
    need(source, `${label}: no place in the repo names it. Say where it was found: --found "${label} :: path:line" (signoff gate suggest lists the repo's own checks with theirs)`)
    const problem = sourceProblem(p.repo, command, source!)
    need(!problem, `${label}: ${problem}. A gate command is one the repo already names: nothing is invented`)
    return { label, command, kind: kindOfName(label) ?? kindOfCommand(command), source: source! }
  })
  const labels = commands.map((c) => c.label)
  need(new Set(labels).size === labels.length, 'two commands have the same label; each label names one command')
  const stray = found.filter((f) => !labels.includes(f.label))
  need(!stray.length, `--found names no --command: ${stray.map((f) => f.label).join(', ')}`)
  const skipped = (p.skipped ?? []).map((x) => labelled('--skipped', x)).map((x) => ({ command: x.label, why: x.rest }))
  const card = db.prepare('SELECT status, kind FROM decisions WHERE id = ?').get(id) as { status: string; kind: string | null } | undefined
  need(!card || card.kind === GATE_SETUP_KIND, `${id} is already another decision; give the gate its own --id`)
  need(!card || card.status === 'open', `${id} is already ${card?.status}: a new proposal goes on a new card (signoff gate propose with a new --id)`)
  const setup: GateSetup = { repo: p.repo, commands, replaces: gateCommands(db, p.repo), skipped }
  db.transaction(() => {
    const older = db.prepare("SELECT id, item FROM decisions WHERE kind = ? AND status = 'open' AND id != ?").all(GATE_SETUP_KIND, id) as CardRow[]
    postDecision(db, {
      ticket: p.ticket, number: p.number, session: p.session, action: 'consent', item: GATE_SETUP_ITEM, draft: gateSetupText(setup), options: GATE_SETUP_OPTIONS,
      question: `Use ${commands.length === 1 ? 'this command' : `these ${commands.length} commands`} as the gate of ${name}?`,
      // The app's own line first: a card shows its first lines, and this one says what was checked.
      context: [GATE_CHECKED, ...(p.context ?? [])]
    })
    db.prepare('UPDATE decisions SET kind = ?, item = ? WHERE id = ?').run(GATE_SETUP_KIND, JSON.stringify(setup), id)
    for (const o of older) if (o.item && sameRepo(setupOf(o).repo, p.repo)) withdraw(db, o.id, p.session, `Replaced by ${id}`)
  })()
  return id
}

// ---- your answer -------------------------------------------------------------------------------------------------
// A job that stands at its gate stage because this repo has no gate (shared/jobs.ts jobsWaitingForGate).
export type WaitingJob = { job: string; lead: string; pieces: string[] }
export type GateSetupDeps = {
  // The answer is the user's own, signed by the app (main/signer.ts). Anything else saves nothing.
  signed: Signed
  sourceProblem: SourceCheck
  waitingJobs: (repo: string) => WaitingJob[]
}

// The user answered a gate card. Approved: the repo's gate becomes exactly the card's commands, and the proposing
// session and the lead of each job that waited for it are told. Turned down: nothing changes.
// - The card must still read as the app posted it, and every command is checked again: a row changed after posting
//   saves nothing.
// - Returns the sessions to wake. A decision that is no gate card: nothing, an empty list.
export function applyGateSetup(db: Store, decision: string, deps: GateSetupDeps): string[] {
  const d = db.prepare('SELECT kind, item, status, answer, draft, autonomy_item, session_id FROM decisions WHERE id = ?').get(decision) as
    { kind: string | null; item: string | null; status: string; answer: string | null; draft: string | null; autonomy_item: string | null; session_id: string | null } | undefined
  if (!d || d.kind !== GATE_SETUP_KIND) return []
  need(d.status === 'answered' && d.answer, `${decision} is not answered`)
  need(deps.signed(decision), `${decision}: only the user's own answer in Signoff AI sets a repo's gate`)
  const setup = setupOf(d)
  const again = 'The session proposes the gate again (signoff gate propose) and the app posts the card afresh.'
  need(d.autonomy_item === GATE_SETUP_ITEM && Array.isArray(setup.commands) && setup.commands.length && (d.draft ?? '') === gateSetupText(setup).trim(), `${decision} was changed after the app posted it, so the answer sets nothing. ${again}`)
  if (!GATE_APPROVED.test(d.answer!.trim())) return []
  for (const c of setup.commands) {
    const stuck = whyAlwaysPasses(c.command)
    need(!stuck, `${decision}: "${c.command}" always passes (${stuck}), so nothing is saved. ${again}`)
    const problem = deps.sourceProblem(setup.repo, c.command, c.source)
    need(!problem, `${decision}: ${c.label} is no longer named where the card says (${problem}), so nothing is saved. ${again}`)
  }
  const name = basename(setup.repo)
  const list = setup.commands.map((c) => c.label).join(', ')
  const live = (session: string | null): session is string => !!session && !!db.prepare('SELECT 1 FROM sessions WHERE id = ?').get(session)
  return db.transaction(() => {
    const waiting = deps.waitingJobs(setup.repo).filter((w) => live(w.lead))
    setGateCommands(db, setup.repo, setup.commands.map((c) => ({ label: c.label, command: c.command })))
    const told: string[] = []
    if (live(d.session_id)) {
      queueMessage(db, d.session_id, `The user approved ${decision}: Signoff AI saved ${plural(setup.commands.length)} as the gate of ${name} (${list}). It runs them on each piece's commit at signoff done. Change nothing else for this.`, 'board', decision)
      told.push(d.session_id)
    }
    for (const w of waiting) {
      queueMessage(db, w.lead, `The gate of ${name} is set (${decision}: ${list}). Your job ${w.job} waited for it. Each piece goes through it now: tell ${w.pieces.map((p) => `"${p}"`).join(', ')} to run signoff done again.`, 'board', decision)
      told.push(w.lead)
    }
    return [...new Set(told)]
  })()
}

// ---- for the result report ---------------------------------------------------------------------------------------
// One line under "Checks run": the gate card you signed for the repo, when its commands are the gate set now; else
// that the gate was set outside a card (your terminal, the Run panel). null: the repo has no gate set.
// The card you signed whose commands are the repo's gate as it is set now; null: there is none.
// - The card must be approved by you (the app's signature), and still read as the app posted it: its text is what
//   the signature covers, so a card whose commands were rewritten in the store does not count.
// - A gate set or changed any other way (your terminal, the Run panel, a program writing the store) has no such card.
export function signedGateCard(db: Store, repo: string, signed: Signed): { id: string; answered_at: string | null } | null {
  const now = gateCommands(db, repo)
  if (!now.length) return null
  const same = (s: GateSetup): boolean => s.commands.length === now.length && s.commands.every((c, i) => c.label === now[i].label && c.command === now[i].command)
  const rows = db.prepare("SELECT id, item, answer, answered_at, draft FROM decisions WHERE kind = ? AND status IN ('answered', 'applied') ORDER BY answered_at DESC, rowid DESC").all(GATE_SETUP_KIND) as { id: string; item: string | null; answer: string | null; answered_at: string | null; draft: string | null }[]
  const card = rows.find((r) => r.item && sameRepo(setupOf(r).repo, repo) && GATE_APPROVED.test(r.answer ?? '') && same(setupOf(r)) && (r.draft ?? '') === gateSetupText(setupOf(r)).trim() && signed(r.id))
  return card ? { id: card.id, answered_at: card.answered_at } : null
}

export function gateSetupLine(db: Store, repo: string, signed: Signed): string | null {
  const now = gateCommands(db, repo)
  if (!now.length) return null
  const card = signedGateCard(db, repo, signed)
  return card ? `Gate for ${basename(repo)}: ${plural(now.length)}, approved by you on ${(card.answered_at ?? '').slice(0, 10)} (${card.id})` : `Gate commands were set outside a signed card (${basename(repo)}: ${plural(now.length)})`
}
