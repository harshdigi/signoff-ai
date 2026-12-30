// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { join, tmpdir } from '../../shared/path'
import { mkdirSync, mkdtempSync, writeFileSync } from 'fs'
import { afterEach, describe, expect, it } from 'vitest'
import { checkSetup, ensureInstallDirOnPath, firstQuestions, gitInstall, installCommand, parseAuth } from '../setup'
import { pathWith, runnable, WINDOWS } from './any-system'

const env = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE, PATH: process.env.PATH }
afterEach(() => {
  process.env.HOME = env.HOME
  if (WINDOWS) process.env.USERPROFILE = env.USERPROFILE
  process.env.PATH = env.PATH
})

describe('setup', () => {
  it('reads claude auth status without keeping the email or org', () => {
    const out = JSON.stringify({ loggedIn: true, authMethod: 'claude.ai', email: 'someone@example.com', orgId: 'x', subscriptionType: 'team' })
    const r = parseAuth(out, 0)
    expect(r).toEqual({ ok: true, method: 'claude.ai', plan: 'team', detail: 'Signed in with claude.ai (team plan)' })
    expect(JSON.stringify(r)).not.toContain('example.com')
    expect(parseAuth(JSON.stringify({ loggedIn: false, authMethod: 'none' }), 1)).toEqual({ ok: false, method: 'none', plan: null, detail: 'Not signed in' })
    expect(parseAuth('not json', 0).ok).toBe(true)
    expect(parseAuth('', 1).ok).toBe(false)
  })

  it("Claude Code's first questions count as answered by its own mark, or by a session it already had", () => {
    const answered = (kept: object | null): boolean => {
      const home = mkdtempSync(join(tmpdir(), 'first-'))
      if (kept) writeFileSync(join(home, '.claude.json'), JSON.stringify(kept))
      return firstQuestions(home).ok
    }
    expect([null, {}, { projects: { '/p': {} } }].map(answered)).toEqual([false, false, false])
    expect([{ hasCompletedOnboarding: true }, { projects: { '/p': { lastSessionId: 'x' } } }].map(answered)).toEqual([true, true])
  })

  it.skipIf(process.platform !== 'darwin')("without Apple's tools, macOS's stand-in for git is never run: it would open Apple's install window", async () => {
    const [home, bin] = [mkdtempSync(join(tmpdir(), 'home-')), mkdtempSync(join(tmpdir(), 'bin-'))]
    process.env.HOME = home
    writeFileSync(join(bin, 'xcode-select'), '#!/bin/sh\nexit 2\n', { mode: 0o755 })
    process.env.PATH = `${bin}:/usr/bin:/bin`
    expect((await checkSetup(true)).git).toEqual({ ok: false, detail: 'Not installed' })
  })

  it("uses Anthropic's documented installer commands", () => {
    expect(installCommand('darwin').command).toBe('curl -fsSL https://claude.ai/install.sh | bash')
    expect(installCommand('linux').args).toEqual(['-lc', 'curl -fsSL https://claude.ai/install.sh | bash'])
    expect(installCommand('win32')).toEqual({ shell: 'powershell.exe', args: ['-NoProfile', '-Command', 'irm https://claude.ai/install.ps1 | iex'], command: 'irm https://claude.ai/install.ps1 | iex' })
    expect(gitInstall('darwin').command).toBe('xcode-select --install')
    expect(gitInstall('linux')).toEqual({ command: null, url: 'https://git-scm.com/downloads' })
  })

  it('adds ~/.local/bin to PATH only when claude is there and PATH lacks it', () => {
    const home = mkdtempSync(join(tmpdir(), 'home-'))
    process.env.HOME = home
    if (WINDOWS) process.env.USERPROFILE = home
    process.env.PATH = '/usr/bin'
    expect(ensureInstallDirOnPath()).toBe(false)
    mkdirSync(join(home, '.local/bin'), { recursive: true })
    writeFileSync(join(home, '.local/bin/claude'), '#!/bin/sh\n')
    runnable(join(home, '.local/bin/claude'))
    expect(ensureInstallDirOnPath()).toBe(true)
    expect(process.env.PATH).toBe(pathWith(join(home, '.local/bin'), '/usr/bin'))
    expect(ensureInstallDirOnPath()).toBe(false)
  })
})
