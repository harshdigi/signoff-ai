// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { accessSync, constants, statSync } from 'fs'
import { delimiter, isAbsolute, join } from 'path'
import { slashed } from '../shared/system-paths'

// Where a program is found: an absolute path as given, else the first match on PATH. A relative path with a slash
// (./x, bin/x) is never looked up: it would name a file of whatever folder the program starts in.
export function commandOnPath(command: string, path = process.env.PATH ?? ''): string | null {
  const runnable = (f: string): boolean => {
    try {
      accessSync(f, constants.X_OK)
      return statSync(f).isFile()
    } catch {
      return false
    }
  }
  // Windows finds a program by its name plus one of these endings. A .cmd or .bat is not one: it needs a shell to run.
  const names = process.platform === 'win32' && !/\.(exe|com)$/i.test(command) ? [`${command}.exe`, `${command}.com`] : [command]
  const first = (dir: string): string | null => names.map((n) => slashed(dir ? join(dir, n) : n)).find(runnable) ?? null
  if (/[/\\]/.test(command)) return isAbsolute(command) ? first('') : null
  // Only absolute PATH entries count: "." or "bin" on PATH would again mean a file of the folder it starts in.
  for (const d of path.split(delimiter)) {
    const found = d && isAbsolute(d) ? first(d) : null
    if (found) return found
  }
  return null
}
