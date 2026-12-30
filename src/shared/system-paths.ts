// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { homedir } from 'os'
import { join, relative } from 'path'

// Paths and program names, the same words on every system (SIGNOFF-75).
// - Inside the app a path is written with "/", also on Windows (C:/work/api): git prints it so, and the window splits
//   on it. Windows itself takes both. What comes from outside (a folder dialog, Node's realpath, a hook) goes through
//   slashed() once.
const windows = process.platform === 'win32'

export const slashed = (path: string, win = windows): string => (win ? path.replace(/\\/g, '/') : path)

// The path from a folder to a file in it, with "/".
export const relativePath = (from: string, to: string): string => slashed(relative(from, to))

// A path as a shell command names it. On Windows Claude's commands run in Git Bash, where C:\work is also /c/work.
export const fromShell = (path: string, win = windows): string => (win ? slashed(path, win).replace(/^\/([a-z])(?=\/|$)/i, (_, drive: string) => `${drive.toUpperCase()}:`) : path)
export const isFullPath = (path: string, win = windows): boolean => path.startsWith('/') || (win && /^[a-z]:[\\/]/i.test(path))

// Whether a path is inside a folder (not the folder itself). Windows does not tell capitals apart.
export function isInside(folder: string, path: string, win = windows): boolean {
  const plain = (p: string): string => (win ? slashed(p, win).toLowerCase() : p)
  return plain(path).startsWith(plain(folder).replace(/\/+$/, '') + '/')
}

// A program of ours or one its own installer puts in a known folder: <name>.exe on Windows.
export const programName = (name: string, win = windows): string => (win ? `${name}.exe` : name)

// The folder the system keeps apps' data in; Electron's app.getPath('appData') is the same one.
export function appDataFolder(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform, home = homedir()): string {
  if (platform === 'darwin') return join(home, 'Library/Application Support')
  if (platform === 'win32') return env.APPDATA || join(home, 'AppData/Roaming')
  return env.XDG_CONFIG_HOME || join(home, '.config')
}

// The app's own folder in there.
// - macOS keeps the app's first name, so nobody's questions and answers stay behind; it moves in a later version (SIGNOFF-75).
// - The same names are in native/cli/signoff-cli.c and signoff-cli-win.c.
export const dataFolderName = (platform: NodeJS.Platform = process.platform): string => (platform === 'darwin' ? 'decision-ide' : 'signoff-ai')

// Windows calls it Path. Node reads it under any capitals from its own environment, but not from a copy, and copies are
// what programs are started with. So it is renamed once, at the start of the app and of the signoff command.
export function namePathPlainly(env: NodeJS.ProcessEnv = process.env, win = windows): void {
  if (!win) return
  const key = Object.keys(env).find((k) => k.toUpperCase() === 'PATH')
  if (!key || key === 'PATH') return
  const path = env[key]
  delete env[key]
  env.PATH = path
}
