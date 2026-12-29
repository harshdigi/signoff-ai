// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import type { SaveFailure } from '../../../shared/unsaved'

// The page's side of the question on quit (shared/unsaved.ts).
// - Tells main which files are unsaved: once at start (a page loaded again has none), then on every change.
// - Saves them all when main asks, and answers with the ones that could not be saved.
type Bridge = { report: (paths: string[]) => void; saved: (id: number, failed: SaveFailure[]) => void; onSaveAll: (cb: (id: number) => void) => unknown }
type Files = { subscribe: (fn: () => void) => unknown; paths: () => string[]; saveAll: () => Promise<SaveFailure[]> }

export function reportUnsaved(bridge: Bridge, files: Files, why: (e: unknown) => string): void {
  const tell = (): void => bridge.report(files.paths())
  tell()
  files.subscribe(tell)
  bridge.onSaveAll((id) => void files.saveAll().then((failed) => bridge.saved(id, failed), (e: unknown) => bridge.saved(id, [{ path: 'Save all', why: why(e) }])))
}
