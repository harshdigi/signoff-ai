// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { dirname, join } from '../../shared/path'
import { writeFileSync } from 'fs'
import { afterEach, describe, expect, it } from 'vitest'
import { AddonUpkeep, memoryUpkeep, settingsTableUpkeep } from '../addon-upkeep'
import { AddonHost } from '../addon-host'
import { memoryState } from '../addon-state'
import { memoryApprovals } from '../addon-approvals'
import { openStore } from '../store'
import { allowsAll, anySeal, tempAddonsDir, testSeal, writeAddon } from './addon-fixtures'
import { clear } from './any-system'

// SIGNOFF-59 step 7: add-ons checked after an app update, held off until they pass; crash notices once per version.
const dirs: string[] = []
afterEach(() => {
  for (const d of dirs.splice(0)) clear(dirname(d))
})
const node = { bin: process.execPath, env: process.env }
function setup(): { dir: string; upkeep: AddonUpkeep; host: AddonHost } {
  const dir = tempAddonsDir()
  dirs.push(dir)
  writeAddon(dir, 'good', 'export function activate() {}')
  writeAddon(dir, 'bad', 'export function activate( {')
  const upkeep = new AddonUpkeep(dir, memoryUpkeep(), node)
  const host = new AddonHost(dir, { state: memoryState(), approvals: allowsAll(dir), seal: anySeal, safeMode: async () => false, onChanged: () => {}, needsFix: () => upkeep.needsFix() })
  return { dir, upkeep, host }
}
const statuses = async (host: AddonHost): Promise<[string, string, string | null][]> => (await host.list()).addons.map((a) => [a.id, a.status, a.reason])

describe('add-on upkeep', () => {
  it('a version change checks every add-on; a failing one stays off with its reason and a notice', async () => {
    const { upkeep, host } = setup()
    expect(upkeep.onStart('1.0.9')).toEqual(['bad', 'good'])
    const reason = upkeep.needsFix().bad
    expect(reason).toMatch(/^main\.js:1: SyntaxError: /)
    expect(await statuses(host)).toEqual([['bad', 'disabled', `Needs a fix after the update: ${reason}`], ['good', 'ready', null]])
    expect(upkeep.notices()).toEqual([{ key: 'fix:bad:1.0.9', line: `Add-on bad is off: needs a fix after the update (${reason}). Ask Customize Signoff to fix it.` }])
    // The same version again: no checks.
    expect(upkeep.onStart('1.0.9')).toEqual([])
  })

  it('a held add-on passes again once fixed, and loads', async () => {
    const { dir, upkeep, host } = setup()
    upkeep.onStart('1.0.9')
    expect(upkeep.recheckHeld()).toEqual([])
    writeFileSync(join(dir, 'bad/main.js'), 'export function activate() {}')
    expect(upkeep.recheckHeld()).toEqual(['bad'])
    expect(upkeep.needsFix()).toEqual({})
    expect(await statuses(host)).toEqual([['bad', 'ready', null], ['good', 'ready', null]])
  })

  it('a held add-on that also waits for approval shows the approval', async () => {
    const { dir, upkeep } = setup()
    const host = new AddonHost(dir, { state: memoryState(), approvals: memoryApprovals(), seal: testSeal(), safeMode: async () => false, onChanged: () => {}, needsFix: () => upkeep.needsFix() })
    writeAddon(dir, 'bad', 'export function activate( {', { permissions: ['files.read'] })
    upkeep.onStart('1.0.9')
    expect((await statuses(host))[0]).toEqual(['bad', 'needs-approval', 'needs approval: not allowed yet; adds permission files.read'])
  })

  it('a crash switch-off is told once per add-on version', () => {
    const { upkeep } = setup()
    upkeep.crashDisabled('x', '1.0.0', '3 crashes')
    upkeep.crashDisabled('x', '1.0.0', '3 crashes')
    expect(upkeep.notices()).toEqual([{ key: 'crash:x:1.0.0', line: 'Add-on x 1.0.0 was switched off (3 crashes). Ask Customize Signoff to fix it.' }])
    upkeep.seen('crash:x:1.0.0')
    upkeep.crashDisabled('x', '1.0.0', '3 crashes')
    expect(upkeep.notices()).toEqual([])
    upkeep.crashDisabled('x', '1.0.1', 'it failed to start')
    expect(upkeep.notices().map((n) => n.key)).toEqual(['crash:x:1.0.1'])
  })

  it('keeps its state in the settings table', () => {
    const dir = tempAddonsDir()
    dirs.push(dir)
    const db = openStore(':memory:')
    const upkeep = new AddonUpkeep(dir, settingsTableUpkeep(db), node)
    upkeep.onStart('2.0.0')
    upkeep.notice('k', 'line')
    expect(settingsTableUpkeep(db).read()).toEqual({ lastVersion: '2.0.0', needsFix: {}, notices: [{ key: 'k', line: 'line' }], seen: [] })
  })
})
