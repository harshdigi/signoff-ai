// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { delimiter, join, realpathSync, slashed, tmpdir } from '../../shared/path'
import { execFileSync } from 'child_process'
import { chmodSync, copyFileSync, existsSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'fs'
import { programName } from '../../shared/system-paths'

// What tests need to run on macOS, Linux and Windows alike (SIGNOFF-75).
export const WINDOWS = process.platform === 'win32'
export const HOST = join(__dirname, '../../../resources/host', programName('signoff-host'))

// A new folder of the test's own, by its real path with "/", as the app and git write it.
export const folderFor = (name: string): string => realpathSync.native(mkdtempSync(join(tmpdir(), name)))
// For the own host's sockets: their whole path may be 103 characters, and macOS's temp folder is long by itself.
export const hostFolder = (): string => (WINDOWS ? folderFor('sh-') : mkdtempSync('/tmp/sh-'))

// PATH with these folders first.
export const pathWith = (...folders: (string | undefined)[]): string => folders.filter(Boolean).join(delimiter)

// Makes a script (#!/bin/sh or node) a program that can be started by its name.
// - Windows starts only real programs: a small starter is put beside it as <name>.exe (fixtures/run-script.c). sh is
//   the one Git for Windows brings.
export function runnable(script: string): void {
  chmodSync(script, 0o755)
  if (!WINDOWS) return
  const node = /^#!.*\bnode/.test(readFileSync(script, 'utf8'))
  writeFileSync(`${script}.run`, node ? process.execPath : sh())
  copyFileSync(starter(), `${script}.exe`)
}
// Looked up at once: some tests change PATH.
const SH = !WINDOWS ? '/bin/sh' : [
  join(execFileSync('git', ['--exec-path'], { encoding: 'utf8' }).trim(), '../../../usr/bin/sh.exe'), 'C:/Program Files/Git/usr/bin/sh.exe'
].find((p) => existsSync(p))!
export const sh = (): string => SH
// The git on PATH, as a path sh and Node both take.
export const gitProgram = (): string => slashed(execFileSync(WINDOWS ? 'where' : 'which', ['git'], { encoding: 'utf8' }).split(/\r?\n/)[0])
// A folder that is there on every system, for sessions that need any folder.
export const ANY_FOLDER = WINDOWS ? tmpdir() : '/tmp'

function starter(): string {
  const at = join(tmpdir(), 'signoff-run-script.exe')
  if (existsSync(at)) return at
  // Test files run side by side: each builds its own, and the first to finish names it.
  const mine = join(mkdtempSync(join(tmpdir(), 'starter-')), 'run-script.exe')
  execFileSync('gcc', ['-O2', '-Wall', '-Werror', '-municode', '-static', '-s', '-o', mine, join(__dirname, 'fixtures/run-script.c')])
  try { renameSync(mine, at) } catch { if (!existsSync(at)) throw new Error('the starter for scripts could not be put in place') }
  return at
}

// Deletes a test's folder. Windows keeps a file that is still open (a store the test did not close): then it stays in
// the temp folder.
export function clear(folder: string): void {
  try { rmSync(folder, { recursive: true, force: true }) } catch (e) { if (!WINDOWS) throw e }
}
