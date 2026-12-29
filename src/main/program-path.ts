// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { accessSync, constants, statSync } from 'fs'
import { delimiter, isAbsolute, join } from 'path'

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
  if (command.includes('/')) return isAbsolute(command) && runnable(command) ? command : null
  // Only absolute PATH entries count: "." or "bin" on PATH would again mean a file of the folder it starts in.
  for (const d of path.split(delimiter)) if (d && isAbsolute(d) && runnable(join(d, command))) return join(d, command)
  return null
}
