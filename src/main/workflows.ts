// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { checkStages, type Stage } from '../shared/factory'
import type { Store } from './store'

// Workflows (IDE/D21): saved team setups, i.e. how a session splits its work.
// - Built-in ones always exist; yours are stored in `settings` under 'workflows'.
// - A session started with one records its id (sessions.workflow). Splitting the work into child sessions is IDE/D22.

// count: how many sessions of this role; null = the parent proposes the number once it knows the task.
// readsOnly: the role never edits code, so it works in the lead's folder with no branch or worktree (SIGNOFF-40-TEAMS/D1).
export type Role = { role: string; count: number | null; does: string; readsOnly?: boolean }

// Setups saved before readsOnly existed: a role named "reviewer" reads only, as it always did; any other edits code.
export const readsOnly = (r: Pick<Role, 'role' | 'readsOnly'>): boolean => r.readsOnly ?? r.role === 'reviewer'
// goodFor / notFor: when to pick it, shown in the Workflows tab so a setup explains itself.
// stages: a factory (SIGNOFF-62, shared/factory.ts). The app moves a job through them, from the requirement you sign to
// the result you accept. A setup without stages runs as it always did: no job.
export type Workflow = { id: string; name: string; description: string; team: Role[]; goodFor: string[]; notFor: string[]; builtIn: boolean; stages?: Stage[] }

// The roles the factories share.
const REVIEWER: Role = { role: 'reviewer', count: 1, does: 'Reads each diff from the implementers and sends its findings to them to fix. Never edits code.', readsOnly: true }
const VERIFIER: Role = { role: 'verifier', count: 1, readsOnly: true, does: 'Starts once the reviewer has passed every piece (signoff job says when). Checks each criterion of the signed requirement against the code and the tests, and records each test case it checked with signoff test set. Never edits code.' }
const REQUIREMENT: Stage = { id: 'requirement', kind: 'requirement' }
const BUILD: Stage = { id: 'build', kind: 'build', role: 'implementer' }
const GATE: Stage = { id: 'gate', kind: 'gate' }
const REVIEW: Stage = { id: 'review', kind: 'review', role: 'reviewer' }
const VERIFY: Stage = { id: 'verify', kind: 'verify', role: 'verifier' }
const RESULT: Stage = { id: 'result', kind: 'result' }

export const BUILT_IN: Workflow[] = [
  {
    id: 'solo', name: 'Solo', description: 'One session does the whole task.', team: [], builtIn: true,
    goodFor: ['Small fixes and one-file changes', 'Questions about the code, investigations, exploring', 'Anything you would finish in about an hour'],
    notFor: ['Risky changes you want a second pair of eyes on: use Implement + review']
  },
  {
    id: 'implement-review', name: 'Implement + review', builtIn: true,
    description: 'One session builds, another reads every change and reports problems before you see it.',
    team: [
      { role: 'implementer', count: 1, does: 'Builds the change on its own branch and worktree.' },
      { role: 'reviewer', count: 1, does: 'Reads each diff from the implementers and sends its findings to them to fix. Never edits code.', readsOnly: true }
    ],
    goodFor: ['One feature where mistakes are costly: payments, auth, data migrations, money movement', 'Changes you want checked before you spend time reviewing them'],
    notFor: ['Quick fixes: three sessions cost more than the check is worth', 'Folders that are not git repos: implementers need worktrees']
  },
  {
    id: 'parallel', name: 'Parallel build', builtIn: true,
    description: 'The parent splits the task into independent pieces; each piece gets its own implementer, one reviewer checks all.',
    team: [
      { role: 'implementer', count: null, does: 'Builds one piece on its own branch and worktree.' },
      { role: 'reviewer', count: 1, does: 'Reads each diff from the implementers and sends its findings to them to fix. Never edits code.', readsOnly: true }
    ],
    goodFor: ['Tasks with independent parts: an API, its frontend page and the specs', 'One change repeated across several services or modules', 'Large tickets where waiting on one session is the bottleneck'],
    notFor: ['Parts that edit the same files: the merges conflict', 'Tasks whose design is not settled yet: settle it in a Solo session first', 'Folders that are not git repos: implementers need worktrees']
  },
  // ---- factories: setups with stages (SIGNOFF-62) ----
  {
    id: 'feature', name: 'Feature', builtIn: true,
    description: 'A feature from requirement to result. You sign what done means; implementers build it; the checks, a reviewer and a verifier each check it; you accept the result.',
    team: [{ role: 'implementer', count: null, does: 'Builds one piece on its own branch and worktree, with the tests that prove it.' }, REVIEWER, VERIFIER],
    stages: [REQUIREMENT, BUILD, GATE, REVIEW, VERIFY, RESULT],
    goodFor: ['A feature you can describe as a short list of what must be true when it is done', 'Work you want to hand over and come back to: you sign the requirement, the key decisions and the result', 'Changes where "the tests pass" is not proof enough: a second session checks every criterion'],
    notFor: ['Work whose goal is not clear yet: settle it in a Solo session first', 'Small fixes: several sessions cost more than the checks are worth', 'Folders that are not git repos: implementers need worktrees']
  },
  {
    id: 'bug-fix', name: 'Bug fix', builtIn: true,
    description: 'One implementer fixes a bug, checked like a feature. The requirement must include a criterion that the failing case is reproduced by a test before the fix.',
    team: [{ role: 'implementer', count: 1, does: 'Writes a test that fails the way the bug does, then fixes the code until it passes. Works on its own branch and worktree.' }, REVIEWER, VERIFIER],
    stages: [{ ...REQUIREMENT, note: 'One criterion must say: the failing case is reproduced by a test before the fix.' }, BUILD, GATE, REVIEW, VERIFY, RESULT],
    goodFor: ['A bug you can reproduce, or describe well enough for a test to reproduce', 'Bugs in costly places, where a wrong fix is worse than the bug'],
    notFor: ['A bug nobody can reproduce yet: use Investigation to find the cause first', 'A one-line fix you can check yourself: Solo is cheaper']
  },
  {
    id: 'review-comments', name: 'Review comments', builtIn: true,
    description: 'Addresses the review comments on a pull request. The requirement is the list of comments to address, one criterion each.',
    team: [{ role: 'implementer', count: 1, does: 'Changes the code for each comment in the requirement, on its own branch and worktree, and says which change answers which comment.' }, REVIEWER],
    stages: [{ ...REQUIREMENT, note: 'The criteria are the comments to address, one each.' }, BUILD, GATE, { ...REVIEW, note: 'The reviewer checks each comment against the change that answers it.' }, RESULT],
    goodFor: ['A pull request with review comments you agree with', 'Comments that ask for code changes'],
    notFor: ['Comments you want to push back on: answer those yourself', 'A review that asks for a redesign: that is a new feature']
  },
  {
    id: 'refactor', name: 'Refactor', builtIn: true,
    description: 'Changes how the code is built and keeps what it does. The gate must cover the code being moved: add the missing tests first, in their own commit.',
    team: [{ role: 'implementer', count: null, does: 'Moves or reshapes one part on its own branch and worktree. Changes no behaviour. Adds tests for code that has none before moving it.' }, REVIEWER, VERIFIER],
    stages: [{ ...REQUIREMENT, note: 'The criteria say what must behave the same afterwards.' }, BUILD, { ...GATE, note: 'The checks must cover the code being moved.' }, REVIEW, VERIFY, RESULT],
    goodFor: ['Splitting a large file or class, renaming across a module, replacing a pattern', 'Code with tests around it, or small enough to add them first'],
    notFor: ['Changes that also alter behaviour: use Feature, and say so in the requirement', 'Code with no tests and no way to add them: nothing would prove the behaviour was kept']
  },
  {
    id: 'investigation', name: 'Investigation', builtIn: true,
    description: 'Answers a question about the code. Nobody edits anything: investigators read and report, and a reviewer checks their findings against the code.',
    team: [{ role: 'investigator', count: null, readsOnly: true, does: 'Looks into one part of the question in the lead\'s folder and reports what it found, with file:line for each point. Never edits code.' }, { ...REVIEWER, does: 'Checks each finding against the code and records each test case it checked: signoff test set --idx N --status pass|fail --evidence "...". Never edits code.' }],
    stages: [{ ...REQUIREMENT, note: 'The requirement is the question, and what a complete answer must cover.' }, { id: 'build', kind: 'build', role: 'investigator' }, { id: 'verify', kind: 'verify', role: 'reviewer', note: 'The reviewer checks the findings; it did not make them.' }, RESULT],
    goodFor: ['Why does this happen? Where is this used? What would this change touch?', 'A bug nobody can reproduce yet', 'Any folder: nothing is edited, so no git repo is needed'],
    notFor: ['Anything that should end in a code change: use Feature or Bug fix once the answer is known']
  }
]
const KEY = 'workflows'
const ID = /^[a-z0-9][a-z0-9-]{1,40}$/

const mine = (db: Store): Workflow[] => {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(KEY) as { value: string } | undefined
  // Setups saved before goodFor / notFor existed have neither; they show as empty lists. One without stages stays so.
  return row ? (JSON.parse(row.value) as Workflow[]).map((w) => ({ ...w, goodFor: w.goodFor ?? [], notFor: w.notFor ?? [] })) : []
}

export const listWorkflows = (db: Store): Workflow[] => [...BUILT_IN, ...mine(db)]

export function getWorkflow(db: Store, id: string): Workflow {
  const w = listWorkflows(db).find((x) => x.id === id)
  if (!w) throw new Error(`no workflow ${id}`)
  return w
}

export type WorkflowInput = Omit<Workflow, 'builtIn' | 'goodFor' | 'notFor'> & { goodFor?: string[]; notFor?: string[] }
// The rules a setup must meet, for saving it and for a session proposing one (signoff team propose).
export function checkWorkflow(w: WorkflowInput): void {
  if (!ID.test(w.id)) throw new Error('a workflow id is 2-41 lowercase letters, digits or dashes')
  if (BUILT_IN.some((b) => b.id === w.id)) throw new Error(`${w.id} is built in; save it under another name`)
  if (!w.name.trim()) throw new Error('a workflow needs a name')
  for (const r of w.team) {
    if (!r.role.trim() || !r.does.trim()) throw new Error('each role needs a name and what it does')
    if (r.count !== null && !(Number.isInteger(r.count) && r.count >= 1 && r.count <= 10)) throw new Error(`${r.role}: count is 1-10, or empty for "the parent proposes"`)
    if (r.readsOnly !== undefined && typeof r.readsOnly !== 'boolean') throw new Error(`${r.role}: readsOnly is true or false`)
  }
  if (w.stages?.length) checkStages(w.stages, w.team.map((r) => ({ role: r.role, readsOnly: readsOnly(r) })))
}

// Adds or replaces one of yours. Built-in ones cannot be changed (save a copy under a new id instead).
export function saveWorkflow(db: Store, w: WorkflowInput): Workflow {
  checkWorkflow(w)
  const lines = (xs: string[] | undefined): string[] => (xs ?? []).map((x) => x.trim()).filter(Boolean)
  // An empty list of stages is no stages: the setup runs without a job.
  const { stages, ...rest } = w
  const saved: Workflow = { ...rest, name: w.name.trim(), goodFor: lines(w.goodFor), notFor: lines(w.notFor), builtIn: false, ...(stages?.length ? { stages } : {}) }
  const next = [...mine(db).filter((x) => x.id !== w.id), saved]
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(KEY, JSON.stringify(next))
  return saved
}

export function deleteWorkflow(db: Store, id: string): void {
  if (BUILT_IN.some((b) => b.id === id)) throw new Error(`${id} is built in and cannot be deleted`)
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(KEY, JSON.stringify(mine(db).filter((x) => x.id !== id)))
}

// One line per role, as the session header and the parent's instructions show it.
export const teamLine = (w: Workflow): string =>
  w.team.length ? w.team.map((r) => `${r.count ?? 'N'} ${r.role}${r.count === 1 ? '' : 's'}`).join(' + ') : 'one session'

// The stages of a setup that is a factory; null: it has none, so no job runs for it.
export const stagesOf = (w: Pick<Workflow, 'stages'>): Stage[] | null => (w.stages?.length ? w.stages : null)
