// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { mkdtempSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { getSettings, saveSettings } from '../settings'
import { openStore, type Store } from '../store'
import { PLAIN } from '../../renderer/src/ide/plain-words'
import { hiddenViews, IN_CHANGES, moreTabs, SIDE_VIEWS, SIMPLE_TABS } from '../../renderer/src/ide/simple-layout'
import type { SessionTab } from '../../renderer/src/ide/simple-layout'

// Simple vs Pro: the setting, View → Pro layout, what Simple hides, and its plain words.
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

describe('View → Pro layout', () => {
  beforeEach(() => { appMenu = null })
  it('is a check item added under the existing View menu; picking it reports the new state', async () => {
    const { addLayoutToView, showLayoutInMenu, PRO_LAYOUT_ITEM } = await import('../layout-menu')
    appMenu = toMenu([{ role: 'editMenu' }, { role: 'viewMenu', submenu: [{ label: 'Reload' }] }])
    const pick = vi.fn()
    addLayoutToView(false, pick)
    expect(appMenu!.items.map((i) => i.role)).toEqual(['editMenu', 'viewMenu'])
    const item = appMenu!.getMenuItemById(PRO_LAYOUT_ITEM)!
    expect(item).toMatchObject({ label: 'Pro layout', type: 'checkbox', checked: false })
    expect(appMenu!.items[1].submenu!.items.map((i) => i.label ?? i.type)).toEqual(['Reload', 'separator', 'Pro layout'])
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
    expect(appMenu!.items[0].submenu!.items[0]).toMatchObject({ label: 'Pro layout', checked: true })
  })
})

describe('what Simple shows and hides', () => {
  // A session's Pro tabs, as SessionPage lists them (Map β only while God mode is on).
  const PRO: SessionTab[] = ['chat', 'files', 'tests', 'ship', 'monitor', 'story', 'decisions', 'agents', 'terminals']
  it('a session has Chat, Changes and Questions; Test plan is inside Changes', () => {
    expect(SIMPLE_TABS.map((t) => PLAIN.tab[t as keyof typeof PLAIN.tab])).toEqual(['Chat', 'Changes', 'Questions'])
    expect(IN_CHANGES).toEqual(['tests'])
  })
  it('More ▸ lists exactly the other tabs, in Pro order; Map β only when the session has it', () => {
    expect(moreTabs(PRO)).toEqual(['ship', 'monitor', 'story', 'agents', 'terminals'])
    expect(moreTabs([...PRO, 'map'])).toEqual(['ship', 'monitor', 'story', 'agents', 'terminals', 'map'])
    const all = new Set([...SIMPLE_TABS, ...IN_CHANGES, ...moreTabs([...PRO, 'map'])])
    expect([...all].sort()).toEqual([...PRO, 'map'].sort())
  })
  it('the rail keeps Sessions; every other side view opens from ⌘K', () => {
    expect(hiddenViews().map((v) => v.view)).toEqual(SIDE_VIEWS.map(([v]) => v).filter((v) => v !== 'sessions'))
    expect(hiddenViews().find((v) => v.view === 'search')!.title).toBe('Search: code, files, decisions, chats')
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
