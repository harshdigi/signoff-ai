// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2

// Slow reads shared by everyone who asks for the same thing (SIGNOFF-38-PERF/D3, SIGNOFF-39-PROCS/D4):
// - asked again while it runs: the same run is used;
// - asked again within maxAge of when it finished: the last result is used;
// - expire(): a file changed. A finished result is read again when next asked. A run under way may have read the files
//   before the change, so once it ends it counts as old, and onStale says to ask again;
// - a failed read is not kept.
type Read<T> = { at: number; result: Promise<T>; running: boolean; dirty: boolean }

export class SharedReads<T> {
  private reads = new Map<string, Read<T>>()

  constructor(private onStale: () => void) {}

  get(key: string, maxAge: number, read: () => Promise<T>, onRead: (value: T) => void = () => {}): Promise<T> {
    const hit = this.reads.get(key)
    if (hit && (hit.running || Date.now() - hit.at < maxAge)) return hit.result
    const entry: Read<T> = { at: 0, result: read(), running: true, dirty: false }
    this.reads.set(key, entry)
    entry.result.then((value) => {
      entry.running = false
      // Fresh from when it finished, so a slow read is not already old on arrival.
      entry.at = entry.dirty ? 0 : Date.now()
      onRead(value)
      if (entry.dirty) this.onStale()
    }, () => {
      this.reads.delete(key)
      if (entry.dirty) this.onStale()
    })
    return entry.result
  }

  expire(matches: (key: string) => boolean): void {
    for (const [key, r] of this.reads) if (matches(key)) { r.at = 0; r.dirty = r.running }
  }

  results(): Promise<T>[] {
    return [...this.reads.values()].map((r) => r.result)
  }
}
