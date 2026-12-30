// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { join, realpathSync, slashed, tmpdir } from '../../shared/path'
import { spawn } from 'child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs'
import { afterEach, describe, expect, it } from 'vitest'
import { programName } from '../../shared/system-paths'
import { CliServer, type CliServerDeps } from '../cli-server'
import { OwnHost } from '../own-host'
import { runGit } from '../git-run'
import { TerminalManager } from '../terminals'
import { reposOf } from '../workspace'

// What Signoff needs from the system, with the real programs, the same on macOS, Windows and Linux (SIGNOFF-75).
// - Node is the program inside, not a shell: Windows has no sh.
// - Every folder has a space in its name.
const windows = process.platform === 'win32'
const resources = join(__dirname, '../../../resources')
// /tmp: a socket's whole path may be 103 characters, and the Mac's own temp folder is long.
const folder = (): string => {
  const dir = join(mkdtempSync(join(windows ? tmpdir() : '/tmp', 'so ')), 'my work')
  mkdirSync(dir)
  return realpathSync(dir)
}
const until = async (cond: () => boolean, what: string, ms = 15_000, seen = (): string => '', every = 20): Promise<void> => {
  const end = Date.now() + ms
  while (!cond()) {
    if (Date.now() > end) throw new Error(`still not after ${ms} ms: ${what}\n${seen()}`)
    await new Promise((r) => setTimeout(r, every))
  }
}
const alive = (pid: number): boolean => { try { process.kill(pid, 0); return true } catch { return false } }

const hosts: OwnHost[] = []
const host = (dir: string): OwnHost => {
  const h = new OwnHost(join(resources, 'host', programName('signoff-host')), dir)
  hosts.push(h)
  return h
}
afterEach(() => { for (const h of hosts.splice(0)) h.stopServer() })

// Prints what it was started with, then every line typed to it. "child" starts a program of its own; "bye" ends it with 7.
const PROGRAM = `
const { spawn } = require('child_process')
console.log('cwd ' + process.cwd())
console.log('env ' + process.env.GIVEN + ' ' + (process.env.CLAUDECODE || 'none'))
console.log('args ' + JSON.stringify(process.argv.slice(2)))
console.log('size ' + process.stdout.columns + 'x' + process.stdout.rows)
// "keys": reads single keys, as Claude Code does. Then Windows too tells it of a new size.
if (process.argv[2] === 'keys') { process.stdin.setRawMode(true); process.stdin.resume(); process.stdout.on('resize', () => console.log('told ' + process.stdout.columns + 'x' + process.stdout.rows)) }
else require('readline').createInterface({ input: process.stdin }).on('line', (l) => {
  console.log('got <' + l + '>')
  if (l === 'size') spawn(process.execPath, ['-e', "console.log('is ' + process.stdout.getWindowSize().join('x'))"], { stdio: ['ignore', 'inherit', 'inherit'] }) // a program of its own: on Windows Node keeps the size it started with until it reads single keys
  if (l === 'child') console.log('child ' + spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' }).pid + ' started')
  if (l === 'bye') process.exit(7)
})
`
const started = async (words: string[] = []): Promise<{ h: OwnHost; dir: string; cwd: string }> => {
  const cwd = folder()
  const dir = join(folder(), 'host')
  writeFileSync(join(cwd, 'program.js'), PROGRAM)
  const h = host(dir)
  process.env.CLAUDECODE = '1'
  try {
    h.start('s', { cwd, command: [process.execPath, join(cwd, 'program.js'), ...words], env: { GIVEN: 'héllo' }, unset: ['CLAUDECODE'], cols: 180, rows: 40 })
  } finally {
    delete process.env.CLAUDECODE
  }
  await until(() => shows(h, 'size '), 'the program started')
  return { h, dir, cwd }
}
const screen = (h: OwnHost): string => h.screenNow('s')?.join('\n') ?? ''
const shows = (h: OwnHost, text: string): boolean => screen(h).includes(text)

describe('a session on Signoff\'s own host', () => {
  it('starts in its folder with its words, environment and size', async () => {
    const words = ['two words', 'a "quote"', 'back\\slash\\', '', 'ü 100% $HOME %PATH%', 'x&y|z']
    const { h, cwd } = await started(words)
    expect(slashed(/cwd (.*)/.exec(screen(h))![1])).toBe(cwd)
    expect(shows(h, 'env héllo none')).toBe(true)
    expect(JSON.parse(/args (.*)/.exec(screen(h))![1])).toEqual(words)
    expect(shows(h, 'size 180x40')).toBe(true)
  }, 30_000)

  it('takes what is typed, and a new size', async () => {
    const { h } = await started()
    h.type('s', 'ünd so weiter')
    h.key('s', 'Enter')
    await until(() => shows(h, 'got <ünd so weiter>'), 'the line came back')
    h.view('s').resize(120, 30)
    await until(() => { h.type('s', 'size'); h.key('s', 'Enter'); return shows(h, 'is 120x30') }, 'the size is the new one', 15_000, () => screen(h), 500)
  }, 30_000)

  it('tells a program that reads single keys of a new size, as Claude Code needs', async () => {
    const { h } = await started(['keys'])
    h.view('s').resize(120, 30)
    await until(() => shows(h, 'told 120x30'), 'the program was told', 15_000, () => screen(h))
  }, 30_000)

  it('keeps running when the app closes, and is there again with its screen', async () => {
    const { h, dir } = await started()
    h.type('s', 'before')
    h.key('s', 'Enter')
    await until(() => shows(h, 'got <before>'), 'the first line')
    const pid = h.panes()[0].pid
    h.view('s').kill() // what quitting does: it lets go
    const again = host(dir)
    expect(again.panes().map((p) => p.pid)).toEqual([pid])
    const terms = new TerminalManager()
    terms.spawn({ process: again.view('s'), command: 'claude' })
    await until(() => shows(again, 'got <before>'), 'the old screen')
    again.type('s', 'after')
    again.key('s', 'Enter')
    await until(() => shows(again, 'got <after>'), 'the second line')
  }, 30_000)

  it('gives the exit code, and the name is free again', async () => {
    const { h } = await started()
    let code: number | null = null
    h.view('s').onExit((e) => { code = e.exitCode })
    h.type('s', 'bye')
    h.key('s', 'Enter')
    await until(() => code !== null, 'it ended')
    expect([code, h.has('s')]).toEqual([7, false])
  }, 30_000)

  it('stop ends the program, and refuses a second session with a name that runs', async () => {
    const { h, cwd } = await started()
    const pid = h.panes()[0].pid
    expect(() => h.start('s', { cwd, command: [process.execPath, '-v'], env: {}, unset: [], cols: 80, rows: 20 })).toThrow('already running')
    h.stop('s')
    expect(h.has('s')).toBe(false)
    await until(() => !alive(pid), 'the program ended')
  }, 30_000)

  it.runIf(windows)('stop also ends what the program started', async () => {
    const { h } = await started()
    h.type('s', 'child')
    h.key('s', 'Enter')
    await until(() => /child \d+ started/.test(screen(h)), 'the child started')
    const child = Number(/child (\d+) started/.exec(screen(h))![1])
    expect(alive(child)).toBe(true)
    h.stop('s')
    await until(() => !alive(child), 'the child ended')
  }, 30_000)

  it('says why a session could not start', () => {
    const cwd = folder()
    const h = host(join(cwd, 'host'))
    expect(() => h.start('s', { cwd, command: ['no-such-program-here'], env: {}, unset: [], cols: 80, rows: 20 })).toThrow('no-such-program-here')
    expect(h.has('s')).toBe(false)
  })
})

describe('the signoff command and the app', () => {
  const servers: CliServer[] = []
  afterEach(() => { for (const s of servers.splice(0)) s.stop() })
  const seen: { event: string; stdin: string }[] = []
  const serve = async (): Promise<string> => {
    const data = folder()
    const deps = {
      activity: (event: string, stdin: string) => void seen.push({ event, stdin }),
      statusline: async (_s: string | null, stdin: string) => `line for ${stdin.length}`,
      permission: async () => ({ behavior: 'allow' }),
      env: () => ({ PATH: process.env.PATH ?? '', SystemRoot: process.env.SystemRoot ?? '' }),
      start: (job: { argv: string[]; cwd: string; env: Record<string, string> }) => {
        const c = spawn(process.execPath, ['-e', 'const f = process.env.SIGNOFF_STDIN_FILE; console.log(process.cwd() + "|" + process.argv.slice(1).join("+") + "|" + (f ? require("fs").readFileSync(f, "utf8").length : "-")); process.exitCode = 3', ...job.argv], { cwd: job.cwd, env: job.env })
        return { stdout: c.stdout, stderr: c.stderr, exited: new Promise<number>((res) => c.once('exit', (code) => res(code ?? -1))), kill: () => void c.kill() }
      },
      stdinDir: join(data, 'stdin'), log: () => {}
    } as unknown as CliServerDeps
    const server = new CliServer(join(data, 'signoff.sock'), deps)
    servers.push(server)
    expect(await server.start()).toBe(true)
    return data
  }
  const signoff = (data: string, args: string[], stdin?: string, cwd = data): Promise<{ code: number | null; out: string; err: string }> => new Promise((res) => {
    const env: NodeJS.ProcessEnv = { ...process.env, DECISION_IDE_DB: join(data, 'board.db') }
    delete env.SIGNOFF_SOCK
    const c = spawn(join(resources, 'decision-protocol/bin', programName('signoff-cli')), args, { cwd, env })
    let out = ''
    let err = ''
    c.stdout.on('data', (d) => (out += d))
    c.stderr.on('data', (d) => (err += d))
    c.on('close', (code) => res({ code, out, err }))
    c.stdin.on('error', () => {})
    c.stdin.end(stdin)
  })

  it('runs a command in the folder it was typed in and gives back its output and exit code', async () => {
    const data = await serve()
    const cwd = folder()
    const r = await signoff(data, ['post', '--question', 'ünd "so"?'], undefined, cwd)
    expect(r.code).toBe(3)
    const [where, words] = r.out.trim().split('|')
    expect([slashed(where), words]).toEqual([cwd, 'post+--question+ünd "so"?'])
  })
  it('a hook\'s input arrives whole, small, empty and large', async () => {
    const data = await serve()
    for (const text of ['{"a":1}', '', 'x'.repeat(3_000_000)]) {
      seen.length = 0
      expect((await signoff(data, ['hook', 'activity', 'Stop'], text)).code).toBe(0)
      expect([seen[0].event, seen[0].stdin.length]).toEqual(['Stop', text.length])
      expect((await signoff(data, ['hook', 'stop'], text)).out.trim().split('|')[2]).toBe(String(text.length))
    }
  }, 30_000)
  it('a permission prompt gets its answer back', async () => {
    const data = await serve()
    const r = await signoff(data, ['hook', 'permission'], JSON.stringify({ session_id: 's', tool_name: 'Bash', tool_input: { command: 'ls' } }))
    expect(JSON.parse(r.out)).toEqual({ hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'allow' } } })
  })
  it('several at once, and a second app keeps its hands off', async () => {
    const data = await serve()
    const all = await Promise.all(Array.from({ length: 12 }, (_, i) => signoff(data, ['x', String(i)])))
    expect(all.map((r) => r.out.trim().split('|')[1])).toEqual(all.map((_, i) => `x+${i}`))
    expect(await new CliServer(join(data, 'signoff.sock'), { log: () => {} } as unknown as CliServerDeps).start()).toBe(false)
  }, 30_000)
  it('without the app: a hook ends well, a command says so', async () => {
    const data = folder()
    expect(await signoff(data, ['hook', 'stop'], '{}')).toEqual({ code: 0, out: '', err: '' })
    const r = await signoff(data, ['status'])
    expect([r.code, r.err]).toEqual([1, expect.stringContaining('Signoff AI is not running')])
  })
  it('the app starts again where one did not quit cleanly', async () => {
    const data = folder()
    writeFileSync(join(data, 'signoff.sock'), windows ? '\\\\.\\pipe\\signoff-gone\n' : '')
    const server = new CliServer(join(data, 'signoff.sock'), { log: () => {} } as unknown as CliServerDeps)
    servers.push(server)
    expect(await server.start()).toBe(true)
  })
})

describe('files and git', () => {
  it('a changed file is found in its repo, by a path with /', async () => {
    const repo = folder()
    await runGit(repo, ['init', '-q'])
    mkdirSync(join(repo, 'src', 'deep er'), { recursive: true })
    const file = join(repo, 'src', 'deep er', 'a.ts')
    writeFileSync(file, 'x')
    const found = await reposOf([file])
    expect([...found.byRoot].map(([root, files]) => [slashed(root), [...files]])).toEqual([[repo, ['src/deep er/a.ts']]])
    rmSync(repo, { recursive: true, force: true })
  })
})
