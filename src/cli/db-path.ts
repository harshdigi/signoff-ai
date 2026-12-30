// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { dirname, join } from '../shared/path'
import { appDataFolder, dataFolderName } from '../shared/system-paths'

// The store path comes from DECISION_IDE_DB, else the app's data folder.
export const dbPath = (): string =>
  process.env.DECISION_IDE_DB || join(appDataFolder(), dataFolderName(), 'board.db')

// The app's data folder: the store's folder (main/index.ts: <userData>).
export const dataDir = (): string => dirname(dbPath())

// The add-ons folder sits beside the store in the app's data folder (main/index.ts: <userData>/addons).
export const addonsDir = (): string => join(dataDir(), 'addons')
