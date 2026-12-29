// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { lazy, Suspense, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import '../assets/visuals.css'
import { visualAnchor } from '../../../shared/visual-comments'
import { aboutAsk, fixAsk, KIND_NAME, visualId, type VisualKind } from '../../../shared/visual-kinds'
import { hasDetails, parseBlock, partsOf, problemText, STATUSES, type Part, type Specs, type Status } from '../../../shared/visual-blocks'
import { CodeBlock } from '../ide/CodeBlock'
import { Callout, Changemap, Compare, Stats, Steps, Timeline } from './blocks'
import { CardContext, checkKey, STATUS, WHOLE, type CardState } from './card'
import { reviewFiles } from './changemap'
import Chart, { ChartTable } from './Chart'
import { Drawer, type Pinned } from './Drawer'
import { CopyButton } from './parts'
import { prefillChat, ReviewFilesContext, useVisualScope, VisualCommentsContext } from './scope'
import { useRefs } from './use-refs'
import { VbIcon, type VbIconName } from './vb-icons'
import Walkthrough from './Walkthrough'

// A visual block, checked and drawn as a small card of its own (SIGNOFF-61). This chunk loads with the first block.
// - One shell for every kind: title, the drawing, a toolbar (Expand, Comment, Ask Claude, Show source, Copy), a
//   legend of the statuses in use (click one to dim the rest), a details drawer for the selected part, and a foot
//   line that says how many cited lines the app verified.
// - Everything you do here (select, filter, step, expand) is the window's own state. Only a comment or a question
//   you send reaches Claude.
// - Not a decision card: no flag, no sign line, no stamp, no approve button (D5; visual-parts.test.ts keeps it so).
// - A block that fails its checks, or fails while drawing: what is wrong, the source, and "Ask Claude to fix".
// - The flow, mermaid and live blocks bring heavy code, so each is a chunk of its own.
const Flow = lazy(() => import('./Flow'))
const Mermaid = lazy(() => import('./Mermaid'))
const Live = lazy(() => import('./Live'))

export default function BlockBody({ kind, source }: { kind: VisualKind; source: string }): React.JSX.Element {
  const review = useContext(ReviewFilesContext)
  const parsed = useMemo(() => parseBlock(kind, source), [kind, source])
  // A problem found while drawing (Mermaid's own syntax check, a layout that failed, a live page that cannot be read).
  const [late, setLate] = useState<{ source: string; problem: string } | null>(null)
  const fail = useCallback((problem: string) => setLate({ source, problem }), [source])
  if (!parsed.ok) return <Broken kind={kind} source={source} problems={parsed.problems.map(problemText)} />
  if (late?.source === source) return <Broken kind={kind} source={source} problems={[late.problem]} />
  if (kind === 'changemap' && (parsed.spec as Specs['changemap']).from && !review) {
    return <Broken kind={kind} source={source} problems={['from: this session has no open review to read the files from; list them under "files"']} />
  }
  return <VisualCard kind={kind} source={source} spec={parsed.spec} fail={fail} />
}

function Source({ kind, source }: { kind: VisualKind; source: string }): React.JSX.Element {
  return <pre className="vb-source">{kind === 'mermaid' ? <code>{source}</code> : <CodeBlock code={source} fence="json" />}</pre>
}
function Tool({ icon, label, pressed, expanded, title, onClick }: { icon: VbIconName; label: string; pressed?: boolean; expanded?: boolean; title?: string; onClick: () => void }): React.JSX.Element {
  return <button type="button" className={'ghost sm vb-tool' + (pressed ? ' on' : '')} aria-pressed={pressed} aria-expanded={expanded} aria-label={label} title={title ?? label} onClick={onClick}><VbIcon name={icon} /><span>{label}</span></button>
}

function VisualCard({ kind, source, spec, fail }: { kind: VisualKind; source: string; spec: Specs[VisualKind]; fail: (problem: string) => void }): React.JSX.Element {
  const scope = useVisualScope()
  const review = useContext(ReviewFilesContext)
  const board = useContext(VisualCommentsContext)
  const visual = useMemo(() => visualId(kind, source), [kind, source])
  const head = Array.isArray(spec) || kind === 'callout' ? {} : (spec as { title?: string; sub?: string })
  const title = kind === 'callout' ? (spec as Specs['callout']).title : head.title ?? KIND_NAME[kind]
  // A change map read from the review is drawn from the review's files.
  const files = useMemo(() => (kind === 'changemap' ? (spec as Specs['changemap']).files ?? (review ? reviewFiles(review) : []) : []), [kind, spec, review])
  const [named, setNamed] = useState<Part[]>([]) // parts a live visual named
  const list = useMemo(() => [...(kind === 'changemap' ? partsOf('changemap', { files }) : partsOf(kind, spec as never)), ...named], [kind, spec, files, named])
  const parts = useMemo(() => new Map(list.map((p) => [p.id, p])), [list])
  // Every cited line, checked by the app in one call.
  const cited = useMemo(() => list.flatMap((p) => p.cites.map((ref) => ({ key: checkKey(p.id, ref), ref, label: p.names }))), [list])
  const answers = useRefs(scope.session, useMemo(() => cited.map(({ ref, label }) => ({ ref, label })), [cited]))
  const checks = useMemo(() => new Map(answers ? cited.map((c, i) => [c.key, answers[i]] as const) : []), [answers, cited])
  // This visual's comments, numbered in the order they were written.
  const comments = useMemo((): Pinned[] => board.filter((c) => c.path === visual).map((c, i) => ({ ...c, anchor: visualAnchor(c)!, n: i + 1 })), [board, visual])
  const pins = useMemo(() => { const m = new Map<string, number>(); for (const c of comments) if (!m.has(c.anchor.part)) m.set(c.anchor.part, c.n); return m }, [comments])

  const [selected, setSelected] = useState<string | null>(null)
  const [commenting, setCommenting] = useState(false)
  const [filter, setFilter] = useState<Status | null>(null)
  const [view, setView] = useState<CardState['view']>('both')
  const [expanded, setExpanded] = useState(false)
  const [showSource, setShowSource] = useState(false)
  const [asTable, setAsTable] = useState(false)
  const root = useRef<HTMLElement>(null)
  const move = useCallback((by: 1 | -1) => {
    const ids = list.map((p) => p.id)
    if (!ids.length) return
    setSelected((now) => {
      const next = ids[(ids.indexOf(now ?? '') + by + ids.length) % ids.length]
      requestAnimationFrame(() => root.current?.querySelector<HTMLElement>(`[data-part="${CSS.escape(next)}"]`)?.focus({ preventScroll: true }))
      return next
    })
  }, [list])
  const addPart = useCallback((p: Part) => setNamed((ps) => (ps.some((x) => x.id === p.id) ? ps : [...ps, p])), [])
  const card = useMemo((): CardState => ({ kind, title, session: scope.session, parts, selected, select: setSelected, move, commenting, filter, view, expanded, checks, pins, addPart }),
    [kind, title, scope.session, parts, selected, move, commenting, filter, view, expanded, checks, pins, addPart])
  // Expanded: the page behind does not scroll away, and Esc comes back.
  useEffect(() => { if (expanded) root.current?.focus({ preventScroll: true }) }, [expanded])
  const onKey = (e: React.KeyboardEvent): void => {
    if (e.key !== 'Escape') return
    if (selected !== null || commenting) { setSelected(null); setCommenting(false) } else if (expanded) setExpanded(false)
    else return
    e.stopPropagation()
  }
  const used = STATUSES.filter((s) => list.some((p) => p.info.status === s))
  const compare = kind === 'flow' ? (spec as Specs['flow']).compare : undefined
  const drawer = selected !== null || commenting
  const verified = answers?.filter((c) => c.state === 'verified').length ?? 0
  const body = (): React.JSX.Element => {
    const wait = <p className="vb-quiet vb-pad">Loading…</p>
    switch (kind) {
      case 'flow': return <Suspense fallback={wait}><Flow spec={spec as Specs['flow']} fail={fail} /></Suspense>
      case 'mermaid': return <Suspense fallback={wait}><Mermaid text={(spec as Specs['mermaid']).text} fail={fail} /></Suspense>
      case 'live': return <Suspense fallback={wait}><Live spec={spec as Specs['live']} fail={fail} /></Suspense>
      case 'walkthrough': return <Walkthrough spec={spec as Specs['walkthrough']} />
      case 'compare': return <Compare spec={spec as Specs['compare']} />
      case 'chart': return asTable ? <ChartTable spec={spec as Specs['chart']} /> : <Chart spec={spec as Specs['chart']} />
      case 'stats': return <Stats spec={spec as Specs['stats']} />
      case 'timeline': return <Timeline spec={spec as Specs['timeline']} />
      case 'steps': return <Steps spec={spec as Specs['steps']} />
      case 'changemap': return <Changemap files={files} />
      case 'callout': return <Callout spec={spec as Specs['callout']} />
    }
  }
  const tools = (
    <span className="vb-acts" role="toolbar" aria-label="Actions on this visual">
      {kind === 'chart' && <Tool icon={asTable ? 'chart' : 'table2'} label={asTable ? 'Show as chart' : 'Show as table'} onClick={() => setAsTable(!asTable)} />}
      <Tool icon={expanded ? 'shrink' : 'expand'} label={expanded ? 'Close' : 'Expand'} title={expanded ? 'Back to the chat (Esc)' : 'Show it large'} onClick={() => setExpanded(!expanded)} />
      {scope.session && <Tool icon="comment" label="Comment" pressed={commenting} title="Click a part to pin a comment on it; it is sent to this session" onClick={() => setCommenting(!commenting)} />}
      <Tool icon="ask" label="Ask Claude" title="Starts a question about the selected part (or the whole visual) in the chat box" onClick={() => prefillChat(aboutAsk(title, selected ? parts.get(selected)?.label ?? null : null), scope.session)} />
      <Tool icon="source" label={showSource ? 'Hide source' : 'Show source'} expanded={showSource} onClick={() => setShowSource(!showSource)} />
      <CopyButton text={source} />
    </span>
  )
  const from = kind === 'changemap' && (spec as Specs['changemap']).from && review ? `From the review "${review.title}"` : null
  return (
    <CardContext.Provider value={card}>
      {expanded && <div className="vb-backdrop" onClick={() => setExpanded(false)} />}
      <figure ref={root} tabIndex={-1} className={`vb of-${kind}${expanded ? ' expanded' : ''}${drawer ? ' with-drawer' : ''}${commenting ? ' commenting' : ''}`} aria-label={`${KIND_NAME[kind]}: ${title}`} onKeyDown={onKey}>
        {/* A callout is its own heading: its buttons sit in its corner. */}
        {kind === 'callout' ? <div className="vb-corner">{tools}</div> : (
          <figcaption className="vb-head">
            <span className="vb-badge" aria-hidden="true"><VbIcon name={kind} /></span>
            <span className="vb-heading"><span className="vb-title">{title}</span><span className="vb-sub">{head.sub ?? from ?? (head.title ? KIND_NAME[kind] : 'Drawn by Signoff from what Claude described')}</span></span>
            <span className="grow" />
            {tools}
          </figcaption>
        )}
        {(used.length > 0 || compare) && (
          <div className="vb-legend-bar">
            {compare && (
              <span className="vb-seg" role="group" aria-label="Which state to show">
                {([['before', compare.before], ['after', compare.after], ['both', 'Both']] as const).map(([v, label]) => <button type="button" key={v} className={view === v ? 'on' : ''} aria-pressed={view === v} onClick={() => setView(v)}>{label}</button>)}
              </span>
            )}
            {used.map((s) => (
              <button type="button" key={s} className={`vb-st st-${s} chip${filter === s ? ' on' : ''}`} aria-pressed={filter === s} title={`${STATUS[s].says}. Click to show only these.`} onClick={() => setFilter(filter === s ? null : s)}>
                <VbIcon name={STATUS[s].icon} />{STATUS[s].word}<span className="vb-st-n">{list.filter((p) => p.info.status === s).length}</span>
              </button>
            ))}
            {filter && <button type="button" className="link" onClick={() => setFilter(null)}>Show all</button>}
          </div>
        )}
        <div className="vb-main">
          <div className="vb-body">{body()}</div>
          {drawer && <Drawer visual={visual} comments={comments} />}
        </div>
        {showSource && <Source kind={kind} source={source} />}
        {(cited.length > 0 || comments.length > 0 || list.some(hasDetails)) && (
          <div className="vb-foot">
            {cited.length > 0 && <span className={'vb-verified' + (answers && verified === cited.length ? ' all' : '')} title="Each cited file:line is checked by the app: the file, the line, and the name near it">{answers ? `Verified ${verified} of ${cited.length} refs` : 'Checking refs…'}</span>}
            {comments.length > 0 && <button type="button" className="link" onClick={() => { setSelected(comments[0].anchor.part || WHOLE); setCommenting(false) }}>{comments.length} comment{comments.length === 1 ? '' : 's'}</button>}
            <span className="grow" />
            {list.some(hasDetails) && <span className="vb-hint">Click a part for details · arrow keys move</span>}
          </div>
        )}
      </figure>
    </CardContext.Provider>
  )
}

function Broken({ kind, source, problems }: { kind: VisualKind; source: string; problems: string[] }): React.JSX.Element {
  const scope = useVisualScope()
  const [showSource, setShowSource] = useState(true)
  return (
    <div className="vb vb-broken" role="group" aria-label={`A ${kind} block that could not be drawn`}>
      <div className="vb-broken-head"><VbIcon name="alert" /><b>This {kind} block could not be drawn</b></div>
      <ul className="vb-problems">{problems.map((p) => <li key={p}>{p}</li>)}</ul>
      <div className="vb-broken-acts">
        <button type="button" className="sm" title="Puts a short request in the chat box; you send it" onClick={() => prefillChat(fixAsk(kind, scope.place, problems), scope.session)}>Ask Claude to fix</button>
        <button type="button" className="ghost sm" aria-expanded={showSource} onClick={() => setShowSource(!showSource)}>{showSource ? 'Hide source' : 'Show source'}</button>
        <CopyButton text={source} />
      </div>
      {showSource && <Source kind={kind} source={source} />}
    </div>
  )
}
