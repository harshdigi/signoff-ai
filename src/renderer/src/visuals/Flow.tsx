// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { useEffect, useMemo, useRef, useState } from 'react'
import { BaseEdge, Controls, EdgeLabelRenderer, Handle, MiniMap, Position, ReactFlow, ReactFlowProvider, useNodesState, useReactFlow, type Edge, type EdgeProps, type Node, type NodeProps } from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import type { FlowNode, FlowSpec } from '../../../shared/visual-blocks'
import { placeScene, routePath, type Layout, type Point } from '../ide/map-flow'
import { errText } from '../ide/types'
import { checkKey, inView, useCard, usePart } from './card'
import { Pin, StatusChip } from './card-parts'
import { fitFlow, flowDir, flowGraph, flowScene, groupNode, labelPlaces, MAX_HEIGHT, stepEdge, stepsAt, type Dir } from './flow-scene'
import { RefTag, StepPlayer } from './parts'
import { canOpen, openRef } from './use-refs'
import { VbIcon } from './vb-icons'

// The flow block: boxes and arrows placed by ELK and drawn by React Flow, the Map's own two parts (ide/map-flow.ts,
// ide/elk-layout.ts), so their code is loaded once for both.
// - A box shows what it is (icon and outline), where it stands (a stripe and a chip in its status colour), its
//   rules, and the line it cites. Click it: the card's drawer explains it. Arrows with a label are parts too.
// - Two states (compare): Today, After or Both. Parts that are not in the chosen state stay in place, faded, so
//   the picture does not jump.
// - Groups (lanes) are frames around their boxes.
// - Steps: one box is lit at a time, with its caption; the arrow it arrived by runs.
// - Fits its width; taller flows are panned (drag) and zoomed (pinch, or the buttons). The wheel scrolls the chat.
type BoxData = { node: FlowNode; dir: Dir; steps: number[]; now: number | null; ghost: boolean }
type LaneData = { label: string }
type Box = Node<BoxData, 'box'> | Node<LaneData, 'lane'>
type Arrow = Edge<{ part: string; label: string; points: Point[] | null; labelAt: Point | null; play: boolean; glide: boolean; ghost: boolean }>
const MINIMAP_FROM = 14 // boxes

const reducedMotion = (): boolean => matchMedia('(prefers-reduced-motion: reduce)').matches

export default function Flow({ spec, fail }: { spec: FlowSpec; fail: (problem: string) => void }): React.JSX.Element {
  return <ReactFlowProvider><Canvas spec={spec} fail={fail} /></ReactFlowProvider>
}

function Canvas({ spec, fail }: { spec: FlowSpec; fail: (problem: string) => void }): React.JSX.Element {
  const card = useCard()
  const box = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  useEffect(() => {
    const el = box.current
    if (!el) return
    const watch = new ResizeObserver(([e]) => setWidth(Math.floor(e.contentRect.width)))
    watch.observe(el)
    return () => watch.disconnect()
  }, [])
  // The direction is chosen once the width is known, and kept: a small resize does not turn the flow around.
  const [dir, setDir] = useState<Dir | null>(null)
  if (dir === null && width > 0) setDir(flowDir(spec, width))
  const [layout, setLayout] = useState<Layout | null>(null)
  const [labels, setLabels] = useState<Record<string, Point>>({})
  useEffect(() => {
    if (!dir) return
    let live = true
    const scene = flowScene(spec, dir)
    import('../ide/elk-layout').then((m) => m.layout(flowGraph(scene, dir))).then((out) => { if (!live) return; setLabels(labelPlaces(scene, out)); setLayout(placeScene(scene, out)) }, (e: unknown) => live && fail(`the flow could not be laid out: ${errText(e)}`))
    return () => { live = false }
  }, [spec, dir, fail])

  const steps = spec.steps ?? []
  const captions = useMemo(() => (spec.steps ?? []).map((s) => s.say), [spec])
  const [index, setIndex] = useState(0)
  const at = steps[index]?.at ?? null
  const visits = useMemo(() => stepsAt(spec), [spec])
  const { view } = card
  const ghost = useMemo(() => new Set(spec.nodes.filter((n) => !inView(n.status, view)).map((n) => n.id)), [spec, view])
  const [nodes, setNodes, onNodesChange] = useNodesState<Box>([])
  useEffect(() => {
    if (!layout) return
    const place = (id: string): Pick<Box, 'position' | 'width' | 'height'> => ({ position: { x: layout.rel[id].x, y: layout.rel[id].y }, width: layout.rel[id].w, height: layout.rel[id].h })
    setNodes([
      ...(spec.groups ?? []).filter((g) => layout.rel[groupNode(g.id)]).map((g): Box => ({ id: groupNode(g.id), type: 'lane', ...place(groupNode(g.id)), data: { label: g.label }, zIndex: -1 })),
      ...spec.nodes.filter((n) => layout.rel[n.id]).map((n): Box => ({ id: n.id, type: 'box', ...place(n.id), ...(n.group ? { parentId: groupNode(n.group) } : {}), data: { node: n, dir: dir ?? 'down', steps: [], now: null, ghost: false } }))
    ])
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a new layout places every box; the next effect keeps their data current
  }, [layout, setNodes])
  useEffect(() => {
    const byId = new Map(spec.nodes.map((n) => [n.id, n]))
    setNodes((ns) => ns.map((n) => (n.type === 'box' ? { ...n, data: { node: byId.get(n.id)!, dir: dir ?? 'down', steps: visits.get(n.id) ?? [], now: at === n.id ? index + 1 : null, ghost: ghost.has(n.id) } } : n)))
  }, [spec, dir, visits, at, index, ghost, setNodes, layout])

  const lit = stepEdge(spec, index)
  const edges = useMemo((): Arrow[] => (layout ? spec.edges.map((e, i) => ({
    id: `e${i}`, source: e.from, target: e.to, type: 'route',
    data: { part: `e:${i}`, label: e.label ?? '', points: layout.edges[`e${i}`] ?? null, labelAt: labels[`e${i}`] ?? null, play: lit === `e${i}`, glide: !reducedMotion(), ghost: !inView(e.status, view) || ghost.has(e.from) || ghost.has(e.to) }
  })) : []), [layout, labels, spec, lit, view, ghost])

  // Placed by hand (fitFlow), so the flow never shrinks to unreadable: what does not fit is panned.
  const flow = useReactFlow()
  const tallest = card.expanded ? Math.max(MAX_HEIGHT, window.innerHeight - 230) : MAX_HEIGHT
  const fit = useMemo(() => (layout && width > 0 ? fitFlow(layout, width, tallest) : null), [layout, width, tallest])
  useEffect(() => { if (fit) void flow.setViewport({ x: fit.x, y: fit.y, zoom: fit.zoom }) }, [fit, flow])
  // A step or a selected box that is out of view is brought to the middle.
  const reveal = (id: string | null): void => {
    const r = id && layout?.abs[id]
    if (!r || !fit || !box.current) return
    const v = flow.getViewport()
    const [left, top] = [r.x * v.zoom + v.x, r.y * v.zoom + v.y]
    const seen = left >= 0 && top >= 0 && left + r.w * v.zoom <= box.current.clientWidth && top + r.h * v.zoom <= fit.height
    if (!seen) void flow.setCenter(r.x + r.w / 2, r.y + r.h / 2, { zoom: v.zoom, duration: reducedMotion() ? 0 : 260 })
  }
  // eslint-disable-next-line react-hooks/exhaustive-deps -- only when the step changes
  useEffect(() => reveal(at), [index, at])
  const picked = /^n:(.+)$/.exec(card.selected ?? '')?.[1] ?? null
  // eslint-disable-next-line react-hooks/exhaustive-deps -- only when the selection changes
  useEffect(() => reveal(picked), [picked])

  const about = `${card.title}: ${spec.nodes.length} boxes, ${spec.edges.length} arrows${steps.length ? `, ${steps.length} steps` : ''}`
  return (
    <div className={'vb-flow' + (steps.length ? ' stepped' : '')}>
      <div className="vb-flow-box" ref={box} style={{ height: fit?.height ?? 200 }}>
        <svg className="vb-defs" aria-hidden="true"><defs>
          <marker id="vb-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" /></marker>
          <marker id="vb-arrow-on" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" /></marker>
        </defs></svg>
        <ReactFlow<Box, Arrow> nodes={nodes} edges={edges} nodeTypes={NODE_TYPES} edgeTypes={EDGE_TYPES} onNodesChange={onNodesChange} aria-label={about}
          nodesDraggable={false} nodesConnectable={false} nodesFocusable={false} edgesFocusable={false} elementsSelectable={false}
          zoomOnScroll={false} panOnScroll={false} preventScrolling={false} zoomOnDoubleClick={false} minZoom={0.3} maxZoom={2} colorMode="system">
          <Controls showInteractive={false} position="bottom-left" orientation="horizontal" />
          {spec.nodes.length >= MINIMAP_FROM && <MiniMap pannable zoomable position="bottom-right" />}
        </ReactFlow>
        {!layout && <p className="vb-flow-wait vb-quiet">Laying out the flow…</p>}
      </div>
      {steps.length > 0 && <StepPlayer captions={captions} index={index} onIndex={setIndex} what={card.title} onPick={(i) => card.select(`n:${steps[i].at}`)} />}
    </div>
  )
}

const KIND_WORD: Record<NonNullable<FlowNode['kind']>, string> = { service: 'Service', job: 'Background job', table: 'Table', screen: 'Screen', external: 'Outside system', decision: 'Decision point' }
// A long name may break after # . _ / and ::, not in the middle of a word.
const breakable = (label: string): React.ReactNode => label.split(/(?<=[#._/]|::)/).map((part, i) => <span key={i}>{i > 0 && <wbr />}{part}</span>)

function BoxView({ data: d }: NodeProps<Node<BoxData, 'box'>>): React.JSX.Element {
  const card = useCard()
  const { node: n } = d
  const p = usePart(`n:${n.id}`)
  const check = n.ref ? card.checks.get(checkKey(`n:${n.id}`, n.ref)) : undefined
  const [inn, out] = d.dir === 'down' ? [Position.Top, Position.Bottom] : [Position.Left, Position.Right]
  const kind = n.kind ? KIND_WORD[n.kind] : null
  // The file's name and its line: the name gives way when the box is tight, the line stays.
  const [file, line] = n.ref ? [n.ref.slice(n.ref.lastIndexOf('/') + 1, n.ref.lastIndexOf(':')), n.ref.slice(n.ref.lastIndexOf(':'))] : ['', '']
  const where = <><span className="vb-node-file">{file}</span><span>{line}</span></>
  return (
    <div {...p.props} className={`vb-node k-${n.kind ?? 'plain'}${n.status ? ` st-${n.status}` : ''}${d.now ? ' play' : ''}${d.ghost ? ' ghost' : ''} nodrag nopan ${p.props.className}`}
      aria-label={[kind, n.label, n.status].filter(Boolean).join(', ')} title={[kind, n.label, n.note].filter(Boolean).join(' · ')}>
      <Handle type="target" position={inn} isConnectable={false} />
      <Handle type="source" position={out} isConnectable={false} />
      {n.status && <StatusChip status={n.status} />}
      <div className="vb-node-top">
        <span className="vb-node-icon" role="img" aria-label={kind ?? 'Step'}><VbIcon name={n.kind ?? 'plain'} /></span>
        <span className="vb-node-label">{breakable(n.label)}</span>
        {d.steps.map((s) => <span key={s} className={'vb-step-n' + (d.now === s ? ' now' : d.now !== null && s < d.now ? ' seen' : '')} aria-label={`Step ${s}`}>{s}</span>)}
      </div>
      {n.note && <div className="vb-node-note">{n.note}</div>}
      {n.notes && <ul className="vb-node-rules">{n.notes.map((r) => <li key={r}>{r}</li>)}</ul>}
      {n.ref && (
        <div className="vb-node-ref">
          {/* A ref the app did not find inside the open folder stays text: it is never opened. */}
          {canOpen(check) ? <button type="button" className="link vb-node-where" title={`Open ${n.ref}`} onClick={(e) => { e.stopPropagation(); openRef(check) }}>{where}</button> : <span className="vb-node-where">{where}</span>}
          <RefTag check={check} />
        </div>
      )}
      <Pin n={p.pin} />
    </div>
  )
}
function LaneView({ data }: NodeProps<Node<LaneData, 'lane'>>): React.JSX.Element {
  return <div className="vb-lane"><span className="vb-lane-name">{data.label}</span></div>
}
const NODE_TYPES = { box: BoxView, lane: LaneView }

// ELK's route for the arrow; its label sits at the middle and is a part (click: what this hop does).
// The lit arrow runs (a dot along it, dashes moving); both stand still with reduced motion.
function RouteEdge(e: EdgeProps<Arrow>): React.JSX.Element {
  const d = e.data!
  const p = usePart(d.part)
  const route = routePath(d.points ?? [{ x: e.sourceX, y: e.sourceY }, { x: e.targetX, y: e.targetY }])
  const more = !!p.part && (!!p.part.info.detail || !!p.part.info.changes || p.part.cites.length > 0)
  const cls = `vb-edge${d.play ? ' play' : ''}${d.ghost ? ' ghost' : ''}${p.selected ? ' sel' : ''}${p.status ? ` st-${p.status}` : ''}${p.dim ? ' dim' : ''}`
  return (
    <g className={cls}>
      <BaseEdge id={e.id} path={route.d} markerEnd={d.play || p.selected ? 'url(#vb-arrow-on)' : 'url(#vb-arrow)'} />
      {d.play && (d.glide ? <circle className="vb-token" r={5}><animateMotion dur="0.9s" path={route.d} fill="freeze" /></circle> : <circle className="vb-token" r={5} cx={route.mid.x} cy={route.mid.y} />)}
      {(d.label || more) && (
        <EdgeLabelRenderer>
          <div {...p.props} className={`vb-edge-label nodrag nopan${d.label ? '' : ' dot'}${d.play ? ' play' : ''}${d.ghost ? ' ghost' : ''}${p.status ? ` st-${p.status}` : ''} ${p.props.className}`} aria-label={p.part?.label}
            style={{ transform: `translate(-50%, -50%) translate(${(d.labelAt ?? route.mid).x}px, ${(d.labelAt ?? route.mid).y}px)` }}>{d.label}<Pin n={p.pin} /></div>
        </EdgeLabelRenderer>
      )}
    </g>
  )
}
const EDGE_TYPES = { route: RouteEdge }
