// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
// The rules of an edited file, pure (file-buffers.ts applies them). `base` is the text last read from or written to disk.
// - The file changed on disk: the same text is nothing; your own text is taken as saved; a clean buffer reloads;
//   a dirty one asks (Reload / Keep mine).
// - Save writes only when the disk still has `base`; otherwise it asks the same way, so nobody's edit is lost silently.
// - Closing a tab with unsaved changes asks first.
export type DiskVerdict = 'same' | 'adopt' | 'reload' | 'conflict'

export function diskVerdict(disk: string, base: string, current: string, dirty: boolean): DiskVerdict {
  if (disk === base) return 'same'
  if (disk === current) return 'adopt'
  return dirty ? 'conflict' : 'reload'
}

export const saveVerdict = (disk: string, base: string): 'write' | 'conflict' => (disk === base ? 'write' : 'conflict')

export const closeQuestion = (name: string): string => `${name} has unsaved changes. Close it and lose them?`

export function mayClose(dirty: boolean, name: string, ask: (question: string) => boolean): boolean {
  return !dirty || ask(closeQuestion(name))
}

// Which open files have unsaved changes, by tab key; the tab strip reads it.
export class DirtyFiles {
  private keys = new Set<string>()
  private listeners = new Set<() => void>()
  private version = 0

  set(key: string, dirty: boolean): void {
    if (this.keys.has(key) === dirty) return
    if (dirty) this.keys.add(key)
    else this.keys.delete(key)
    this.version++
    for (const l of this.listeners) l()
  }

  has(key: string): boolean {
    return this.keys.has(key)
  }

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  getVersion = (): number => this.version
}
