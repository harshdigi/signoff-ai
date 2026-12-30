// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { dirname, join } from '../shared/path'
import { lstatSync, readdirSync } from 'fs'
import { rm } from 'fs/promises'
import { APP_BUNDLE } from './core-state'

// Old install backups and staged builds (SIGNOFF-60). Each swap left a backup folder (the app before it and a copy
// of the board, about 370 MB) and each build left its staged app, for ever: 26 GB on one Mac.
// Once a build of yours has started, all but the newest KEEP_LAST of each are removed.
// - Only what the app makes is ever removed: in the backups folder, real folders named like a backup
//   (yyyymmdd-hhmmss); in the builds folder, real folders named by a commit that hold a staged app.
// - Anything else in those folders stays: other names, files, links (a link is never followed).
// - The build that is staged now is always kept.
export const KEEP_LAST = 3
export type PrunePlan = { dir: string; keep: string[]; remove: string[] } // folder names in dir, newest first

const BACKUP_NAME = /^\d{8}-\d{6}$/
const BUILD_NAME = /^[0-9a-f]{7,64}$/
const realFolders = (dir: string, name: RegExp): { name: string; mtimeMs: number }[] => {
  let names: string[]
  try {
    names = readdirSync(dir)
  } catch {
    return [] // no such folder yet: nothing to remove
  }
  return names.filter((n) => name.test(n)).flatMap((n) => {
    const st = lstatSync(join(dir, n), { throwIfNoEntry: false })
    return st?.isDirectory() ? [{ name: n, mtimeMs: st.mtimeMs }] : []
  })
}

// Backups are named by their time, so the newest names are the newest backups.
export function backupsToPrune(backups: string, keepLast = KEEP_LAST): PrunePlan {
  const names = realFolders(backups, BACKUP_NAME).map((f) => f.name).sort().reverse()
  return { dir: backups, keep: names.slice(0, keepLast), remove: names.slice(keepLast) }
}

// Staged builds by when they were staged; the one staged now (stagedSha) counts among those kept.
export function buildsToPrune(builds: string, stagedSha: string | null, keepLast = KEEP_LAST): PrunePlan {
  const staged = realFolders(builds, BUILD_NAME).filter((f) => lstatSync(join(builds, f.name, APP_BUNDLE), { throwIfNoEntry: false })?.isDirectory())
  const names = staged.sort((a, b) => Number(b.name === stagedSha) - Number(a.name === stagedSha) || b.mtimeMs - a.mtimeMs).map((f) => f.name)
  return { dir: builds, keep: names.slice(0, keepLast), remove: names.slice(keepLast) }
}

// Removes what the plan lists, one folder after another, without blocking the app. Returns the folders removed.
// A folder that cannot be removed is told to `log` and left; the next swap tries again.
export async function prune(plan: PrunePlan, log: (line: string) => void): Promise<string[]> {
  const removed: string[] = []
  for (const name of plan.remove) {
    const path = join(plan.dir, name)
    // Checked again here: only a real folder directly in the plan's folder, named as the app names them.
    if (dirname(path) !== plan.dir || !(BACKUP_NAME.test(name) || BUILD_NAME.test(name)) || !lstatSync(path, { throwIfNoEntry: false })?.isDirectory()) throw new Error(`not removing ${path}: not a backup or a staged build`)
    try {
      await rm(path, { recursive: true })
      removed.push(path)
    } catch (e) {
      log(`could not remove ${path}: ${(e as Error).message}`)
    }
  }
  return removed
}
