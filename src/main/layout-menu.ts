// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { Menu, MenuItem } from 'electron'
import { PLAIN } from '../shared/plain-words'

// View → Show advanced tools: a check item next to Electron's own View items.
// - Ticking it switches the layout to Pro, unticking back to Simple (pick saves it).
// - A switch made in Settings ticks it too (showLayoutInMenu).
// - No View menu: one is added; no menu at all: a View-only menu is set.
export const PRO_LAYOUT_ITEM = 'pro-layout'

export function addLayoutToView(pro: boolean, pick: (pro: boolean) => void): void {
  const options = { id: PRO_LAYOUT_ITEM, label: PLAIN.advancedTools, type: 'checkbox' as const, checked: pro, click: (item: MenuItem) => pick(item.checked) }
  const menu = Menu.getApplicationMenu()
  if (!menu) {
    Menu.setApplicationMenu(Menu.buildFromTemplate([{ label: 'View', submenu: [options] }]))
    return
  }
  const view = menu.items.find((i) => i.role?.toLowerCase() === 'viewmenu' || i.label === 'View')
  if (view?.submenu) {
    view.submenu.append(new MenuItem({ type: 'separator' }))
    view.submenu.append(new MenuItem(options))
  } else menu.append(new MenuItem({ label: 'View', submenu: [options] }))
  Menu.setApplicationMenu(menu)
}

export function showLayoutInMenu(pro: boolean): void {
  const item = Menu.getApplicationMenu()?.getMenuItemById(PRO_LAYOUT_ITEM)
  if (item) item.checked = pro
}
