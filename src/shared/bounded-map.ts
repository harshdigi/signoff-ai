// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2

// A Map that keeps at most `max` entries: setting one makes it the newest, and the oldest go first.
// - For caches with no natural end (per file, per repo). Prefer removing entries when their owner ends.
export class BoundedMap<K, V> extends Map<K, V> {
  constructor(readonly max: number) {
    super()
  }

  override set(key: K, value: V): this {
    super.delete(key)
    super.set(key, value)
    for (const oldest of this.keys()) {
      if (this.size <= this.max) break
      this.delete(oldest)
    }
    return this
  }
}
