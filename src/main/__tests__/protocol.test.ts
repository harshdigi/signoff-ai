// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { existsSync, mkdtempSync, readFileSync, statSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { describe, expect, it } from 'vitest'
import { protocolLaunch } from '../protocol'
import { DEFAULTS } from '../settings'

const resources = join(__dirname, '../../../resources')
const read = (p: string): string => readFileSync(join(resources, p), 'utf8')
const promptFile = (): string => join(mkdtempSync(join(tmpdir(), 'protocol-')), 'session-prompt.md')

describe('protocolLaunch', () => {
  it('loads the bundled plugin, writes the protocol and the developer profile to the prompt file, and points decide at the app store', () => {
    const file = promptFile()
    const l = protocolLaunch({ resources, cli: '/app/decide.cjs', db: '/data/board.db', node: '/app/node', settings: DEFAULTS, promptFile: file })
    expect(l).toEqual({
      args: ['--plugin-dir', join(resources, 'decision-protocol'), '--append-system-prompt-file', file],
      env: { DECISION_IDE_DB: '/data/board.db', DECISION_IDE_CLI: '/app/decide.cjs', DECISION_IDE_NODE: '/app/node', DECISION_IDE_APP: '1' }
    })
    expect(readFileSync(file, 'utf8')).toBe([read('protocol.md'), read('profiles/developer.md'), read('tickets-ask.md')].join('\n'))
    expect(statSync(file).mode & 0o777).toBe(0o600)
    expect(existsSync(join(resources, 'decision-protocol/.claude-plugin/plugin.json'))).toBe(true)
  })

  it('switches to the no-context profile and appends the user preferences', () => {
    const file = promptFile()
    protocolLaunch({ resources, cli: 'c', db: 'd', node: 'n', settings: { ...DEFAULTS, profile: 'product', preferences: ' Short sentences. ' }, promptFile: file })
    expect(readFileSync(file, 'utf8')).toBe([read('protocol.md'), read('profiles/product.md'), read('tickets-ask.md'), "## The user's preferences\nShort sentences.\n"].join('\n'))
    protocolLaunch({ resources, cli: 'c', db: 'd', node: 'n', settings: { ...DEFAULTS, askTicket: false }, promptFile: file })
    expect(readFileSync(file, 'utf8')).not.toContain('## Tickets')
  })

  // tmux refuses a command over ~16 KB: the prompt must never ride in the args.
  it('keeps long preferences out of the args', () => {
    const file = promptFile()
    const preferences = 'x'.repeat(20_000)
    const l = protocolLaunch({ resources, cli: 'c', db: 'd', node: 'n', settings: { ...DEFAULTS, preferences }, promptFile: file })
    expect(readFileSync(file, 'utf8')).toContain(preferences)
    expect(l.args.join(' ').length).toBeLessThan(2_000)
  })
})
