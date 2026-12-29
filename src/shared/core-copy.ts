// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import type { AddonChange } from './addon-api'

// Your private copy of the app's source (SIGNOFF-59 step 6) and the upkeep around it (step 7), as the window sees it.
// Pure types and one merge: main (core-manager.ts) fills them, the Add-ons view shows them.

// The public repository: the default source of your copy, and what the Customize session reads.
export const PUBLIC_REPO = 'https://github.com/harshdigi/signoff-ai'
export const CORE_BUILD_STAGES = ['prepare', 'install', 'typecheck', 'test', 'build', 'package', 'verify', 'stage'] as const
export type CoreBuildStage = (typeof CORE_BUILD_STAGES)[number]

export type CoreEvent = { at: number; what: 'build' | 'build failed' | 'swap' | 'rollback' | 'replay' | 'replay conflict'; detail: string }
export type UpkeepNotice = { key: string; line: string }
// One line of "What changed": an add-on version that went live, or something done to your copy of the app.
export type HistoryItem = { at: number; source: 'add-on' | 'core'; title: string; detail: string }
export const MAX_HISTORY = 50

export type CoreView = {
  exists: boolean                         // the copy has been made (<userData>/core)
  source: string                          // where it was cloned from (Settings: coreSource)
  base: string | null                     // the app commit your changes sit on
  staged: { sha: string; at: number } | null
  building: { stage: CoreBuildStage; at: number } | null
  lastBuild: { at: number; ok: boolean; stage: CoreBuildStage | null; tail: string[]; cancelled: boolean } | null
  needsCustomize: string | null           // why your changes could not be moved onto a new release
  blocked: string | null                  // why the copy cannot be made or replayed now (this app has uncommitted changes)
  canRestart: boolean                     // a staged build, and this app can swap itself (installed, macOS)
  notices: UpkeepNotice[]                 // not seen yet
  history: HistoryItem[]
}

// Add-on versions and copy events as one list, newest first, at most MAX_HISTORY.
export function whatChanged(changes: AddonChange[], events: CoreEvent[]): HistoryItem[] {
  const addons = changes.map((c): HistoryItem => ({ at: c.at, source: 'add-on', title: c.what === 'undo' ? `${c.id}: undo` : c.id, detail: c.detail }))
  const core = events.map((e): HistoryItem => ({ at: e.at, source: 'core', title: `Your build: ${e.what}`, detail: e.detail }))
  return [...addons, ...core].sort((a, b) => b.at - a.at).slice(0, MAX_HISTORY)
}
