// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { useEffect, useState } from 'react'
import { openCode } from './code-ref'
import { runDelay, runStep, RUN_START, type Caption, type RunAction, type RunState } from './map-run'

// Map β Run (SIGNOFF-51): the caption bar under the canvas while a path or walkthrough plays.
// - Play / Pause / Step / Back / Restart and a 1× / 2× speed; one step every RUN_STEP_MS at 1×.
// - The page owns which step is shown (at): it moves the token and the view; this bar only drives it.
// - Reduced motion (the system setting): steps still advance, the page places the token instead of moving it.
// - The page keys this bar by the chosen path, so picking another path starts it afresh.
type Props = {
  title: string; choices: { id: string; name: string }[]; chosen: string; choose: (id: string) => void
  captions: Caption[]; top: string; onAt: (at: number) => void; close: () => void
}
export default function MapRun({ title, choices, chosen, choose, captions, top, onAt, close }: Props): React.JSX.Element {
  const [run, setRun] = useState<RunState>(RUN_START)
  const press = (a: RunAction): void => setRun((s) => runStep(s, a, captions.length))
  useEffect(() => { onAt(run.at) }, [run.at, chosen, captions.length]) // eslint-disable-line react-hooks/exhaustive-deps -- onAt changes every render
  useEffect(() => {
    if (!run.playing) return
    const t = setTimeout(() => setRun((s) => runStep(s, 'tick', captions.length)), runDelay(run))
    return () => clearTimeout(t)
  }, [run, captions.length])
  const c = captions[run.at]
  return (
    <div className="map-run run-card" role="region" aria-label="Run">
      <div className="map-run-bar">
        <b>{title}</b>
        {choices.length > 1 && (
          <select aria-label="Path" value={chosen} onChange={(e) => choose(e.target.value)}>
            {choices.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          </select>
        )}
        <span className="map-run-ctl">
          <button className="sm" onClick={() => press('restart')} title="Back to the first step">Restart</button>
          <button className="sm" onClick={() => press('back')} disabled={run.at === 0} title="One step back">Back</button>
          {run.playing ? <button className="sm" onClick={() => press('pause')}>Pause</button> : <button className="sm" onClick={() => press('play')}>Play</button>}
          <button className="sm" onClick={() => press('step')} disabled={run.at >= captions.length - 1} title="One step on">Step</button>
          <button className="sm" onClick={() => press('speed')} title="Speed">{run.speed}×</button>
        </span>
        <span className="meta">{captions.length ? `${run.at + 1} / ${captions.length}` : 'nothing to run'}</span>
        <button className="row-act" aria-label="Close Run" onClick={close}>✕</button>
      </div>
      {c && (
        <div className="map-run-caption" aria-live="polite">
          <div><span className="meta">{c.title}</span> <b>{c.text}</b> {c.ai && <AiMark c={c.ai} />}</div>
          {c.who.length > 0 && <div className="meta">Triggered by: {c.who.join(' · ')}</div>}
          {c.effects.length > 0 && <div className="meta">Then: {c.effects.join(' · ')}</div>}
          {c.at && <button className="link meta" onClick={() => openCode({ root: top, path: c.at!.file, line: c.at!.line })}>{c.at.file}:{c.at.line}</button>}
        </div>
      )}
    </div>
  )
}

// The mark on text Claude wrote: checked when every cite it gave holds the item's symbol.
export function AiMark({ c }: { c: { checked: boolean; cites: string[]; failed: string[] } }): React.JSX.Element {
  const tip = c.checked ? `Every cite holds what it names: ${c.cites.join(', ')}` : `Not found at: ${c.failed.join(', ')}`
  return <span className={`map-ai${c.checked ? '' : ' unchecked'}`} title={tip}>written by Claude · {c.checked ? 'checked' : 'unchecked'}</span>
}
