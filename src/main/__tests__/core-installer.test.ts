// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { join } from '../../shared/path'
import { spawnSync } from 'child_process'
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'fs'
import { afterEach, describe, expect, it } from 'vitest'
import { installerScript, shellQuote, writeInstaller, type InstallerPlan } from '../core-installer'
import { fakeApp, fakeCommand, tempDir, write } from './core-fixtures'
import { clear, pathWith } from './any-system'

// SIGNOFF-59 step 6: the swap script, run for real against temp folders standing in for /Applications, with fake
// open, osascript and codesign on PATH. ditto, PlistBuddy, find and cmp are the Mac's own.
const roots: string[] = []
afterEach(() => {
  for (const r of roots.splice(0)) clear(r)
})
const SHA = 'abcdef1234567'
// A pid that no longer runs: the script does not wait for the app to quit.
const deadPid = (): number => spawnSync('true').pid!

function setup(o: { startsOk: boolean; codesignFails?: boolean }): { plan: InstallerPlan; run: () => { status: number | null; calls: string[] }; root: string } {
  const root = join(tempDir('core-installer-'), "it's a test")
  roots.push(root)
  const data = join(root, 'Application Support/decision-ide')
  const plan: InstallerPlan = {
    sha: SHA, staged: join(data, `core-builds/${SHA}/Signoff AI.app`), installed: join(root, 'Applications/Signoff AI.app'), appName: 'Signoff AI',
    dataDir: data, backups: join(root, 'Application Support/signoff-backups'), marker: join(data, `core-builds/started-${SHA}`),
    rolledBack: join(data, 'core-builds/rolled-back.json'), appPid: deadPid(), waitSeconds: 2, quitSeconds: 1
  }
  fakeApp(plan.installed, '1.0.8')
  fakeApp(plan.staged, '1.0.9')
  write(join(data, 'board.db'), 'board')
  write(join(data, 'board.db-wal'), 'wal')
  const bin = join(root, 'bin')
  const calls = join(root, 'calls.txt')
  // open: your build "starts" when it writes the marker; the previous app does not.
  fakeCommand(bin, 'open', `echo "open $*" >> "$CALLS"
if [ "$STARTS_OK" = 1 ] && grep -q 1.0.9 "$1/Contents/Info.plist"; then echo ok > "$MARKER_FILE"; fi`)
  fakeCommand(bin, 'osascript', 'echo "osascript $*" >> "$CALLS"')
  fakeCommand(bin, 'codesign', `echo "codesign $*" >> "$CALLS"; exit ${o.codesignFails ? 1 : 0}`)
  const script = join(root, 'install.zsh')
  writeInstaller(script, plan)
  const run = (): { status: number | null; calls: string[] } => {
    const r = spawnSync('/bin/zsh', [script], { env: { ...process.env, PATH: pathWith(bin, process.env.PATH), CALLS: calls, STARTS_OK: o.startsOk ? '1' : '0', MARKER_FILE: plan.marker }, encoding: 'utf8', timeout: 30_000 })
    return { status: r.status, calls: existsSync(calls) ? readFileSync(calls, 'utf8').trim().split('\n') : [] }
  }
  return { plan, run, root }
}
const versionOf = (app: string): string | null => /<string>([^<]+)<\/string>/.exec(readFileSync(join(app, 'Contents/Info.plist'), 'utf8'))?.[1] ?? null
const onlyBackup = (plan: InstallerPlan): string => {
  const dirs = readdirSync(plan.backups)
  expect(dirs).toHaveLength(1)
  return join(plan.backups, dirs[0])
}

// Swapping the app in place is for macOS only (core-manager.ts).
describe.runIf(process.platform === 'darwin')('installer script', () => {
  it('carries the checks of install-local.sh and deletes nothing', () => {
    const { plan } = setup({ startsOk: true })
    const text = installerScript(plan)
    for (const check of ["PlistBuddy -c 'Print CFBundleShortVersionString'", 'Electron Framework link missing', 'cmp -s <(contents_of "$NEW") <(contents_of "$app")',
      'codesign --verify --deep --strict "$app"', 'ditto "$NEW" "$STAGED"', 'mv "$STAGED" "$OLD"', '"$DATA"/board.db "$DATA"/board.db-wal "$DATA"/board.db-shm',
      'for i in {1..2}; do [[ -f "$MARKER" ]] && break; sleep 1; done', `osascript -e "quit app \\"$APP_NAME\\""`])
      expect(text).toContain(check)
    expect(text).not.toMatch(/\brm\b/)
    expect(spawnSync('/bin/zsh', ['-n', '-c', text]).status).toBe(0)
  })

  it('quotes any path as one shell word', () => {
    for (const s of ["/a b/it's/x", '$(touch /tmp/x)', '"quoted" `cmd`', 'plain']) {
      expect(spawnSync('/bin/zsh', ['-c', `print -r -- ${shellQuote(s)}`], { encoding: 'utf8' }).stdout).toBe(s + '\n')
    }
    expect(() => installerScript({ ...setup({ startsOk: true }).plan, sha: 'abc; rm' })).toThrow('bad build commit')
  })

  it('success: board and the previous app backed up, your build moved in and opened, it starts', () => {
    const { plan, run } = setup({ startsOk: true })
    const r = run()
    expect(r.status).toBe(0)
    expect(versionOf(plan.installed)).toBe('1.0.9')
    expect(existsSync(plan.staged)).toBe(true)
    const backup = onlyBackup(plan)
    expect(versionOf(join(backup, 'Signoff AI (installed before).app'))).toBe('1.0.8')
    expect(readFileSync(join(backup, 'board.db'), 'utf8')).toBe('board')
    expect(readFileSync(join(backup, 'board.db-wal'), 'utf8')).toBe('wal')
    expect(readdirSync(join(backup, 'staging'))).toEqual([])
    expect(r.calls.filter((c) => !c.startsWith('codesign'))).toEqual([`open ${plan.installed}`])
    expect(r.calls.filter((c) => c.startsWith('codesign'))).toHaveLength(2)
    expect(existsSync(plan.rolledBack)).toBe(false)
    expect(readFileSync(join(backup, 'install.log'), 'utf8')).toContain('your build started')
  })

  it('no started marker: your build is quit, the previous app is put back and opened, and a rolled-back record is written', () => {
    const { plan, run } = setup({ startsOk: false })
    const r = run()
    expect(r.status).toBe(1)
    expect(versionOf(plan.installed)).toBe('1.0.8')
    const backup = onlyBackup(plan)
    expect(versionOf(join(backup, 'Signoff AI (your build, not used).app'))).toBe('1.0.9')
    expect(existsSync(join(backup, 'Signoff AI (installed before).app'))).toBe(false)
    expect(r.calls.filter((c) => !c.startsWith('codesign'))).toEqual([`open ${plan.installed}`, 'osascript -e quit app "Signoff AI"', `open ${plan.installed}`])
    expect(JSON.parse(readFileSync(plan.rolledBack, 'utf8'))).toMatchObject({ sha: SHA, reason: 'your build did not start within 2 s' })
  })

  it('a staged copy that fails its checks changes nothing in place and reopens the previous app', () => {
    const { plan, run } = setup({ startsOk: true, codesignFails: true })
    writeFileSync(join(plan.staged, 'Contents/extra'), 'x')
    const r = run()
    expect(r.status).toBe(1)
    expect(versionOf(plan.installed)).toBe('1.0.8')
    expect(r.calls.filter((c) => c.startsWith('open'))).toEqual([`open ${plan.installed}`])
    expect(JSON.parse(readFileSync(plan.rolledBack, 'utf8')).reason).toBe('the copy of your build is incomplete')
    expect(readFileSync(join(onlyBackup(plan), 'install.log'), 'utf8')).toContain('signature check failed')
  })
})
