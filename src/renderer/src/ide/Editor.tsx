// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { press } from './press'
import { lazy, useSyncExternalStore, type ComponentProps } from 'react'
import { closeBuffer, dirtyFiles } from './open-buffers'
import { mayClose } from './buffer-state'
import { ReviewCard } from '../board/Cards'
import type { BoardState } from '../board/types'
import { General } from '../board/Views'
import { TicketView } from './Ticket'
import DocView from './Doc'
import { base, tabKey, type Changes, type ChangeSet, type DiffMode, type EditorTab, type Scoped } from './types'
import { ordered } from './review-order'
import { FileIcon } from '../addons/AddonParts'
import { LazyPart } from '../components/LazyPart'
import { PLAIN } from './plain-words'

// The file and diff editors are in the editor platform's chunk (several MB), loaded the first time one is shown.
const LazyFileView = lazy(() => import('./FileView'))
const LazyFileDiffView = lazy(() => import('./FileDiffView'))
export function FileDiffView(props: ComponentProps<typeof LazyFileDiffView>): React.JSX.Element {
  return <LazyPart name="The diff"><LazyFileDiffView {...props} /></LazyPart>
}

// The middle area: the page picked in the left bar (a session, or all decisions), and files opened on top of it.
// No tab bar for the page itself; a slim strip shows only while a file, diff, ticket or doc is open:
// "← <page>" goes back to the page, each opened item has its ×.
type Props = {
  tabs: EditorTab[]; page: 'session' | 'decisions'; active: string; setActive: (k: string) => void; close: (k: string) => void
  board: BoardState; refresh: () => void; changes: Changes | null; scoped: Scoped | null; reloadScoped: () => void
  openTab: (t: EditorTab) => void; replaceTab: (oldKey: string, t: EditorTab) => void; dark: boolean
  mode: DiffMode
  breakAt: (root: string, path: string, line: number) => boolean
  commentSession: string | null  // where code comments go (the selected session)
  openChat: (session: string) => void
  ask: (text: string) => void
  sessionTitle: string; sessionPage: React.ReactNode
  folder: string | null
}

export default function Editor({ tabs, page, active, setActive, close, board, refresh, changes, scoped, reloadScoped, openTab, replaceTab, dark, mode, breakAt, commentSession, openChat, ask, sessionTitle, sessionPage, folder }: Props): React.JSX.Element {
  const tab = tabs.find((t) => tabKey(t) === active) ?? tabs[0]
  const isPage = (t: EditorTab): boolean => t.kind === 'session' || t.kind === 'decisions'
  const lastPage: EditorTab = { kind: page } // the page to go back to: the one shown now, else the one shown last
  const opened = tabs.filter((t) => !isPage(t))
  useSyncExternalStore(dirtyFiles.subscribe, dirtyFiles.getVersion)
  // A file tab with unsaved changes asks first; closing drops its edits (file-buffers.ts).
  const closeTab = (t: EditorTab): void => {
    const k = tabKey(t)
    if (t.kind === 'file' && !mayClose(dirtyFiles.has(k), base(t.path), (q) => window.confirm(q))) return
    if (t.kind === 'file') closeBuffer(k)
    close(k)
  }
  const title = (t: EditorTab): string =>
    t.kind === 'decisions' ? PLAIN.needsYou
    : t.kind === 'session' ? sessionTitle
    : t.kind === 'diff' || t.kind === 'file' ? base(t.path)
    : t.kind === 'review' ? `${t.id} review`
    : t.kind === 'ticket' ? t.id
    : base(t.id)
  return (
    <div className="editor">
      {opened.length > 0 && (
        <div className="editor-tabs">
          <div className={'etab page' + (isPage(tab) ? ' on' : '')} {...press(() => setActive(page))} title="Back to the page">
            {isPage(tab) ? '' : '← '}{title(lastPage)}
          </div>
          {opened.map((t) => {
            const k = tabKey(t)
            return (
              <div key={k} className={'etab' + (k === tabKey(tab) ? ' on' : '')} {...press(() => setActive(k))} title={t.kind === 'diff' || t.kind === 'file' ? t.path : undefined}>
                {(t.kind === 'diff' || t.kind === 'file') && <FileIcon path={t.path} />}{title(t)}
                {dirtyFiles.has(k) ? <span className="dirty" title="Unsaved changes">●</span> : null}
                <span className="x" aria-label="Close" {...press((e) => { e.stopPropagation(); closeTab(t) })}>×</span>
              </div>
            )
          })}
        </div>
      )}
      <div className="editor-body">
        {tab.kind === 'decisions' && <General b={board} refresh={refresh} open={openChat} folder={folder} />}
        {/* Always mounted, so the session's chat keeps its state while another tab is shown. */}
        <div className="session-host" hidden={tab.kind !== 'session'}>{sessionPage}</div>
        {tab.kind === 'review' && (() => {
          const r = board.reviews.find((x) => x.id === tab.id)
          return r ? <div className="view"><ReviewCard r={r} b={board} refresh={refresh} /></div> : <p className="empty pad">This review is gone.</p>
        })()}
        {tab.kind === 'doc' && <DocView key={tab.id} rel={tab.id} />}
        {tab.kind === 'file' && <LazyPart key={tabKey(tab)} name="The file"><LazyFileView root={tab.root} path={tab.path} line={tab.line} at={tab.at} dark={dark} /></LazyPart>}
        {tab.kind === 'ticket' && (() => {
          const t = board.tickets.find((x) => x.key === tab.id)
          return t ? <TicketView t={t} b={board} openChat={openChat} /> : <p className="empty pad">This ticket is gone.</p>
        })()}
        {tab.kind === 'diff' && (tab.view
          ? <FileDiffView key={tabKey(tab)} set={(scoped?.groups.find((g) => g.root === tab.root) as ChangeSet | undefined) ?? null} path={tab.path} view={tab.view} mode={mode} dark={dark} ask={ask} openTab={openTab}
              entries={ordered(scoped)} reload={reloadScoped} breakAt={breakAt} board={board} commentSession={commentSession} openChat={openChat} go={(e) => replaceTab(tabKey(tab), { kind: 'diff', root: e.set.root, path: e.file.path, view: tab.view })} />
          : <FileDiffView key={tabKey(tab)} set={changes?.groups.find((g) => g.root === tab.root) ?? null} path={tab.path} mode={mode} dark={dark} ask={ask} openTab={openTab} breakAt={breakAt} board={board} commentSession={commentSession} openChat={openChat} />)}
      </div>
    </div>
  )
}
