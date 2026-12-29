// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { existsSync, watch, type FSWatcher } from 'fs'
import type { Store } from './store'

// Tells listeners when the store's files change: any commit, by the app, decide, a hook or the MCP server.
// - Watches <board.db>-wal (WAL mode: every commit writes it) and <board.db> (checkpoints). -shm is left out:
//   readers touch it too. Each file is watched itself: on macOS a folder watch does not report writes to a file.
// - One pair of watchers per store file, shared; closed when its last listener leaves.
// - A watched file replaced or removed ('rename', e.g. -wal after the last connection closed) or a watch error: that
//   watcher is dropped and made again by ensureStoreWatch (each fire, and the users' safety polls).
// - Events are debounced: a burst of commits is one call, STORE_DEBOUNCE_MS after the last.
// - Not a promise: a watcher can miss events or fail (on macOS a new watch starts a moment late, so a write right
//   then is missed). Each user keeps a slow safety poll.
export const STORE_DEBOUNCE_MS = 150

type Entry = { files: string[]; watchers: Map<string, FSWatcher>; listeners: Set<() => void>; timer: NodeJS.Timeout | null }
const entries = new Map<string, Entry>()

const fire = (e: Entry): void => {
  e.timer = null
  ensure(e)
  for (const l of [...e.listeners]) l()
}

const changed = (e: Entry): void => {
  if (e.timer) clearTimeout(e.timer)
  e.timer = setTimeout(() => fire(e), STORE_DEBOUNCE_MS)
}

const drop = (e: Entry, file: string): void => {
  e.watchers.get(file)?.close()
  e.watchers.delete(file)
}

// Watches each store file that exists and is not watched yet.
function ensure(e: Entry): void {
  for (const file of e.files) {
    if (e.watchers.has(file) || !existsSync(file)) continue
    try {
      const w = watch(file, (event) => {
        if (event === 'rename') drop(e, file)
        changed(e)
      })
      w.on('error', () => drop(e, file))
      e.watchers.set(file, w)
    } catch (err) {
      console.error(`could not watch ${file}; safety polls still run:`, err)
    }
  }
}

export function onStoreChange(db: Store, listener: () => void): () => void {
  const path = db.name
  // An in-memory store has no files to watch: only the safety polls see its changes.
  if (!path || path === ':memory:') return () => {}
  let e = entries.get(path)
  if (!e) {
    e = { files: [`${path}-wal`, path], watchers: new Map(), listeners: new Set(), timer: null }
    entries.set(path, e)
  }
  const entry = e
  entry.listeners.add(listener)
  ensure(entry)
  return () => {
    entry.listeners.delete(listener)
    if (entry.listeners.size) return
    if (entry.timer) clearTimeout(entry.timer)
    for (const file of [...entry.watchers.keys()]) drop(entry, file)
    entries.delete(path)
  }
}

// Remakes watchers that were dropped. The safety polls call it.
export function ensureStoreWatch(db: Store): void {
  const e = entries.get(db.name)
  if (e) ensure(e)
}
