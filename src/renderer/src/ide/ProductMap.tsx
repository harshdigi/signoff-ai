// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { openCode } from './code-ref'
import { errText } from './types'
import MapCanvas, { type CanvasControls, type MapNodeData } from './MapCanvas'
import MapSidebar from './MapSidebar'
import MapChatBar from './MapChatBar'
import { Menu } from './Menu'
import { Icon } from './icons'
import { isTextField, mapKeyAction } from './map-chrome'
import { boardChanged, shownAgain, type MapPick, type ReloadGate } from './project-map-view'
import {
  canonical, codePlacesOf, commonFacts, featureFlows, featureLinks, flowLine, flowsByPart, focusNode, levelZoom, openingFocus, partsOf, pathOf, pickOf, productContext,
  productFocus, productScene, productStep, PRODUCT_LEVEL_NAME, PRODUCT_LEVELS, purposeLine, siblingsOf, withFns, withNotes, zoomName, type At, type FeatureLink,
  type FnCall, type MapNote, type NotesUpdate, type OwnedFlow, type ProductModel, type ProductNode, type ProductPayload, type ProductZoom
} from './product-view'
import { sceneFocus, type SavedLayout, type Scene } from './map-flow'
import MapRun, { AiMark } from './MapRun'
import {
  machineCaption, machinePaths, machineScene, runMotion, stateId, walkCaption, walkZoom, type Caption, type Explained, type MachineScene, type StateRole
} from './map-run'
import type { StateMachine, UsageTotals } from './product-view'
import MapSearch from './MapSearch'
import MapAnswer from './MapAnswer'
import { askedFlowScene, askedStepId, highlightIn, placeTarget, type Asked, type SearchHit, type SearchModel } from './map-search'

// Map β's product view (SIGNOFF-51), the tab's primary view: the app as its users see it, read from the code.
// - Zoom levels App · Screen · Feature · Flow · Functions; [ ] and a pinch go a level out / in, double-click goes into
//   a node. App and Screen draw links between features; Feature shows the flows of everything inside it.
// - Opens on the feature this session changed (ringed "you are here"); with no changed feature, on App.
// - Sidebar: what a place is, where it lives, its siblings, parts and flows; "Show code" lists the lines and opens
//   the Code view on its files. Nothing here edits code.
// - Reloads: a map change (Claude's notes, statuses, comments) re-reads only the notes; a Files changed signal reopens
//   the model, which main serves from its store unless the code changed; Refresh always reads the code.
// - Layout: kept per project and view; "Reset layout" lays the view out again.
const RELOAD_MS = 500 // board changes arrive in bursts; one reload after they settle

type Props = {
  session: string; visible: boolean; ask: (text: string) => void; openChat: () => void
  wanted: string | null; chooseRepo: (top: string) => void
  toCode: () => void; showCode: (files: string[]) => void
}
export default function ProductMap({ session, visible, ask, openChat, wanted, chooseRepo, toCode, showCode }: Props): React.JSX.Element {
  const [data, setData] = useState<ProductPayload | null>(null)
  const [pickRepo, setPickRepo] = useState<MapPick | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(true)
  const [zoom, setZoom] = useState<ProductZoom | null>(null) // null: not opened yet, the opening focus decides
  const [picked, setPicked] = useState<string | null>(null) // a scene node id
  const [dropped, setDropped] = useState<string | null>(null) // the picked node's context, removed from the chat bar
  const page = useRef<HTMLDivElement>(null)
  const canvas = useRef<CanvasControls>(null)
  const chatInput = useRef<HTMLTextAreaElement>(null)

  // Claude's text per part (machine:<id>, walk:<node>), and runs in flight
  const [explained, setExplained] = useState<Record<string, Explained>>({})
  const [asking, setAsking] = useState<Set<string>>(new Set())
  const [usage, setUsage] = useState<UsageTotals | null>(null)
  const [mapping, setMapping] = useState(false) // pass 1 of Claude's map is running
  // Run: what plays (a machine's path or a feature's walkthrough) and the step shown
  const [run, setRun] = useState<{ kind: 'machine' | 'walk' | 'ask'; id: string; path: string } | null>(null)
  const [runAt, setRunAt] = useState(0)
  const reduced = useReducedMotion()
  // Search: Claude's answer to the last question (null: none shown), the question in flight, and its flow view
  const [asked, setAsked] = useState<Asked | null>(null)
  const [askingQ, setAskingQ] = useState<string | null>(null)
  const [askFlow, setAskFlow] = useState(false)
  const searchInput = useRef<HTMLInputElement>(null)
  const [layouts, setLayouts] = useState<Record<string, SavedLayout>>({})
  const [resets, setResets] = useState(0) // bumped by Reset layout: a new canvas scope, so ELK lays it out afresh
  const load = useCallback((mode: 'open' | 'refresh'): void => {
    window.api.map.product(session, wanted, mode).then((v: ProductPayload | MapPick) => {
      if (v.kind === 'pick') { setPickRepo(v); setData(null) } else { setPickRepo(null); setData(v); setLayouts(v.layouts); setUsage(v.usage) }
      setErr(null)
    }, (e: unknown) => setErr(errText(e))).finally(() => setBusy(false))
  }, [session, wanted])
  useEffect(() => load('open'), [load])
  // A map change (Claude ran signoff map, a comment, a status): only the notes are read again.
  const shownAt = useRef<{ repo: string; top: string } | null>(null)
  useEffect(() => { shownAt.current = data ? { repo: data.repo, top: data.top } : null }, [data])
  const reloadNotes = useCallback((): void => {
    const at = shownAt.current
    if (!at) return
    window.api.map.productNotes(at.repo, at.top).then((u: NotesUpdate | null) => {
      // no stored model yet (it was never read): open it
      if (u) setData((d) => (d && d.repo === at.repo && d.top === at.top ? withNotes(d, u) : d))
      else load('open')
    }, (e: unknown) => setErr(errText(e)))
  }, [load])
  // Each signal has its own gate: one reload while it shows, one when it is shown again after a missed signal.
  const notesGate = useRef<ReloadGate>({ visible, missed: false })
  const codeGate = useRef<ReloadGate>({ visible, missed: false })
  useEffect(() => {
    let notesTimer: ReturnType<typeof setTimeout> | undefined
    let codeTimer: ReturnType<typeof setTimeout> | undefined
    const offBoard = window.api.board.onChanged((c) => {
      if (!c?.map) return
      const next = boardChanged(notesGate.current)
      notesGate.current = next.gate
      if (!next.reload) return
      clearTimeout(notesTimer)
      notesTimer = setTimeout(reloadNotes, RELOAD_MS)
    })
    // Files changed saw a change in a watched checkout (not said which): main re-checks the stamp, cheap when unchanged.
    const offCode = window.api.workspace.onChanged(() => {
      const next = boardChanged(codeGate.current)
      codeGate.current = next.gate
      if (!next.reload) return
      clearTimeout(codeTimer)
      codeTimer = setTimeout(() => load('open'), RELOAD_MS)
    })
    return () => { offBoard(); offCode(); clearTimeout(notesTimer); clearTimeout(codeTimer) }
  }, [load, reloadNotes])
  useEffect(() => {
    const notes = shownAgain(notesGate.current, visible)
    const code = shownAgain(codeGate.current, visible)
    notesGate.current = notes.gate
    codeGate.current = code.gate
    if (code.reload) load('open')
    else if (notes.reload) reloadNotes()
  }, [visible, load, reloadNotes])

  const model = data?.model ?? null
  const changed = useMemo(() => new Set(data?.task.files ?? []), [data])
  const opening = useMemo(() => (model ? openingFocus(model, data!.task.files) : null), [model, data])
  // The zoom shown: the one asked for while its node still exists, else the opening focus.
  const z: ProductZoom | null = model && opening ? (zoom && (zoom.level === 'app' || model.nodes[zoom.node]) ? zoom : opening.zoom) : null
  // a feature that is a state machine draws its states instead of its parts
  const machineOf = z && z.level === 'feature' && model ? model.nodes[z.node]?.machine ?? null : null
  const machine: StateMachine | null = machineOf ? model?.machines?.[machineOf] ?? null : null
  const machineEx = machine ? explained[`machine:${machine.id}`]?.explanation ?? null : null
  const states = useMemo((): MachineScene | null => (machine ? machineScene(machine, machineEx) : null), [machine, machineEx])
  const productSceneShown = useMemo(() => (model && z && !machine ? productScene(model, z, changed) : null), [model, z && zoomName(z), changed, machine]) // eslint-disable-line react-hooks/exhaustive-deps
  // the machine view uses the product scene's shape with no product parts, so the toolbar and keys work the same
  const scene = productSceneShown ?? (states && z ? { ...states, focus: (z as { node: string }).node, steps: {}, parts: {}, links: {}, around: [], chips: {}, extra: [], common: [] } : null)
  // Functions level: the flow's called functions are fetched once, then kept in the model.
  const callsOf = z?.level === 'calls' ? z : null
  const callsFlow = callsOf && model ? model.nodes[callsOf.node]?.flows.find((f) => f.action === callsOf.flow) ?? null : null
  const needFns = !!callsFlow && callsFlow.calls > 0 && callsFlow.fns.length === 0
  useEffect(() => {
    if (!needFns || !callsOf || !data) return
    const at = { repo: data.repo, top: data.top }
    window.api.map.productFns(at.repo, at.top, callsOf.node, callsOf.flow).then((fns: FnCall[] | null) => {
      if (!fns) { setErr('The functions of this flow are not stored any more: press Refresh.'); return }
      setData((d) => (d && d.model && d.repo === at.repo && d.top === at.top ? { ...d, model: withFns(d.model, callsOf.node, callsOf.flow, fns) } : d))
    }, (e: unknown) => setErr(errText(e)))
  }, [needFns, callsOf?.node, callsOf?.flow, data?.repo, data?.top]) // eslint-disable-line react-hooks/exhaustive-deps
  const go = useCallback((next: ProductZoom | null): void => {
    if (!next) return
    setZoom(next)
    setPicked(null)
    setDropped(null)
  }, [])
  // Claude's text: stored only (free) or a run (tokens). auto: once per open, for the place in focus.
  const askClaude = useCallback((kind: 'machine' | 'walk', id: string, stored: boolean): void => {
    if (!data) return
    const key = `${kind}:${id}`
    if (!stored) setAsking((a) => new Set(a).add(key))
    window.api.map.explain(data.repo, data.top, kind, id, stored).then((r: Explained & { usage: UsageTotals }) => {
      setExplained((e) => ({ ...e, [key]: { explanation: r.explanation ?? e[key]?.explanation ?? null, steps: r.steps } }))
      setUsage(r.usage)
    }, (e: unknown) => setErr(`Claude: ${errText(e)}`)).finally(() => { if (!stored) setAsking((a) => { const n = new Set(a); n.delete(key); return n }) })
  }, [data])
  const autoAsked = useRef<Set<string>>(new Set())
  useEffect(() => {
    if (!data || !model || !z || z.level !== 'feature') return
    const n = model.nodes[z.node]
    if (!n) return
    const kind = n.machine ? 'machine' : 'walk'
    const id = n.machine ?? n.id
    const key = `${kind}:${id}`
    if (explained[key]) return
    // stored text first (no cost); a run only for the feature the map opened on, once
    window.api.map.explain(data.repo, data.top, kind, id, true).then((r: Explained & { usage: UsageTotals }) => {
      setExplained((e) => ({ ...e, [key]: { explanation: r.explanation, steps: r.steps } }))
      const opened = opening?.zoom.level === 'feature' && opening.zoom.node === z.node
      if (!r.explanation && opened && !autoAsked.current.has(`${data.repo}|${key}`)) {
        autoAsked.current.add(`${data.repo}|${key}`)
        askClaude(kind, id, false)
      }
    }, (e: unknown) => setErr(`Claude: ${errText(e)}`))
  }, [data?.repo, model, z && zoomName(z)]) // eslint-disable-line react-hooks/exhaustive-deps
  // Claude-mapped repos: a feature's flows are mapped the first time it is opened, and again when its files changed
  const featureAsked = useRef<Set<string>>(new Set())
  useEffect(() => {
    if (!data || !model || !z || z.level !== 'feature') return
    const n = model.nodes[z.node]
    if (!n?.claude || n.claude.mapped === null || (n.claude.mapped && !n.claude.stale)) return
    const key = `${data.repo}|${n.id}`
    if (featureAsked.current.has(key)) return
    featureAsked.current.add(key)
    setAsking((a) => new Set(a).add(`feature:${n.id}`))
    window.api.map.claudeFeature(data.repo, data.top, n.id).then((m: ProductModel) => {
      setData((d) => (d && d.repo === data.repo ? { ...d, model: m } : d))
      window.api.map.usage(data.repo).then(setUsage, () => undefined)
    }, (e: unknown) => setErr(`Claude could not map ${n.name}: ${errText(e)}`)).finally(() => setAsking((a) => { const x = new Set(a); x.delete(`feature:${n.id}`); return x }))
  }, [data?.repo, model, z && zoomName(z)]) // eslint-disable-line react-hooks/exhaustive-deps
  const mapWithClaude = (force: boolean): void => {
    setMapping(true)
    window.api.map.claudeMap(session, wanted, force).then((v: ProductPayload | MapPick) => {
      if (v.kind === 'pick') { setPickRepo(v); setData(null) } else { setPickRepo(null); setData(v); setLayouts(v.layouts); setUsage(v.usage) }
      setErr(null)
    }, (e: unknown) => setErr(`Claude could not map this project: ${errText(e)}`)).finally(() => setMapping(false))
  }
  // Search: a hit opens the view its place is drawn in and selects it; a question is one Claude run (or its stored answer)
  const goHit = (t: NonNullable<SearchHit['target']>): void => {
    setAskFlow(false)
    if (run?.kind === 'ask') setRun(null)
    go(t.zoom)
    setPicked(t.pick)
  }
  const askSearch = (question: string, searchModel: SearchModel, deep: boolean): void => {
    if (!data) return
    setAskingQ(question)
    window.api.map.ask(data.repo, data.top, question, { model: searchModel, deep }).then((r: Asked) => {
      setAsked(r)
      setAskFlow(false)
      setPicked(null)
      setUsage(r.usage)
    }, (e: unknown) => setErr(`Claude: ${errText(e)}`)).finally(() => setAskingQ(null))
  }
  const step = useCallback((dir: 'in' | 'out', id: string | null): void => {
    if (!model || !z || !scene) return
    go(productStep(model, z, dir, pickOf(scene, id)))
  }, [model, z, scene, go])
  // Keys, while the view shows.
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
      if (act === 'deselect') { setPicked(null); setDropped(null) }
      if (act === 'level-out') step('out', null)
      if (act === 'level-in') step('in', picked)
      if (act === 'focus-chat') chatInput.current?.focus()
    }
    window.addEventListener('keydown', on)
    return () => window.removeEventListener('keydown', on)
  }, [visible, step, picked])
  // ⌘K focuses the map's search while the map shows (before the app's own ⌘K search tab)
  useEffect(() => {
    if (!visible) return
    const on = (e: KeyboardEvent): void => {
      if (!(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== 'k' || !searchInput.current) return
      e.preventDefault()
      e.stopPropagation()
      searchInput.current.focus()
      searchInput.current.select()
    }
    window.addEventListener('keydown', on, true)
    return () => window.removeEventListener('keydown', on, true)
  }, [visible])
  const tabWidth = useCallback((): number => page.current?.clientWidth ?? window.innerWidth, [])

  const nodeData = useMemo((): Record<string, MapNodeData> => {
    if (!model || !scene) return {}
    const out: Record<string, MapNodeData> = {}
    const here = new Set(opening?.here ?? [])
    for (const n of scene.nodes) {
      if (n.type === 'product') {
        const p = model.nodes[n.ref]
        const c = canonical(model, p.id)
        out[n.id] = { kind: 'product', n: p, line: purposeLine(model, p), top: p.id === scene.focus, here: here.has(c.id), changed: changed.has(c.file), comments: openComments(data!.notes, c.file), around: scene.around.includes(p.id), chips: scene.chips[n.id] ?? [], common: p.id === scene.focus ? scene.common : [] }
      } else if (n.type === 'step') {
        const st = scene.steps[n.id]
        out[n.id] = { kind: 'step', s: st.s, changed: !!st.s.at && changed.has(st.s.at.file), tag: STEP_TAGS[model.reader]?.[st.s.kind] }
      } else if (n.type === 'group') out[n.id] = { kind: 'group', label: n.ref, here: false }
      else if (n.type === 'state' && states && machine) {
        out[n.id] = { kind: 'state', name: n.ref, role: states.roles[n.ref] as StateRole, meaning: machineEx?.items[`state:${n.ref}`] ?? null, triggers: machine.triggers.filter((t) => !t.check && machine.events.some((e) => e.name === t.event && e.transitions.some((x) => x.to === n.ref))).length }
      }
    }
    return out
  }, [model, scene, opening, changed, data, states, machine, machineEx])
  const focus = useMemo(() => (scene ? (states ? sceneFocus(scene as Scene, picked) : productFocus(scene, picked)) : null), [scene, picked, states])
  // Claude's answer on the map: its places lit (the rest dimmed), or its flow drawn as a chain
  const highlight = useMemo(() => (asked?.answer.places.length && model && scene && !askFlow ? highlightIn(model, scene as Scene, asked.answer.places.map((p) => p.id)) : null), [asked, model, scene, askFlow])
  const askedScene = useMemo(() => (askFlow && asked?.answer.flow ? askedFlowScene(asked.answer.flow) : null), [askFlow, asked])
  const askedData = useMemo((): Record<string, MapNodeData> => Object.fromEntries(Object.entries(askedScene?.steps ?? {}).map(([id, st]) => [id, { kind: 'step', s: st, changed: false, tag: st.kind === 'call' ? 'PLACE' : 'CODE' }])), [askedScene])
  // ---- Run ----
  const runKey = run ? `${run.kind}:${run.id}` : null
  const runPaths = useMemo(() => (run?.kind === 'machine' && states ? machinePaths(states) : []), [run?.kind, states])
  const runPath = runPaths.find((p) => p.id === run?.path) ?? runPaths[0] ?? null
  const walk = run?.kind === 'walk' && runKey ? explained[runKey] ?? null : null
  const askSteps = run?.kind === 'ask' && asked ? asked.steps : null
  const captions: Caption[] = run?.kind === 'machine' && machine && states && runPath ? runPath.edges.map((e) => machineCaption(machine, states, e))
    : walk ? walk.steps.map((st) => walkCaption(st, walk.explanation)) : askSteps ? askSteps.map((st) => walkCaption(st, null)) : []
  const motion = runMotion(reduced)
  const playEdge = run?.kind === 'machine' && runPath?.edges[runAt] ? { id: runPath.edges[runAt], glide: motion.glide }
    : askSteps && runAt > 0 ? { id: `${askedStepId(runAt - 1)}>${askedStepId(runAt)}`, glide: motion.glide } : null
  const playNode = run?.kind === 'machine' && runPath && states ? (runPath.edges[runAt] ? stateId(states.edges2[runPath.edges[runAt]].to) : null)
    : walk?.steps[runAt] ? `p:${walk.steps[runAt].node}` : askSteps ? askedStepId(runAt) : null
  const startRun = (): void => {
    if (askFlow && asked?.answer.flow) { setRun({ kind: 'ask', id: asked.answer.question, path: '' }); setRunAt(0); return }
    if (!model || !z || z.level === 'app') return
    if (machine) { setRun({ kind: 'machine', id: machine.id, path: '' }); setRunAt(0); return }
    const node = z.node
    setRun({ kind: 'walk', id: node, path: '' })
    setRunAt(0)
    // the steps come with any stored captions; Claude writes them once when none are stored
    if (data) window.api.map.explain(data.repo, data.top, 'walk', node, true).then((r: Explained & { usage: UsageTotals }) => {
      setExplained((e) => ({ ...e, [`walk:${node}`]: { explanation: r.explanation, steps: r.steps } }))
      if (!r.explanation && r.steps.length) askClaude('walk', node, false)
    }, (e: unknown) => setErr(`Run: ${errText(e)}`))
  }
  // a walkthrough step shows its own view (the place above, or the feature)
  const onRunAt = (at: number): void => {
    setRunAt(at)
    const st = walk?.steps[at]
    if (st) setZoom(walkZoom(st.view))
  }
  const maxLink = useMemo(() => Math.max(0, ...Object.values(scene?.links ?? {}).map((l) => l.weight)), [scene])

  const chat = (context: string | null): React.JSX.Element => (
    <MapChatBar session={session} ask={ask} openChat={openChat} inputRef={chatInput} context={context !== dropped ? context : null} dropContext={() => setDropped(context)} />
  )
  if (pickRepo || !data || !model || !z || !scene) return (
    <div className="map-page" ref={page}>
      <div className="map-stage">
        {pickRepo ? (
          <div className="map-pick">
            <p>Which project should the map show? <span className="meta">{pickRepo.folder.split('/').pop()} holds several; worktrees are grouped under their project.</span></p>
            {pickRepo.repos.length ? pickRepo.repos.map((r) => <button key={r.project} className="map-step" title={r.top} onClick={() => { setBusy(true); chooseRepo(r.project) }}><span className="name">{r.project.split('/').pop()}</span><span className="meta">{r.checkouts > 1 ? `${r.checkouts} checkouts` : 'one checkout'}</span></button>)
              : <p className="meta">No git repo was found directly inside this folder.</p>}
            {err && <p className="err">{err}</p>}
          </div>
        ) : data && !model && data.claude?.offer ? (
          <div className="map-pick">
            <p>No reader knows {data.top.split('/').pop()} yet, so Claude can map it: areas and their entry points first, then each feature&apos;s flows when you open it.</p>
            <p className="meta">{data.claude.graph ? 'It starts from the code graph (graphify), so any language works.' : 'No code graph for this repo: Claude starts from the file list (open the Code view once to build a graph for a better map).'} This uses your Claude tokens: one run for the areas, one per feature you open. Every cite is looked up in the code; what does not hold is marked unchecked.</p>
            <button className="sm" disabled={mapping} onClick={() => mapWithClaude(false)}>{mapping ? 'Claude is mapping the areas…' : 'Map this project with Claude'}</button>
            {mapping && <span className="map-spin"><Icon name="refresh" /></span>}
            {data.repos.filter((r) => r.top !== data.top).map((r) => <button key={r.project} className="map-step" title={r.top} onClick={() => { setBusy(true); chooseRepo(r.project) }}><span className="name">{r.project.split('/').pop()}</span><span className="meta">show this project instead</span></button>)}
            <button className="sm" onClick={toCode}>Open the Code view of {data.top.split('/').pop()}</button>
            {err && <p className="err">{err}</p>}
          </div>
        ) : data && !model ? (
          <div className="map-pick">
            <p className="meta">{data.reason}</p>
            {data.repos.length > 1 && <p>Show another project:</p>}
            {data.repos.filter((r) => r.top !== data.top).map((r) => <button key={r.project} className="map-step" title={r.top} onClick={() => { setBusy(true); chooseRepo(r.project) }}><span className="name">{r.project.split('/').pop()}</span><span className="meta">{r.changed ? `${r.changed} changed` : r.checkouts > 1 ? `${r.checkouts} checkouts` : 'one checkout'}</span></button>)}
            <button className="sm" onClick={toCode}>Open the Code view of {data.top.split('/').pop()}</button>
          </div>
        ) : <p className={'map-center' + (err ? ' err' : ' meta')}>{err ?? 'Reading the product…'}</p>}
      </div>
      {chat(null)}
    </div>
  )

  const fnode = focusNode(z, model)
  const crumbs = pathOf(model, fnode)
  const pick = pickOf(scene, picked)
  const pickedNode = pick?.kind === 'node' ? model.nodes[pick.id] : null
  const pickedStep = picked && scene.steps[picked] ? scene.steps[picked] : null
  const selection = pickedNode ? { title: pickedNode.name, context: productContext(model, pickedNode.id, null) }
    : pickedStep ? { title: pickedStep.s.label, context: productContext(model, pickedStep.owner, pickedStep.s) } : null
  const openNode = (id: string): void => {
    const p = pickOf(scene, id)
    if (p?.kind === 'node' && canonical(model, p.id).id === fnode && z.level !== 'screen') return
    go(productStep(model, z, 'in', p))
  }
  const level = z.level
  const flowsHere = level === 'feature' ? featureFlows(model, fnode, changed) : null
  // the picked place's links: drawn here and past the cap here; at Feature / Flow, computed against its siblings
  const linksOf = (id: string): { drawn: FeatureLink[]; also: FeatureLink[] } => {
    const mine = (l: FeatureLink): boolean => l.a === id || l.b === id
    if (level === 'app' || level === 'screen') return { drawn: Object.values(scene.links).filter(mine), also: scene.extra.filter(mine) }
    const group = [id, ...siblingsOf(model, id).map((x) => x.id)]
    return { drawn: featureLinks(model, group, commonFacts(model, group)).filter(mine), also: [] }
  }
  const flowCrumb = level === 'flow' || level === 'calls' ? z.flow : null
  // the saved layout of this view (project + level + focus)
  const viewKey = zoomName(z)
  const persist = {
    saved: layouts[viewKey] ?? null,
    save: (l: SavedLayout): void => {
      setLayouts((all) => ({ ...all, [viewKey]: l }))
      window.api.map.layoutSave(data.repo, viewKey, l).catch((e: unknown) => setErr(`Saving the layout failed: ${errText(e)}`))
    }
  }
  const resetLayout = (): void => {
    setLayouts((all) => Object.fromEntries(Object.entries(all).filter(([k]) => k !== viewKey)))
    setResets((n) => n + 1)
    window.api.map.layoutReset(data.repo, viewKey).catch((e: unknown) => setErr(`Resetting the layout failed: ${errText(e)}`))
  }
  return (
    <div className="map-page" ref={page}>
      <div className="map-stage">
        <div className="map-canvas">
          {askedScene && asked?.answer.flow ? (
            <MapCanvas scope={`ask|${data.repo}|${asked.answer.question}`} pinch={{ out: false, in: false }} scene={askedScene} data={askedData} picked={null} focus={null} persist={null}
              controls={canvas} playing={playNode} playEdge={playEdge} visible={visible} centre={null} maxWeight={0}
              onPick={() => undefined} onOpen={(n) => { const node = asked.answer.flow!.steps[Number(n.id.slice(2))]?.node; if (node) goHit(placeTarget(model, node)) }} onSemantic={() => undefined} />
          ) : (
            <MapCanvas scope={`product|${data.repo}|${viewKey}|${resets}`} pinch={{ out: level !== 'app', in: level !== 'calls' }} scene={scene} data={nodeData} picked={picked} focus={focus} persist={persist}
              controls={canvas} playing={playNode} playEdge={playEdge} highlight={highlight} visible={visible} centre={null} maxWeight={maxLink}
              onPick={(n) => { setDropped(null); setPicked(n ? n.id : null) }} onOpen={(n) => openNode(n.id)} onSemantic={(dir, id) => step(dir, dir === 'in' ? picked ?? id : null)} />
          )}
          <div className="map-toolbar">
            <MapSearch model={model} repo={data.repo} inputRef={searchInput} asking={!!askingQ} go={goHit} ask={(q, searchModel) => askSearch(q, searchModel, false)} onError={setErr} />
            {askingQ && <span className="meta" title={askingQ}>Claude is answering… <span className="map-spin"><Icon name="refresh" /></span></span>}
            {askFlow && <button className="sm lit" title="Leave Claude's flow and show the map" onClick={() => { setAskFlow(false); if (run?.kind === 'ask') setRun(null) }}>Back to the map</button>}
            <span className="map-crumbs">
              {crumbs.map((c, i) => (
                <span key={c.id}>{i > 0 && ' › '}<button className="link" onClick={() => go(i === 0 ? { level: 'app' } : i < crumbs.length - 1 ? { level: 'screen', node: c.id } : flowCrumb ? { level: 'feature', node: c.id } : z)}>{c.name}</button></span>
              ))}
              {flowCrumb && <> › {level === 'calls' ? <button className="link" onClick={() => go({ level: 'flow', node: fnode, flow: flowCrumb })}>{flowCrumb}</button> : <span>{flowCrumb}</span>}</>}
              {level === 'calls' && <> › <span>functions</span></>}
            </span>
            <span className="discuss-switch" role="radiogroup" aria-label="Zoom level" title="[ and ] go a level out and in; so does a pinch past a threshold">
              {PRODUCT_LEVELS.map((l) => {
                const to = levelZoom(model, z, l, opening!.zoom)
                return <button key={l} role="radio" aria-checked={level === l} className={level === l ? 'lit' : ''} disabled={!to} onClick={() => go(to)}>{PRODUCT_LEVEL_NAME[l]}</button>
              })}
            </span>
            {data.repos.length > 1 && (
              <select aria-label="Project" value={data.repos.find((r) => r.top === data.top)?.project ?? data.top} onChange={(e) => { setBusy(true); chooseRepo(e.target.value) }}>
                {data.repos.map((r) => <option key={r.project} value={r.project}>{r.project.split('/').pop()}</option>)}
              </select>
            )}
            <button className={`sm${run ? ' lit' : ''}`} disabled={level === 'app' && !askFlow} title={askFlow ? "Play Claude's flow step by step" : level === 'app' ? 'Open a feature to run it' : machine ? 'Play a path through this flow, step by step' : 'Walk through how to use this, step by step'} onClick={() => (run ? setRun(null) : startRun())}>{run ? 'Stop' : 'Run'}</button>
            {data.reader === 'claude' && data.claude?.stale && <button className="sm" disabled={mapping} title="Files changed since Claude mapped the areas: map them again (one run)" onClick={() => mapWithClaude(true)}>{mapping ? 'Remapping…' : 'Remap'}</button>}
            <button className="row-act map-tool" disabled={busy} aria-label="Refresh" title={busy ? 'Reading the code…' : 'Read the code again'} onClick={() => { setBusy(true); load('refresh') }}>
              <span className={busy ? 'map-spin' : ''}><Icon name="refresh" /></span>
            </button>
            <Menu closeOnPick={false} align="left" trigger={({ open, toggle }) => (
              <button className="row-act map-tool" aria-expanded={open} aria-label="More" title="Code view, legend, what was read" onClick={toggle}>⋯</button>
            )}>
              <div className="map-more">
                <section>
                  <div className="map-h">View</div>
                  <span className="discuss-switch" role="radiogroup" aria-label="Product or code">
                    <button role="radio" aria-checked className="lit">Product</button>
                    <button role="radio" aria-checked={false} title="The code graph: files, modules and areas" onClick={toCode}>Code</button>
                  </span>
                </section>
                <section>
                  <div className="map-h">Layout</div>
                  <button className="sm" title="Forget where this view's boxes were placed or dragged, and lay it out again" onClick={resetLayout}>Reset layout</button>
                </section>
                <section>
                  <div className="map-h">This view</div>
                  <div className="meta">{Object.keys(model.nodes).length} places read from the code ({model.reader}{data.stored ? ', unchanged since it was last read' : ''}) · {opening!.here.length} changed in this session{data.task.ticket ? ` (${data.task.ticket})` : ''}</div>
                  {model.skipped.length > 0 && <div className="warnt">Not read: {model.skipped.slice(0, 5).join('; ')}{model.skipped.length > 5 ? ` and ${model.skipped.length - 5} more` : ''}</div>}
                  {model.notes.map((x) => <div key={x} className="meta">{model.reader === 'electron-react' ? 'Renamed: ' : ''}{x}</div>)}
                </section>
                <section>
                  <div className="map-h">Claude</div>
                  <div className="meta">{usageLine(usage)}</div>
                  <div className="meta">Text marked &quot;written by Claude&quot; is checked against the code: each cite must hold what it names. Code-read facts stay beside it.</div>
                </section>
                <section>
                  <div className="map-h">Legend</div>
                  <div className="meta">Top down: a screen above the parts it shows. Left to right, behind the scenes: a part&apos;s call → its channel → the main-side handler → tables and outside tools. Functions: what the handler calls.</div>
                  <div className="meta">App and Screen: a line between two features means they share tables or a channel, or one opens the other (dashed: navigation only, inferred). Chips: a feature&apos;s tables and tools.</div>
                  <div className="meta"><span className="map-dot d-verified" /> read from the code · <span className="map-dot d-inferred" /> inferred · <span className="map-dot d-changed" /> changed in this session · <span className="map-dot d-comments" /> comments</div>
                  <div className="meta"><span className="map-swatch here" /> ring: you are here (this session&apos;s files)</div>
                  <div className="meta">Names: a tab&apos;s own label where a tab list names it; else the component&apos;s name in words. A purpose in italics is Claude&apos;s note (signoff map add --kind screen).</div>
                  <div className="meta">Keys: F fit · Esc deselect · + / - zoom · [ ] level out / in · / chat</div>
                </section>
              </div>
            </Menu>
          </div>
          {err && <div className="map-toolbar-err err">{err}</div>}
          {run && (
            <MapRun key={`${run.kind}:${run.id}:${runPath?.id ?? ''}`} title={run.kind === 'ask' ? `${asked?.answer.flow?.title ?? run.id} · Claude's flow` : run.kind === 'machine' ? `${machine?.id ?? run.id} · run a path` : `How to use ${model.nodes[run.id]?.name ?? run.id}${asking.has(`walk:${run.id}`) ? ' · Claude is writing the captions…' : ''}`}
              choices={runPaths.map((p) => ({ id: p.id, name: p.name }))} chosen={runPath?.id ?? ''} choose={(id) => setRun((r) => (r ? { ...r, path: id } : r))}
              captions={captions} top={data.top} onAt={onRunAt} close={() => setRun(null)} />
          )}
        </div>
        {asked && !picked && (
          <MapSidebar title={asked.answer.question} tabWidth={tabWidth}>
            <MapAnswer asked={asked} m={model} top={data.top} flowShown={askFlow} digging={!!askingQ} goPlace={(id) => goHit(placeTarget(model, id))}
              digDeeper={() => askSearch(asked.answer.question, asked.answer.model, true)}
              showFlow={(on) => { setAskFlow(on); if (!on && run?.kind === 'ask') setRun(null) }} close={() => { setAsked(null); setAskFlow(false); if (run?.kind === 'ask') setRun(null) }} />
          </MapSidebar>
        )}
        {!(asked && !picked) && machine && states && (
          <MapSidebar title={picked && states.roles[picked.slice(3)] ? picked.slice(3) : machine.id} tabWidth={tabWidth}>
            <MachineInspector m={machine} s={states} ex={machineEx} state={picked?.startsWith('st:') ? picked.slice(3) : null} top={data.top} asking={asking.has(`machine:${machine.id}`)}
              explainNow={() => askClaude('machine', machine.id, false)} close={() => setPicked(null)} />
          </MapSidebar>
        )}
        {!(asked && !picked) && !machine && selection && (
          <MapSidebar title={selection.title} tabWidth={tabWidth}>
            {pickedNode ? <PlaceInspector m={model} n={pickedNode} top={data.top} notes={data.notes} changed={changed} flowsMore={flowsHere?.more ?? []} links={linksOf(pickedNode.id)}
              pick={(id) => setPicked(scene.nodes.some((x) => x.id === `p:${id}`) ? `p:${id}` : null)} go={go} close={() => setPicked(null)} showCode={showCode} />
              : pickedStep && <StepInspector step={pickedStep.s} flow={`${model.nodes[pickedStep.owner]?.name ?? ''} · ${pickedStep.action}`} top={data.top} open={() => go({ level: 'flow', node: pickedStep.owner, flow: pickedStep.action })} close={() => setPicked(null)} />}
          </MapSidebar>
        )}
      </div>
      {chat(selection?.context ?? null)}
    </div>
  )
}

// Step tags per reader: the Electron reader's lanes are UI → IPC → MAIN; others name their own steps.
const STEP_TAGS: Record<string, Partial<Record<ProductNode['flows'][number]['steps'][number]['kind'], string>>> = {
  rails: { call: 'ROUTE', handler: 'CODE', data: 'EVENT' },
  claude: { call: 'IN', channel: 'VIA', handler: 'CODE', data: 'DATA', tool: 'EXT' }
}
const usageLine = (u: UsageTotals | null): string => !u || !u.runs ? 'Claude has not run for this map yet.'
  : `Claude used ${(u.input + u.output).toLocaleString()} tokens for map explanations and mapping (${u.input.toLocaleString()} in, ${u.output.toLocaleString()} out) over ${u.runs} run${u.runs === 1 ? '' : 's'}${u.costUsd ? `, about $${u.costUsd.toFixed(2)} (USD)` : ''}${u.unknown ? `; ${u.unknown} run${u.unknown === 1 ? '' : 's'} reported no usage` : ''}.`
// The system's reduced-motion setting, followed live.
function useReducedMotion(): boolean {
  const q = typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null
  const [on, setOn] = useState(!!q?.matches)
  useEffect(() => {
    if (!q) return
    const change = (): void => setOn(q.matches)
    q.addEventListener('change', change)
    return () => q.removeEventListener('change', change)
  }, [q])
  return on
}

const CALLER_LABEL: Record<StateMachine['triggers'][number]['caller']['kind'], string> = { controller: 'API', webhook: 'webhook', job: 'job', service: 'service', model: 'model', rake: 'rake / console', other: 'code' }
// The business flow's sidebar: Claude's story, the picked state, every transition with who fires it and when, the side
// effects, and status writes that skip the state machine. Code-read facts stay visible next to Claude's text.
function MachineInspector({ m, s, ex, state, top, asking, explainNow, close }: {
  m: StateMachine; s: MachineScene; ex: Explained['explanation']; state: string | null; top: string; asking: boolean; explainNow: () => void; close: () => void
}): React.JSX.Element {
  const go = (a: At): void => openCode({ root: top, path: a.file, line: a.line })
  const story = ex?.items.story
  const into = state ? m.events.flatMap((e) => e.transitions.map((t, k) => ({ e, t, k })).filter((x) => x.t.to === state)) : []
  const shown = state ? m.events.flatMap((e) => e.transitions.map((t, k) => ({ e, t, k })).filter((x) => x.t.to === state || x.t.from.includes(state) || !x.t.from.length)) : m.events.flatMap((e) => e.transitions.map((t, k) => ({ e, t, k })))
  return (
    <>
      <div className="map-sel"><b>{state ? state.replace(/_/g, ' ') : m.id}</b><span className="meta">{state ? s.roles[state] : `${m.model} · ${m.column}`}</span>{state && <button className="row-act" aria-label="Back to the flow" onClick={close}>✕</button>}</div>
      <div className="map-block">
        {story ? <div>{story.text} <AiMark c={story} /></div> : <div className="meta">No story written yet.</div>}
        {state && ex?.items[`state:${state}`] && <div><b>{state.replace(/_/g, ' ')}</b>: {ex.items[`state:${state}`].text} <AiMark c={ex.items[`state:${state}`]} /></div>}
        <div className="row"><button className="sm" disabled={asking} onClick={explainNow} title="One Claude run with the facts and code lines below; reused until they change">{asking ? 'Claude is writing…' : ex ? 'Explain again with Claude' : 'Explain with Claude'}</button></div>
        <button className="map-row" onClick={() => go({ file: m.file, line: m.line })}><span className="meta">state machine</span><span className="meta">{m.file}:{m.line}</span></button>
      </div>
      {state && <div className="map-block"><div className="meta">Reached by {into.length ? into.map((x) => x.e.name).join(', ') : 'nothing (the start)'}.</div></div>}
      <div className="map-block">
        <div className="map-h">Transitions ({shown.length})</div>
        {shown.map(({ e, t, k }) => {
          const ai = ex?.items[`t:${e.name}:${k}`]
          const fired = m.triggers.filter((x) => x.event === e.name)
          return (
            <div key={`${e.name}:${k}`} className="map-trans">
              <button className="map-row" onClick={() => go(t.at)}><span className="name">{e.name}</span><span className="meta">{t.from.join(', ') || 'any'} → {t.to}</span></button>
              {ai && <div>{ai.text} <AiMark c={ai} /></div>}
              {t.guard && <div className="meta">Guard: <code>{t.guard}</code></div>}
              {e.effects.map((f, i) => <button key={i} className="map-row" onClick={() => go(f.at)}><span className="meta">{f.when} · {f.kind}: {f.text}</span><span className="meta">{f.at.line}</span></button>)}
              {fired.map((x, i) => (
                <div key={i} className="map-trigger">
                  <button className="map-row" onClick={() => go(x.at)}><span className="name">{x.check ? 'checks' : CALLER_LABEL[x.caller.kind]}: {x.caller.route ?? x.caller.name}</span><span className="meta">{x.at.file.split('/').pop()}:{x.at.line}{x.basis === 'inferred' ? ' · inferred' : ''}</span></button>
                  {x.caller.route && <div className="meta">{x.caller.name}</div>}
                  {x.conditions.map((c, j) => <div key={j} className="meta">when <code>{c.text}</code> · {c.at.line}</div>)}
                </div>
              ))}
              {!fired.length && <div className="meta">No call site found for {e.name}.</div>}
            </div>
          )
        })}
      </div>
      {m.writes.length > 0 && (
        <div className="map-block">
          <div className="map-h">Set directly ({m.writes.length})</div>
          <div className="warnt">These change {m.column} without the state machine: no guards, no side effects.</div>
          {m.writes.map((w, i) => <button key={i} className="map-row" onClick={() => go(w.at)}><span className="meta">{w.caller}: <code>{w.text}</code></span><span className="meta">{w.at.file.split('/').pop()}:{w.at.line}</span></button>)}
        </div>
      )}
    </>
  )
}

const openComments = (notes: MapNote[], file: string): number => notes.filter((n) => n.file === file).reduce((k, n) => k + n.comments.filter((c) => !c.resolved).length, 0)
const where = (a: At): string => `${a.file}:${a.line}`

// A picked place: what it is, where it lives, its siblings, parts and flows, its code, and what the map holds on it.
function PlaceInspector({ m, n, top, notes, changed, flowsMore, links, pick, go, close, showCode }: {
  m: ProductModel; n: ProductNode; top: string; notes: MapNote[]; changed: Set<string>; flowsMore: OwnedFlow[]; links: { drawn: FeatureLink[]; also: FeatureLink[] }
  pick: (id: string) => void; go: (z: ProductZoom) => void; close: () => void; showCode: (files: string[]) => void
}): React.JSX.Element {
  const c = canonical(m, n.id)
  const parts = partsOf(m, n.id)
  const sibs = siblingsOf(m, n.id)
  const places = codePlacesOf(m, n.id)
  const mine = notes.filter((x) => x.file === c.file)
  const behind = flowsByPart(m, c.id)
  const linkRow = (l: FeatureLink): React.JSX.Element => {
    const other = m.nodes[l.a === n.id ? l.b : l.a]
    return (
      <div key={`${l.a}~${l.b}`}>
        <button className="map-row" onClick={() => pick(other.id)}><span className="name">{other.name}</span><span className="meta">{l.weight} shared{l.inferred ? ' · inferred' : ''}</span></button>
        {l.why.map((w) => <div key={`${w.kind}:${w.label}`} className="meta">{w.kind === 'opens' ? 'navigation (inferred)' : w.kind === 'data' ? 'shared table' : 'shared backend'}: {w.label}{w.at ? ` · ${where(w.at)}` : ''}</div>)}
      </div>
    )
  }
  const flowCount = behind.reduce((k, g) => k + g.flows.length, 0)
  const node = (x: ProductNode): React.JSX.Element => (
    <button key={x.id} className="map-row" onClick={() => pick(x.id)} onDoubleClick={() => go({ level: 'feature', node: canonical(m, x.id).id })}>
      <span className="name">{x.name}</span><span className="meta">{changed.has(canonical(m, x.id).file) ? 'changed' : x.nameFrom === 'tab' ? 'tab' : ''}</span>
    </button>
  )
  return (
    <>
      <div className="map-sel"><b>{n.name}</b><span className="meta">{c.component ?? 'tab'}</span><button className="row-act" aria-label="Close" onClick={close}>✕</button></div>
      <div className="map-block">
        {c.purpose ? <div><span className="meta">Claude&apos;s note:</span> <i>{c.purpose.text}</i></div>
          : <div className="meta">No note on what it is for yet. Claude adds one with signoff map add --kind screen --file {c.file}.</div>}
        <div className="meta">Named {n.nameFrom === 'tab' ? `by its tab's label (${where(n.nameAt)})` : n.nameFrom === 'slot' ? 'after the prop it is passed in' : `after the component ${c.component}`}.{n.ref ? ' Shown here again; its parts and flows are on its first place.' : ''}</div>
        {n.basis === 'inferred' && <div className="warnt">Inferred: this tab is in the tab list, but nothing was found rendered under it.</div>}
        <div className="row"><button className="sm" onClick={() => go({ level: 'feature', node: c.id })}>Open as feature</button></div>
      </div>
      <div className="map-block">
        <div className="map-h">Where it lives</div>
        <div className="map-crumbs wrap">{pathOf(m, n.id).map((p, i) => <span key={p.id}>{i > 0 && ' › '}<button className="link" onClick={() => go(i === 0 ? { level: 'app' } : { level: 'screen', node: p.id })}>{p.name}</button></span>)}</div>
        {n.entry && <div className="meta">Shows when: <code>{n.entry.text}</code> <span className="warnt">(inferred, read not run)</span> · {where(n.entry.at)}</div>}
      </div>
      <div className="map-block"><div className="map-h">Beside it ({sibs.length})</div>{sibs.length ? sibs.map(node) : <div className="meta">Nothing else at this level.</div>}</div>
      <div className="map-block">
        <div className="map-h">Parts ({parts.length})</div>
        {parts.length ? parts.map(node) : <div className="meta">No parts of its own found.</div>}
        {c.uses.length > 0 && <div className="meta">Also uses shared widgets: {c.uses.join(', ')}</div>}
      </div>
      <div className="map-block">
        <div className="map-h">What it does behind the scenes ({flowCount})</div>
        {behind.length ? behind.map((g) => (
          <div key={g.part.id}>
            <div className="meta"><b>{g.part.id === c.id ? 'Itself' : g.part.name}</b></div>
            {g.flows.map((o) => (
              <div key={`${o.owner.id}|${o.flow.action}`}>
                <button className="map-row" title={`${o.owner.name}${o.flow.via ? ` · through ${o.flow.via}` : ''}`} onClick={() => go({ level: 'flow', node: o.owner.id, flow: o.flow.action })}>
                  <span className="name">{flowLine(o.flow)}</span><span className="meta">{o.owner.id !== g.part.id ? o.owner.name : ''}{o.flow.steps.some((s) => s.basis === 'inferred') ? ' · part inferred' : ''}</span>
                </button>
                {o.flow.steps.map((s, i) => s.at && <button key={i} className="map-row" onClick={() => openCode({ root: top, path: s.at!.file, line: s.at!.line })}><span className="meta">{s.kind} {s.label}</span><span className="meta">{where(s.at)}</span></button>)}
              </div>
            ))}
          </div>
        )) : <div className="meta">Nothing inside it calls the main process.</div>}
        {flowsMore.length > 0 && <div className="meta">Not drawn in the lanes ({flowsMore.length}): {flowsMore.map((f) => f.flow.action).join(', ')}</div>}
      </div>
      <div className="map-block">
        <div className="map-h">Linked features ({links.drawn.length})</div>
        {links.drawn.length ? links.drawn.map(linkRow) : <div className="meta">No shared tables, backend or navigation with the features beside it (facts most of them share are left out).</div>}
      </div>
      {links.also.length > 0 && <div className="map-block"><div className="map-h">Also connected ({links.also.length})</div>{links.also.map(linkRow)}</div>}
      <div className="map-block">
        <div className="map-h">Show code <button className="row-act" title="Open the Code view on these files" onClick={() => showCode([...new Set(places.map((p) => p.file))])}>Code view</button></div>
        {places.map((p) => <button key={where(p)} className="map-row" onClick={() => openCode({ root: top, path: p.file, line: p.line })}><span className="name">{where(p)}</span><span className="meta">open</span></button>)}
      </div>
      {mine.length > 0 && (
        <div className="map-block">
          <div className="map-h">On the map</div>
          {mine.map((x) => (
            <div key={x.entity}>
              <b>{x.name}</b>
              {x.properties.map((p) => <div key={p.label} className="meta">{p.label}: {p.value}{p.pending !== null ? ` (change requested: ${p.pending})` : ''}</div>)}
              {x.comments.map((k, i) => <div key={i} className={k.resolved ? 'meta' : ''}>{k.author === 'you' ? 'You' : k.author}: {k.text}</div>)}
            </div>
          ))}
          <div className="meta">Reply and change properties in the Code view.</div>
        </div>
      )}
    </>
  )
}

// A picked flow step.
function StepInspector({ step, flow, top, open, close }: { step: ProductNode['flows'][number]['steps'][number]; flow: string; top: string; open: () => void; close: () => void }): React.JSX.Element {
  return (
    <>
      <div className="map-sel"><b>{step.label}</b><span className="meta">{step.kind}</span><button className="row-act" aria-label="Close" onClick={close}>✕</button></div>
      <div className="map-block">
        <div className="meta">In the flow {flow}</div>
        {step.at && <button className="map-row" onClick={() => openCode({ root: top, path: step.at!.file, line: step.at!.line })}><span className="name">{where(step.at)}</span><span className="meta">open</span></button>}
        {step.note && <div className="meta">{step.note}</div>}
        <div className={step.basis === 'verified' ? 'meta' : 'warnt'}>{step.basis === 'verified' ? 'Verified: found at that line.' : 'Inferred: not found as written in the code.'}</div>
        <div className="row"><button className="sm" onClick={open}>Trace this flow</button></div>
      </div>
    </>
  )
}
