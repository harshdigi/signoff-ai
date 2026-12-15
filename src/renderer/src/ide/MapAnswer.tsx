// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { openCode } from './code-ref'
import { checkedLine, citeAt, runLine, sentLine, type Asked } from './map-search'
import type { ProductModel } from './product-view'

// Claude's answer to a Map β search question, in the sidebar (SIGNOFF-51): points marked found / inferred and
// checked / unchecked, clickable cites, the places it names, the words the code never uses.
type Props = {
  asked: Asked; m: ProductModel; top: string; flowShown: boolean; digging: boolean
  showFlow: (on: boolean) => void; goPlace: (id: string) => void; close: () => void; digDeeper: () => void
}
export default function MapAnswer({ asked, m, top, flowShown, digging, showFlow, goPlace, close, digDeeper }: Props): React.JSX.Element {
  const a = asked.answer
  const cite = (c: string, failed: boolean): React.JSX.Element => {
    const at = citeAt(c)
    return <button key={c} className={`link meta${failed ? ' warnt' : ''}`} title={failed ? 'This cite did not hold what it names' : 'Open in the code'} onClick={() => at && openCode({ root: top, path: at.file, line: at.line })}>{c}</button>
  }
  const cites = (x: { cites: string[]; failed: string[] }): React.JSX.Element | null => (x.cites.length ? <div className="map-cites">{x.cites.map((c) => cite(c, x.failed.includes(c)))}</div> : null)
  const dropped = a.dropped.unknownPlaces + a.dropped.malformed
  return (
    <>
      <div className="map-sel"><b>{a.question}</b><span className="meta">{checkedLine(a)}</span><button className="row-act" aria-label="Close the answer" onClick={close}>✕</button></div>
      <div className="map-block">
        <div className="meta">{runLine(a, asked.fromStore)}</div>
        <div className="meta">{sentLine(a)}</div>
        {a.flow && <div className="row"><button className={`sm${flowShown ? ' lit' : ''}`} onClick={() => showFlow(!flowShown)}>{flowShown ? 'Back to the map' : `Show as flow (${a.flow.steps.length} steps)`}</button></div>}
      </div>
      <div className="map-block">
        <div className="map-h">Answer</div>
        {a.answer.map((p, i) => (
          <div key={i} className="map-point">
            <div>{p.text} <span className={`map-badge b-${p.basis}`}>{p.basis}</span> <span className={`map-ai${p.checked ? '' : ' unchecked'}`}>{p.checked ? 'checked' : 'unchecked'}</span></div>
            {cites(p)}
          </div>
        ))}
        {!a.answer.length && <div className="meta">Claude gave no points that could be read.</div>}
      </div>
      <div className="map-block">
        <div className="map-h">On the map ({a.places.length})</div>
        {a.places.map((p) => (
          <div key={p.id}>
            <button className="map-row" onClick={() => goPlace(p.id)}><span className="name">{m.nodes[p.id]?.name ?? p.id}</span><span className={`map-ai${p.checked ? '' : ' unchecked'}`}>{p.checked ? 'checked' : 'unchecked'}</span></button>
            {p.why && <div className="meta">{p.why}</div>}
            {cites(p)}
          </div>
        ))}
        {!a.places.length && <div className="meta">No place on the map was named.</div>}
        {dropped > 0 && <div className="warnt">Left out: {a.dropped.unknownPlaces ? `${a.dropped.unknownPlaces} place id${a.dropped.unknownPlaces === 1 ? '' : 's'} not on this map` : ''}{a.dropped.unknownPlaces && a.dropped.malformed ? ', ' : ''}{a.dropped.malformed ? `${a.dropped.malformed} malformed item${a.dropped.malformed === 1 ? '' : 's'}` : ''}.</div>}
      </div>
      {a.flow && (
        <div className="map-block">
          <div className="map-h">{a.flow.title}</div>
          {a.flow.steps.map((s, i) => (
            <div key={i} className={s.checked ? '' : 'map-unchecked'}>
              {s.condition && <div className="meta">when {s.condition}</div>}
              <button className="map-row" disabled={!s.node} onClick={() => s.node && goPlace(s.node)}><span className="name">{i + 1}. {s.label}</span><span className={`map-ai${s.checked ? '' : ' unchecked'}`}>{s.checked ? 'checked' : 'unchecked'}</span></button>
              {cites(s)}
            </div>
          ))}
        </div>
      )}
      {a.needsMoreCode.length > 0 && (
        <div className="map-block">
          <div className="map-h">Claude could not find</div>
          {a.needsMoreCode.map((t) => <div key={t} className="meta">{t}</div>)}
          {!a.deep && <div className="row"><button className="sm" disabled={digging} title="One more run that may read the code (read-only tools); uses more tokens" onClick={digDeeper}>{digging ? 'Claude is digging…' : 'Let Claude dig deeper'}</button></div>}
        </div>
      )}
      {a.notInCode.length > 0 && (
        <div className="map-block">
          <div className="map-h">Not in the code <span className="map-badge b-inferred">inferred</span></div>
          {a.notInCode.map((t) => <div key={t} className="meta">{t}</div>)}
        </div>
      )}
    </>
  )
}
