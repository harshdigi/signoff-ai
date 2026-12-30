// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { watch, type FSWatcher } from 'fs'
import { slashed } from '../shared/system-paths'

// Repos watched for file changes (SIGNOFF-39-PROCS/D4): macOS reports them (FSEvents), so git runs after an edit,
// not on a timer.
// - changes settle for SETTLE_MS first, so a save or checkout of many files is one run;
// - git's own churn (objects, logs, lock files) and node_modules are ignored;
// - a watch that fails is dropped with a log line; the 60 s re-read still covers its repo;
// - the change comes with the paths that changed (from the root), or null when there were over MAX_FILES_TOLD.
const SETTLE_MS = 500
const MAX_FILES_TOLD = 200
const IGNORED = /(^|\/)(node_modules|\.git\/objects|\.git\/logs)(\/|$)|\.lock$/
export const ignored = (file: string): boolean => IGNORED.test(file)

export class RepoWatch {
  private watchers = new Map<string, FSWatcher>()
  private timers = new Map<string, NodeJS.Timeout>()
  private changed = new Map<string, Set<string>>()

  // skip: which changed paths to leave out (the add-ons folder passes its own: it ignores all of .git).
  constructor(private onChange: (root: string, files: string[] | null) => void, private settleMs = SETTLE_MS, private skip: (file: string) => boolean = ignored) {}

  // Watches exactly these roots: new ones start, ones no longer listed stop.
  set(roots: Iterable<string>): void {
    const want = new Set(roots)
    for (const r of [...this.watchers.keys()]) if (!want.has(r)) this.drop(r)
    for (const r of want) if (!this.watchers.has(r)) this.add(r)
  }

  roots(): string[] {
    return [...this.watchers.keys()]
  }

  close(): void {
    this.set([])
  }

  private add(root: string): void {
    try {
      const w = watch(root, { recursive: true }, (_event, name) => {
        const file = name ? slashed(String(name)) : ''
        if (file && this.skip(file)) return
        const files = this.changed.get(root) ?? new Set<string>()
        this.changed.set(root, files.add(file))
        clearTimeout(this.timers.get(root))
        this.timers.set(root, setTimeout(() => {
          this.timers.delete(root)
          this.changed.delete(root)
          // No path given for one of them, or too many: the caller is told it cannot know which.
          this.onChange(root, files.has('') || files.size > MAX_FILES_TOLD ? null : [...files])
        }, this.settleMs))
      })
      w.on('error', (e) => {
        console.error(`watching ${root} stopped:`, e.message)
        this.drop(root)
      })
      this.watchers.set(root, w)
    } catch (e) {
      console.error(`could not watch ${root}:`, (e as Error).message)
    }
  }

  private drop(root: string): void {
    this.watchers.get(root)?.close()
    this.watchers.delete(root)
    clearTimeout(this.timers.get(root))
    this.timers.delete(root)
    this.changed.delete(root)
  }
}
