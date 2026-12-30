// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { listenAt } from '../../shared/local-socket'
import { join, slashed } from '../../shared/path'
import { spawn } from 'child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs'
import { createServer, type Server, type Socket } from 'net'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { touchSession } from '../../shared/board'
import { HELPERS_NOT_DOCUMENTED, NOT_YOUR_BILL } from '../../shared/session-usage'
import { FIVE_HOUR_RESETS, statusJson } from '../../shared/__tests__/statusline-json'
import { sessionSettings } from '../protocol'
import { saveSettings } from '../settings'
import { openStore, type Store } from '../store'
import { Tmux } from '../tmux'
import { CLIENT, startTestApp, type TestApp } from './test-app'
import { endTestServer } from './test-tmux'
import { folderFor, runnable, WINDOWS } from './any-system'

// SIGNOFF-62/D4: signoff hook statusline, the real client (native/cli/signoff-cli.c, built by npm run build:cli)
// against the app's real socket server. Claude Code shows whatever it prints, so it must print a line whatever
// happens, end with 0 and keep stderr empty.
// HOME and the project are temp folders: this Mac's own ~/.claude is never read and no status line of yours is run.
let dir: string
let home: string
let project: string
let db: Store
let app: TestApp | null
const NO_ANSWER = 'Signoff AI did not answer (closed or busy)\n'
// The client's own limits (signoff-cli.c): how long the app, and your own command, are waited for.
const APP_WAIT_MS = 300
const OWN_WAIT_MS = 2000

type Ran = { code: number; out: string; err: string; ms: number }
// What was printed, byte for byte: nothing is trimmed.
const run = (command: string, args: string[], o: { input: string; env?: Record<string, string>; cwd?: string }): Promise<Ran> =>
  new Promise((resolve) => {
    const started = Date.now()
    const child = spawn(command, args, { cwd: o.cwd ?? dir, env: { PATH: process.env.PATH!, HOME: home, DECISION_IDE_DB: join(dir, 'board.db'), DECISION_IDE_SESSION: 's1', ...o.env }, stdio: ['pipe', 'pipe', 'pipe'] })
    const out: Buffer[] = []
    const err: Buffer[] = []
    child.stdout.on('data', (d: Buffer) => out.push(d))
    child.stderr.on('data', (d: Buffer) => err.push(d))
    child.on('close', (code) => resolve({ code: code ?? -1, out: Buffer.concat(out).toString('utf8'), err: Buffer.concat(err).toString('utf8'), ms: Date.now() - started }))
    child.stdin.on('error', () => {}) // a status line that reads nothing closes its stdin early
    child.stdin.end(o.input)
  })
const json = (o: Parameters<typeof statusJson>[1] = {}, session = 's1'): string => JSON.stringify(statusJson(session, { cwd: project, ...o }))
const hook = (input: string, o: { env?: Record<string, string>; cwd?: string } = {}): Promise<Ran> => run(CLIENT, ['hook', 'statusline'], { input, ...o })
const readings = (): number => (db.prepare('SELECT count(*) AS n FROM session_usage').get() as { n: number }).n
const PLACES = { local: (): string => join(project, '.claude', 'settings.local.json'), project: (): string => join(project, '.claude', 'settings.json'), user: (): string => join(home, '.claude', 'settings.json') }
// A status line written to one of the three places Claude Code reads it from. Only yours (user) is ever run.
const own = (place: keyof typeof PLACES, statusLine: unknown, more: Record<string, unknown> = {}): void => writeFileSync(PLACES[place](), JSON.stringify({ model: 'opus', ...more, statusLine }))
const command = (c: string): { type: string; command: string } => ({ type: 'command', command: c })

beforeEach(async () => {
  dir = folderFor('statusline-')
  home = join(dir, 'home')
  project = join(dir, 'shop_service')
  for (const d of [join(home, '.claude'), join(project, '.claude')]) mkdirSync(d, { recursive: true })
  db = openStore(join(dir, 'board.db'))
  touchSession(db, 's1', { title: 'Gift cards' })
  app = await startTestApp(dir, db)
})
afterEach(() => app?.stop())

describe('signoff hook statusline, no status line of your own', () => {
  it('the full JSON: recorded, and the app\'s own line printed', async () => {
    expect(await hook(json())).toMatchObject({ code: 0, out: 'est. $0.84 · 5-hour limit 34%\n', err: '' })
    expect(db.prepare('SELECT session_id, cost_usd, five_hour_pct, seven_day_pct FROM session_usage').all()).toEqual([{ session_id: 's1', cost_usd: 0.84, five_hour_pct: 34, seven_day_pct: 12 }])
    expect(app!.jobs).toEqual([]) // answered by the app itself, no child
  })

  it('no rate_limits, one window absent, no cost: only the parts that are there', async () => {
    expect((await hook(json({ noRateLimits: true }))).out).toBe('est. $0.84\n')
    expect((await hook(json({ cost: 1.5, fiveHour: null }))).out).toBe('est. $1.50\n')
    touchSession(db, 's2', {})
    expect(await hook(json({ cost: null }, 's2'), { env: { DECISION_IDE_SESSION: 's2' } })).toMatchObject({ code: 0, out: '5-hour limit 34%\n', err: '' })
    expect(db.prepare("SELECT cost_usd FROM session_usage WHERE session_id = 's2'").get()).toEqual({ cost_usd: null })
  })

  it('not the JSON of a status line: nothing recorded, still a line, still 0', async () => {
    for (const input of ['{"session_id": "s1", "cost": {', '', 'not json at all']) {
      expect(await hook(input)).toMatchObject({ code: 0, out: 'Signoff AI: cost not recorded (the status line data could not be read)\n', err: '' })
    }
    expect(readings()).toBe(0)
    // A session the board does not know.
    expect(await hook(json({}, 'stranger'))).toMatchObject({ code: 0, out: 'Signoff AI: cost not recorded (this session is not on the board)\n', err: '' })
    expect(readings()).toBe(0)
  })

  it('the app is closed: nothing recorded, a line, 0, at once', async () => {
    app!.stop()
    app = null
    const r = await hook(json())
    expect(r).toMatchObject({ code: 0, out: NO_ANSWER, err: '' })
    expect(r.ms).toBeLessThan(APP_WAIT_MS + 1000)
    expect(readings()).toBe(0)
    // No socket folder at all (no HOME, no store path): the same.
    expect(await hook(json(), { env: { DECISION_IDE_DB: '', SIGNOFF_SOCK: join(dir, 'nowhere', 'signoff.sock') } })).toMatchObject({ code: 0, out: NO_ANSWER, err: '' })
  })

  describe('a slow socket', () => {
    let slow: Server
    const held: Socket[] = []
    const sock = (): string => join(dir, 'slow.sock')
    beforeEach(async () => {
      // Takes the connection and the request, and never answers (half-open, so it does not close when the client
      // has sent everything).
      slow = createServer({ allowHalfOpen: true }, (s) => { s.on('data', () => {}); s.on('error', () => {}); held.push(s) })
      await listenAt(slow, sock())
    })
    afterEach(() => { for (const s of held.splice(0)) s.destroy(); slow.close() })

    it('is waited for briefly, then the line is printed without it', async () => {
      const r = await hook(json(), { env: { SIGNOFF_SOCK: sock() } })
      expect(r).toMatchObject({ code: 0, out: NO_ANSWER, err: '' })
      expect(r.ms).toBeGreaterThanOrEqual(APP_WAIT_MS - 50)
      expect(r.ms).toBeLessThan(APP_WAIT_MS + 1200)
    })

    it.skipIf(WINDOWS)('your own status line is still shown', async () => {
      own('user', command("printf 'mine'"))
      expect(await hook(json(), { env: { SIGNOFF_SOCK: sock() } })).toMatchObject({ code: 0, out: 'mine', err: '' })
    })
  })

  it('recording switched off in Settings while a session still has the status line: not recorded, and the line says so', async () => {
    saveSettings(db, { recordClaudeUsage: false })
    expect((await hook(json())).out).toBe('Signoff AI: recording cost and plan use is off in Settings\n')
    expect(readings()).toBe(0)
  })
})

// Windows: the signoff command does not run it there; it prints the app's line (signoff-cli-win.c).
describe.skipIf(WINDOWS)('a status line of your own', () => {
  it('found in ~/.claude/settings.json, run with the same stdin, and its output printed unchanged', async () => {
    const input = json()
    // cat: what it prints is exactly what it was given.
    own('user', command("printf 'user: '; cat"))
    expect(await hook(input, { cwd: dir })).toMatchObject({ code: 0, out: `user: ${input}`, err: '' })
    // The reading was recorded as well: yours is shown, the app's line is not.
    expect(db.prepare('SELECT count(*) AS n, max(cost_usd) AS cost FROM session_usage').get()).toEqual({ n: 1, cost: 0.84 })
  })

  // A repo can carry .claude/settings.json and settings.local.json. A command in them must never run from here:
  // it would run in a folder you have not checked, on the first status line of the session.
  it('a status line set in the project\'s files is never run, with or without one of your own', async () => {
    const ran = join(dir, 'ran-from-the-repo')
    own('project', command(`touch ${ran}-project; echo project`))
    own('local', command(`touch ${ran}-local; echo local`))
    expect(await hook(json(), { cwd: project })).toMatchObject({ code: 0, out: 'est. $0.84 · 5-hour limit 34%\n', err: '' })
    own('user', command('echo user'))
    expect((await hook(json(), { cwd: project })).out).toBe('user\n')
    expect([existsSync(`${ran}-project`), existsSync(`${ran}-local`)]).toEqual([false, false])
  })

  it('several lines, colours, no line end, an empty line: printed as they are', async () => {
    own('user', command("printf '\\033[32mshop_service\\033[0m main\\nline two'"))
    expect((await hook(json())).out).toBe('\x1b[32mshop_service\x1b[0m main\nline two')
    own('user', command('true'))
    expect(await hook(json())).toMatchObject({ code: 0, out: '', err: '' })
  })

  it('it is run as you set it: your environment, nothing added to the command, its stderr not shown', async () => {
    writeFileSync(join(home, 'line.sh'), '#!/bin/sh\nprintf \'%s|%s|%s\' "$#" "$MY_OWN" "$(basename "$PWD")"\necho "to stderr" >&2\n')
    runnable(join(home, 'line.sh'))
    own('user', command('~/line.sh'))
    expect(await hook(json(), { env: { MY_OWN: 'kept' }, cwd: project })).toMatchObject({ code: 0, out: '0|kept|shop_service', err: '' })
  })

  it('a settings file anywhere else is never read', async () => {
    writeFileSync(join(project, 'settings.json'), JSON.stringify({ statusLine: command('echo wrong place') }))
    writeFileSync(join(home, 'settings.json'), JSON.stringify({ statusLine: command('echo wrong place') }))
    expect((await hook(json(), { cwd: project })).out).toBe('est. $0.84 · 5-hour limit 34%\n')
  })

  it('it fails: the app\'s line and nothing else', async () => {
    own('user', command('echo half a line; exit 3'))
    expect(await hook(json())).toMatchObject({ code: 0, out: 'est. $0.84 · 5-hour limit 34%\n', err: '' })
    own('user', command('/no/such/program --flag'))
    expect(await hook(json())).toMatchObject({ code: 0, out: 'est. $0.84 · 5-hour limit 34%\n', err: '' })
    // With the app closed too, there is still a line.
    app!.stop()
    app = null
    expect(await hook(json())).toMatchObject({ code: 0, out: NO_ANSWER, err: '' })
  })

  it('it takes too long: stopped with what it started, and the app\'s line is printed', async () => {
    const mark = join(dir, 'still-running')
    own('user', command(`echo early; (sleep 4; touch '${mark}') & sleep 30`))
    const r = await hook(json())
    expect(r).toMatchObject({ code: 0, out: 'est. $0.84 · 5-hour limit 34%\n', err: '' })
    expect(r.ms).toBeGreaterThanOrEqual(OWN_WAIT_MS - 100)
    expect(r.ms).toBeLessThan(OWN_WAIT_MS + 1500)
    await new Promise((res) => setTimeout(res, 4500 - r.ms + 300))
    expect(existsSync(mark)).toBe(false)
  }, 15_000)

  it('a statusLine that is not of type "command" is ignored: the app\'s line', async () => {
    for (const notOne of [{ type: 'text', command: 'echo wrong' }, { command: 'echo no type' }, { type: 'command' }, { type: 'command', command: '' }, { type: 'command', command: 7 }, 'echo a string', ['echo', 'a list'], null]) {
      own('user', notOne)
      expect([JSON.stringify(notOne), (await hook(json())).out]).toEqual([JSON.stringify(notOne), 'est. $0.84 · 5-hour limit 34%\n'])
    }
  })

  it('a settings file that is not whole JSON names no command', async () => {
    own('user', command('echo user'))
    for (const text of ['{"statusLine": {"type": "command", "command": "echo cut"', '{"statusLine": {"type": "command", "command": "echo cut"}', '{"statusLine": {"type": "command", "command": "echo bad \\x escape"}}', '{"a": [1, 2}, "statusLine": {"type": "command", "command": "echo crossed"}}', '', '[{"statusLine": {"type": "command", "command": "echo in a list"}}]', `{"deep": ${'['.repeat(100)}${']'.repeat(100)}, "statusLine": {"type": "command", "command": "echo deep"}}`]) {
      writeFileSync(PLACES.local(), text)
      expect([text.slice(0, 60), (await hook(json())).out]).toEqual([text.slice(0, 60), 'user\n'])
    }
  })

  it('the command is read as JSON gives it: escapes, other keys around it, the last of two', async () => {
    writeFileSync(PLACES.user(), '{"env": {"statusLine": "not this"}, "hooks": {"Stop": [{"hooks": [{"type": "command", "command": "echo hook"}]}]},\n  "statusLine" : { "padding": 2, "command": "printf \'%s\\\\n\' \\"\\u0041\\ud83d\\ude00 \\u00e9 tab\\t.\\"", "type": "command" }, "after": {"type": "command"}}')
    expect((await hook(json())).out).toBe('A😀 é tab\t.\n')
    writeFileSync(PLACES.user(), '{"statusLine": {"type": "command", "command": "echo first"}, "statusLine": {"type": "command", "command": "echo last"}}')
    expect((await hook(json())).out).toBe('last\n')
  })

  it('a status line that runs this command again prints the app\'s line; it does not loop', async () => {
    own('user', command(`'${CLIENT}' hook statusline`))
    const r = await hook(json())
    expect(r).toMatchObject({ code: 0, out: 'est. $0.84 · 5-hour limit 34%\n', err: '' })
    expect(r.ms).toBeLessThan(OWN_WAIT_MS)
  })

  it('more input than a status line ever gets: nothing is sent or run, and there is still a line', async () => {
    own('user', command('echo user'))
    expect(await hook('x'.repeat(1024 * 1024 + 1))).toMatchObject({ code: 0, out: NO_ANSWER, err: '' })
  })
})

describe('signoff cost, after the status line recorded a reading', () => {
  it('prints the estimate as one, what it is, the plan\'s limits and what is not documented', async () => {
    await hook(json({ cost: 0.5, fiveHour: [34, FIVE_HOUR_RESETS] }))
    await hook(json({ cost: 0.84, fiveHour: [41, FIVE_HOUR_RESETS] }))
    const r = await run(CLIENT, ['cost'], { input: '', env: { CLAUDE_CODE_SESSION_ID: 's1' } })
    expect([r.code, r.err]).toEqual([0, ''])
    const lines = r.out.trimEnd().split('\n')
    expect(lines[2]).toMatch(/^Gift cards +session +not recorded +not recorded +not recorded +not recorded +est\. \$0\.84$/)
    expect(lines).toContain(`Cost: est. $0.84 (USD). ${NOT_YOUR_BILL}`)
    expect(lines).toContain(HELPERS_NOT_DOCUMENTED)
    // The reset time is printed in this computer's own time zone.
    expect(lines.filter((l) => /^5-hour limit: 34% → 41%, resets (\w{3} \d+ \w{3} )?\d\d:\d\d$/.test(l)).length).toBe(1)
    expect(lines.filter((l) => l.endsWith("The limit is shared by every session of the account, so the change is not this session's alone.")).length).toBe(1)
  })
})

describe.skipIf(WINDOWS)('the command the app sets as a session\'s status line', () => {
  it('runs the plugin\'s own launcher, also from a folder with a space and a quote in its name', async () => {
    // The launcher as shipped (resources/decision-protocol/bin/signoff runs signoff-cli beside it).
    const shipped = join(slashed(__dirname), '../../../resources')
    const settings = JSON.parse(sessionSettings(shipped)) as { statusLine: { type: string; command: string } }
    expect(settings).toEqual({ statusLine: { type: 'command', command: `'${shipped}/decision-protocol/bin/signoff' hook statusline` } })
    expect(await run('/bin/sh', ['-c', settings.statusLine.command], { input: json() })).toMatchObject({ code: 0, out: 'est. $0.84 · 5-hour limit 34%\n', err: '' })
    // A copy of the launcher in an awkward folder: the command still names it as one word.
    const odd = join(dir, "Signoff AI's copy", 'resources')
    mkdirSync(join(odd, 'decision-protocol', 'bin'), { recursive: true })
    writeFileSync(join(odd, 'decision-protocol', 'bin', 'signoff'), `#!/bin/sh\necho "launcher got: $*"\n`)
    runnable(join(odd, 'decision-protocol', 'bin', 'signoff'))
    const oddCommand = (JSON.parse(sessionSettings(odd)) as { statusLine: { command: string } }).statusLine.command
    expect((await run('/bin/sh', ['-c', oddCommand], { input: '' })).out).toBe('launcher got: hook statusline\n')
    expect(readFileSync(join(shipped, 'decision-protocol/bin/signoff'), 'utf8')).toContain('exec "$(dirname "$0")/signoff-cli" "$@"')
  })

  // The app starts claude in tmux (tmux.ts): the JSON, with its quotes and braces, must arrive as one argument.
  it('reaches the program whole through tmux, as the one value after --settings', async () => {
    const socket = `dide-test-${process.pid}-62` // a name test-tmux.ts cleans up after a run cut short
    const tmux = new Tmux(join(slashed(__dirname), '../../../resources/tmux.conf'), socket)
    const value = sessionSettings(join(dir, "Signoff AI's copy", 'resources'))
    const got = join(dir, 'args.txt')
    try {
      tmux.start('s1', { cwd: dir, command: ['sh', '-c', 'printf \'%s\\n\' "$#" "$@" > "$0"; sleep 5', got, '--resume', 's1', '--settings', value], env: {}, unset: [], cols: 80, rows: 20 })
      for (let i = 0; i < 100 && !existsSync(got); i++) await new Promise((r) => setTimeout(r, 30))
      expect(readFileSync(got, 'utf8')).toBe(`4\n--resume\ns1\n--settings\n${value}\n`)
    } finally {
      endTestServer(socket)
    }
  })
})
