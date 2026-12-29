// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { onMac } from './platform'
import { press } from './press'
import { Fragment, useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Chev } from './icons'
import { SideHead } from './SideHead'
import { FileIcon } from '../addons/AddonParts'
import { EmptyState } from './EmptyState'
import { base, errText, type EditorTab } from './types'

// Files: the open folder's repos as a tree, to browse and open files (read-only; edits go through Claude and reviews).
// - One folder is listed at a time, when you open it (main/code-nav.ts listDir); files git ignores are not shown.
// - A folder of repos shows each repo; a single repo opens at its top.
// - Open folders are read again when main reports a change in the repos (ws:changed).
// - The file shown in the editor is revealed and marked.
type Entry = { name: string; path: string; dir: boolean }
type Target = { root: string; path: string }
const keyOf = (root: string, dir: string): string => `${root}\u0000${dir}`
const parents = (path: string): string[] => path.split('/').slice(0, -1).map((_, i, a) => a.slice(0, i + 1).join('/'))

export default function FilesView({ folder, active, openTab }: { folder: string | null; active: Target | null; openTab: (t: EditorTab) => void }): React.JSX.Element {
  const [repos, setRepos] = useState<string[] | null>(null)
  const [kids, setKids] = useState<Map<string, Entry[]>>(new Map())
  const [open, setOpen] = useState<Set<string>>(new Set())
  const [err, setErr] = useState<string | null>(null)
  const [menu, setMenu] = useState<(Target & { x: number; y: number }) | null>(null)
  const body = useRef<HTMLDivElement>(null)
  const openRef = useRef(open)
  useEffect(() => { openRef.current = open }, [open])
  const load = useCallback((root: string, dir: string): Promise<void> => window.api.code.list(root, dir)
    .then((e) => { setKids((m) => new Map(m).set(keyOf(root, dir), e)); setErr(null) }, (e: unknown) => setErr(errText(e))), [])
  const readRepos = useCallback(() => {
    if (!folder) return
    void window.api.code.repos().then((rs) => {
      setRepos(rs)
      if (rs.length === 1) { setOpen((s) => new Set(s).add(keyOf(rs[0], ''))); void load(rs[0], '') }
    }, (e: unknown) => setErr(errText(e)))
  }, [folder, load])
  useEffect(readRepos, [readRepos]) // App remounts this view for another folder
  // A change in the repos: read the open folders again (main has dropped its copies of them).
  const reload = useCallback(() => {
    for (const k of openRef.current) { const [root, dir] = k.split('\u0000'); void load(root, dir) }
  }, [load])
  useEffect(() => window.api.workspace.onChanged(reload), [reload])
  // Reveal the file shown in the editor: open its folders, then scroll to it.
  useEffect(() => {
    if (!active || !repos?.includes(active.root)) return
    const dirs = ['', ...parents(active.path)]
    void Promise.all(dirs.filter((d) => !kids.has(keyOf(active.root, d))).map((d) => load(active.root, d))).then(() => {
      setOpen((s) => new Set([...s, ...dirs.map((d) => keyOf(active.root, d))]))
      requestAnimationFrame(() => body.current?.querySelector('.ft-row.on')?.scrollIntoView({ block: 'nearest' }))
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active?.root, active?.path, repos])
  useEffect(() => {
    if (!menu) return
    const close = (): void => setMenu(null)
    const esc = (e: KeyboardEvent): void => { if (e.key === 'Escape') close() }
    document.addEventListener('mousedown', close)
    document.addEventListener('keydown', esc)
    document.addEventListener('scroll', close, true)
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', esc); document.removeEventListener('scroll', close, true) }
  }, [menu])
  const toggle = (root: string, dir: string): void => {
    const k = keyOf(root, dir)
    const next = new Set(open)
    if (next.has(k)) next.delete(k)
    else { next.add(k); if (!kids.has(k)) void load(root, dir) }
    setOpen(next)
  }
  const row = (root: string, e: Entry, depth: number): React.JSX.Element => {
    const on = !e.dir && active?.root === root && active.path === e.path
    return (
      <div className={'side-item ft-row' + (on ? ' on' : '')} style={{ paddingLeft: 6 + depth * 12 }} title={e.path || root}
        onClick={() => (e.dir ? toggle(root, e.path) : openTab({ kind: 'file', root, path: e.path }))}
        onContextMenu={(ev) => { ev.preventDefault(); setMenu({ root, path: e.path, x: ev.clientX, y: ev.clientY }) }}>
        {e.dir ? <><Chev open={open.has(keyOf(root, e.path))} /><FileIcon path={e.path || root} folder /></> : <FileIcon path={e.path} fallback={<span className="ft-pad" />} />}<span className="name">{e.name}</span>
      </div>
    )
  }
  const tree = (root: string, dir: string, depth: number): React.ReactNode => {
    const list = kids.get(keyOf(root, dir))
    if (!list) return <div className="meta ft-note" style={{ paddingLeft: 18 + depth * 12 }}>Loading…</div>
    return list.map((e) => (
      <Fragment key={e.path}>
        {row(root, e, depth)}
        {e.dir && open.has(keyOf(root, e.path)) && tree(root, e.path, depth + 1)}
      </Fragment>
    ))
  }
  const copy = (text: string): void => { void navigator.clipboard.writeText(text); setMenu(null) }
  return (
    <>
      <SideHead title="FILES" hint="The open folder's repos. Files git ignores are not shown." />
      <div className="side-body ft" ref={body}>
        {!folder && <EmptyState art="files" title="No folder open" mark="folder" compact>Open a folder to browse its files here.</EmptyState>}
        {err && <p className="err">{err}</p>}
        {repos && !repos.length && <EmptyState art="files" title="No git repos here" mark="repos" compact>Files lists git repos only, and this folder has none.</EmptyState>}
        {repos?.length === 1 ? tree(repos[0], '', 0) : repos?.map((r) => (
          <Fragment key={r}>
            {row(r, { name: base(r), path: '', dir: true }, 0)}
            {open.has(keyOf(r, '')) && tree(r, '', 1)}
          </Fragment>
        ))}
      </div>
      {menu && createPortal(
        <div className="dropdown floating" style={{ top: menu.y, left: menu.x }} onMouseDown={(e) => e.stopPropagation()}>
          <div {...press(() => copy(menu.path ? `${menu.root}/${menu.path}` : menu.root))}>Copy path</div>
          <div {...press(() => copy(menu.path || '.'))}>Copy relative path</div>
          <div {...press(() => { void window.api.code.reveal(menu.root, menu.path).catch((e: unknown) => setErr(errText(e))); setMenu(null) })}>{onMac() ? 'Reveal in Finder' : 'Show in folder'}</div>
        </div>, document.body)}
    </>
  )
}
