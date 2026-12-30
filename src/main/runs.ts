// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { existsSync, realpathSync } from 'fs'
import { GATE_GROUP, type GateCommand } from '../shared/gate'
import type { Store } from './store'
import type { Custom, TaskGroup } from './tasks'
import { slashed } from '../shared/system-paths'

// Run commands Claude (or you) added for a repo, when the folder's own files do not say how to run something.
// Stored in the app (settings key 'runs'), never written into the repo.
const KEY = 'runs'
export const GROUPS: TaskGroup[] = ['launch', 'console', 'test', 'seed', 'other', 'gate']
type All = Record<string, Custom[]>

const all = (db: Store): All => {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(KEY) as { value: string } | undefined
  return row ? (JSON.parse(row.value) as All) : {}
}
const save = (db: Store, a: All): void => void db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(KEY, JSON.stringify(a))

export const customRuns = (db: Store, root: string): Custom[] => all(db)[root] ?? []

export function addRun(db: Store, root: string, c: Custom): Custom[] {
  if (!c.label.trim() || !c.command.trim()) throw new Error('a run command needs a label and a command')
  if (!GROUPS.includes(c.group)) throw new Error(`group is one of ${GROUPS.join(', ')}`)
  const a = all(db)
  a[root] = [...(a[root] ?? []).filter((x) => x.label !== c.label.trim()), { label: c.label.trim(), command: c.command.trim(), group: c.group }]
  save(db, a)
  return a[root]
}

export function removeRun(db: Store, root: string, label: string): void {
  const a = all(db)
  a[root] = (a[root] ?? []).filter((x) => x.label !== label)
  save(db, a)
}

// A repo's gate commands (shared/gate.ts): the ones added in the group 'gate', in the order they were added.
// - None is a real answer: the gate is "not set". Nothing is guessed from the repo's files.
// - The repo is matched as written and as a real path (/tmp and /private/tmp are the same folder).
const real = (path: string): string => slashed(existsSync(path) ? realpathSync(path) : path)
export const sameRepo = (a: string, b: string): boolean => a === b || real(a) === real(b)
export function gateCommands(db: Store, repo: string): GateCommand[] {
  return Object.entries(all(db)).filter(([root]) => sameRepo(root, repo))
    .flatMap(([, runs]) => runs.filter((r) => r.group === GATE_GROUP).map((r) => ({ label: r.label, command: r.command })))
}

// The repo's gate becomes exactly these commands, in this order (a gate card you approved, shared/gate-setup.ts).
// - Gate commands kept under another spelling of the same folder go too. Its other run commands stay.
export function setGateCommands(db: Store, repo: string, commands: GateCommand[]): void {
  const a = all(db)
  for (const root of Object.keys(a)) if (sameRepo(root, repo)) a[root] = a[root].filter((r) => r.group !== GATE_GROUP)
  a[repo] = [...(a[repo] ?? []), ...commands.map((c) => ({ label: c.label, command: c.command, group: GATE_GROUP as TaskGroup }))]
  save(db, a)
}
