// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { firstCopyDays, KEEP_FOREVER } from '../shared/copy-retention'
import { getSettings, saveSettings } from './settings'
import type { Store } from './store'

// How long conversation copies are kept (shared/copy-retention.ts), read from and recorded in Settings.

// Days for TranscriptCopies. Not recorded yet: forever, so nothing is deleted before a time is on record.
export const copyKeepDays = (db: Store): number => getSettings(db).transcriptCopyDays ?? KEEP_FOREVER

// App start: records the time once. Returns what was recorded, or null when a time was already there.
// hasCopies: this install already keeps copies, so it starts at forever and nothing of yours is deleted.
export function settleCopyRetention(db: Store, hasCopies: boolean): number | null {
  if (getSettings(db).transcriptCopyDays !== null) return null
  return saveSettings(db, { transcriptCopyDays: firstCopyDays(hasCopies) }).transcriptCopyDays
}
