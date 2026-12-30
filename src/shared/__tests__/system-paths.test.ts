// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { mkdtempSync, readFileSync, writeFileSync } from 'fs'
import { connect, createServer } from 'net'
import { tmpdir } from 'os'
import { join } from 'path'
import { describe, expect, it } from 'vitest'
import { listenAt, socketAddress } from '../local-socket'
import { processList, programOf } from '../process-list'
import { appDataFolder, dataFolderName, fromShell, isFullPath, isInside, namePathPlainly, programName, slashed } from '../system-paths'
import { parsePs } from '../../main/processes'
import { execFileSync } from 'child_process'

describe('paths and names on each system (SIGNOFF-75)', () => {
  it('writes Windows paths with /, and leaves a backslash in a Mac file name alone', () => {
    expect(slashed('C:\\work\\my app', true)).toBe('C:/work/my app')
    expect(slashed('/tmp/a\\b', false)).toBe('/tmp/a\\b')
  })
  it('tells what is inside a folder', () => {
    expect(isInside('C:\\Work', 'c:/work/api/x.ts', true)).toBe(true)
    expect(isInside('C:/', 'C:\\x', true)).toBe(true)
    expect(isInside('/work/api', '/work/api-2/x', false)).toBe(false)
    expect(isInside('/work/api', '/work/api', false)).toBe(false)
    expect(isInside('/Work', '/work/x', false)).toBe(false)
  })
  it('knows the data folder and program names', () => {
    expect(appDataFolder({}, 'darwin', '/Users/a')).toBe(join('/Users/a', 'Library/Application Support'))
    expect(appDataFolder({ APPDATA: 'C:\\Users\\a\\AppData\\Roaming' }, 'win32', 'x')).toBe('C:\\Users\\a\\AppData\\Roaming')
    expect(appDataFolder({ XDG_CONFIG_HOME: '/c' }, 'linux', '/home/a')).toBe('/c')
    expect(appDataFolder({}, 'linux', '/home/a')).toBe(join('/home/a', '.config'))
    expect((['darwin', 'win32', 'linux'] as const).map((p) => dataFolderName(p))).toEqual(['decision-ide', 'signoff-ai', 'signoff-ai'])
    // The native command finds the app by the same names.
    const native = (f: string): string => readFileSync(join(__dirname, '../../../native/cli', f), 'utf8')
    expect(native('signoff-cli.c')).toContain('"/Library/Application Support/decision-ide/"')
    expect(native('signoff-cli.c')).toContain('"/.config/signoff-ai/"')
    expect(native('signoff-cli-win.c')).toContain('L"\\\\signoff-ai\\\\signoff.sock"')
    expect([programName('signoff-cli', true), programName('signoff-cli', false)]).toEqual(['signoff-cli.exe', 'signoff-cli'])
  })
  it('renames Path once', () => {
    const env: NodeJS.ProcessEnv = { Path: 'C:\\bin', A: '1' }
    namePathPlainly(env, true)
    expect(env).toEqual({ A: '1', PATH: 'C:\\bin' })
  })
})

describe('a socket found by a file', () => {
  it('serves and answers, also through a Windows pipe with a random name', async () => {
    const file = join(mkdtempSync(join(tmpdir(), 'sock-')), 's.sock')
    const server = createServer((s) => s.end('hello'))
    await listenAt(server, file)
    const said = await new Promise<string>((res, rej) => {
      let t = ''
      connect(socketAddress(file)).on('data', (d) => (t += d)).on('close', () => res(t)).on('error', rej)
    })
    server.close()
    expect(said).toBe('hello')
  })
  it('connects only to a pipe of ours', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'sock-')), 's.sock')
    expect(socketAddress(file, true)).toBe(file)
    writeFileSync(file, '\\\\.\\pipe\\signoff-ab12\n')
    expect(socketAddress(file, true)).toBe('\\\\.\\pipe\\signoff-ab12')
    writeFileSync(file, '\\\\.\\pipe\\other')
    expect(() => socketAddress(file, true)).toThrow('does not name a Signoff AI pipe')
    expect(readFileSync(file, 'utf8')).toBe('\\\\.\\pipe\\other')
  })
})

describe('paths in shell commands', () => {
  it('Git Bash names a drive /c; elsewhere /c is a folder', () => {
    expect(['/c/work/api', 'C:\\work', '/c', '/code/x', 'src/a'].map((p) => fromShell(p, true))).toEqual(['C:/work/api', 'C:/work', 'C:', '/code/x', 'src/a'])
    expect(fromShell('/c/work', false)).toBe('/c/work')
    expect(['C:/work', 'c:\\work', '/x', 'src', 'C:'].map((p) => isFullPath(p, true))).toEqual([true, true, true, false, false])
    expect(isFullPath('C:/work', false)).toBe(false)
  })
})

describe('the process list', () => {
  it('reads lines as Windows ends them', () => {
    expect(parsePs('12 4 0.5 2048 0-00:01:02 "C:\\x\\claude.exe" --resume\r\n13 12 0.0 10 0-00:00:01 cmd\r\n').map((r) => [r.pid, r.ppid, r.command])).toEqual([[12, 4, '"C:\\x\\claude.exe" --resume'], [13, 12, 'cmd']])
  })
  it('lists this very process, on the system the test runs on', () => {
    const { command, args } = processList()
    const me = parsePs(execFileSync(command, args, { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 })).find((r) => r.pid === process.pid)
    expect(me?.ppid).toBe(process.ppid)
    expect(me!.rss).toBeGreaterThan(1000)
  }, 30_000)
  it('names a program without its folder and ending', () => {
    expect(programOf('"C:\\Program Files\\x\\claude.exe" --resume')).toBe('claude')
    expect(programOf('/usr/local/bin/claude -p hi')).toBe('claude')
  })
})
