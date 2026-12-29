// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react'
import {
  BaseEdge, Controls, EdgeLabelRenderer, getSmoothStepPath, Handle, MiniMap, Position, ReactFlow, ReactFlowProvider, useNodesInitialized, useNodesState, useReactFlow,
  type Edge, type EdgeProps, type Node, type NodeProps, type NodeTypes, type Viewport
} from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import { elkGraph, mergeLayout, moveNode, placeScene, restoreLayout, routePath, savedOf, sceneKey, TABLE_ROWS, type EdgeStyle, type Layout, type SavedLayout, type Scene, type SceneNode } from './map-flow'
import { at, basisNote, KIND_TAG, linkWidth, pinchStep, regionAt, type MapEntity, type SchemaTable, type ZoomBox } from './project-map-view'
import { CHIPS_SHOWN, type FlowStep, type ProductNode } from './product-view'
import { ROLE_NAME, type Cited, type StateRole } from './map-run'
import { errText } from './types'
import { MINIMAP_MIN_WIDTH } from './map-chrome'

// The Map β canvas (SIGNOFF-51): React Flow draws the scene where ELK placed it.
// - Pan, wheel or pinch zoom, drag nodes, minimap and controls. A pinch past a threshold changes the level (onSemantic).
// - Layouts are kept per scene (LAYOUTS_KEPT), so going back to a view is instant.
// - A dragged node's edges leave ELK's route and are drawn as plain steps between the nodes.
// - Fits on a new view (first load, level, focus, page or repo); a reload of the same view keeps where you are.
// - Edge labels show on hover and on the picked node's edges only.
// - pinch: whether a pinch out / in may change the level from this view.
// - persist (product view): a saved layout for this view is used as is when it holds every node; otherwise ELK
//   places the scene and saved nodes go back to their places. Each new layout and each drag is saved. null: not kept.
export type Persist = { saved: SavedLayout | null; save: (l: SavedLayout) => void }
export type MapNodeData =
  | { kind: 'entity'; e: MapEntity; mark: 'new' | 'changed' | null; here: boolean; hop: number | null; comments: number }
  | { kind: 'table'; t: SchemaTable; seed: boolean; open: boolean; toggle: () => void }
  | { kind: 'region'; b: ZoomBox }
  | { kind: 'group'; label: string; here: boolean }
  | { kind: 'more'; count: number }
  // product view: a place in the app (top: the one the view is about; around: a feature outside the screen, drawn
  // for its links; chips: its tables and tools; common: on the top place, facts most parts share, left out of links),
  // and a step of a flow
  | { kind: 'product'; n: ProductNode; line: string; top: boolean; here: boolean; changed: boolean; comments: number; around: boolean; chips: FlowStep[]; common: string[] }
  | { kind: 'step'; s: FlowStep; changed: boolean; tag?: string }
  // a state of a business flow: its role colours it; meaning: Claude's one line, when written
  | { kind: 'state'; name: string; role: StateRole; meaning: Cited | null; triggers: number }
type Lit = { dim: boolean; on: boolean; play: boolean; hit: boolean }
type MapNode = Node<MapNodeData & Lit>
type MapEdge = Edge<{ style: EdgeStyle; label: string; inferred: boolean; width: number; points: { x: number; y: number }[] | null; on: boolean; hover: boolean; badges: string[]; play: boolean; glide: boolean }>
// What the page's keys drive (F, +, -).
export type CanvasControls = { fit: () => void; zoomIn: () => void; zoomOut: () => void }
const FIT = { padding: 0.15, maxZoom: 1.1, duration: 200 }

const LAYOUTS_KEPT = 40
const layouts = new Map<string, Layout>()
function remember(key: string, l: Layout): void {
  layouts.set(key, l)
  if (layouts.size > LAYOUTS_KEPT) layouts.delete(layouts.keys().next().value!)
}

type Props = {
  scope: string; pinch: { out: boolean; in: boolean }; scene: Scene; data: Record<string, MapNodeData>
  picked: string | null; focus: { nodes: Set<string>; edges: Set<string> } | null; playing: string | null
  // search: nodes an answer names (lit; the rest dimmed while nothing is picked). null: no answer shown.
  highlight?: Set<string> | null
  // Run: the edge the token is on (null: none); glide: move it along the edge (off with reduced motion)
  playEdge?: { id: string; glide: boolean } | null
  visible: boolean; centre: string | null; maxWeight: number; controls: React.RefObject<CanvasControls | null>; persist: Persist | null
  onPick: (n: SceneNode | null) => void; onOpen: (n: SceneNode) => void; onSemantic: (dir: 'in' | 'out', region: string | null) => void
}

// Nodes a pinch in can go into: regions (by key) and product places and flow steps (by node id).
const ZOOMABLE = new Set(['region', 'product', 'step'])

export default function MapCanvas(p: Props): React.JSX.Element {
  return <ReactFlowProvider><Canvas {...p} /></ReactFlowProvider>
}

function Canvas({ scope, pinch, scene, data, picked, focus, playing, playEdge = null, highlight = null, visible, centre, maxWeight, controls, persist, onPick, onOpen, onSemantic }: Props): React.JSX.Element {
  const key = `${scope}\n${sceneKey(scene)}`
  const [laid, setLaid] = useState<{ key: string; scope: string; scene: Scene; layout: Layout } | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const wanted = useRef(key)
  const running = useRef<string | null>(null) // the scene ELK is placing now: not started twice
  const kept = useRef(persist)
  useEffect(() => { kept.current = persist }, [persist]) // before the layout effect below, which reads it
  // A kept layout comes through the same promise as a new one, a moment later instead of after ELK.
  useEffect(() => {
    wanted.current = key
    if (laid?.key === key || running.current === key) return
    running.current = key
    const hit = layouts.get(key)
    const saved = kept.current?.saved ?? null
    const restored = !hit && saved ? restoreLayout(scene, saved) : null
    const placed = hit ? Promise.resolve(hit) : restored ? Promise.resolve(restored)
      : import('./elk-layout').then((m) => m.layout(elkGraph(scene))).then((out) => placeScene(scene, out)).then((l) => (saved ? mergeLayout(scene, l, saved) : l))
    placed.then((layout) => {
      remember(key, layout)
      if (!hit && !restored) kept.current?.save(savedOf(layout))
      if (wanted.current === key) {
        setLaid({ key, scope, scene, layout })
        setErr(null)
      }
    }, (e: unknown) => wanted.current === key && setErr(`Layout failed: ${errText(e)}`)).finally(() => { if (running.current === key) running.current = null })
  }, [key, scope, scene, laid?.key])

  const lit = (id: string): Lit => ({ dim: focus ? !focus.nodes.has(id) : !!highlight && !highlight.has(id), on: picked === id, play: playing === id, hit: !!highlight?.has(id) })
  const [nodes, setNodes, onNodesChange] = useNodesState<MapNode>([])
  const [moved, setMoved] = useState<{ key: string; ids: Set<string> }>({ key: '', ids: new Set() }) // dragged nodes, per layout
  const fitNext = useRef(false)
  const fittedScope = useRef<string | null>(null)
  // A new layout places every node afresh; selection and marks only change node data.
  useEffect(() => {
    if (!laid) return
    if (laid.scope !== fittedScope.current) fitNext.current = true
    setNodes(laid.scene.nodes.filter((n) => laid.layout.rel[n.id] && data[n.id]).map((n): MapNode => {
      const r = laid.layout.rel[n.id]
      return { id: n.id, type: n.type, position: { x: r.x, y: r.y }, width: r.w, height: r.h, ...(n.parent ? { parentId: n.parent } : {}), data: { ...data[n.id], ...lit(n.id) }, zIndex: n.type === 'group' ? -1 : 0 }
    }))
    // eslint-disable-next-line react-hooks/exhaustive-deps -- data and marks are applied by the next effect
  }, [laid, setNodes])
  useEffect(() => {
    setNodes((ns) => ns.map((n) => (data[n.id] ? { ...n, data: { ...data[n.id], ...lit(n.id) } } : n)))
    // eslint-disable-next-line react-hooks/exhaustive-deps -- lit reads focus, picked and playing
  }, [data, focus, picked, playing, highlight, setNodes])

  const [hoverEdge, setHoverEdge] = useState<string | null>(null)
  const edges = useMemo((): MapEdge[] => {
    if (!laid) return []
    const parent = new Map(laid.scene.nodes.map((n) => [n.id, n.parent]))
    const dragged = moved.key === laid.key ? moved.ids : new Set<string>()
    const stale = (id: string): boolean => {
      for (let n: string | null | undefined = id; n; n = parent.get(n)) if (dragged.has(n)) return true
      return false
    }
    return laid.scene.edges.map((e) => {
      const on = !!focus?.edges.has(e.id)
      return {
        id: e.id, source: e.from, target: e.to, type: 'route',
        className: `map-edge s-${e.style}${e.inferred ? ' inferred' : ''}${on ? ' on' : focus ? ' dim' : ''}${playEdge?.id === e.id ? ' play' : ''}`,
        data: {
          style: e.style, label: e.label, inferred: e.inferred, width: e.weight ? linkWidth(e.weight, maxWeight) : 1.5, on, hover: hoverEdge === e.id, points: stale(e.from) || stale(e.to) ? null : laid.layout.edges[e.id] ?? null,
          badges: e.badges ?? [], play: playEdge?.id === e.id, glide: !!playEdge?.glide
        }
      }
    })
  }, [laid, moved, focus, maxWeight, hoverEdge, playEdge])

  // Fit on a new view, around the centre node and its neighbours when there is one; once shown (a hidden
  // canvas has no size).
  const flow = useReactFlow()
  const ready = useNodesInitialized()
  useEffect(() => {
    if (!fitNext.current || !ready || !visible || !laid) return
    fitNext.current = false
    fittedScope.current = laid.scope
    const around = centre && laid.layout.abs[centre] ? [centre, ...laid.scene.edges.filter((e) => e.from === centre || e.to === centre).map((e) => (e.from === centre ? e.to : e.from))] : null
    void flow.fitView({ ...FIT, ...(around ? { nodes: around.map((id) => ({ id })) } : {}) })
  }, [ready, visible, laid, centre, flow, nodes])
  useImperativeHandle(controls, () => ({
    fit: () => void flow.fitView(FIT),
    zoomIn: () => void flow.zoomIn({ duration: 150 }),
    zoomOut: () => void flow.zoomOut({ duration: 150 })
  }), [flow])

  // Semantic zoom: compare the zoom at a gesture's start and end (programmatic moves have no event).
  const box = useRef<HTMLDivElement>(null)
  const gestureFrom = useRef<number | null>(null)
  const moveStart = (ev: MouseEvent | TouchEvent | null, v: Viewport): void => { gestureFrom.current = ev ? v.zoom : null }
  const moveEnd = (ev: MouseEvent | TouchEvent | null, v: Viewport): void => {
    const from = gestureFrom.current
    gestureFrom.current = null
    if (!ev || from === null || !laid) return
    const step = pinchStep(from, v.zoom, pinch)
    if (!step) return
    const r = box.current!.getBoundingClientRect()
    const mid = flow.screenToFlowPosition({ x: r.left + r.width / 2, y: r.top + r.height / 2 })
    const regions = laid.scene.nodes.filter((n) => ZOOMABLE.has(n.type) && laid.layout.abs[n.id]).map((n) => ({ key: n.type === 'region' ? n.ref : n.id, ...laid.layout.abs[n.id] }))
    onSemantic(step, step === 'in' ? regionAt(regions, mid) : null)
  }

  // The minimap only when the canvas is wide enough for it.
  const [wide, setWide] = useState(true)
  useEffect(() => {
    const el = box.current
    if (!el) return
    const watch = new ResizeObserver(([e]) => setWide(e.contentRect.width >= MINIMAP_MIN_WIDTH))
    watch.observe(el)
    return () => watch.disconnect()
  }, [])

  const byId = useMemo(() => new Map(scene.nodes.map((n) => [n.id, n])), [scene])
  return (
    <div className="map-flow" ref={box}>
      <svg className="map-defs" aria-hidden="true">
        <defs>
          <marker id="map-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" /></marker>
          {/* crow's foot: many rows of the table holding the key; a bar: one row of the table it points at */}
          <marker id="map-many" viewBox="0 0 14 14" refX="14" refY="7" markerWidth="14" markerHeight="14" markerUnits="userSpaceOnUse" orient="auto-start-reverse"><path d="M0,7 L14,0 M0,7 L14,14 M0,7 L14,7" /></marker>
          <marker id="map-one" viewBox="0 0 14 14" refX="14" refY="7" markerWidth="14" markerHeight="14" markerUnits="userSpaceOnUse" orient="auto"><path d="M7,0 L7,14 M0,7 L14,7" /></marker>
        </defs>
      </svg>
      <ReactFlow<MapNode, MapEdge> nodes={nodes} edges={edges} nodeTypes={NODE_TYPES} edgeTypes={EDGE_TYPES} onNodesChange={onNodesChange}
        onNodeDragStart={(_e, n) => laid && setMoved((m) => ({ key: laid.key, ids: new Set(m.key === laid.key ? m.ids : []).add(n.id) }))}
        onNodeDragStop={(_e, n) => {
          if (!laid) return
          const next = moveNode(laid.scene, laid.layout, n.id, n.position)
          remember(laid.key, next)
          setLaid({ ...laid, layout: next })
          kept.current?.save(savedOf(next))
        }}
        onNodeClick={(_e, n) => byId.get(n.id) && onPick(byId.get(n.id)!)} onPaneClick={() => onPick(null)}
        onNodeDoubleClick={(_e, n) => byId.get(n.id) && onOpen(byId.get(n.id)!)}
        onEdgeMouseEnter={(_e, ed) => setHoverEdge(ed.id)} onEdgeMouseLeave={() => setHoverEdge(null)}
        onMoveStart={moveStart} onMoveEnd={moveEnd} zoomOnDoubleClick={false} nodesConnectable={false} elementsSelectable={false}
        minZoom={0.05} maxZoom={3} colorMode="system">
        <Controls showInteractive={false} position="bottom-right" orientation="horizontal" className={wide ? 'above-mini' : ''} />
        {wide && <MiniMap pannable zoomable position="bottom-right" nodeClassName={(n) => `map-mini k-${(n.data as MapNodeData).kind}`} />}
      </ReactFlow>
      {!laid && !err && <p className="map-center meta">Laying out the map…</p>}
      {err && <p className="map-center err">{err}</p>}
    </div>
  )
}

// ---- nodes ------------------------------------------------------------------------------------------------------
const cls = (base: string, d: Lit): string => `${base}${d.dim ? ' dim' : ''}${d.on ? ' on' : ''}${d.play ? ' play' : ''}${d.hit ? ' hit' : ''}`
const Ends = (): React.JSX.Element => (
  <>
    <Handle type="target" position={Position.Left} isConnectable={false} />
    <Handle type="source" position={Position.Right} isConnectable={false} />
  </>
)
type Of<K extends MapNodeData['kind']> = NodeProps<Node<Extract<MapNodeData, { kind: K }> & Lit>>

function EntityNode({ data: d }: Of<'entity'>): React.JSX.Element {
  const { e } = d
  return (
    <div className={cls(`map-node map-ent k-${e.kind}${e.verified ? '' : ' inferred'}${e.status === 'suggested' ? ' suggested' : ''}${d.mark ? ` ${d.mark}` : ''}${d.here ? ' here' : ''}`, d)}
      title={`${e.name} · ${at(e)}${e.verified ? '' : ' · inferred'}${d.here ? ' · you are here (a task file)' : ''}`}>
      <Ends />
      <div className="map-node-h">
        <span className={`map-tag k-${e.kind}`}>{KIND_TAG[e.kind]}</span><span className="name">{e.name}</span>
        {d.mark && <Dot kind={d.mark} tip={d.mark === 'new' ? 'New: added by this session' : 'Changed: its file changed in this session'} />}
        {e.status === 'suggested' && <Dot kind="suggested" tip="Suggested by Claude: accept or dismiss it" />}
        {!e.verified && <Dot kind="inferred" tip="Inferred: not checked in the code" />}
        {d.comments > 0 && <Dot kind="comments" tip={`${d.comments} open comment${d.comments === 1 ? '' : 's'}`} />}
        {d.hop !== null && <span className="hop">{d.hop}</span>}
      </div>
      <div className="meta map-at">{at(e)}</div>
    </div>
  )
}

function TableNode({ data: d }: Of<'table'>): React.JSX.Element {
  const cols = d.open ? d.t.columns : d.t.columns.slice(0, TABLE_ROWS)
  const hidden = d.t.columns.length - TABLE_ROWS
  return (
    <div className={cls(`map-node map-table${d.seed ? ' here' : ''}`, d)} title={`table ${d.t.name}${d.seed ? ' · a task table' : ''}`}>
      <Ends />
      <div className="map-node-h"><span className="map-tag k-table">DB</span><span className="name">{d.t.name}</span></div>
      {cols.map((c) => (
        <div key={c.name} className="map-col" title={c.fk ? `${c.name} → ${c.fk}` : c.name}>
          <span className="map-key">{c.pk ? 'PK' : c.fk ? 'FK' : ''}</span><span className="name">{c.name}</span><span className="meta">{c.type}</span>
        </div>
      ))}
      {hidden > 0 && <button className="map-col-more nodrag" onClick={(ev) => { ev.stopPropagation(); d.toggle() }}>{d.open ? 'Show fewer' : `+${hidden} more`}</button>}
    </div>
  )
}

function RegionNode({ data: d }: Of<'region'>): React.JSX.Element {
  const { b } = d
  return (
    <div className={cls(`map-node map-region k-${b.kind}${b.here ? ' here' : ''}`, d)} title={`${b.key}${b.here ? ' · you are here' : ''}${b.kind === 'file' ? '' : ' · double-click to zoom in'}`}>
      <Ends />
      <div className="map-node-h">{b.fileKind && <span className={`map-tag k-${b.fileKind}`}>{KIND_TAG[b.fileKind]}</span>}<span className="name">{b.label}</span></div>
      <div className="meta">{b.kind === 'file' ? b.module : `${b.files} file${b.files === 1 ? '' : 's'}`}{b.taskFiles.length ? ` · ${b.taskFiles.length} in the task` : ''}</div>
      {b.kind !== 'file' && <div className="meta">{basisNote(b)}</div>}
    </div>
  )
}

function GroupNode({ data: d }: Of<'group'>): React.JSX.Element {
  return <div className={cls(`map-group${d.here ? ' here' : ''}`, d)} title={`area${d.here ? ' · you are here' : ''} · double-click to zoom in`}><div className="map-node-h"><b>{d.label}</b></div></div>
}

function MoreNode({ data: d }: Of<'more'>): React.JSX.Element {
  return <div className="map-node map-more"><Ends /><b>+{d.count} more</b><span className="meta">open the next page</span></div>
}

// A place in the app: its name, its purpose (Claude's note) or what it holds, and dots. Parts hang below it.
function ProductPlace({ data: d }: Of<'product'>): React.JSX.Element {
  const { n } = d
  return (
    <div className={cls(`map-node map-prod${d.top ? ' top' : ''}${d.here ? ' here' : ''}${d.around ? ' around' : ''}${n.basis === 'inferred' ? ' inferred' : ''}`, d)}
      title={`${n.name}${n.component && n.component !== n.name ? ` (${n.component})` : ''} · ${n.file}${d.here ? ' · you are here (changed in this session)' : ''}${d.around ? ' · outside this screen, linked to its parts' : ''}`}>
      <Handle type="target" position={Position.Top} isConnectable={false} />
      <Handle type="source" position={Position.Bottom} isConnectable={false} />
      <div className="map-node-h">
        <span className="name">{n.name}</span>
        {n.basis === 'verified' ? <Dot kind="verified" tip="Verified: read from the code" /> : <Dot kind="inferred" tip="Inferred: a tab with nothing found under it" />}
        {d.changed && <Dot kind="changed" tip="Changed in this session" />}
        {d.comments > 0 && <Dot kind="comments" tip={`${d.comments} open comment${d.comments === 1 ? '' : 's'} on the map`} />}
      </div>
      <div className={`meta map-purpose${n.purpose ? ' said' : ''}`}>{d.line}</div>
      {n.claude && <div className={`map-ai${n.claude.checked ? '' : ' unchecked'}`} title={n.claude.stale ? 'Its files changed since Claude mapped it' : 'Every cite was looked up in the code'}>mapped by Claude · {n.claude.checked ? 'checked' : 'unchecked'}{n.claude.stale ? ' · changed since' : ''}</div>}
      {d.chips.length > 0 && (
        <div className="map-chips" title={d.chips.map((c) => c.label).join(', ')}>
          {d.chips.slice(0, CHIPS_SHOWN).map((c) => <span key={`${c.kind}:${c.label}`} className={`map-tag s-${c.kind}`}>{c.label}</span>)}
          {d.chips.length > CHIPS_SHOWN && <span className="meta">+{d.chips.length - CHIPS_SHOWN}</span>}
        </div>
      )}
      {d.common.length > 0 && (
        <div className="map-chips" title={`Shared by most of its parts, so not drawn as links: ${d.common.join(', ')}`}>
          <span className="meta">shared by most:</span>
          {d.common.slice(0, CHIPS_SHOWN).map((c) => <span key={c} className="map-tag s-channel">{c}</span>)}
          {d.common.length > CHIPS_SHOWN && <span className="meta">+{d.common.length - CHIPS_SHOWN}</span>}
        </div>
      )}
    </div>
  )
}

// A state of a business flow: a pill coloured by its role.
function StateNode({ data: d }: Of<'state'>): React.JSX.Element {
  return (
    <div className={cls(`map-node map-state r-${d.role}`, d)} title={`${d.name} · ${ROLE_NAME[d.role]}${d.meaning ? ` · ${d.meaning.text}` : ''}`}>
      <Ends />
      <span className="name">{d.name.replace(/_/g, ' ')}</span>
      <span className="map-state-role">{ROLE_NAME[d.role]}</span>
    </div>
  )
}

// One step of a flow: the call, its channel, the main-side handler, the tables or the outside tools.
const STEP_TAG: Record<FlowStep['kind'], string> = { call: 'UI', channel: 'IPC', handler: 'MAIN', data: 'DB', tool: 'EXT' }
function StepNode({ data: d }: Of<'step'>): React.JSX.Element {
  const { s } = d
  return (
    <div className={cls(`map-node map-stepn k-${s.kind}${s.basis === 'inferred' ? ' inferred' : ''}`, d)} title={`${s.label}${s.at ? ` · ${s.at.file}:${s.at.line}` : ''}${s.note ? ` · ${s.note}` : ''}${s.basis === 'inferred' ? ' · inferred' : ''}`}>
      <Ends />
      <div className="map-node-h">
        <span className={`map-tag s-${s.kind}`}>{d.tag ?? STEP_TAG[s.kind]}</span><span className="name">{s.label}</span>
        {s.basis === 'inferred' && <Dot kind="inferred" tip="Inferred: not found as written in the code" />}
        {d.changed && <Dot kind="changed" tip="Its file changed in this session" />}
      </div>
      <div className="meta map-at">{s.at ? `${s.at.file.split('/').pop()}:${s.at.line}` : s.note ?? ''}</div>
    </div>
  )
}

// A badge as a small dot; what it means is in its tooltip.
function Dot({ kind, tip }: { kind: 'new' | 'changed' | 'suggested' | 'inferred' | 'comments' | 'verified'; tip: string }): React.JSX.Element {
  return <span className={`map-dot d-${kind}`} title={tip} aria-label={tip} />
}

const NODE_TYPES: NodeTypes = { entity: EntityNode, table: TableNode, region: RegionNode, group: GroupNode, more: MoreNode, product: ProductPlace, step: StepNode, state: StateNode } as NodeTypes

// ---- edges ------------------------------------------------------------------------------------------------------
// ELK's orthogonal route while the nodes sit where ELK put them; plain steps once one is dragged.
function RouteEdge(p: EdgeProps<MapEdge>): React.JSX.Element {
  const d = p.data!
  const [path, x, y] = d.points ? ((r) => [r.d, r.mid.x, r.mid.y] as const)(routePath(d.points))
    : getSmoothStepPath({ sourceX: p.sourceX, sourceY: p.sourceY, targetX: p.targetX, targetY: p.targetY, sourcePosition: p.sourcePosition, targetPosition: p.targetPosition })
  const ends = d.style === 'er' ? { markerStart: 'url(#map-many)', markerEnd: 'url(#map-one)' } : { markerEnd: 'url(#map-arrow)' }
  if (d.style === 'transition') return (
    <>
      <BaseEdge id={p.id} path={path} {...ends} style={{ strokeWidth: d.play ? 3 : 1.6 }} />
      {/* the Run token: glides along the edge, or sits at its middle with reduced motion */}
      {d.play && (d.glide
        ? <circle className="map-token" r={6}><animateMotion dur="1.1s" path={path} fill="freeze" /></circle>
        : <circle className="map-token" r={6} cx={x} cy={y} />)}
      <EdgeLabelRenderer>
        <div className={`map-tlabel nodrag nopan${d.inferred ? ' unchecked' : ''}${d.play ? ' play' : ''}`} style={{ transform: `translate(-50%, -50%) translate(${x}px, ${y}px)` }} title={d.label}>
          <span>{d.label}</span>
          {d.badges.map((b) => <span key={b} className={`map-badge b-${b}`}>{b}</span>)}
        </div>
      </EdgeLabelRenderer>
    </>
  )
  return <BaseEdge id={p.id} path={path} {...ends} style={{ strokeWidth: d.width }} label={(d.on || d.hover) && d.label ? d.label : undefined} labelX={x} labelY={y} labelBgPadding={[4, 2]} labelBgBorderRadius={3} />
}
const EDGE_TYPES = { route: RouteEdge }
