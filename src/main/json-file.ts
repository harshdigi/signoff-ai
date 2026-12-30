// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { dirname } from '../shared/path'
import { mkdirSync, renameSync, writeFileSync } from 'fs'

// A small JSON record of the app's own (approvals), private to you.
// Written whole, then renamed: a read at the same moment never sees half a file.
export function writeJsonAtomically(file: string, value: unknown): void {
  mkdirSync(dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.tmp`
  writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n', { mode: 0o600 })
  renameSync(tmp, file)
}
