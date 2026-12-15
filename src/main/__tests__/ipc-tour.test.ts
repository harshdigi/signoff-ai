// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { beforeEach, describe, expect, it, vi } from 'vitest'

// Help → Walkthrough: added to the app menu Electron made, keeping its other items.
type Item = { label?: string; role?: string; click?: () => void; submenu?: FakeMenu }
type Template = Omit<Item, 'submenu'> & { submenu?: Template[] | FakeMenu }
class FakeMenu {
  items: Item[] = []
  append(i: Item): void { this.items.push(i) }
}
const toMenu = (template: Template[]): FakeMenu => {
  const m = new FakeMenu()
  for (const t of template) m.append({ ...t, submenu: Array.isArray(t.submenu) ? toMenu(t.submenu) : t.submenu })
  return m
}
let appMenu: FakeMenu | null = null
vi.mock('electron', () => ({
  ipcMain: { handle: () => {} },
  Menu: { getApplicationMenu: () => appMenu, setApplicationMenu: (m: FakeMenu) => { appMenu = m }, buildFromTemplate: toMenu },
  MenuItem: class { constructor(o: Template) { Object.assign(this, o, Array.isArray(o.submenu) ? { submenu: toMenu(o.submenu) } : {}) } }
}))

describe('Help → Walkthrough', () => {
  beforeEach(() => { appMenu = null })
  it('is added under the existing Help menu and keeps the other menus; clicking it opens the tour', async () => {
    const { addWalkthroughToHelp } = await import('../ipc-tour')
    appMenu = toMenu([{ role: 'editMenu' }, { role: 'help', submenu: [{ label: 'Learn More' }] }])
    const open = vi.fn()
    addWalkthroughToHelp(open)
    expect(appMenu!.items.map((i) => i.role)).toEqual(['editMenu', 'help'])
    const help = appMenu!.items[1].submenu!
    expect(help.items.map((i) => i.label)).toEqual(['Learn More', 'Walkthrough'])
    help.items[1].click!()
    expect(open).toHaveBeenCalledTimes(1)
  })
  it('a menu without Help gets one; no menu at all gets a Help-only menu', async () => {
    const { addWalkthroughToHelp } = await import('../ipc-tour')
    appMenu = toMenu([{ role: 'editMenu' }])
    addWalkthroughToHelp(() => {})
    expect(appMenu!.items.map((i) => [i.role, i.submenu?.items.map((x) => x.label)])).toEqual([['editMenu', undefined], ['help', ['Walkthrough']]])
    appMenu = null
    addWalkthroughToHelp(() => {})
    expect(appMenu!.items.map((i) => [i.role, i.submenu?.items.map((x) => x.label)])).toEqual([['help', ['Walkthrough']]])
  })
})
