// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { homedir } from 'os'
import { dirname, join } from 'path'

// The store path comes from DECISION_IDE_DB, else the app's data folder (macOS path; other OSes in Phase 4).
export const dbPath = (): string =>
  process.env.DECISION_IDE_DB || join(homedir(), 'Library/Application Support/decision-ide/board.db')

// The app's data folder: the store's folder (main/index.ts: <userData>).
export const dataDir = (): string => dirname(dbPath())

// The add-ons folder sits beside the store in the app's data folder (main/index.ts: <userData>/addons).
export const addonsDir = (): string => join(dataDir(), 'addons')
