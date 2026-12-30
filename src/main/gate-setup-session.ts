// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { basename } from '../shared/path'
import type { GateCommand } from '../shared/gate'
import { openGateSetup } from '../shared/gate-setup'
import { AREA_NAMES, rulesFor } from '../shared/sensitive'
import { repoRootOf } from './gate-runner'
import type { ChatPort } from './pipeline'
import { gateCommands } from './runs'
import { getSettings } from './settings'
import type { Store } from './store'
import { runRoots } from './tasks'
import { detectFramework } from './testing'
import { getWorkspace, isTrusted, TRUST_FIRST } from './workspace'

// The gate of the open repo(s), for the Workflows tab (SIGNOFF-62): whether checks are set, and "Set up checks",
// which starts a session that reads the repo and proposes its gate as one card (shared/gate-setup.ts).
// - The session is started by your click only. It proposes; your approval of its card is what saves a gate.
// card: the repo's gate card that waits for you; null: none.
export type RepoGate = { repo: string; name: string; commands: GateCommand[]; card: string | null }
// The setup session's cards go under this ticket: it works for a repo, not for a ticket of yours.
export const GATE_SETUP_TICKET = 'CHECKS'

// The repos of a folder: the folder's own, and each repo directly inside it (a folder of repos). A folder git does
// not know has none.
export async function gateStatus(db: Store, folder: string): Promise<RepoGate[]> {
  const roots: string[] = []
  for (const dir of [folder, ...runRoots(folder)]) {
    const repo = await repoRootOf(dir).catch(() => null)
    if (repo && !roots.includes(repo)) roots.push(repo)
  }
  return roots.map((repo) => ({ repo, name: basename(repo), commands: gateCommands(db, repo), card: openGateSetup(db, repo)?.id ?? null }))
}

// What the setup session is told. framework: the test framework the app detects (testing.ts); sensitive: the areas
// this repo's sensitive rules cover today (Settings). The session only reports them on the card.
export function gateSetupPrompt(p: { repo: string; number: string; set: GateCommand[]; framework: string | null; sensitive: string[] }): string {
  const at = `--ticket ${GATE_SETUP_TICKET} --id ${p.number}`
  return [
    `Set up the checks of this repo (${p.repo}): its gate.`,
    'A gate is the repo\'s own checks: tests, lint, types, build. Signoff AI runs them on each piece\'s commit before a reviewer reads it.',
    p.set.length ? `Set today: ${p.set.map((c) => `${c.label} (${c.command})`).join(', ')}. Your card replaces them.` : 'None is set today.',
    '1. Run: signoff gate suggest   (the checks its files name, each with the place that names it; nothing is run)',
    '2. Read the CI config and the repo\'s own docs (README, CONTRIBUTING, CLAUDE.md) to confirm which of them the repo really runs, and which cannot run on a developer\'s machine.',
    `3. Propose them as one card:\n   signoff gate propose ${at} --command "label :: command" --found "label :: path:line" [--command ... --found ...] [--skipped "command :: why it is left out"] --context "..."`,
    `   Its --context lines say what you found, they change nothing: the test framework (Signoff AI detects: ${p.framework ?? 'none it knows'}), the CI system, and the sensitive areas this repo's rules cover today (${p.sensitive.join(', ') || 'none'}).`,
    `4. Wait for the answer: signoff wait ${at}. Only the user approves it, and Signoff AI saves the gate when they do. If they ask for a change, propose again with a new --id.`,
    'Change nothing else: no file of the repo, no CI file, no CLAUDE.md, no sensitive rule, no setting. Run none of the checks. Propose only commands a file in the repo names.'
  ].join('\n')
}

// Starts the setup session in a repo of the open folder and sends it the prompt. Returns the session.
export async function startGateSetup(db: Store, chat: ChatPort, repo: string): Promise<string> {
  const folder = getWorkspace(db).current
  if (!folder) throw new Error('open a folder first')
  if (!isTrusted(db, folder)) throw new Error(TRUST_FIRST)
  const gate = (await gateStatus(db, folder)).find((g) => g.repo === repo)
  if (!gate) throw new Error(`${repo} is not a repo of the open folder`)
  let n = 1
  while (db.prepare('SELECT 1 FROM decisions WHERE id = ?').get(`${GATE_SETUP_TICKET}/D${n}`)) n++
  const session = chat.create(repo, { ticket: GATE_SETUP_TICKET, title: `Checks · ${gate.name}` })
  const sensitive = [...new Set(rulesFor(getSettings(db).sensitiveRules, repo).map((r) => AREA_NAMES[r.area]))]
  chat.send(session, gateSetupPrompt({ repo, number: `D${n}`, set: gate.commands, framework: detectFramework(repo), sensitive }))
  return session
}
