// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'fs'
import { execFileSync } from 'child_process'
import { tmpdir } from 'os'
import { join } from 'path'
import * as pty from 'node-pty'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { disableIntegration, enableIntegration, integrationPlan, repairIntegration, shellBlock } from '../integration'
import { OwnHost } from '../own-host'

// A settings.json shaped like a real one: other settings, a docs hook, and the prototype board's hooks.
const SETTINGS = {
  model: 'opus',
  hooks: {
    SessionStart: [
      { hooks: [{ type: 'command', command: 'bash "$HOME/docs/hook-session-start.sh"' }] },
      { hooks: [{ type: 'command', command: 'bash "$HOME/Project/decision-board/hooks/session-start.sh"' }] }
    ],
    Stop: [{ hooks: [{ type: 'command', command: 'bash "$HOME/Project/decision-board/hooks/stop.sh"', timeout: 5 }] }]
  }
}
const app = { client: '/Apps/x/resources/decision-protocol/bin/signoff-cli', resources: '/Apps/x/resources', db: '/data/board.db', shell: '/bin/zsh', host: null }

let home: string
let state: string
const settings = (): typeof SETTINGS => JSON.parse(readFileSync(join(home, '.claude/settings.json'), 'utf8'))
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'home-'))
  state = join(home, 'appdata', 'terminal-integration.json')
  mkdirSync(join(home, '.claude'))
  writeFileSync(join(home, '.claude/settings.json'), JSON.stringify(SETTINGS, null, 2))
  mkdirSync(join(home, 'Project/decision-board/data'), { recursive: true })
  writeFileSync(join(home, 'Project/decision-board/data/board.json'), '{}')
  writeFileSync(join(home, '.zshrc'), 'export EDITOR=vim\n')
})

describe('terminal integration', () => {
  it('shows the change first and writes nothing', () => {
    const p = integrationPlan(home, state, app)
    const launcher = join(home, '.local/bin/decide')
    expect(p).toMatchObject({
      on: false, launcher,
      removed: ['SessionStart: bash "$HOME/Project/decision-board/hooks/session-start.sh"', 'Stop: bash "$HOME/Project/decision-board/hooks/stop.sh"'],
      added: [`SessionStart: '${launcher}' hook session-start --terminal`, `Stop: '${launcher}' hook stop --terminal`],
      prototypeBoard: join(home, 'Project/decision-board/data/board.json')
    })
    expect(JSON.parse(p.before)).toEqual(SETTINGS)
    expect(existsSync(launcher)).toBe(false)
  })

  it('enable swaps the board hooks, keeps everything else, and installs the launcher; undo puts it all back', () => {
    const launcher = join(home, '.local/bin/decide')
    enableIntegration(home, state, app)
    expect(settings()).toEqual({
      model: 'opus',
      hooks: {
        SessionStart: [
          { hooks: [{ type: 'command', command: 'bash "$HOME/docs/hook-session-start.sh"' }] },
          { hooks: [{ type: 'command', command: `'${launcher}' hook session-start --terminal`, timeout: 10 }] }
        ],
        Stop: [{ hooks: [{ type: 'command', command: `'${launcher}' hook stop --terminal`, timeout: 10 }] }]
      }
    })
    // SIGNOFF-61: the app's signoff client, not the app's binary run as Node.
    expect(readFileSync(launcher, 'utf8').split('\n')[3]).toBe(`DECISION_IDE_DB='/data/board.db' exec '/Apps/x/resources/decision-protocol/bin/signoff-cli' "$@"`)
    expect(statSync(launcher).mode & 0o111).toBeTruthy()
    expect(integrationPlan(home, state, app).on).toBe(true)
    expect(readFileSync(join(home, '.zshrc'), 'utf8')).toBe(`export EDITOR=vim\n\n${shellBlock('/Apps/x/resources/tmux.conf', null)}\n`)
    // Enabling again adds nothing twice.
    enableIntegration(home, state, app)
    expect(settings().hooks.SessionStart).toHaveLength(2)
    expect(readFileSync(join(home, '.zshrc'), 'utf8').split('>>> Signoff AI')).toHaveLength(2)

    disableIntegration(home, state, app)
    expect(settings()).toEqual({
      model: 'opus',
      hooks: {
        SessionStart: [
          { hooks: [{ type: 'command', command: 'bash "$HOME/docs/hook-session-start.sh"' }] },
          { hooks: [{ type: 'command', command: 'bash "$HOME/Project/decision-board/hooks/session-start.sh"' }] }
        ],
        Stop: [{ hooks: [{ type: 'command', command: 'bash "$HOME/Project/decision-board/hooks/stop.sh"', timeout: 5 }] }]
      }
    })
    expect(existsSync(launcher)).toBe(false)
    expect(readFileSync(join(home, '.zshrc'), 'utf8')).toBe('export EDITOR=vim\n')
    expect(integrationPlan(home, state, app).on).toBe(false)
  })

  it('never replaces a decide it did not write', () => {
    mkdirSync(join(home, '.local/bin'), { recursive: true })
    writeFileSync(join(home, '.local/bin/decide'), '#!/bin/sh\necho mine\n')
    expect(() => enableIntegration(home, state, app)).toThrow(`${join(home, '.local/bin/decide')} already exists and is not Signoff AI's; move it away first`)
    expect(settings()).toEqual(SETTINGS)
  })

  it('the claude wrapper is valid zsh and bash, and runs plain claude when not at a terminal (scripts, Claude tool calls)', () => {
    const conf = join(home, 'tmux.conf')
    writeFileSync(conf, '')
    const rc = join(home, 'rc.sh')
    writeFileSync(rc, shellBlock(conf, null))
    execFileSync('zsh', ['-n', rc])
    execFileSync('bash', ['-n', rc])
    const bin = join(home, 'bin')
    mkdirSync(bin)
    writeFileSync(join(bin, 'claude'), '#!/bin/sh\necho "plain claude $*"\n')
    chmodSync(join(bin, 'claude'), 0o755)
    const out = execFileSync('zsh', ['-c', `source ${rc}; claude --version`], { env: { PATH: `${bin}:/usr/bin:/bin:/opt/homebrew/bin` } }).toString()
    expect(out).toBe('plain claude --version\n')
  })

  // SIGNOFF-70: the wrapper starts sessions where Settings says new ones run.
  it('changes the wrapper when sessions run on the own host, and back; a wrapper you removed stays removed', () => {
    enableIntegration(home, state, app)
    const rc = join(home, '.zshrc')
    const own = { ...app, host: { program: '/Apps/x/resources/host/signoff-host', dir: '/u/.signoff/host' } }
    expect(repairIntegration(home, state, own)).toBe(true)
    expect([readFileSync(rc, 'utf8').includes('tmux -L'), readFileSync(rc, 'utf8').split("'/Apps/x/resources/host/signoff-host' attach").length]).toEqual([false, 2])
    expect(repairIntegration(home, state, own)).toBe(false)
    expect(repairIntegration(home, state, app)).toBe(true)
    expect(readFileSync(rc, 'utf8')).toContain('tmux -L')
    writeFileSync(rc, 'export EDITOR=vim\n')
    expect(repairIntegration(home, state, own)).toBe(false)
  })

  it('files written while the app was called Decision IDE are still ours: repaired to the new name, and undone', () => {
    enableIntegration(home, state, app)
    const rc = join(home, '.zshrc'), launcher = join(home, '.local/bin/decide'), alias = join(home, '.local/bin/signoff')
    const old = (text: string): string => text.replace('# Signoff AI terminal integration', '# Decision IDE terminal integration')
      .replace('# >>> Signoff AI: claude runs in a shared session', '# >>> Decision IDE: claude runs in a shared tmux session').replace('# <<< Signoff AI <<<', '# <<< Decision IDE <<<')
    const age = (): void => { for (const f of [rc, launcher, alias]) { const now = readFileSync(f, 'utf8'); writeFileSync(f, old(now)); expect(old(now)).not.toBe(now) } }
    age()
    expect(repairIntegration(home, state, app)).toBe(true)
    for (const f of [rc, launcher, alias]) expect(readFileSync(f, 'utf8')).not.toContain('Decision IDE')
    expect(readFileSync(rc, 'utf8').split('claude() {')).toHaveLength(2)
    age()
    disableIntegration(home, state, app)
    expect([existsSync(launcher), existsSync(alias), readFileSync(rc, 'utf8').includes('claude() {')]).toEqual([false, false, false])
  })

  it.each(['zsh', 'bash'])('in %s, claude runs on the own host at the window\'s size and outlives it; when it cannot, it says so and runs on its own', async (shell) => {
    const bin = join(home, 'bin')
    mkdirSync(bin)
    writeFileSync(join(bin, 'claude'), '#!/bin/sh\necho "claude [$*] in $PWD size $(stty size) shared:${DECISION_IDE_TMUX:+yes}"\n[ "$1" = stay ] && exec cat\nexit 0\n')
    chmodSync(join(bin, 'claude'), 0o755)
    const program = join(__dirname, '../../../resources/host/signoff-host')
    const dir = mkdtempSync('/tmp/sh-')
    const host = new OwnHost(program, dir)
    onTestFinished(() => host.stopServer())
    const rc = join(home, 'rc.sh')
    const run = (at: string, line: string): { text: () => string; ended: Promise<void>; close: () => void } => {
      writeFileSync(rc, shellBlock('/none', { program, dir: at }))
      const p = pty.spawn(shell, ['-c', `source ${rc}; ${line}`], { cols: 91, rows: 23, cwd: '/tmp', env: { PATH: `${bin}:/usr/bin:/bin`, TERM: 'xterm-256color' } })
      let text = ''
      p.onData((d) => { text += d })
      return { text: () => text, ended: new Promise((r) => p.onExit(() => r())), close: () => p.kill() }
    }
    const short = run(dir, 'claude "a b" c')
    await short.ended
    expect(short.text()).toMatch(/claude \[a b c\] in (\/private)?\/tmp size 23 91 shared:yes/)
    const long = run(dir, 'claude stay')
    await vi.waitFor(() => expect(long.text()).toContain('[stay]'), 4000)
    long.close()
    await long.ended
    expect(host.panes().map((p) => p.name)).toEqual([expect.stringMatching(/^claude-\d{8}-\d{6}-\d+$/)])
    const none = run('/no/such/folder', 'claude x')
    await none.ended
    expect(none.text()).toMatch(/signoff-host: \/no\/such\/folder: No such file or directory[\s\S]*could not share this session[\s\S]*claude \[x\][^\n]*shared:\r/)
  })

  it('points the launcher and wrapper at the app after it moves (a rename); leaves off or removed integration alone', () => {
    expect(repairIntegration(home, state, app)).toBe(false) // never turned on
    const old = { ...app, client: '/Apps/old/resources/decision-protocol/bin/signoff-cli', resources: '/Apps/old/resources' }
    enableIntegration(home, state, old)
    const launcher = join(home, '.local', 'bin', 'decide')
    expect(readFileSync(launcher, 'utf8')).toContain('/Apps/old/resources')
    expect(repairIntegration(home, state, app)).toBe(true)
    expect(readFileSync(launcher, 'utf8')).toContain('/Apps/x/resources')
    expect(readFileSync(join(home, '.zshrc'), 'utf8').split('/Apps/x/resources/tmux.conf').length - 1).toBe(2)
    expect(readFileSync(join(home, '.zshrc'), 'utf8')).not.toContain('/Apps/old/')
    expect(repairIntegration(home, state, app)).toBe(false) // already right
  })

  it('rewrites a launcher from before SIGNOFF-61, which ran the app binary as Node (that switch is off now)', () => {
    enableIntegration(home, state, app)
    const launcher = join(home, '.local', 'bin', 'decide')
    const before = `#!/bin/sh\n# Decision IDE terminal integration\nDECISION_IDE_DB='/data/board.db' DECISION_IDE_RESOURCES='/Apps/x/resources' ELECTRON_RUN_AS_NODE=1 exec '/Apps/Signoff AI.app/Contents/MacOS/Signoff AI' '/Apps/x/decide.cjs' "$@"\n`
    writeFileSync(launcher, before)
    writeFileSync(join(home, '.local', 'bin', 'signoff'), before)
    expect(repairIntegration(home, state, app)).toBe(true)
    for (const name of ['decide', 'signoff']) {
      const text = readFileSync(join(home, '.local', 'bin', name), 'utf8')
      expect([text.includes('ELECTRON_RUN_AS_NODE'), text.includes(`exec '/Apps/x/resources/decision-protocol/bin/signoff-cli' "$@"`)]).toEqual([false, true])
    }
  })

  it('also installs the launcher as signoff (the current name), leaves a foreign signoff alone, and Undo removes ours', () => {
    const alias = join(home, '.local', 'bin', 'signoff')
    enableIntegration(home, state, app)
    expect(readFileSync(alias, 'utf8')).toBe(readFileSync(join(home, '.local', 'bin', 'decide'), 'utf8'))
    expect(statSync(alias).mode & 0o111).not.toBe(0)
    disableIntegration(home, state, app)
    expect(existsSync(alias)).toBe(false)
    writeFileSync(alias, '#!/bin/sh\necho another tool\n')
    enableIntegration(home, state, app)
    expect(readFileSync(alias, 'utf8')).toBe('#!/bin/sh\necho another tool\n')
    disableIntegration(home, state, app)
    expect(readFileSync(alias, 'utf8')).toBe('#!/bin/sh\necho another tool\n')
  })

  it('the startup repair adds the signoff launcher to an integration made before the rename', () => {
    enableIntegration(home, state, app)
    const alias = join(home, '.local', 'bin', 'signoff')
    unlinkSync(alias)
    expect(repairIntegration(home, state, app)).toBe(true)
    expect(existsSync(alias)).toBe(true)
    expect(repairIntegration(home, state, app)).toBe(false)
  })
})

