// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import type { BuildInfo } from './core-copy'

// The commit and source this app was built from, baked in by electron.vite.config.ts (define). Only the app's own
// bundle has it; elsewhere (tests) commit and source are null and dirty is false.
export const buildInfo = (): BuildInfo =>
  typeof __CORE_BUILD__ === 'undefined' ? { commit: null, source: null, dirty: false } : __CORE_BUILD__
