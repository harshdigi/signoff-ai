// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { execFileSync } from 'child_process'
import { mkdtempSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { describe, expect, it } from 'vitest'
import { headlessArgs } from '../headless'
import { parseFound, repoInFolder, repoOf, repoOfFolder, SETUP_PROMPT } from '../monitor-setup'

const found = {
  messaging: [{ app: 'Slack', mcp: 'claude.ai Slack', sendTool: 'slack_send_message', destinations: [{ kind: 'channel', name: '#shop-reviews', id: 'C1' }], needs: ['channel id'] }],
  errors: [{ app: 'Scout', mcp: 'scout', tools: ['query_logs'], services: ['shop-api'], needs: [] }],
  ci: { provider: 'GitHub Actions', prChecks: ['lint', 'specs'], mainWorkflows: ['Build & Deploy to Staging Envs'] },
  deploy: { workflow: 'Deploy to Sandbox/Production', trigger: 'manual on a version tag', postDeploy: 'Cucumber Post-Deploy (Sandbox)' },
  notes: []
}

describe('monitor setup', () => {
  it('reads the profile between its markers, and refuses a missing or broken one', () => {
    expect(parseFound(`Here it is:\n<profile>${JSON.stringify(found)}</profile>\nDone.`)).toEqual(found)
    expect(() => parseFound('I could not find anything')).toThrow('the setup check did not return a profile')
    expect(() => parseFound('<profile>{nope</profile>')).toThrow('the setup check returned a profile that is not JSON')
    expect(() => parseFound(`<profile>${JSON.stringify({ ...found, errors: undefined })}</profile>`)).toThrow('the setup profile has no errors list')
    expect(() => parseFound(`<profile>${JSON.stringify({ ...found, ci: {} })}</profile>`)).toThrow('the setup profile has no ci part')
  })

  it('reads owner/name from ssh and https remotes', () => {
    expect(repoOf('git@github.com:shop/shop_service.git\n')).toBe('shop/shop_service')
    expect(repoOf('https://github.com/harshdigi/signoff-ai.git')).toBe('harshdigi/signoff-ai')
    expect(repoOf('https://gitlab.example.com/team/app')).toBe('team/app')
    expect(repoOf('not a remote')).toBeNull()
  })

  // SIGNOFF-61: the app asks git through its git line (repoInFolder); the CLI runs it and waits (repoOfFolder).
  it('reads the repo of a folder from its origin remote, the same for the app and the CLI, without holding the app', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'mon-setup-'))
    execFileSync('git', ['init', '-q'], { cwd: dir })
    const none = `${dir} has no origin remote, so there is no pull request to watch`
    await expect(repoInFolder(dir)).rejects.toThrow(none)
    expect(() => repoOfFolder(dir)).toThrow(none)
    execFileSync('git', ['remote', 'add', 'origin', 'git@github.com:acme/shop.git'], { cwd: dir })
    let ticked = false
    setImmediate(() => { ticked = true })
    expect([await repoInFolder(dir), ticked, repoOfFolder(dir)]).toEqual(['acme/shop', true, 'acme/shop'])
    execFileSync('git', ['remote', 'set-url', 'origin', 'nonsense'], { cwd: dir })
    await expect(repoInFolder(dir)).rejects.toThrow('cannot read owner/name from the origin remote: nonsense')
  })

  it('runs read-only: no edit tools, and the prompt forbids sending anything', () => {
    const a = headlessArgs(SETUP_PROMPT, { disallow: ['Edit', 'Write', 'MultiEdit', 'NotebookEdit'] })
    expect(a.slice(a.indexOf('--disallowedTools'), a.indexOf('--disallowedTools') + 2)).toEqual(['--disallowedTools', 'Edit,Write,MultiEdit,NotebookEdit'])
    expect(SETUP_PROMPT).toContain('READ-ONLY: do not send, post, create')
  })
})
