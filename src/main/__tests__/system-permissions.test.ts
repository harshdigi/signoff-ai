// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { readFileSync } from 'fs'
import { join } from '../../shared/path'
import { describe, expect, it } from 'vitest'
import { PERMISSIONS } from '../../shared/system-permissions'
import { getSettings, saveSettings, startAsNewInstall } from '../settings'
import { openStore } from '../store'
import { AskedFirstPermissions } from '../system-permissions'
import { folderFor } from './any-system'

describe('what macOS asks is explained first', () => {
  const start = (o: { platform?: NodeJS.Platform; newInstall?: boolean } = {}): { p: AskedFirstPermissions; asked: string[]; notices: () => number } => {
    const db = openStore(join(folderFor('perm-'), 'b.db'))
    if (o.newInstall !== false) startAsNewInstall(db)
    const asked: string[] = []
    let shown = 0
    const p = new AskedFirstPermissions({ platform: o.platform ?? 'darwin', kept: () => getSettings(db), keep: (patch) => void saveSettings(db, patch), ask: (w) => void asked.push(w), firstNotice: () => void shown++ })
    return { p, asked, notices: () => shown }
  }

  it('nothing that makes macOS ask happens before Allow; Allow on notifications shows the first one', () => {
    const { p, asked, notices } = start()
    expect([p.mayUse('notifications'), p.mayUse('voice'), notices()]).toEqual([false, false, 0])
    expect(asked).toEqual(['notifications', 'voice'])
    p.answer('notifications', true)
    p.answer('voice', true)
    expect([p.mayUse('notifications'), p.mayUse('voice'), notices()]).toEqual([true, true, 1])
    expect(asked).toHaveLength(2)
  })

  it('Not now: notifications are not offered again; voice asks again only when its button is used', () => {
    const { p, asked, notices } = start()
    p.answer('notifications', false)
    p.answer('voice', false)
    expect([p.mayUse('notifications'), asked, notices()]).toEqual([false, [], 0])
    expect([p.mayUse('voice'), asked]).toEqual([false, ['voice']])
  })

  it('people who already use the app, and Windows and Linux, are not asked', () => {
    for (const o of [{ newInstall: false }, { platform: 'win32' as const }, { platform: 'linux' as const }]) {
      const { p, asked } = start(o)
      expect([p.mayUse('notifications'), p.mayUse('voice'), asked]).toEqual([true, true, []])
    }
  })

  it('every reason macOS shows is in the list, with what happens when you say no', () => {
    const asks = [...readFileSync('electron-builder.yml', 'utf8').matchAll(/NS(\w+)UsageDescription/g)].map((m) => m[1])
    const listed: Record<string, string> = { DocumentsFolder: 'folders', DownloadsFolder: 'folders', DesktopFolder: 'folders', NetworkVolumes: 'folders', RemovableVolumes: 'folders', Microphone: 'voice', SpeechRecognition: 'voice' }
    expect(asks.filter((a) => !PERMISSIONS.some((p) => p.id === listed[a]))).toEqual([])
    for (const p of PERMISSIONS) expect(Math.min(p.reason.length, p.when.length, p.without.length), p.id).toBeGreaterThan(20)
  })
})
