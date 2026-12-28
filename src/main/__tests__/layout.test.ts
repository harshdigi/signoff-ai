// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { mkdtempSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { getSettings, saveSettings } from '../settings'
import { openStore, type Store } from '../store'
import { PLAIN } from '../../renderer/src/ide/plain-words'
import { moreEntries, moreTabs, MORE_VIEWS, RAIL, railLabels, SIMPLE_TABS } from '../../renderer/src/ide/simple-layout'
import type { SessionTab } from '../../renderer/src/ide/simple-layout'

// Simple vs Pro (on screen: Show advanced tools off / on): the setting, the View menu item, the rail, what Simple
// hides, and its plain words.
type Item = { id?: string; label?: string; role?: string; type?: string; checked?: boolean; click?: (i: Item) => void; submenu?: FakeMenu }
type Template = Omit<Item, 'submenu'> & { submenu?: Template[] | FakeMenu }
class FakeMenu {
  items: Item[] = []
  append(i: Item): void { this.items.push(i) }
  getMenuItemById(id: string): Item | null {
    for (const i of this.items) {
      if (i.id === id) return i
      const inner = i.submenu?.getMenuItemById(id)
      if (inner) return inner
    }
    return null
  }
}
const toMenu = (template: Template[]): FakeMenu => {
  const m = new FakeMenu()
  for (const t of template) m.append({ ...t, submenu: Array.isArray(t.submenu) ? toMenu(t.submenu) : t.submenu })
  return m
}
let appMenu: FakeMenu | null = null
vi.mock('electron', () => ({
  Menu: { getApplicationMenu: () => appMenu, setApplicationMenu: (m: FakeMenu) => { appMenu = m }, buildFromTemplate: toMenu },
  MenuItem: class { constructor(o: Template) { Object.assign(this, o, Array.isArray(o.submenu) ? { submenu: toMenu(o.submenu) } : {}) } }
}))

describe('layout setting', () => {
  let db: Store
  beforeEach(() => { db = openStore(join(mkdtempSync(join(tmpdir(), 'layout-')), 'board.db')) })
  it('is Simple until changed, for new and existing installs', () => {
    expect(getSettings(db).layout).toBe('simple')
    saveSettings(db, { tourDone: true }) // an install with saved settings from before the layout existed
    expect(getSettings(db).layout).toBe('simple')
  })
  it('switches to Pro and back; anything else is refused', () => {
    expect(saveSettings(db, { layout: 'pro' }).layout).toBe('pro')
    expect(getSettings(db).layout).toBe('pro')
    saveSettings(db, { layout: 'simple' })
    expect(getSettings(db).layout).toBe('simple')
    expect(() => saveSettings(db, { layout: 'fancy' as 'pro' })).toThrow('bad layout fancy')
  })
})

describe('View → Show advanced tools', () => {
  beforeEach(() => { appMenu = null })
  it('is a check item added under the existing View menu; picking it reports the new state', async () => {
    const { addLayoutToView, showLayoutInMenu, PRO_LAYOUT_ITEM } = await import('../layout-menu')
    appMenu = toMenu([{ role: 'editMenu' }, { role: 'viewMenu', submenu: [{ label: 'Reload' }] }])
    const pick = vi.fn()
    addLayoutToView(false, pick)
    expect(appMenu!.items.map((i) => i.role)).toEqual(['editMenu', 'viewMenu'])
    const item = appMenu!.getMenuItemById(PRO_LAYOUT_ITEM)!
    expect(item).toMatchObject({ label: 'Show advanced tools', type: 'checkbox', checked: false })
    expect(appMenu!.items[1].submenu!.items.map((i) => i.label ?? i.type)).toEqual(['Reload', 'separator', 'Show advanced tools'])
    item.click!({ ...item, checked: true }) // Electron ticks it before the click handler runs
    expect(pick).toHaveBeenCalledWith(true)
    showLayoutInMenu(true) // a switch made in Settings
    expect(appMenu!.getMenuItemById(PRO_LAYOUT_ITEM)!.checked).toBe(true)
  })
  it('a menu without View gets one; no menu at all gets a View-only menu', async () => {
    const { addLayoutToView } = await import('../layout-menu')
    appMenu = toMenu([{ role: 'editMenu' }])
    addLayoutToView(true, () => {})
    expect(appMenu!.items.map((i) => i.label ?? i.role)).toEqual(['editMenu', 'View'])
    appMenu = null
    addLayoutToView(true, () => {})
    expect(appMenu!.items.map((i) => i.label)).toEqual(['View'])
    expect(appMenu!.items[0].submenu!.items[0]).toMatchObject({ label: 'Show advanced tools', checked: true })
  })
})

describe('the rail', () => {
  const addonViews = [{ addon: 'lsp', id: 'servers', title: 'Language servers' }]
  it('is Sessions, Needs you, Files, Search and Settings; More only with Show advanced tools on', () => {
    expect(railLabels('simple')).toEqual(['Sessions', 'Needs you', 'Files', 'Search', 'Settings'])
    expect(railLabels('pro')).toEqual(['Sessions', 'Needs you', 'Files', 'Search', 'More', 'Settings'])
    expect(RAIL.map((e) => e.view)).toEqual(['sessions', 'decisions', 'files', 'search'])
  })
  it('Simple has no More, whatever developer mode says', () => {
    expect(moreEntries('simple', false, addonViews)).toBeNull()
    expect(moreEntries('simple', true, addonViews)).toBeNull()
  })
  it('More lists Run, Teams, Skills and Tools; add-on views only in developer mode', () => {
    expect(moreEntries('pro', false, addonViews)!.map((m) => m.label)).toEqual(['Run', 'Teams', 'Skills', 'Tools'])
    expect(moreEntries('pro', true, addonViews)!.map((m) => [m.view, m.label, m.icon])).toEqual([
      ['run', 'Run', 'play'], ['workflows', 'Teams', 'team'], ['skills', 'Skills', 'spark'], ['mcps', 'Tools', 'tool'],
      ['addon:lsp:servers', 'Language servers', null]
    ])
  })
  it('no view is both on the rail and under More, and neither has Background or Add-ons', () => {
    const all = [...RAIL, ...MORE_VIEWS].map((e) => e.view as string)
    expect(new Set(all).size).toBe(all.length)
    expect(all.filter((v) => v === 'background' || v === 'addons')).toEqual([])
  })
})

describe('what Simple shows and hides', () => {
  // A session's Pro tabs, as SessionPage lists them (Map β only while God mode is on).
  const PRO: SessionTab[] = ['chat', 'files', 'tests', 'ship', 'monitor', 'story', 'decisions', 'agents', 'terminals']
  it('a session has Chat, Changes, Questions, Tests and Terminal as tabs', () => {
    expect(SIMPLE_TABS.map((t) => PLAIN.tab[t as keyof typeof PLAIN.tab])).toEqual(['Chat', 'Changes', 'Questions', 'Tests', 'Terminal'])
  })
  it('More ▸ lists exactly the other tabs, in Pro order; Map β only when the session has it', () => {
    expect(moreTabs(PRO)).toEqual(['ship', 'monitor', 'story', 'agents'])
    expect(moreTabs([...PRO, 'map'])).toEqual(['ship', 'monitor', 'story', 'agents', 'map'])
    const all = new Set([...SIMPLE_TABS, ...moreTabs([...PRO, 'map'])])
    expect([...all].sort()).toEqual([...PRO, 'map'].sort())
  })
})

describe('plain words', () => {
  it('names ids, actions and levels in plain words', () => {
    expect(PLAIN.decision).toBe('Question')
    expect(PLAIN.review).toBe('Change to review')
    expect(PLAIN.action).toEqual({ consent: 'Approve or decline', terminal: 'Run a command' })
    expect(PLAIN.level).toEqual({ ask: 'Ask first', inform: 'Just tell me', auto: 'Decide yourself' })
  })
})
