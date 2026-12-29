// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import CodeRef from './CodeRef'
import { CodeLine } from './CodeBlock'
import { around, openCode, openDoc } from './code-ref'
import { languageForPath } from './languages'
import { useColoredLines } from './use-colored-lines'
import { errText } from './types'
import MapCanvas, { type CanvasControls, type MapNodeData } from './MapCanvas'
import MapSidebar from './MapSidebar'
import MapChatBar from './MapChatBar'
import ProductMap from './ProductMap'
import { Menu } from './Menu'
import { Icon } from './icons'
import { isTextField, mapKeyAction } from './map-chrome'
import { regionScene, sceneFocus, taskScene, type SceneNode } from './map-flow'
import {
  asOf, at, basisNote, boardChanged, calledBy, callsOf, changeRequest, codePlaces, coverage, fitMessage, folderModule, growth, hops, KIND_NAME, KIND_TAG, LEVEL_NAME, LEVELS,
  markOf, shownAgain, threadMessage, traceFocus, zoomInto, zoomKey, zoomStep, type ErView, type GraphUse, type Kind, type MapComment, type MapEntity,
  type MapPick, type MapProperty, type MapView, type ReloadGate, type RepoChoice, type Zoom, type ZoomBox
} from './project-map-view'

// Map β (SIGNOFF-51, God mode beta): the session's repo, first as a product (ProductMap: screens, parts, flows), and
// on request as code (CodeMap below: the code graph). The Code view opens from the product view's ⋯ menu or a place's
// "Show code"; it is not read until then. Both keep their state while the other shows.
// The Code view:
// - Canvas (React Flow, laid out by ELK): entry points → services → tables → clients, left to right, with the task's
//   tables from db/schema.rb. Pick one to focus; Trace shows a stored path.
// - A slim toolbar floats over it; its ⋯ holds coverage, how the map grew, what is not mapped yet, legend, graph note.
// - Sidebar: only while something is picked (entity, table, region, "+N more"). Changing a property or sending a
//   comment goes to this session's chat; nothing here edits code.
// - Chat bar at the bottom: sends to this session's chat, about the picked node.
// - Keys: F fit, Esc deselect, + / - zoom, [ ] level out / in, / chat.
// - Real data only: what the code graph read, what Claude recorded and what schema.rb declares. Nothing is drawn otherwise.
// - Zoom levels (Task · Module · Area · Project): pinching out past a threshold goes a level out, pinching in goes into
//   the region in the middle. Double-click a region to zoom into it.
// - Stays mounted while another tab shows (visible false): board changes then wait until it shows again.
type Tab = 'overview' | 'properties' | 'comments' | 'code'
const KINDS: Kind[] = ['endpoint', 'service', 'table', 'job', 'client', 'screen', 'other']
const STEP_MS = 900
const RELOAD_MS = 500 // board changes arrive in bursts; one reload after they settle
const VIEWS_KEPT = 20
const TASK: Zoom = { level: 'task', focus: { kind: 'task' }, page: 0 }
const isTaskView = (z: Zoom): boolean => z.level === 'task' && z.focus.kind === 'task'

// The repo picked for a session's map, kept in this window's storage. Storage can be unavailable: then nothing is
// remembered and the map opens on the repo the session changed most.
const repoKeyOf = (session: string): string => `map-repo:${session}`
function rememberedRepo(session: string): string | null {
  try { return localStorage.getItem(repoKeyOf(session)) } catch { return null }
}
function rememberRepo(session: string, top: string): void {
  try { localStorage.setItem(repoKeyOf(session), top) } catch { /* not remembered; the choice still applies now */ }
}
// A project by its main checkout's folder name; the checkout the map reads is named too when it is another one.
const base = (path: string): string => path.split('/').pop() ?? path
const repoName = (r: RepoChoice): string =>
  `${base(r.project)}${r.top !== r.project ? ` · ${base(r.top)}` : ''}${r.changed ? ` · ${r.changed} changed` : ''}`

type Props = { session: string; visible: boolean; ask: (text: string) => void; openChat: () => void; showTerminal: (id: string, title: string) => void }
export default function ProjectMap({ session, visible, ask, openChat, showTerminal }: Props): React.JSX.Element {
  const [shown, setShown] = useState<'product' | 'code'>('product')
  const [codeRead, setCodeRead] = useState(false) // the Code view mounts (and reads the graph) once asked for
  const [codeFocus, setCodeFocus] = useState<CodeFocus | null>(null)
  const [wanted, setWanted] = useState<string | null>(() => rememberedRepo(session))
  const chooseRepo = (top: string): void => { rememberRepo(session, top); setWanted(top) }
  const toCode = (): void => { setCodeRead(true); setShown('code') }
  return (
    <>
      <div hidden={shown !== 'product'}>
        <ProductMap session={session} visible={visible && shown === 'product'} ask={ask} openChat={openChat} wanted={wanted} chooseRepo={chooseRepo}
          toCode={toCode} showCode={(files) => { setCodeFocus((f) => ({ files, n: (f?.n ?? 0) + 1 })); toCode() }} />
      </div>
      {codeRead && (
        <div hidden={shown !== 'code'}>
          <CodeMap session={session} visible={visible && shown === 'code'} ask={ask} openChat={openChat} showTerminal={showTerminal} wanted={wanted} chooseRepo={chooseRepo}
            focusFiles={codeFocus} toProduct={() => setShown('product')} />
        </div>
      )}
    </>
  )
}

// "Show code" from the product view: the files to open the Code view on. n: a new ask each time, even for the same files.
type CodeFocus = { files: string[]; n: number }
// The Code view opens on the first file's module, with that file picked.
const focusZoom = (f: CodeFocus | null): Zoom => (f?.files.length ? { level: 'task', focus: { kind: 'module', name: folderModule(f.files[0]) }, page: 0 } : TASK)

type CodeProps = Props & { wanted: string | null; chooseRepo: (top: string) => void; focusFiles: CodeFocus | null; toProduct: () => void }
function CodeMap({ session, visible, ask, openChat, showTerminal, wanted, chooseRepo: choose, focusFiles, toProduct }: CodeProps): React.JSX.Element {
  const [view, setView] = useState<MapView | null>(null)
  const [pickRepo, setPickRepo] = useState<MapPick | null>(null)
  const [graph, setGraph] = useState<GraphUse | null>(null) // the last time the graph was asked; kept across board reloads
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(true) // reading the graph: on open, and after Refresh
  const [upto, setUpto] = useState<number | null>(null)
  const [replaying, setReplaying] = useState(false)
  const [picked, setPicked] = useState<number | null>(null)
  const [table, setTable] = useState<string | null>(null) // the picked ER table
  const [openTables, setOpenTables] = useState<Set<string>>(new Set()) // tables showing all their columns
  const [tab, setTab] = useState<Tab>('overview')
  const [mode, setMode] = useState<'map' | 'trace'>('map')
  const [traceId, setTraceId] = useState<number | null>(null)
  const [playAt, setPlayAt] = useState<number | null>(null)
  const [region, setRegion] = useState<string | null>(() => focusFiles?.files[0] ?? null) // the picked region box's key
  const [morePicked, setMorePicked] = useState(false) // the "+N more" box
  const [dropped, setDropped] = useState<string | null>(null) // the picked node's context, removed from the chat bar
  const page = useRef<HTMLDivElement>(null)
  const canvas = useRef<CanvasControls>(null)
  const chatInput = useRef<HTMLTextAreaElement>(null)
  const zoomRef = useRef<Zoom>(focusZoom(focusFiles)) // the zoom asked for; read by load, so a zoom does not re-run the open-time graph update
  // Views already read, per repo and zoom: shown at once when going back, then re-read.
  const views = useRef(new Map<string, MapView>())

  // open: on mount and repo change (main updates the graph once per app run); refresh: the Refresh button; read: the rest.
  const load = useCallback((how: 'open' | 'refresh' | 'read'): void => {
    const asked = zoomRef.current
    window.api.map.open(session, how, wanted, asked).then((v: MapView | MapPick) => {
      if (v.kind === 'pick') {
        setPickRepo(v)
        setView(null)
      } else {
        setPickRepo(null)
        if (zoomKey(asked) === zoomKey(zoomRef.current)) setView(v) // a later zoom wins over this answer
        views.current.set(`${wanted}|${zoomKey(asked)}`, v)
        if (views.current.size > VIEWS_KEPT) views.current.delete(views.current.keys().next().value!)
        if (v.graph) setGraph(v.graph)
      }
      setErr(null)
    }, (e: unknown) => setErr(errText(e))).finally(() => { if (how !== 'read') setBusy(false) })
  }, [session, wanted])
  const deselect = useCallback((): void => {
    setRegion(null)
    setPicked(null)
    setTable(null)
    setMorePicked(false)
    setDropped(null)
  }, [])
  const go = useCallback((z: Zoom | null): void => {
    if (!z) return
    zoomRef.current = z
    deselect()
    const seen = views.current.get(`${wanted}|${zoomKey(z)}`)
    if (seen) setView(seen)
    load('read')
  }, [load, wanted, deselect])
  // One level out or in; in goes into the named region when there is one.
  const semantic = useCallback((dir: 'in' | 'out', key: string | null): void => {
    if (!view) return
    const zv = view.zoom
    const b = key ? zv.boxes.find((x) => x.key === key) : undefined
    go(dir === 'in' && b && b.kind !== 'file' ? zoomInto(zv.zoom.level, b) : zoomStep(zv.zoom, dir === 'out', zv.crumbs.area))
  }, [view, go])
  // Keys, while the map shows (it stays mounted on other tabs).
  useEffect(() => {
    if (!visible) return
    const on = (e: KeyboardEvent): void => {
      if (e.defaultPrevented) return
      const act = mapKeyAction(e, isTextField(e.target))
      if (!act) return
      e.preventDefault()
      if (act === 'fit') canvas.current?.fit()
      if (act === 'zoom-in') canvas.current?.zoomIn()
      if (act === 'zoom-out') canvas.current?.zoomOut()
      if (act === 'deselect') deselect()
      if (act === 'level-out') semantic('out', null)
      if (act === 'level-in') semantic('in', region)
      if (act === 'focus-chat') chatInput.current?.focus()
    }
    window.addEventListener('keydown', on)
    return () => window.removeEventListener('keydown', on)
  }, [visible, deselect, semantic, region])
  const tabWidth = useCallback((): number => page.current?.clientWidth ?? window.innerWidth, [])
  const chooseRepo = (top: string): void => {
    setBusy(true)
    deselect()
    setUpto(null)
    choose(top)
  }
  useEffect(() => load('open'), [load])
  // A later "Show code": go to that file's module and pick the file. The first one is the opening zoom.
  const focusSeen = useRef(focusFiles?.n ?? 0)
  useEffect(() => {
    if (!focusFiles || focusFiles.n === focusSeen.current) return
    focusSeen.current = focusFiles.n
    go(focusZoom(focusFiles))
    setRegion(focusFiles.files[0] ?? null)
  }, [focusFiles, go])
  // Board changes (Claude ran signoff map): one reload after a burst settles, and only while the map shows.
  const gate = useRef<ReloadGate>({ visible, missed: false })
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const off = window.api.board.onChanged(() => {
      const next = boardChanged(gate.current)
      gate.current = next.gate
      if (!next.reload) return
      clearTimeout(timer)
      timer = setTimeout(() => load('read'), RELOAD_MS)
    })
    return () => { off(); clearTimeout(timer) }
  }, [load])
  useEffect(() => {
    const next = shownAgain(gate.current, visible)
    gate.current = next.gate
    if (next.reload) load('read')
  }, [visible, load])

  const steps = useMemo(() => (view ? growth(view) : []), [view])
  const shown = useMemo(() => (view ? asOf(view.map, steps, upto) : null), [view, steps, upto])
  const changed = useMemo(() => new Set(view?.changed ?? []), [view])
  const trace = mode === 'trace' && shown ? shown.traces.find((t) => t.id === traceId) ?? shown.traces[0] ?? null : null
  const traceHops = useMemo(() => (trace && shown ? hops(trace, shown.entities) : []), [trace, shown])
  const playing = playAt !== null ? traceHops[playAt]?.entity.id ?? null : null

  // Replay: step through the growth list, then back to now. Play: walk the trace's hops once.
  useEffect(() => {
    if (!replaying) return
    const t = setInterval(() => setUpto((u) => {
      const next = u === null ? 0 : u + 1
      if (next < steps.length) return next
      setReplaying(false)
      return null
    }), STEP_MS)
    return () => clearInterval(t)
  }, [replaying, steps.length])
  useEffect(() => {
    if (playAt === null) return
    const t = setTimeout(() => setPlayAt(playAt + 1 < traceHops.length ? playAt + 1 : null), STEP_MS)
    return () => clearTimeout(t)
  }, [playAt, traceHops.length])

  // The canvas: its scene, each node's data, the picked node and what it touches.
  const taskView = view ? isTaskView(view.zoom.zoom) : true
  const scene = useMemo(() => {
    if (!view || !shown) return { nodes: [], edges: [] }
    return taskView ? taskScene({ entities: shown.entities, links: shown.links, er: view.er, more: view.task.more, open: openTables }) : regionScene(view.zoom)
  }, [view, shown, taskView, openTables])
  const nodeData = useMemo((): Record<string, MapNodeData> => {
    if (!view || !shown) return {}
    const task = new Set(view.task.files)
    const out: Record<string, MapNodeData> = {}
    for (const e of shown.entities) {
      out[`e${e.id}`] = { kind: 'entity', e, mark: markOf(e, session, changed), here: task.has(e.file), hop: traceHops.find((h) => h.entity.id === e.id)?.n ?? null,
        comments: shown.comments.filter((c) => c.entity_id === e.id && !c.parent_id && !c.resolved).length }
    }
    for (const t of view.er?.tables ?? []) {
      out[`t${t.name}`] = { kind: 'table', t, seed: view.er!.seeds.includes(t.name), open: openTables.has(t.name),
        toggle: () => setOpenTables((s) => { const n = new Set(s); if (!n.delete(t.name)) n.add(t.name); return n }) }
    }
    for (const b of view.zoom.boxes) out[`r${b.key}`] = { kind: 'region', b }
    for (const area of new Set(view.zoom.boxes.map((b) => b.area))) out[`g${area}`] = { kind: 'group', label: area, here: view.zoom.boxes.some((b) => b.area === area && b.here) }
    out.more = { kind: 'more', count: taskView ? view.task.more : view.zoom.more?.count ?? 0 }
    return out
  }, [view, shown, session, changed, traceHops, openTables, taskView])
  const pickedNode = morePicked ? 'more' : taskView ? (picked !== null ? `e${picked}` : table ? `t${table}` : null) : region ? `r${region}` : null
  const focus = useMemo(() => {
    if (!trace || !shown) return sceneFocus(scene, pickedNode)
    const f = traceFocus(traceHops, shown.links)
    return { nodes: new Set([...f.entities].map((id) => `e${id}`)), edges: new Set([...f.links].map((id) => `l${id}`)) }
  }, [trace, shown, traceHops, scene, pickedNode])
  // Centre after a level change: the region in focus, else the first one holding the task.
  const centre = view && !taskView ? (view.zoom.zoom.focus.kind !== 'task' && view.zoom.boxes.some((b) => b.key === (view.zoom.zoom.focus as { name: string }).name)
    ? `r${(view.zoom.zoom.focus as { name: string }).name}` : (view.zoom.boxes.find((b) => b.here) ? `r${view.zoom.boxes.find((b) => b.here)!.key}` : null)) : null

  const chat = (context: string | null): React.JSX.Element => (
    <MapChatBar session={session} ask={ask} openChat={openChat} inputRef={chatInput}
      context={context !== dropped ? context : null} dropContext={() => setDropped(context)} />
  )
  if (pickRepo || !view || !shown) return (
    <div className="map-page" ref={page}>
      <div className="map-stage">
        {pickRepo ? (
          <div className="map-pick">
            <p>Which project should the map show? <span className="meta">{base(pickRepo.folder)} holds several; worktrees are grouped under their project.</span></p>
            {pickRepo.repos.length ? pickRepo.repos.map((r) => <button key={r.project} className="map-step" title={r.top} onClick={() => chooseRepo(r.project)}><span className="name">{base(r.project)}</span><span className="meta">{r.checkouts > 1 ? `${r.checkouts} checkouts` : 'one checkout'}</span></button>)
              : <p className="meta">No git repo was found directly inside this folder.</p>}
            {err && <p className="err">{err}</p>}
          </div>
        ) : <p className={'map-center' + (err ? ' err' : ' meta')}>{err ?? 'Reading the map…'}</p>}
      </div>
      {chat(null)}
    </div>
  )
  const cov = coverage(view)
  const zv = view.zoom
  const regionSel = taskView ? null : zv.boxes.find((b) => b.key === region) ?? null
  const crumbFile = taskView ? (shown.entities.find((e) => e.id === picked)?.file ?? null) : regionSel?.kind === 'file' ? regionSel.key : null
  const maxWeight = Math.max(0, ...zv.links.map((l) => l.weight))
  const sel = taskView ? shown.entities.find((e) => e.id === picked) ?? null : null
  const selTable = taskView ? view.er?.tables.find((t) => t.name === table) ?? null : null
  const marks = shown.entities.map((e) => markOf(e, session, changed))
  const pick = (id: number | null): void => { deselect(); setPicked(id) }
  const now = upto === null
  const moreCount = taskView ? view.task.more : zv.more?.count ?? 0
  const pageNow = taskView ? view.task.page : zv.zoom.page
  const nextPage = (): void => go(taskView ? { ...TASK, page: view.task.page + 1 } : zv.more && { ...zv.zoom, page: zv.more.page })
  const pickNode = (n: SceneNode | null): void => {
    deselect()
    if (!n) return
    if (n.type === 'entity') setPicked(Number(n.ref))
    else if (n.type === 'table') setTable(n.ref)
    else if (n.type === 'region') setRegion(n.ref)
    else if (n.type === 'more') setMorePicked(true)
  }
  const openNode = (n: SceneNode): void => {
    if (n.type === 'more') return nextPage()
    if (n.type === 'entity') { const e = shown.entities.find((x) => x.id === Number(n.ref)); if (e) openCode({ root: view.top, path: e.file, line: e.line ?? 1 }) }
    if (n.type === 'group') go(zoomInto(zv.zoom.level, { kind: 'area', key: n.ref }))
    if (n.type !== 'region') return
    const b = zv.boxes.find((x) => x.key === n.ref)
    if (b) b.kind === 'file' ? openCode({ root: view.top, path: b.key, line: 1 }) : go(zoomInto(zv.zoom.level, b))
  }
  // The picked node: the sidebar's title and the chat bar's context. null: nothing picked, no sidebar.
  const selection = sel ? { title: sel.name, context: `${sel.name} (${at(sel)})` }
    : selTable ? { title: selTable.name, context: `table ${selTable.name}` }
      : regionSel ? { title: regionSel.label, context: `${regionSel.kind} ${regionSel.key}` }
        : morePicked ? { title: `+${moreCount} more`, context: null } : null
  const empty = taskView && !shown.entities.length && !view.er?.tables.length ? 'Nothing on the map yet: it grows from this session’s files and signoff map add.'
    : !taskView && !zv.boxes.length ? 'No code files match this view.' : null
  return (
    <div className="map-page" ref={page}>
      <div className="map-stage">
        <div className="map-canvas">
          {empty ? <p className="map-center meta">{empty}</p>
            : <MapCanvas persist={null} scope={`${view.repo}|${zoomKey(zv.zoom)}`} pinch={{ out: zv.zoom.level !== 'project', in: zv.zoom.level !== 'task' }} scene={scene} data={nodeData} picked={pickedNode} focus={focus} controls={canvas}
              playing={playing !== null ? `e${playing}` : null} visible={visible} centre={centre} maxWeight={maxWeight} onPick={pickNode} onOpen={openNode} onSemantic={semantic} />}
          <div className="map-toolbar">
            <button className="row-act" title="Back to the product view: screens, parts and flows" onClick={toProduct}>‹ Product</button>
            <span className="map-crumbs">
              <button className="link" onClick={() => go({ level: 'project', focus: { kind: 'task' }, page: 0 })}>{view.repo.split('/').pop()}</button>
              {zv.zoom.focus.kind === 'task' && <> › <button className="link" onClick={() => go(TASK)}>{view.task.ticket ?? 'this session'}</button></>}
              {zv.crumbs.area && <> › <button className="link" onClick={() => go({ level: 'area', focus: { kind: 'area', name: zv.crumbs.area! }, page: 0 })}>{zv.crumbs.area}</button></>}
              {zv.crumbs.module && <> › <button className="link" onClick={() => go({ level: 'module', focus: { kind: 'module', name: zv.crumbs.module! }, page: 0 })}>{zv.crumbs.module}</button></>}
              {crumbFile && <> › <span>{crumbFile.split('/').pop()}</span></>}
            </span>
            <span className="discuss-switch" role="radiogroup" aria-label="Zoom level" title="[ and ] go a level out and in; so does a pinch past a threshold">
              {LEVELS.map((l) => <button key={l} role="radio" aria-checked={zv.zoom.level === l} className={zv.zoom.level === l ? 'lit' : ''} onClick={() => go({ level: l, focus: { kind: 'task' }, page: 0 })}>{LEVEL_NAME[l]}</button>)}
            </span>
            {taskView && <span className="discuss-switch" role="radiogroup" aria-label="Map or trace">
              <button role="radio" aria-checked={mode === 'map'} className={mode === 'map' ? 'lit' : ''} onClick={() => { setMode('map'); setPlayAt(null) }}>Map</button>
              <button role="radio" aria-checked={mode === 'trace'} className={mode === 'trace' ? 'lit' : ''} onClick={() => setMode('trace')}>Trace</button>
            </span>}
            {pageNow > 0 && <button className="row-act" title="Previous page" onClick={() => go({ ...zv.zoom, page: pageNow - 1 })}>‹ Page {pageNow}</button>}
            {view.repos.length > 1 && (
              <select aria-label="Project" value={view.repos.find((r) => r.top === view.top)?.project ?? view.top} onChange={(e) => chooseRepo(e.target.value)}>
                {view.repos.map((r) => <option key={r.project} value={r.project}>{repoName(r)}</option>)}
              </select>
            )}
            {!now && <button className="row-act" title="Showing an earlier map; back to now" onClick={() => { setReplaying(false); setUpto(null) }}>Earlier map · Now</button>}
            <button className="row-act map-tool" disabled={busy} aria-label="Refresh" title={busy ? 'Reading the graph…' : 'Update the code graph (graphify update) and re-read the map'} onClick={() => { setBusy(true); load('refresh') }}>
              <span className={busy ? 'map-spin' : ''}><Icon name="refresh" /></span>
            </button>
            <Menu closeOnPick={false} align="left" trigger={({ open, toggle }) => (
              <button className="row-act map-tool" aria-expanded={open} aria-label="More" title="Coverage, how the map grew, legend, code graph" onClick={toggle}>⋯</button>
            )}>
              <div className="map-more">
                <section>
                  <div className="map-h">This view</div>
                  <div className="meta">{taskView ? `${view.task.total} on the task · ${view.task.files.length} task files${erNote(view.er)}` : `${zv.total} ${zv.boxes[0]?.kind === 'file' ? 'files' : zv.zoom.level === 'module' ? 'modules' : 'areas'}${zv.documented ? '' : ' · areas by folder (no flow docs for this repo)'}`}</div>
                  <div className="meta">{marks.filter((m) => m === 'new').length} new · {marks.filter((m) => m === 'changed').length} changed in this session</div>
                  <GraphNote graph={graph} build={() => window.api.graph.build(view.repo).then((t) => showTerminal(t.id, t.title), (e: unknown) => setErr(errText(e)))} />
                </section>
                <section>
                  <div className="map-h">What the map knows</div>
                  <div>{cov.mapped} of {cov.total} areas mapped · {cov.entities} entities</div>
                  <div className="map-bar"><i style={{ width: `${cov.total ? Math.round((100 * cov.mapped) / cov.total) : 0}%` }} /></div>
                  <div className="meta">It grows one session at a time. Only what the code graph read or Claude recorded is drawn.</div>
                </section>
                <section>
                  <div className="map-h">How the map grew {steps.length > 0 && <button className="row-act" onClick={() => { setUpto(replaying ? null : 0); setReplaying(!replaying) }}>{replaying ? 'Stop' : 'Replay'}</button>}</div>
                  {steps.length ? steps.map((st, i) => (
                    <button key={st.session} className={'map-step' + (upto === i ? ' on' : '') + (upto !== null && i > upto ? ' later' : '')} onClick={() => { setReplaying(false); setUpto(upto === i ? null : i) }}>
                      <span className="name">{st.title}{st.session === session ? ' (this session)' : ''}</span>
                      <span className="meta">{new Date(st.at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })} · +{st.added}</span>
                    </button>
                  )) : <div className="meta">No session has added anything yet.</div>}
                </section>
                <section>
                  <div className="map-h">Not mapped yet</div>
                  {cov.unmapped.slice(0, 12).map((a) => (
                    <div key={a.module} className="map-fog">
                      <span className="name">{a.module}</span><span className="meta">{a.files} files</span>
                      <button className="row-act" title="Ask this session's Claude to read this area and add it to the map" onClick={() => ask(`Map β: please read ${a.module}/ and add what matters to the project map (signoff map add, link, prop).`)}>Map it</button>
                    </div>
                  ))}
                  {cov.unmapped.length > 12 && <div className="meta">and {cov.unmapped.length - 12} more</div>}
                  {!cov.unmapped.length && <div className="meta">Every area has something on the map.</div>}
                </section>
                <section>
                  <div className="map-h">Legend</div>
                  <div className="map-kinds">{KINDS.map((k) => <span key={k} className={`map-tag k-${k}`} title={KIND_NAME[k]}>{KIND_TAG[k]} <span className="meta">{KIND_NAME[k]}</span></span>)}</div>
                  <div className="meta">Left to right: entry points (API, UI, JOB) → services → tables → outside clients</div>
                  <div className="meta"><span className="map-swatch" /> verified in code · <span className="map-swatch inferred" /> dashed: inferred, not checked</div>
                  <div className="meta"><span className="map-dot d-new" /> new · <span className="map-dot d-changed" /> changed · <span className="map-dot d-suggested" /> suggested · <span className="map-dot d-inferred" /> inferred · <span className="map-dot d-comments" /> comments (hover a dot)</div>
                  <div className="meta"><span className="map-swatch here" /> ring: you are here (this task&apos;s files) · thicker link: more references · hover a link for its label</div>
                  <div className="meta">Tables: crow&apos;s foot = many rows, bar = one · dashed relation: inferred from a <code>_id</code> column · dashed model link: model file to its table</div>
                  <div className="meta">Keys: F fit · Esc deselect · + / - zoom · [ ] level out / in · / chat</div>
                </section>
              </div>
            </Menu>
          </div>
          {(err || view.linksError) && <div className="map-toolbar-err err">{err ?? view.linksError}</div>}
          {taskView && mode === 'trace' && (
            <div className="map-trace">
              {!shown.traces.length ? <span className="meta">No traces yet. Claude records a request&apos;s path with signoff map trace.</span> : (
                <>
                  <div className="row">
                    <select value={trace?.id ?? ''} onChange={(e) => { setTraceId(Number(e.target.value)); setPlayAt(null) }}>
                      {shown.traces.map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}
                    </select>
                    <button className="row-act" onClick={() => setPlayAt(playAt === null ? 0 : null)}>{playAt === null ? 'Play' : 'Stop'}</button>
                    <span className="meta">Inferred: Claude wrote this path from reading the code; nobody ran it.</span>
                  </div>
                  <div className="map-hops">{traceHops.map((h, i) => (
                    <button key={i} className={playAt === i ? 'on' : ''} onClick={() => { pick(h.entity.id); setPlayAt(i) }}><span className="hop">{h.n}</span> {h.entity.name} <span className="meta">{h.label}</span></button>
                  ))}</div>
                </>
              )}
            </div>
          )}
        </div>

        {selection && (
          <MapSidebar title={selection.title} tabWidth={tabWidth}>
            {morePicked ? <MoreInspector count={moreCount} next={nextPage} /> : !taskView ? <RegionInspector box={regionSel} view={view} zoom={zv.zoom} ask={ask} pick={setRegion} go={go} />
              : selTable ? <TableInspector t={selTable} er={view.er!} top={view.top} pick={(name) => { deselect(); setTable(name) }} close={deselect} />
                : sel && (
                  <>
                    <div className="map-sel"><span className={`map-tag k-${sel.kind}`}>{KIND_TAG[sel.kind]}</span><b>{sel.name}</b><span className="meta">{sel.module}</span><button className="row-act" aria-label="Close" onClick={deselect}>✕</button></div>
                    <div className="subtabs">
                      {(['overview', 'properties', 'comments', 'code'] as Tab[]).map((t) => <button key={t} className={tab === t ? 'on' : ''} onClick={() => setTab(t)}>{t[0].toUpperCase() + t.slice(1)}</button>)}
                    </div>
                    {tab === 'overview' && <Overview e={sel} view={view} shown={shown.entities} links={shown.links} session={session} changed={changed} pick={pick} ask={ask} reload={() => load('read')} />}
                    {tab === 'properties' && <Properties e={sel} properties={shown.properties.filter((p) => p.entity_id === sel.id)} session={session} ask={ask} reload={() => load('read')} />}
                    {tab === 'comments' && <Comments e={sel} comments={shown.comments.filter((c) => c.entity_id === sel.id)} ask={ask} reload={() => load('read')} />}
                    {tab === 'code' && codePlaces(sel, shown.properties.filter((p) => p.entity_id === sel.id)).map((place) => (
                      <CodePlace key={place} place={place} session={session} binds={shown.properties.filter((p) => p.entity_id === sel.id && p.bind).map((p) => p.bind!)} />
                    ))}
                  </>
                )}
          </MapSidebar>
        )}
      </div>
      {chat(selection?.context ?? null)}
    </div>
  )
}

// The "+N more" box: what is left out of this page, and the next one.
function MoreInspector({ count, next }: { count: number; next: () => void }): React.JSX.Element {
  return (
    <>
      <div className="map-sel"><b>+{count} more</b></div>
      <div className="map-block">
        <div className="meta">Left out of this page to keep the map readable. Double-click the box to go there too.</div>
        <button className="row-act" onClick={next}>Open the next page</button>
      </div>
    </>
  )
}

// The task level's note on tables: how many came from db/schema.rb, or why there are none.
function erNote(er: ErView | null): string {
  if (!er) return ''
  if (!er.schema) return ' · no db/schema.rb at this checkout, so no tables'
  if (!er.tables.length) return ' · no task file maps to a table in db/schema.rb'
  return ` · ${er.tables.length} tables from db/schema.rb${er.more ? ` (${er.more} more related left out)` : ''}`
}

// The picked table: its columns, its relations (clickable when the other table is drawn) and the models that use it.
function TableInspector({ t, er, top, pick, close }: { t: ErView['tables'][number]; er: ErView; top: string; pick: (name: string) => void; close: () => void }): React.JSX.Element {
  const drawn = new Set(er.tables.map((x) => x.name))
  const rel = (r: ErView['relations'][number], out: boolean): React.JSX.Element => {
    const other = out ? r.to : r.from
    return (
      <button key={`${r.from}.${r.column}`} className="map-row" disabled={!drawn.has(other)} onClick={() => pick(other)}>
        <span className="name">{out ? `${r.column} → ${r.to}` : `${r.from}.${r.column} →`}</span>
        <span className="meta">{r.kind === 'foreign_key' ? 'foreign key' : r.kind === 'references' ? 't.references' : 'inferred from the name'}</span>
      </button>
    )
  }
  const outs = er.relations.filter((r) => r.from === t.name)
  const ins = er.relations.filter((r) => r.to === t.name)
  const models = er.models.filter((m) => m.table === t.name)
  return (
    <>
      <div className="map-sel"><span className="map-tag k-table">DB</span><b>{t.name}</b><span className="meta">{t.pk ? `${t.pk.name}: ${t.pk.type}` : 'no primary key'}</span><button className="sm" aria-label="Close" onClick={close}>✕</button></div>
      <div className="map-block">
        <div className="map-h">Columns ({t.columns.length})</div>
        {t.columns.map((c) => <div key={c.name} className="map-col"><span className="map-key">{c.pk ? 'PK' : c.fk ? 'FK' : ''}</span><span className="name">{c.name}{c.nullable ? '' : ' *'}</span><span className="meta">{c.type}{c.fk ? ` → ${c.fk}` : ''}</span></div>)}
        <div className="meta">* not null. From {er.schema}.</div>
      </div>
      <div className="map-block"><div className="map-h">Points at</div>{outs.length ? outs.map((r) => rel(r, true)) : <div className="meta">None on the map.</div>}</div>
      <div className="map-block"><div className="map-h">Pointed at by</div>{ins.length ? ins.map((r) => rel(r, false)) : <div className="meta">None on the map.</div>}</div>
      <div className="map-block">
        <div className="map-h">Models</div>
        {models.length ? models.map((m) => <button key={m.file} className="map-row" onClick={() => openCode({ root: top, path: m.file, line: 1 })}><span className="name">{m.file}</span><span className="meta">{m.basis === 'convention' ? 'by Rails naming' : m.basis === 'sti' ? 'its parent model\'s table' : 'self.table_name'}</span></button>)
          : <div className="meta">No model on the map uses it; it is here because a task table relates to it.</div>}
      </div>
    </>
  )
}

// The picked region: its files, the task's files in it, its links (clickable) and the flow docs that define it.
function RegionInspector({ box, view, zoom, ask, pick, go }: { box: ZoomBox | null; view: MapView; zoom: Zoom; ask: (t: string) => void; pick: (key: string) => void; go: (z: Zoom | null) => void }): React.JSX.Element {
  if (!box) return <p className="meta">Pick a box on the map. Double-click one to zoom into it.</p>
  const onPage = new Set(view.zoom.boxes.map((b) => b.key))
  const file = (f: string): React.JSX.Element => <button key={f} className="map-row" onClick={() => openCode({ root: view.top, path: f, line: 1 })}><span className="name">{f}</span></button>
  const follow = (key: string): void => {
    if (onPage.has(key)) return pick(key)
    if (box.kind === 'file') return openCode({ root: view.top, path: key, line: 1 })
    go({ level: zoom.level, focus: { kind: box.kind, name: key }, page: 0 })
  }
  return (
    <>
      <div className="map-sel"><b>{box.label}</b><span className="meta">{box.kind}{box.kind !== 'area' ? ` · ${box.area}` : ''}</span></div>
      <div className="map-block">
        <div>{box.files} file{box.files === 1 ? '' : 's'}{box.kind !== 'file' ? ` · ${basisNote(box)}` : ''}</div>
        {box.here && <div className="map-here">You are here: {box.taskFiles.length} of the task&apos;s files</div>}
        {box.kind !== 'file' && <button className="sm" onClick={() => go(zoomInto(zoom.level, box))}>Zoom in</button>}
      </div>
      {box.taskFiles.length > 0 && <div className="map-block"><div className="map-h">Task files here</div>{box.taskFiles.map(file)}</div>}
      {box.kind !== 'file' && <div className="map-block"><div className="map-h">Top files (most references)</div>{box.topFiles.map((t) => file(t.file))}</div>}
      <div className="map-block">
        <div className="map-h">Links to other regions</div>
        {box.links.length ? box.links.map((l) => (
          <button key={`${l.key}${l.out}`} className="map-row" onClick={() => follow(l.key)}><span className="name">{l.out ? '→' : '←'} {l.label}</span><span className="meta">{l.weight} refs</span></button>
        )) : <div className="meta">None in the code graph.</div>}
      </div>
      <div className="map-block">
        <div className="map-h">Flow docs that define it</div>
        {!view.docsDir ? <div className="meta">No flow docs folder is set (Settings), so areas come from folders.</div>
          : box.docs.length ? box.docs.map((d) => <button key={d.doc} className="map-row" onClick={() => openDoc(d.doc)}><span className="name">{d.doc}</span><span className="meta">{d.anchors} anchors</span></button>)
            : <div className="meta">No flow doc anchors a file here.</div>}
      </div>
      <button className="sm" title="Ask this session's Claude to find other places it could fit; they come back as suggestions" onClick={() => ask(fitMessage(`${box.kind} ${box.key}`, box.taskFiles.length ? box.taskFiles : box.topFiles.map((t) => t.file)))}>Where else could this fit?</button>
    </>
  )
}

function GraphNote({ graph, build }: { graph: GraphUse | null; build: () => void }): React.JSX.Element | null {
  if (!graph) return null
  if (graph.state === 'no-graphify') return <span className="meta">No code graph: Graphify is not installed (Settings → Code graph), so nothing is drawn from it.</span>
  if (graph.state === 'no-graph') return <span className="meta">This repo has no project graph yet, so nothing is drawn from it. It is built once at the main checkout and shared by its worktrees. <button className="sm" onClick={build}>Build project graph (once)</button></span>
  if (graph.state === 'failed') return <span className="err">Code graph not used: {graph.detail}</span>
  return <span className="meta">Code graph{graph.updated ? ' (updated now)' : ' (as stored; Refresh updates it)'}: +{graph.entities} entities, +{graph.links} links{graph.more ? ` (${graph.more} more neighbours left out)` : ''}</span>
}

function Overview({ e, view, shown, links, session, changed, pick, ask, reload }: { e: MapEntity; view: MapView; shown: MapEntity[]; links: MapView['map']['links']; session: string; changed: Set<string>; pick: (id: number) => void; ask: (t: string) => void; reload: () => void }): React.JSX.Element {
  const [err, setErr] = useState<string | null>(null)
  const decide = (status: 'accepted' | 'dismissed'): void => void window.api.map.setStatus(e.id, status).then(reload, (x: unknown) => setErr(errText(x)))
  const name = (id: number): string => shown.find((x) => x.id === id)?.name ?? `#${id}`
  const from = view.sessions.find((s) => s.id === e.session_id)
  const mark = markOf(e, session, changed)
  const list = (title: string, ls: typeof links, other: (l: (typeof links)[number]) => number): React.JSX.Element => (
    <div className="map-block">
      <div className="map-h">{title}</div>
      {ls.length ? ls.map((l) => <button key={l.id} className="map-row" onClick={() => pick(other(l))}><span className="name">{name(other(l))}</span>{l.label && <span className="meta">{l.label}</span>}</button>) : <div className="meta">None on the map.</div>}
    </div>
  )
  return (
    <>
      {e.status === 'suggested' && (
        <div className="map-block">
          <div><b className="map-suggested">suggested</b> by Claude: {e.reason}</div>
          <div className="row"><button className="sm" onClick={() => decide('accepted')}>Accept</button><button className="sm" onClick={() => decide('dismissed')}>Dismiss</button></div>
          {err && <div className="err">{err}</div>}
        </div>
      )}
      <div className="map-block"><div className="meta">{KIND_NAME[e.kind]} · <CodeRef text={at(e)} session={session} /></div>{e.about ? <div>{e.about}</div> : <div className="meta">No notes yet.</div>}</div>
      {list('Calls', callsOf(links, e.id), (l) => l.to_id)}
      {list('Called by', calledBy(links, e.id), (l) => l.from_id)}
      <div className="map-block">
        <div className="map-h">Where it came from</div>
        <div>{e.source === 'graph' ? 'The code graph' : 'Claude (signoff map add)'} · {from ? from.title || from.ticket || from.id.slice(0, 8) : 'no session recorded'}</div>
        <div className={e.verified ? 'meta' : 'warnt'}>{e.verified ? 'Verified in the code.' : 'Inferred: its name was not found near that line.'}</div>
        {mark && <div className={`mark-${mark}`}>{mark === 'new' ? 'Added by this session.' : 'Its file changed in this session.'}</div>}
      </div>
      <button className="sm" title="Ask this session's Claude to find other places it could fit; they come back as suggestions" onClick={() => ask(fitMessage(`${e.name} (${at(e)})`, [e.file]))}>Where else could this fit?</button>
    </>
  )
}

// Editing a value asks Claude in the chat to change the code at the bound line; the property shows "change requested"
// until Claude sets it again with signoff map prop.
function Properties({ e, properties, session, ask, reload }: { e: MapEntity; properties: MapProperty[]; session: string; ask: (t: string) => void; reload: () => void }): React.JSX.Element {
  const [drafts, setDrafts] = useState<Record<number, string>>({})
  const [err, setErr] = useState<string | null>(null)
  const request = (p: MapProperty, value: string): void => {
    setErr(null)
    window.api.map.request(p.id, value).then(() => { ask(changeRequest(e, p, value)); reload() }, (x: unknown) => setErr(errText(x)))
  }
  if (!properties.length) return <p className="meta">No properties yet. Claude adds them with signoff map prop when it finds a value you may want to change.</p>
  return (
    <>
      {properties.map((p) => (
        <div key={p.id} className="map-block">
          <div className="row"><b>{p.label}</b>{p.bind && <CodeRef text={p.bind} session={session} />}</div>
          {p.options.length ? (
            <span className="discuss-switch">{p.options.map((o) => <button key={o} className={(p.pending ?? p.value) === o ? 'lit' : ''} onClick={() => o !== (p.pending ?? p.value) && request(p, o)}>{o}</button>)}</span>
          ) : (
            <div className="row">
              <input value={drafts[p.id] ?? p.pending ?? p.value} onChange={(x) => setDrafts({ ...drafts, [p.id]: x.target.value })} />
              <button className="sm" disabled={!drafts[p.id] || drafts[p.id] === p.value} onClick={() => request(p, drafts[p.id])}>Ask Claude to change it</button>
            </div>
          )}
          {p.pending !== null && <div className="warnt">Change requested: {p.value} → {p.pending}. Waiting for Claude to make it.</div>}
        </div>
      ))}
      <div className="meta">Changing a value does not edit code here: it asks Claude in this session&apos;s chat.</div>
      {err && <div className="err">{err}</div>}
    </>
  )
}

function Comments({ e, comments, ask, reload }: { e: MapEntity; comments: MapComment[]; ask: (t: string) => void; reload: () => void }): React.JSX.Element {
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const [err, setErr] = useState<string | null>(null)
  const post = (key: string, parent: number | null): void => {
    const text = (drafts[key] ?? '').trim()
    if (!text) return
    window.api.map.comment({ entity: e.id, text, parent }).then(() => { setDrafts({ ...drafts, [key]: '' }); reload() }, (x: unknown) => setErr(errText(x)))
  }
  const resolve = (id: number, on: boolean): void => void window.api.map.resolve(id, on).then(reload, (x: unknown) => setErr(errText(x)))
  const threads = comments.filter((c) => !c.parent_id)
  return (
    <>
      {threads.map((t) => {
        const thread = [t, ...comments.filter((c) => c.parent_id === t.id)]
        return (
          <div key={t.id} className={'map-block' + (t.resolved ? ' resolved' : '')}>
            {thread.map((c) => <div key={c.id}><b>{c.author === 'you' ? 'You' : c.author}</b> <span className="meta">{new Date(c.created_at).toLocaleString()}</span><div>{c.text}</div></div>)}
            {!t.resolved && <div className="row"><input placeholder="Reply" value={drafts[t.id] ?? ''} onChange={(x) => setDrafts({ ...drafts, [t.id]: x.target.value })} /><button className="sm" onClick={() => post(String(t.id), t.id)}>Post</button></div>}
            <div className="row">
              <button className="sm" onClick={() => resolve(t.id, !t.resolved)}>{t.resolved ? 'Reopen' : 'Resolve'}</button>
              {!t.resolved && <button className="sm" onClick={() => ask(threadMessage(e, thread))}>Send to Claude</button>}
            </div>
          </div>
        )
      })}
      <div className="map-block">
        <textarea rows={2} placeholder={`Comment on ${e.name}`} value={drafts.new ?? ''} onChange={(x) => setDrafts({ ...drafts, new: x.target.value })} />
        <button className="sm" disabled={!(drafts.new ?? '').trim()} onClick={() => post('new', null)}>Comment</button>
      </div>
      {err && <div className="err">{err}</div>}
    </>
  )
}

// The real lines around a place, read from disk the way code references are (code:resolve, then code:read).
type Found = { root: string; path: string; line: number; lines: { n: number; text: string }[] }
function CodePlace({ place, session, binds }: { place: string; session: string; binds: string[] }): React.JSX.Element {
  const [found, setFound] = useState<Found | 'none' | null>(null)
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    window.api.code.resolve(place, session).then(async (r) => {
      if (!r) return live && setFound('none')
      const text = await window.api.code.read(r.root, r.path)
      if (live) setFound({ ...r, lines: around(text, r.line) })
    }).catch((e: unknown) => live && setErr(errText(e)))
    return () => { live = false }
  }, [place, session])
  const f = found && found !== 'none' ? found : null
  const html = useColoredLines(f ? f.lines.map((l) => l.text) : [], f ? languageForPath(f.path) : null)
  if (err) return <div className="map-block err">{place}: {err}</div>
  if (found === 'none') return <div className="map-block meta">{place}: not found in this session&apos;s repo.</div>
  if (!f) return <div className="map-block meta">Reading {place}…</div>
  const bound = new Set(binds.filter((b) => b.startsWith(`${f.path}:`)).map((b) => Number(b.split(':').pop())))
  return (
    <div className="map-block">
      <button className="map-row" onClick={() => openCode(f)}><span className="name">{f.path}:{f.line}</span><span className="meta">open</span></button>
      <span className="cref-code">{f.lines.map((l, i) => <span key={l.n} className={'cref-ln' + (l.n === f.line ? ' on' : '') + (bound.has(l.n) ? ' bound' : '')}><i>{l.n}</i><CodeLine html={html?.[i]} text={l.text} /></span>)}</span>
    </div>
  )
}
