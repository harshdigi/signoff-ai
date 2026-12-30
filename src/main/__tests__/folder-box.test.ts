// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import type { BrowserWindow } from 'electron'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const electron = vi.hoisted(() => ({ focus: vi.fn(), showOpenDialog: vi.fn() }))
vi.mock('electron', () => ({ app: { focus: electron.focus }, dialog: { showOpenDialog: electron.showOpenDialog } }))
import { askForFolder } from '../folder-box'

const appWindow = {} as BrowserWindow
const onSystem = (platform: NodeJS.Platform): void => void vi.spyOn(process, 'platform', 'get').mockReturnValue(platform)

describe('the box that asks for a folder', () => {
  beforeEach(() => { electron.focus.mockReset(); electron.showOpenDialog.mockReset().mockResolvedValue({ canceled: false, filePaths: ['/work/shop'] }) })
  afterEach(() => vi.restoreAllMocks())

  it('macOS: in front, and never attached to the window, so it cannot block its buttons', async () => {
    onSystem('darwin')
    expect(await askForFolder(appWindow)).toBe('/work/shop')
    expect(electron.focus.mock.calls).toEqual([[{ steal: true }]])
    expect(electron.showOpenDialog.mock.calls).toEqual([[{ properties: ['openDirectory'] }]])
  })

  it('Windows and Linux: attached to the window', async () => {
    onSystem('linux')
    await askForFolder(appWindow)
    expect(electron.showOpenDialog.mock.calls).toEqual([[appWindow, { properties: ['openDirectory'] }]])
  })

  it('asked twice: one box, brought to the front again, and the next question opens a new one', async () => {
    onSystem('darwin')
    let choose: (r: unknown) => void = () => {}
    electron.showOpenDialog.mockReturnValueOnce(new Promise((r) => { choose = r }))
    const both = Promise.all([askForFolder(appWindow), askForFolder(appWindow)])
    choose({ canceled: true, filePaths: [] })
    expect(await both).toEqual([null, null])
    expect([electron.showOpenDialog.mock.calls.length, electron.focus.mock.calls.length]).toEqual([1, 2])
    expect(await askForFolder(appWindow)).toBe('/work/shop')
  })
})
