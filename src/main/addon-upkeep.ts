// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { checkAddon, type NodeRunner } from './addon-check'
import { addonFolders } from './addon-manifest'
import type { Store } from './store'
import type { UpkeepNotice } from '../shared/core-copy'

// Upkeep (SIGNOFF-59 step 7), one JSON row in settings (key 'upkeep'):
// - after an app update, every add-on is checked against the new interface (signoff addon check); one that fails stays
//   off with its reason ("Needs a fix after the update") until it passes again;
// - notices the window shows once: an add-on that needs a fix, one switched off for crashes (once per add-on version),
//   a build of your copy that was rolled back.
export const MAX_SEEN = 200

export type UpkeepData = {
  lastVersion: string | null              // the app version at the last start; null before the first
  needsFix: Record<string, string>        // add-on id → what the check found
  notices: UpkeepNotice[]                 // not seen yet
  seen: string[]                          // notice keys already shown, newest last
}
export const EMPTY_UPKEEP: UpkeepData = { lastVersion: null, needsFix: {}, notices: [], seen: [] }
export type UpkeepStore = { read(): UpkeepData; write(next: UpkeepData): void }
const KEY = 'upkeep'

export function settingsTableUpkeep(db: Store): UpkeepStore {
  return {
    read: () => {
      const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(KEY) as { value: string } | undefined
      return { ...EMPTY_UPKEEP, ...(row ? JSON.parse(row.value) as Partial<UpkeepData> : {}) }
    },
    write: (next) => {
      db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(KEY, JSON.stringify(next))
    }
  }
}

export function memoryUpkeep(): UpkeepStore {
  let data = structuredClone(EMPTY_UPKEEP)
  return { read: () => structuredClone(data), write: (next) => { data = structuredClone(next) } }
}

export const NEEDS_FIX = 'Needs a fix after the update'

export class AddonUpkeep {
  constructor(private dir: string, private state: UpkeepStore, private node: NodeRunner) {}

  // On start: when the app version changed (or was never recorded), check every add-on. Returns the ids checked.
  onStart(appVersion: string): string[] {
    const s = this.state.read()
    if (s.lastVersion === appVersion) return []
    const ids = addonFolders(this.dir)
    for (const id of ids) this.check(id, appVersion)
    this.update((x) => ({ ...x, lastVersion: appVersion }))
    return ids
  }

  needsFix(): Record<string, string> {
    return this.state.read().needsFix
  }

  // Checks one add-on again; true when it passes (and is no longer held off).
  recheck(id: string): boolean {
    return this.check(id, null)
  }

  // Add-ons held off: checked again (the add-ons folder changed, so the session may have fixed them). Returns the ids
  // that pass now.
  recheckHeld(): string[] {
    return Object.keys(this.needsFix()).filter((id) => this.recheck(id))
  }

  // The host switched an add-on off for crashes: told once per add-on version.
  crashDisabled(id: string, version: string, why: string): void {
    this.notice(`crash:${id}:${version}`, `Add-on ${id} ${version} was switched off (${why}). Ask Customize Signoff to fix it.`)
  }

  // A notice the window shows once. The same key is never told twice.
  notice(key: string, line: string): void {
    this.update((s) => (s.seen.includes(key) || s.notices.some((n) => n.key === key) ? s : { ...s, notices: [...s.notices, { key, line }] }))
  }

  notices(): UpkeepNotice[] {
    return this.state.read().notices
  }

  seen(key: string): void {
    this.update((s) => ({ ...s, notices: s.notices.filter((n) => n.key !== key), seen: [...s.seen.filter((k) => k !== key), key].slice(-MAX_SEEN) }))
  }

  private check(id: string, appVersion: string | null): boolean {
    const problems = checkAddon(this.dir, id, this.node)
    if (!problems.length) {
      this.update((s) => {
        const needsFix = { ...s.needsFix }
        delete needsFix[id]
        return { ...s, needsFix }
      })
      return true
    }
    const reason = problems.slice(0, 3).join('; ') + (problems.length > 3 ? `; and ${problems.length - 3} more` : '')
    this.update((s) => ({ ...s, needsFix: { ...s.needsFix, [id]: reason } }))
    if (appVersion) this.notice(`fix:${id}:${appVersion}`, `Add-on ${id} is off: ${NEEDS_FIX.toLowerCase()} (${reason}). Ask Customize Signoff to fix it.`)
    return false
  }

  private update(fn: (s: UpkeepData) => UpkeepData): void {
    this.state.write(fn(this.state.read()))
  }
}
