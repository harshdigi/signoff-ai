// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import Database from 'better-sqlite3'
import { runActivityHook } from '../shared/activity'
import { dbPath } from './db-path'

// signoff hook activity <Event>: the plugin's status hooks (hooks.json; async, but SessionEnd waits so it lands before
// the session closes: watchdog.ts tells a quit from a crash by it). Built on its own
// (out/cli/hook-activity.cjs) so it starts fast: it runs on every tool call.
// - Never blocks or fails the turn: any error is printed and it exits 0.
// - No migrations: the app migrates the store at its start; a store without the table is an error, so it exits 0.
// - Waits for a lock at most LOCK_WAIT_MS; a write lost then is replaced by the next hook.
const LOCK_WAIT_MS = 200

export function main(event: string | undefined, stdin: string, atMs: number): number {
  try {
    if (!event) throw new Error('hook activity needs an event name')
    const db = new Database(dbPath(), { fileMustExist: true, timeout: LOCK_WAIT_MS })
    try {
      runActivityHook(db, event, stdin, atMs)
    } finally {
      db.close()
    }
  } catch (e) {
    console.error(`signoff hook activity: ${(e as Error).message}`)
  }
  return 0
}
