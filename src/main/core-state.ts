// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { join } from '../shared/path'
import type { Store } from './store'
import type { CoreBuildStage, CoreEvent } from '../shared/core-copy'

// What the app remembers about your private copy (SIGNOFF-59 step 6), one JSON row in settings (key 'coreCopy').
// The app is its only writer. signoff core build asks for a build through its own row (key 'coreBuildRequest'),
// which the app takes and deletes, so the two never overwrite each other.
export const CORE_DIR = 'core'
export const CORE_BUILDS_DIR = 'core-builds'
export const APP_BUNDLE = 'Signoff AI.app'
export const MAX_CORE_EVENTS = 50
const KEY = 'coreCopy'
const REQUEST_KEY = 'coreBuildRequest'

export type LastBuild = { at: number; ok: boolean; sha: string | null; stage: CoreBuildStage | null; tail: string[]; cancelled: boolean }
export type CoreCopyData = {
  base: string | null                      // the app commit branch `mine` sits on
  baseVersion: string | null               // the app version that commit came with
  lockHash: string | null                  // package-lock.json at the last npm ci
  staged: { sha: string; path: string; at: number } | null
  pendingSwap: { sha: string; at: number } | null
  building: { stage: CoreBuildStage; at: number } | null
  lastBuild: LastBuild | null
  needsCustomize: { onto: string; reason: string; at: number } | null
  blocked: string | null                   // why setup and replay are refused now (a build from uncommitted changes)
  events: CoreEvent[]                      // newest last
}
export const EMPTY_CORE: CoreCopyData = { base: null, baseVersion: null, lockHash: null, staged: null, pendingSwap: null, building: null, lastBuild: null, needsCustomize: null, blocked: null, events: [] }

export type CoreStateStore = { read(): CoreCopyData; write(next: CoreCopyData): void }

export const corePaths = (dataDir: string): { dir: string; builds: string; log: string } => ({
  dir: join(dataDir, CORE_DIR),
  builds: join(dataDir, CORE_BUILDS_DIR),
  log: join(dataDir, CORE_BUILDS_DIR, 'build.log')
})
// Written by your build once its window loaded and the store opened; the installer waits for it.
export const startedMarker = (dataDir: string, sha: string): string => join(dataDir, CORE_BUILDS_DIR, `started-${sha}`)
// Written by the installer when it put the previous app back; the app shows it once, then deletes it.
export const rolledBackRecord = (dataDir: string): string => join(dataDir, CORE_BUILDS_DIR, 'rolled-back.json')

export function settingsTableCore(db: Store): CoreStateStore {
  return {
    read: () => {
      const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(KEY) as { value: string } | undefined
      return { ...EMPTY_CORE, ...(row ? JSON.parse(row.value) as Partial<CoreCopyData> : {}) }
    },
    write: (next) => {
      db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(KEY, JSON.stringify(next))
    }
  }
}

export function memoryCore(): CoreStateStore {
  let data = structuredClone(EMPTY_CORE)
  return { read: () => structuredClone(data), write: (next) => { data = structuredClone(next) } }
}

export const withCoreEvent = (s: CoreCopyData, e: Omit<CoreEvent, 'at'>, at = Date.now()): CoreCopyData =>
  ({ ...s, events: [...s.events, { at, ...e }].slice(-MAX_CORE_EVENTS) })

// signoff core build: one request row; a second request before the app takes it keeps the first time.
export function requestCoreBuild(db: Store, at: number): void {
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO NOTHING').run(REQUEST_KEY, JSON.stringify({ at }))
}

export function pendingCoreBuild(db: Store): { at: number } | null {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(REQUEST_KEY) as { value: string } | undefined
  return row ? JSON.parse(row.value) as { at: number } : null
}

// The app takes the request: read and deleted in one statement.
export function takeCoreBuild(db: Store): { at: number } | null {
  const row = db.prepare('DELETE FROM settings WHERE key = ? RETURNING value').get(REQUEST_KEY) as { value: string } | undefined
  return row ? JSON.parse(row.value) as { at: number } : null
}

// What the app does with a waiting request. It is taken either way: one left while developer tools are off
// (developer-mode.ts) is dropped, so it cannot start a build when they are turned on later.
export function takeCoreBuildWhen(db: Store, developerOn: boolean): 'build' | 'ignored' | 'none' {
  if (!pendingCoreBuild(db) || !takeCoreBuild(db)) return 'none'
  return developerOn ? 'build' : 'ignored'
}

// signoff core status, one fact per line. ahead: your own commits on `mine`, null when the copy is not there.
export function coreStatusLines(s: CoreCopyData, o: { dir: string; source: string; exists: boolean; ahead: number | null; requested: { at: number } | null }): string[] {
  const blocked = s.blocked ? [`refused: ${s.blocked}`] : []
  if (!o.exists) return [`no private copy yet (it is made when Customize Signoff opens); source: ${o.source}`, ...blocked]
  const when = (at: number): string => new Date(at).toISOString()
  return [
    `copy: ${o.dir} (branch mine, never pushed)`,
    `source: ${o.source}`,
    ...blocked,
    `based on: ${s.base ?? 'unknown'}${s.baseVersion ? ` (app ${s.baseVersion})` : ''}`,
    `your commits on mine: ${o.ahead ?? 'unknown'}`,
    ...(s.needsCustomize ? [`needs Customize: ${s.needsCustomize.reason}`, `  resolve: cd ${o.dir} && git rebase ${s.needsCustomize.onto} mine; fix, git rebase --continue; then signoff core build`] : []),
    ...(o.requested ? [`build requested at ${when(o.requested.at)}; waits for the app to take it`] : []),
    ...(s.building ? [`building: ${s.building.stage} (since ${when(s.building.at)})`] : []),
    ...(s.lastBuild ? [s.lastBuild.ok ? `last build: ok (${s.lastBuild.sha?.slice(0, 12)}) at ${when(s.lastBuild.at)}` : `last build: ${s.lastBuild.cancelled ? 'stopped' : 'failed'} at ${s.lastBuild.stage} at ${when(s.lastBuild.at)} (signoff core log)`] : []),
    s.staged ? `staged: ${s.staged.sha.slice(0, 12)}; the user restarts into it from Add-ons ("Restart to use your build")` : 'staged: none'
  ]
}
