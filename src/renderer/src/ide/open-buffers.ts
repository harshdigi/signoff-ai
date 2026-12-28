// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { DirtyFiles } from './buffer-state'
import type { SaveFailure } from '../../../shared/unsaved'

// What the tab strip needs from open file buffers, without loading the editor's chunk (file-buffers.ts is in it).
export const dirtyFiles = new DirtyFiles()

// Until file-buffers.ts loads no buffer exists, so closing a tab has nothing to drop.
let dropBuffer: (key: string) => void = () => {}
export const onCloseBuffer = (drop: (key: string) => void): void => { dropBuffer = drop }
export const closeBuffer = (key: string): void => dropBuffer(key)

// The question on quit (unsaved-report.ts): which files are unsaved, and Save all.
// Until file-buffers.ts loads no buffer exists: none is unsaved, and Save all has nothing to save.
type Unsaved = { paths: () => string[]; saveAll: () => Promise<SaveFailure[]> }
let unsaved: Unsaved = { paths: () => [], saveAll: async () => [] }
export const onUnsaved = (u: Unsaved): void => { unsaved = u }
export const unsavedPaths = (): string[] => unsaved.paths()
export const saveAllUnsaved = (): Promise<SaveFailure[]> => unsaved.saveAll()
