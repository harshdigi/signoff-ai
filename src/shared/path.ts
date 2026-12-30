// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'

// Node's path functions, with one spelling on every system: "/", also on Windows (C:/work/api). SIGNOFF-75.
// - Why: on Windows Node answers C:\work and git answers C:/work. The app compares the two, keeps them and cuts at "/",
//   so a mix of both broke worktrees, trust, looks, tests and more, each in its own place.
// - Everything in the app uses this instead of 'path', and realpathSync, homedir and tmpdir from here too
//   (path.test.ts checks that). macOS and Linux: exactly Node's own.
// - Windows takes "/" everywhere, except where Explorer is asked to show a file: forExplorer().
const windows = process.platform === 'win32'
export const slashed = (p: string, win = windows): string => (win ? p.replace(/\\/g, '/') : p)

export const join = (...parts: string[]): string => slashed(path.join(...parts))
export const resolve = (...parts: string[]): string => slashed(path.resolve(...parts))
export const relative = (from: string, to: string): string => slashed(path.relative(from, to))
export const normalize = (p: string): string => slashed(path.normalize(p))
export const dirname = (p: string): string => slashed(path.dirname(p))
export const { basename, extname, isAbsolute, delimiter } = path
export const sep = '/'

export const homedir = (): string => slashed(os.homedir())
export const tmpdir = (): string => slashed(os.tmpdir())
export const workingFolder = (): string => slashed(process.cwd())
// Windows: the native one, which also writes short names (RUNNER~1) in full, as git does.
export const realpathSync = Object.assign(
  (p: string): string => slashed(windows ? fs.realpathSync.native(p) : fs.realpathSync(p)),
  { native: (p: string): string => slashed(fs.realpathSync.native(p)) }
)

export const forExplorer = (p: string, win = windows): string => (win ? p.replace(/\//g, '\\') : p)
