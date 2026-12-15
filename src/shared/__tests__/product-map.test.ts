// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { describe, expect, it } from 'vitest'
import {
  attachNotes, ELECTRON, electronReactReader, handlersOf, humanise, keysOf, lastClause, preloadApi, readElectronReact, scanJsx, tablesIn, tabListsOf, toolsIn,
  type ProductModel
} from '../product-map'

// SIGNOFF-51: the product map read from an Electron + React app's code.
const APP = `import { useState } from 'react'
import Shell from './Shell'
import Chat from './Chat'

export default function App(): React.JSX.Element {
  const [open] = useState(false)
  return (
    <div>
      {open ? <Shell chat={<Chat />} /> : <p>none</p>}
    </div>
  )
}
`
const SHELL = `import { useState } from 'react'
import { Board } from './Board'
import ProjectMap from './ProjectMap'
import Icon from './Icon'

export default function Shell({ chat }: { chat: React.ReactNode }): React.JSX.Element {
  const [tab, setTab] = useState<string>('chat')
  const ready = tab.length > 0
  const tabs: [string, string][] = [['chat', 'Chat'], ['board', 'Task board'], ['map', 'Map β'], ['help', 'Help: how it works']]
  return (
    <div>
      {tabs.map(([k, name]) => <button key={k} onClick={() => setTab(k)}>{name}</button>)}
      <div hidden={tab !== 'chat'}>{chat}</div>
      {tab === 'board' && <Board />}
      {tab === 'map' && ready ? <ProjectMap /> : null}
      <Icon />
    </div>
  )
}
`
const CHAT = `import Icon from './Icon'
export default function Chat(): React.JSX.Element {
  return <div><Icon /></div>
}
`
const BOARD = `import Icon from './Icon'
import { useThing } from './use-thing'
export function Board(): React.JSX.Element {
  const thing = useThing()
  const sized = (a: number, b: number): boolean => a < b && b > 0
  void window.api.board.list().then(() => sized(1, 2))
  return <ul><Icon />{thing}</ul>
}
`
const MAP = `import { Panel } from 'react-resizable-panels'
import Icon from './Icon'
export default function ProjectMap(): React.JSX.Element {
  const re = /<b>/g
  window.api.map.open('s')
  window.api.board.onChanged(() => re.test(''))
  return <Panel><Side /><Icon /></Panel>
}
function Side(): React.JSX.Element {
  return <aside>side</aside>
}
`
const ICON = `export default function Icon(): React.JSX.Element {
  return <i />
}
`
const HOOK = `export function useThing(): string {
  void window.api.thing.get()
  return ''
}
`
const PRELOAD = `import { contextBridge, ipcRenderer } from 'electron'
const subscribe = <T,>(channel: string, cb: (e: T) => void): (() => void) => () => undefined
const api = {
  board: {
    list: () => ipcRenderer.invoke('board:list'),
    onChanged: (cb: () => void) => subscribe<void>('board:changed', () => cb())
  },
  map: {
    open: (s: string) => ipcRenderer.invoke('map:open', s)
  },
  thing: { get: () => ipcRenderer.invoke('thing:get') },
  viewing: (id: string | null) => ipcRenderer.send('viewing', id)
}
contextBridge.exposeInMainWorld('api', api)
`
const IPC = `import { ipcMain } from 'electron'
import { readMap } from '../shared/store'
import { tryGit } from './git'

export function register(db: Db, win: Win): void {
  ipcMain.handle('board:list', () => listBoard(db))
  ipcMain.handle('map:open', (_e, s: string) => timed('open', () => openMap(db, s)))
  ipcMain.handle('thing:get', () => {
    return 1
  })
  win.webContents.send('board:changed')
}

function listBoard(db: Db): unknown {
  return db.prepare('SELECT * FROM boards JOIN cards ON cards.board_id = boards.id').all()
}

async function timed<T>(label: string, run: () => Promise<T>): Promise<T> {
  return run()
}

async function openMap(db: Db, s: string): Promise<unknown> {
  const top = await tryGit(s, ['rev-parse'])
  return readMap(db, top ?? s)
}
`
const GIT = `import { execFile } from 'child_process'
import { promisify } from 'util'
const run = promisify(execFile)
export const tryGit = async (cwd: string, args: string[]): Promise<string | null> => (await run('git', args, { cwd })).stdout
`
const STORE = `// SELECT FROM comments is not SQL
export function readMap(db: Db, repo: string): unknown {
  return db.prepare('SELECT * FROM map_entities WHERE repo = ?').all(repo)
}
`
const R = 'src/renderer/src/'
const SOURCES = new Map([
  [`${R}App.tsx`, APP], [`${R}Shell.tsx`, SHELL], [`${R}Chat.tsx`, CHAT], [`${R}Board.tsx`, BOARD], [`${R}ProjectMap.tsx`, MAP], [`${R}Icon.tsx`, ICON],
  [`${R}use-thing.ts`, HOOK], ['src/preload/index.ts', PRELOAD], ['src/main/ipc.ts', IPC], ['src/main/git.ts', GIT], ['src/shared/store.ts', STORE]
])

// The tree as "name [how named] {entry}" lines, two spaces per level.
const lines = (m: ProductModel): string[] => {
  const out: string[] = []
  const walk = (id: string, d: number): void => {
    const n = m.nodes[id]
    out.push(`${'  '.repeat(d)}${n.name} [${n.nameFrom}${n.ref ? ' ref' : ''}${n.basis === 'inferred' ? ' inferred' : ''}]${n.entry ? ` {${n.entry.text}}` : ''}${n.uses.length ? ` uses ${n.uses.join(',')}` : ''}`)
    for (const c of n.children) walk(c, d + 1)
  }
  walk(m.root, 0)
  return out
}

describe('render tree', () => {
  const m = readElectronReact(SOURCES, ELECTRON)
  it('roots at App and nests by who renders whom: a prop rendered as is ({chat}) puts its component under that tab', () => {
    expect(lines(m)).toEqual([
      'App [component]',
      '  Shell [component] {open} uses Icon',
      "    Chat [tab] {hidden={tab !== 'chat'}} uses Icon",
      "    Task board [tab] {tab === 'board'} uses Icon",
      "    Map β [tab] {tab === 'map' && ready} uses Icon",
      '      Side [component]',
      '    Help [tab inferred]'
    ])
  })
  it('keeps where a name came from, and where each place is defined', () => {
    const map = m.nodes[`${R}ProjectMap.tsx#ProjectMap`]
    expect({ name: map.name, nameFrom: map.nameFrom, nameAt: map.nameAt, file: map.file, line: map.line, entry: map.entry, parts: map.children.map((c) => m.nodes[c].name), uses: map.uses })
      .toEqual({ name: 'Map β', nameFrom: 'tab', nameAt: { file: `${R}Shell.tsx`, line: 9 }, file: `${R}ProjectMap.tsx`, line: 3, entry: { text: 'tab === \'map\' && ready', at: { file: `${R}Shell.tsx`, line: 15 } }, parts: ['Side'], uses: ['Icon'] })
  })
  it('a component used by three components or more is a shared widget: listed in uses, not drawn', () => {
    expect(Object.values(m.nodes).filter((n) => n.component === 'Icon')).toEqual([])
  })
})

describe('flows', () => {
  const m = readElectronReact(SOURCES, ELECTRON)
  const flows = (id: string): string[] => m.nodes[id].flows.map((f) => f.steps.map((s) => `${s.kind}:${s.label}@${s.at ? `${s.at.file.split('/').pop()}:${s.at.line}` : '-'}${s.basis === 'inferred' ? '?' : ''}`).join(' > '))
  it('traces a call through the preload and its channel to the handler, and the tables and tools it reaches', () => {
    expect(flows(`${R}ProjectMap.tsx#ProjectMap`)).toEqual([
      'call:window.api.map.open@ProjectMap.tsx:5 > channel:map:open@index.ts:9 > handler:openMap@ipc.ts:22 > data:map_entities@store.ts:3 > tool:git@git.ts:4',
      'call:window.api.board.onChanged@ProjectMap.tsx:6 > channel:board:changed@index.ts:6 > handler:sent from ipc.ts@ipc.ts:11'
    ])
  })
  it('counts calls made through a hook from this repo, and joins in SQL', () => {
    expect(flows(`${R}Board.tsx#Board`)).toEqual([
      'call:window.api.board.list@Board.tsx:6 > channel:board:list@index.ts:5 > handler:listBoard@ipc.ts:14 > data:boards@ipc.ts:15 > data:cards@ipc.ts:15',
      'call:window.api.thing.get@use-thing.ts:2 > channel:thing:get@index.ts:11 > handler:inline handler@ipc.ts:8'
    ])
    expect(m.nodes[`${R}Board.tsx#Board`].flows[1].via).toBe('useThing')
  })
})

describe('pieces', () => {
  it('names a component in words, dropping a trailing View or Page', () => {
    expect(['ProjectMap', 'SessionPage', 'TestsView', 'MapChatBar', 'App', 'PRList'].map(humanise)).toEqual(['Project map', 'Session', 'Tests', 'Map chat bar', 'App', 'PR list'])
  })
  it('cuts a condition to its last clause', () => {
    expect([
      "tab === 'tests' && (s ?", "!folder && view === 'sessions' ? … : view === 'decisions' ?", 'folder ? ( … ) : (', 'tabs.map(([k]) =>', 'a?.b ?? c &&'
    ].map(lastClause)).toEqual(["tab === 'tests' && s", "view === 'decisions'", 'not (folder)', 'each of tabs', 'a?.b ?? c'])
  })
  it('reads tab lists, with the first capitalised string as the label; a file with one such tuple has none', () => {
    expect([...tabListsOf("const a = [['sessions', 'chat', 'Sessions'], ['mcps', 'tool', 'Tools (MCP servers): Slack']]\nconst b = [['x', 'y']]").values()])
      .toEqual([{ key: 'sessions', label: 'Sessions', line: 1, hint: null }, { key: 'mcps', label: 'Tools', line: 1, hint: 'Slack' }])
    expect([...tabListsOf("const b = [['x', 'Only']]").values()]).toEqual([])
  })
  it('tells JSX from generics and comparisons', () => {
    const s = scanJsx('const f = useRef<Foo>(null)\nconst g = a < B\nconst h = (<T,>(x: T) => x)\nconst j = <Bar x={<Baz />} />')
    expect(s.uses.map((u) => [u.name, u.line, u.owners.map((o) => `${o.name}.${o.attr}`)])).toEqual([['Bar', 4, []], ['Baz', 4, ['Bar.x']]])
  })
  it('reads the preload api: invoke, send and subscribed events', () => {
    expect([...preloadApi(PRELOAD).values()]).toEqual([
      { path: 'board.list', channel: 'board:list', kind: 'invoke', line: 5 },
      { path: 'board.onChanged', channel: 'board:changed', kind: 'event', line: 6 },
      { path: 'map.open', channel: 'map:open', kind: 'invoke', line: 9 },
      { path: 'thing.get', channel: 'thing:get', kind: 'invoke', line: 11 },
      { path: 'viewing', channel: 'viewing', kind: 'send', line: 12 }
    ])
  })
  it('finds ipcMain handlers with their text', () => {
    expect(handlersOf('m.ts', "ipcMain.handle('a:b', (_e, x) => go(x, (y) => y))\nipcMain.on('c', () => stop())").map((h) => [h.channel, h.line, h.text.trim()]))
      .toEqual([['a:b', 1, '(_e, x) => go(x, (y) => y)'], ['c', 2, '() => stop()']])
  })
  it('detects tables and outside tools', () => {
    expect(tablesIn("db.prepare(`INSERT INTO a (x) VALUES (?) ON CONFLICT(x) DO UPDATE SET x = 1`); 'UPDATE b SET'; 'DELETE FROM c'; 'select from d'").map((t) => t.table)).toEqual(['a', 'b', 'c'])
    expect(toolsIn("execFile('git', []); spawn(\"tmux\"); terms.spawn({ command: 'claude', args }); execFile(bin); run('ls')").map((t) => t.tool)).toEqual(['git', 'tmux', 'claude'])
  })
})

describe('the reader', () => {
  it('knows an Electron + React repo by its preload and App.tsx, and reads only what it needs', () => {
    expect(electronReactReader.detect(['src/preload/index.ts', 'src/renderer/src/App.tsx'])).toBe(true)
    expect(electronReactReader.detect(['app/models/user.rb', 'config/routes.rb'])).toBe(false)
    expect(['src/renderer/src/App.tsx', 'src/main/x.ts', 'src/main/__tests__/x.test.ts', 'src/shared/y.ts', 'README.md', 'src/preload/index.ts'].filter(electronReactReader.wanted))
      .toEqual(['src/renderer/src/App.tsx', 'src/main/x.ts', 'src/shared/y.ts', 'src/preload/index.ts'])
  })
  it('says so when there is no App component', () => {
    expect(readElectronReact(new Map([[`${R}Other.tsx`, ICON]]), ELECTRON)).toEqual({ reader: 'electron-react', root: '', nodes: {}, skipped: ['src/preload/index.ts: not found, so no flows', 'no App component in src/renderer/'], notes: [] })
  })
  it("attaches Claude's screen notes to the node of that file, by name when a file has several", () => {
    const m = attachNotes(readElectronReact(SOURCES, ELECTRON), [{ id: 7, name: 'Side', file: `${R}ProjectMap.tsx`, about: 'The map sidebar' }, { id: 8, name: 'Whatever', file: `${R}Board.tsx`, about: 'Cards by state' }])
    expect(Object.values(m.nodes).filter((n) => n.purpose).map((n) => [n.name, n.purpose])).toEqual([['Task board', { text: 'Cards by state', entity: 8 }], ['Side', { text: 'The map sidebar', entity: 7 }]])
  })
})

// App's activity bar, as in src/renderer/src/App.tsx: the last branch of the view chain is the Skills panel.
const NAV_APP = `import { useEffect, useState } from 'react'
import WorkflowsView from './Workflows'
import { SkillsView } from './Skills'
import { SearchView } from './Search'
import DocView from './Doc'

export default function App(): React.JSX.Element {
  const [view, setView] = useState('search')
  const [tab, setTab] = useState({ kind: 'none' })
  const openTab = (t: { kind: string }): void => setTab(t)
  useEffect(() => {
    const onDoc = (e: Event): void => openTab({ kind: 'doc' })
    window.addEventListener('open-doc', onDoc)
  }, [])
  return (
    <div>
      {([['search', 'search', 'Search: code and files'], ['workflows', 'team', 'Teams: team setups and routines'], ['skills', 'spark', 'Skills & agents']] as const).map(([v, icon, title]) => <button key={v} title={title} onClick={() => setView(v)}>{icon}</button>)}
      {view === 'search' ? <SearchView openSkills={() => setView('skills')} />
        : view === 'workflows' ? <WorkflowsView />
        : <SkillsView />}
      {tab.kind === 'doc' && <DocView />}
    </div>
  )
}
`
const NAV_SOURCES = new Map([
  [`${R}App.tsx`, NAV_APP],
  [`${R}Workflows.tsx`, 'export default function WorkflowsView(): React.JSX.Element {\n  return <div>teams</div>\n}\n'],
  [`${R}Skills.tsx`, 'export function SkillsView(): React.JSX.Element {\n  return <div>skills</div>\n}\n'],
  [`${R}Doc.tsx`, 'export default function DocView(): React.JSX.Element {\n  return <div>doc</div>\n}\n'],
  [`${R}Search.tsx`, "import { openDoc } from './code-ref'\nexport function SearchView({ openSkills }: { openSkills: () => void }): React.JSX.Element {\n  return <button onClick={() => openDoc('x')}>doc</button>\n}\n"],
  [`${R}code-ref.ts`, "export const openDoc = (doc: string): void => void window.dispatchEvent(new CustomEvent('open-doc', { detail: doc }))\n"]
])

describe('names from the view list', () => {
  it("takes the label of the tuple whose key the rendering condition names; an else branch is the key its chain did not test", () => {
    const m = readElectronReact(NAV_SOURCES, ELECTRON)
    expect(lines(m)).toEqual([
      'App [component]',
      "  Search [tab] {view === 'search'}",
      "  Teams [tab] {view === 'workflows'}",
      "  Skills & agents [tab] {not (view === 'workflows')}",
      "  Doc [component] {tab.kind === 'doc'}"
    ])
    expect(Object.values(m.nodes).map((n) => [n.name, n.hint])).toEqual([['App', null], ['Search', 'code and files'], ['Teams', 'team setups and routines'], ['Skills & agents', null], ['Doc', null]])
  })
  it('reads which keys a condition shows under: hidden= and not (…) flip it, a bare !== names none', () => {
    const c = (text: string, ruledOut: string[] = []): string[] => keysOf({ text, line: 1, ruledOut }, ['a', 'b', 'c']).map((k) => `${k.variable}=${k.key}`)
    expect([c("tab === 'a'"), c("hidden={tab !== 'a'}"), c("tab !== 'a'"), c("not (tab === 'b')", ['a', 'b']), c("not (tab === 'b')", ['b'])]).toEqual([['tab=a'], ['tab=a'], [], ['tab=c'], []])
  })
  it('two different components with one name under one place: each gets its file, and the reader says so', () => {
    const src = new Map(NAV_SOURCES)
    src.set(`${R}App.tsx`, NAV_APP.replace("import DocView from './Doc'", "import DocView from './Doc'\nimport Extra from './Extra'").replace("      {tab.kind === 'doc'", "      {view === 'workflows' && <Extra />}\n      {tab.kind === 'doc'"))
    src.set(`${R}Extra.tsx`, 'export default function Extra(): React.JSX.Element {\n  return <div>more teams</div>\n}\n')
    const m = readElectronReact(src, ELECTRON)
    expect([m.nodes[m.root].children.map((k) => m.nodes[k].name), m.notes]).toEqual([
      ['Search', 'Teams (Workflows)', 'Skills & agents', 'Teams (Extra)', 'Doc'],
      ['"Teams" named 2 parts of App: shown as Teams (Workflows), Teams (Extra)']
    ])
  })
})

describe('navigation', () => {
  it('a setter passed to a component, and a helper whose window event the app listens for, switch to the place shown under that key', () => {
    const m = readElectronReact(NAV_SOURCES, ELECTRON)
    const nav = Object.values(m.nodes).filter((n) => n.navigates.length).map((n) => [n.name, n.navigates.map((x) => `${m.nodes[x.to].name} via ${x.how} @${x.at.file.split('/').pop()}:${x.at.line}`)])
    expect(nav).toEqual([
      ['App', ["Doc via openTab({ kind: 'doc' … }) @App.tsx:12"]],
      ['Search', ["Skills & agents via setView('skills') @App.tsx:18", "Doc via openDoc(…) → 'open-doc' @Search.tsx:3"]]
    ])
  })
})

describe('called functions', () => {
  it('records the functions a handler reaches, who calls each, and the tables and tools in them', () => {
    const m = readElectronReact(SOURCES, ELECTRON)
    expect(m.nodes[`${R}ProjectMap.tsx#ProjectMap`].flows[0].fns.map((f) => `${f.depth}:${f.name}<${f.from ?? 'handler'} [${f.reaches.join(',')}]`))
      .toEqual(['0:timed<handler []', '0:openMap<handler []', '1:tryGit<openMap [git]', '1:readMap<openMap [map_entities]', '2:run<tryGit []'])
  })
})
