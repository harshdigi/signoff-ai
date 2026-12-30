// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { execFileSync } from 'child_process'
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { dirname, join } from 'path'
import { runnable } from './any-system'

// Temp git repos and fake commands for the private-copy tests (SIGNOFF-59 step 6). Nothing here touches a real app.
export const tempDir = (prefix: string): string => realpathSync(mkdtempSync(join(tmpdir(), prefix)))

const ID = ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', '-c', 'init.defaultBranch=main']
export const git = (cwd: string, ...args: string[]): string => execFileSync('git', [...ID, ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()

export function write(file: string, text: string): void {
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, text)
}

// A file written and committed; returns the commit.
export function commitFile(repo: string, rel: string, text: string, message = `change ${rel}`): string {
  write(join(repo, rel), text)
  git(repo, 'add', '--', rel)
  git(repo, 'commit', '-q', '-m', message)
  return git(repo, 'rev-parse', 'HEAD')
}

export function newRepo(dir: string): string {
  mkdirSync(dir, { recursive: true })
  git(dir, 'init', '-q')
  return dir
}

// A shell script on a fake PATH.
export function fakeCommand(binDir: string, name: string, body: string): string {
  const file = join(binDir, name)
  write(file, `#!/bin/sh\n${body}\n`)
  runnable(file)
  return file
}

// A minimal app bundle: Info.plist with a version, the Electron Framework file, one more file and one link.
export function fakeApp(app: string, version: string): void {
  write(join(app, 'Contents/Info.plist'), `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict><key>CFBundleShortVersionString</key><string>${version}</string></dict></plist>
`)
  write(join(app, 'Contents/Frameworks/Electron Framework.framework/Versions/A/Electron Framework'), `framework ${version}`)
  execFileSync('ln', ['-s', 'Versions/A/Electron Framework', join(app, 'Contents/Frameworks/Electron Framework.framework/Electron Framework')])
  write(join(app, 'Contents/MacOS/Signoff AI'), `app ${version}`)
}
