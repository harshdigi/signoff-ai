// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import type { Store } from './store'
import type { AddonActivity } from '../shared/addon-api'

// What the add-on host remembers, as one JSON row in the settings table (key 'addons'), beside the app settings.
// - disabled: switched off by you or by the host (crash, failed load);
// - approvals are NOT here: they live in their own file, written only after the macOS dialog (addon-approvals.ts).
//   Rows named approved / approvedPrograms from before SIGNOFF-61 are ignored: every code add-on asks once again;
// - settings: each add-on's own settings (settings.get/set);
// - crashes / lastError: per add-on, reset when a new version loads cleanly;
// - activity: the last MAX_ACTIVITY events, newest last.
export const MAX_ACTIVITY = 200
export const MAX_SETTINGS_BYTES = 64 * 1024

export type AddonStateData = {
  disabled: string[]
  settings: Record<string, Record<string, unknown>>
  crashes: Record<string, number>
  lastError: Record<string, string>
  activity: AddonActivity[]
}
export const EMPTY_STATE: AddonStateData = { disabled: [], settings: {}, crashes: {}, lastError: {}, activity: [] }

export type AddonStateStore = { read(): AddonStateData; write(next: AddonStateData): void }

const KEY = 'addons'

export function settingsTableState(db: Store): AddonStateStore {
  return {
    read: () => {
      const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(KEY) as { value: string } | undefined
      const kept = row ? JSON.parse(row.value) as Partial<AddonStateData> : {}
      // Only the fields above: whatever else the row holds (old approvals) is dropped on the next write.
      return { disabled: kept.disabled ?? [], settings: kept.settings ?? {}, crashes: kept.crashes ?? {}, lastError: kept.lastError ?? {}, activity: kept.activity ?? [] }
    },
    write: (next) => {
      db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(KEY, JSON.stringify(next))
    }
  }
}

export function memoryState(): AddonStateStore {
  let data = structuredClone(EMPTY_STATE)
  return { read: () => structuredClone(data), write: (next) => { data = structuredClone(next) } }
}

export const withActivity = (s: AddonStateData, e: AddonActivity): AddonStateData => ({ ...s, activity: [...s.activity, e].slice(-MAX_ACTIVITY) })
