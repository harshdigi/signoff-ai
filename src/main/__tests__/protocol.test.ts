// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { delimiter, join, tmpdir } from '../../shared/path'
import { existsSync, mkdtempSync, readFileSync, statSync } from 'fs'
import { describe, expect, it } from 'vitest'
import { protocolLaunch, sessionSettings } from '../protocol'
import { checkClaudeArgs, windowClaudeArgs } from '../security-rules'
import { DEFAULTS } from '../settings'
import { WINDOWS } from './any-system'

const resources = join(__dirname, '../../../resources')
const read = (p: string): string => readFileSync(join(resources, p), 'utf8')
// Windows: signoff is found by its name, so its folder is put on PATH.
const PATH_TOO = WINDOWS ? { PATH: [join(resources, 'decision-protocol', 'bin'), process.env.PATH].join(delimiter) } : {}
const promptFile = (): string => join(mkdtempSync(join(tmpdir(), 'protocol-')), 'session-prompt.md')

describe('protocolLaunch', () => {
  it('loads the bundled plugin, writes the protocol and the developer profile to the prompt file, and points decide at the app store', () => {
    const file = promptFile()
    const l = protocolLaunch({ resources, db: '/data/board.db', settings: DEFAULTS, promptFile: file })
    expect(l).toEqual({
      args: ['--plugin-dir', join(resources, 'decision-protocol'), '--append-system-prompt-file', file, '--settings', sessionSettings(resources)],
      env: { DECISION_IDE_DB: '/data/board.db', DECISION_IDE_APP: '1', ...PATH_TOO }
    })
    expect(readFileSync(file, 'utf8')).toBe([read('protocol.md'), read('profiles/developer.md'), read('tickets-ask.md')].join('\n'))
    if (!WINDOWS) expect(statSync(file).mode & 0o777).toBe(0o600)
    expect(existsSync(join(resources, 'decision-protocol/.claude-plugin/plugin.json'))).toBe(true)
  })

  it('switches to the no-context profile and appends the user preferences', () => {
    const file = promptFile()
    protocolLaunch({ resources, db: 'd', settings: { ...DEFAULTS, profile: 'product', preferences: ' Short sentences. ' }, promptFile: file })
    expect(readFileSync(file, 'utf8')).toBe([read('protocol.md'), read('profiles/product.md'), read('tickets-ask.md'), "## The user's preferences\nShort sentences.\n"].join('\n'))
    protocolLaunch({ resources, db: 'd', settings: { ...DEFAULTS, askTicket: false }, promptFile: file })
    expect(readFileSync(file, 'utf8')).not.toContain('## Tickets')
  })

  // SIGNOFF-62: every session is told the three commands of the requirement and the result, in a short section.
  it('tells sessions how to post the requirement, tie test cases to it and deliver the result', () => {
    const section = read('protocol.md').split('## Requirement and result\n')[1].split('\n## ')[0]
    for (const command of ['signoff require --ticket <KEY> --id D<n> --goal', 'signoff test add --title "..." --criterion N', 'signoff deliver --ticket <KEY> --id D<n> --built-file <file>']) expect(section).toContain(command)
    expect(section).toContain('Never write that a criterion is met')
    expect(section.trim().split(/\s+/).length).toBeLessThan(120)
  })

  // SIGNOFF-62, step 2: a solo session only needs to know what a gate is; team roles get the rest at start.
  // A session proposes the gate as a card and never sets it (signoff run add --group gate is refused inside one).
  it('tells sessions what a gate is and to propose one, never to set it, in at most 80 words', () => {
    const section = read('protocol.md').split('## Gate\n')[1].split('\n## ')[0]
    expect(section).toContain('A session never sets it. Propose it as one card')
    expect(section).toContain('signoff gate suggest')
    expect(section).toContain('signoff gate propose --ticket K --id Dn --command "label :: command" --found "label :: path:line"')
    expect(section).not.toContain('signoff run add')
    expect(section).not.toContain('signoff finding')
    expect(`## Gate ${section}`.trim().split(/\s+/).length).toBeLessThanOrEqual(80)
  })

  // SIGNOFF-62, step 3: one short section. It costs tokens in every session, so it stays under 80 words.
  it('tells sessions that signoff job says where a factory job stands and what to run next', () => {
    const section = read('protocol.md').split('## Factory jobs\n')[1].split('\n## ')[0]
    expect(section).toContain('Run signoff job first, after every restart')
    expect(section).toContain('the next command for your role')
    expect(section).toContain('Nobody sets a stage')
    expect(`## Factory jobs ${section}`.trim().split(/\s+/).length).toBeLessThanOrEqual(80)
  })

  it('leaves it to Claude to judge when a team setup fits, offered once, never started unasked (SIGNOFF-77)', () => {
    const section = read('protocol.md').split('## Suggest a team setup\n')[1].split('\n## ')[0]
    for (const said of ['judge yourself', 'There is no size rule', 'signoff team list', 'without --item', 'do not offer again for this ticket', 'Never start a setup the user did not choose']) expect(section).toContain(said)
  })

  it('tells sessions that signoff cost exists, and that an issue\'s ticket begins with its requirement', () => {
    const section = read('protocol.md').split('## Time, cost and issues\n')[1].split('\n## ')[0]
    expect(section).toContain('signoff cost [--ticket <KEY>]')
    expect(section).toContain('post its requirement first (signoff require), before anything else')
    expect(`## Time, cost and issues ${section}`.trim().split(/\s+/).length).toBeLessThanOrEqual(60)
  })

  // SIGNOFF-62/D4: Claude Code's own cost estimate and plan limits reach the app through a status line command,
  // set for the session by flag. Your own ~/.claude/settings.json is not written.
  describe('the status line that records cost and plan use', () => {
    const launch = (recordClaudeUsage: boolean, addDirs?: string[]): string[] => protocolLaunch({ resources, db: 'd', settings: { ...DEFAULTS, recordClaudeUsage }, promptFile: promptFile(), addDirs }).args

    it('on (the default): one --settings with a statusLine of type command, the plugin\'s own launcher with hook statusline', () => {
      expect(DEFAULTS.recordClaudeUsage).toBe(true)
      const args = launch(true, ['/work/skills'])
      expect(args.slice(-4)).toEqual(['--add-dir', '/work/skills', '--settings', sessionSettings(resources)])
      expect(JSON.parse(args[args.length - 1])).toEqual({ statusLine: { type: 'command', command: WINDOWS ? 'signoff hook statusline' : `'${join(resources, 'decision-protocol/bin/signoff')}' hook statusline` } })
      expect(existsSync(join(resources, 'decision-protocol/bin/signoff'))).toBe(true)
    })

    it('off: the session starts exactly as before, with no such flag', () => {
      const file = promptFile()
      expect(protocolLaunch({ resources, db: '/data/board.db', settings: { ...DEFAULTS, recordClaudeUsage: false }, promptFile: file })).toEqual({
        args: ['--plugin-dir', join(resources, 'decision-protocol'), '--append-system-prompt-file', file],
        env: { DECISION_IDE_DB: '/data/board.db', DECISION_IDE_APP: '1', ...PATH_TOO }
      })
      expect(launch(false, ['/work/skills']).join(' ')).not.toContain('statusLine')
    })

    it('the flag is passed once: only protocolLaunch adds it to a session, and a window cannot add one', () => {
      // A session's full command, as chat.ts builds it: the launch args, then which conversation, the mode, the model.
      const args = [...launch(true), '--resume', 's1', '--permission-mode', 'default', '--model', 'opus']
      expect(args.filter((a) => a === '--settings' || a.startsWith('--settings=')).length).toBe(1)
      expect(() => checkClaudeArgs(args)).not.toThrow()
      // The two places that start a session's claude add no --settings of their own.
      for (const source of ['../chat.ts', '../ipc-terminals.ts', '../terminals.ts']) expect([source, readFileSync(join(__dirname, source), 'utf8').includes('--settings')]).toEqual([source, false])
      // What a user or the window types is still refused that flag (security-rules.ts).
      expect(() => windowClaudeArgs(['--settings', '{}'])).toThrow('refused claude argument --settings')
    })
  })

  // tmux refuses a command over ~16 KB: the prompt must never ride in the args.
  it('keeps long preferences out of the args', () => {
    const file = promptFile()
    const preferences = 'x'.repeat(20_000)
    const l = protocolLaunch({ resources, db: 'd', settings: { ...DEFAULTS, preferences }, promptFile: file })
    expect(readFileSync(file, 'utf8')).toContain(preferences)
    expect(l.args.join(' ').length).toBeLessThan(2_000)
  })
})
