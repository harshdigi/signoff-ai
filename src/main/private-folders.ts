// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { readdir } from 'fs/promises'
import { BoardError } from '../shared/board'
import { homedir, join, resolve } from '../shared/path'
import { isInside } from '../shared/system-paths'

// What the app may look into around the open folder (SIGNOFF-76).
// macOS asks "Signoff AI would like to access…" for each of your personal folders a program reads, and holds that
// program until you answer. Looking for repos or skills must therefore never wander into them.
// A project inside Documents is found when you open it, or a folder in Documents; not from your home folder.
const PERSONAL = ['Applications', 'Desktop', 'Documents', 'Downloads', 'Library', 'Movies', 'Music', 'Pictures', 'Public']

export const isPersonalFolder = (dir: string, home = homedir()): boolean => PERSONAL.some((name) => resolve(dir) === join(resolve(home), name))

// Your home folder, or a folder above it, is not a project: everything you have would be in it.
export function needProjectFolder(dir: string, home = homedir()): void {
  if (resolve(dir) === resolve(home) || isInside(resolve(dir), resolve(home))) throw new BoardError('That folder holds all your files. Open one project folder inside it.')
}

// Reads the folder once without holding the app: a macOS question about it is waited for here, off the main thread,
// and the reads after it are not asked again.
export async function folderAnswered(dir: string, read: (dir: string) => Promise<unknown> = readdir): Promise<void> {
  try {
    await read(dir)
  } catch (e) {
    if (!['EPERM', 'EACCES'].includes((e as NodeJS.ErrnoException).code ?? '')) throw e
    throw new BoardError(`Signoff AI may not read ${dir}.${process.platform === 'darwin' ? ' Allow it in System Settings → Privacy & Security → Files and Folders, then open the folder again.' : ''}`)
  }
}
