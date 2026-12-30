// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { join } from '../../shared/path'
import { readFileSync } from 'fs'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { PUBLIC_REPO } from '../../shared/core-copy'
import { releasesPage } from '../../shared/releases'

// SIGNOFF-61 (M9): Check for updates opens the releases page in the browser. The app fetches and installs nothing.
type Item = { label?: string; role?: string; click?: () => void; submenu?: FakeMenu }
type Template = Omit<Item, 'submenu'> & { submenu?: Template[] | FakeMenu }
class FakeMenu {
  items: Item[] = []
  append(i: Item): void { this.items.push(i) }
  insert(at: number, i: Item): void { this.items.splice(at, 0, i) }
}
const toMenu = (template: Template[]): FakeMenu => {
  const m = new FakeMenu()
  for (const t of template) m.append({ ...t, submenu: Array.isArray(t.submenu) ? toMenu(t.submenu) : t.submenu })
  return m
}
let appMenu: FakeMenu | null = null
const opened: string[] = []
const handlers = new Map<string, (...a: unknown[]) => unknown>()
vi.mock('electron', () => ({
  app: { isPackaged: true },
  session: {},
  shell: { openExternal: async (url: string) => { opened.push(url) } },
  ipcMain: { handle: (channel: string, fn: (...a: unknown[]) => unknown) => { handlers.set(channel, fn) }, on: () => {} },
  Menu: { getApplicationMenu: () => appMenu, setApplicationMenu: (m: FakeMenu) => { appMenu = m }, buildFromTemplate: toMenu },
  MenuItem: class { constructor(o: Template) { Object.assign(this, o, Array.isArray(o.submenu) ? { submenu: toMenu(o.submenu) } : {}) } }
}))

describe('the releases page address', () => {
  it("is the app's public repository plus /releases", () => {
    expect(releasesPage(PUBLIC_REPO)).toBe('https://github.com/harshdigi/signoff-ai/releases')
  })

  it('the repository is the one package.json names as the homepage', () => {
    const pkg = JSON.parse(readFileSync(join(__dirname, '../../../package.json'), 'utf8')) as { homepage: string }
    expect(pkg.homepage).toBe(PUBLIC_REPO)
  })

  it('takes only https://github.com/<owner>/<repo>, written exactly so', () => {
    const refused = [
      'http://github.com/harshdigi/signoff-ai', 'https://github.com.evil.example/harshdigi/signoff-ai', 'https://evil.example/harshdigi/signoff-ai',
      'https://gist.github.com/harshdigi/signoff-ai', 'https://github.com:8443/harshdigi/signoff-ai', 'https://user:pw@github.com/harshdigi/signoff-ai',
      'https://github.com/harshdigi', 'https://github.com/harshdigi/signoff-ai/', 'https://github.com/harshdigi/signoff-ai/tree/main',
      'https://github.com/harshdigi/signoff-ai?tab=x', 'https://github.com/harshdigi/signoff-ai#x', 'https://github.com/harshdigi/signoff-ai.git',
      'https://github.com/harshdigi/other/../signoff-ai', 'https://github.com/harshdigi/..', 'https://github.com/harsh%2Fdigi/signoff-ai',
      'HTTPS://GITHUB.COM/harshdigi/signoff-ai', 'git+https://github.com/harshdigi/signoff-ai', 'file:///Users/x/signoff-ai', 'javascript:alert(1)', 'github.com/harshdigi/signoff-ai', ''
    ]
    expect(refused.filter((r) => releasesPage(r) !== null)).toEqual([])
    expect(releasesPage('https://github.com/some-org/some.repo_1')).toBe('https://github.com/some-org/some.repo_1/releases')
  })
})

describe('Check for Updates…', () => {
  beforeEach(() => { appMenu = null; opened.length = 0; handlers.clear() })

  it('opens the releases page in the browser, from the menu and from the window, with no address passed in', async () => {
    const { registerUpdateCheck } = await import('../update-check')
    appMenu = toMenu([{ role: 'appMenu', submenu: [{ role: 'about' }, { role: 'quit' }] }, { role: 'help', submenu: [{ label: 'Learn More' }] }])
    registerUpdateCheck()
    appMenu!.items[0].submenu!.items[1].click!()
    await handlers.get('updates:open')!({}, 'https://evil.example/')
    expect(opened).toEqual(['https://github.com/harshdigi/signoff-ai/releases', 'https://github.com/harshdigi/signoff-ai/releases'])
  })

  it('sits under About in the app menu; with no app menu, at the end of Help', async () => {
    const { addCheckForUpdates } = await import('../update-check')
    appMenu = toMenu([{ role: 'appMenu', submenu: [{ role: 'about' }, { role: 'quit' }] }, { role: 'help', submenu: [{ label: 'Learn More' }] }])
    addCheckForUpdates(() => {})
    expect(appMenu!.items.map((i) => i.submenu!.items.map((x) => x.label ?? x.role))).toEqual([['about', 'Check for Updates…', 'quit'], ['Learn More']])
    appMenu = toMenu([{ role: 'editMenu' }, { role: 'help', submenu: [{ label: 'Learn More' }] }])
    addCheckForUpdates(() => {})
    expect(appMenu!.items[1].submenu!.items.map((x) => x.label)).toEqual(['Learn More', 'Check for Updates…'])
  })
})
