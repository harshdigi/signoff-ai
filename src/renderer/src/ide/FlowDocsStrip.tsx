// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { useEffect, useState } from 'react'
import type { FlowDocsRun } from '../../../shared/flow-docs-run'
import { errText } from './types'

const projectName = (path: string): string => path.split('/').filter(Boolean).pop() ?? path

// Flow docs in one strip under the title bar: the offer, the progress with Stop, the one choice, and the end.
// offer: this project has none yet and a session here has finished its first piece of work.
export function FlowDocsStrip({ offer, notNow, openDoc }: { offer: boolean; notNow: () => void; openDoc: (rel: string) => void }): React.JSX.Element | null {
  const [run, setRun] = useState<FlowDocsRun | null>(null)
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => {
    void window.api.flows.run().then(setRun)
    return window.api.flows.onRun((r) => { setErr(null); setRun(r) })
  }, [])
  const act = (p: Promise<unknown>): void => void p.catch((e: unknown) => setErr(errText(e)))
  const start = (): void => act(window.api.flows.generate())
  if (!run) return offer ? (
    <div className="notice access-line" role="status">
      <span><b>Want docs of how this project works?</b> Claude writes them in the background, into a Claude Docs folder here, and every session reads them. It only reads your code, and it uses your Claude plan.</span>
      {err && <span className="err">{err}</span>}
      <span className="grow" />
      <button className="primary" onClick={start}>Write flow docs</button>
      <button title="Settings → Claude's toolbox → Flow docs has it any time" onClick={notNow}>Not now</button>
    </div>
  ) : null
  if (run.phase === 'choose') return <ChooseFlows key={run.folder} run={run} err={err} write={(slugs) => act(window.api.flows.write(slugs))} />
  const stop = <button onClick={() => act(window.api.flows.stop())}>Stop</button>
  const hide = <button onClick={() => act(window.api.flows.hideRun())}>Hide</button>
  const now = run.chosen[run.written.length + run.notWritten.length]
  const missed = run.notWritten.map((n) => `${n.name}: ${n.why}`).join('\n')
  return (
    <div className="notice access-line" role="status">
      <b>Flow docs for {projectName(run.folder)}</b>
      {run.phase === 'finding' && <span>Finding the main flows… You can keep working.</span>}
      {run.phase === 'writing' && <span>Writing {Math.min(run.written.length + run.notWritten.length + 1, run.chosen.length)} of {run.chosen.length}{now ? `: ${now.name}` : ''}… You can keep working.</span>}
      {run.phase === 'done' && <span title={missed}>{run.written.length} written into Claude Docs.{run.notWritten.length > 0 && ` ${run.notWritten.length} not written.`}{run.brokenLinks > 0 && ` ${run.brokenLinks} links to code need a look: Settings → Flow docs → Check links.`}</span>}
      {run.phase === 'stopped' && <span>Stopped.{run.written.length > 0 && ` The ${run.written.length} already written stay.`}</span>}
      {run.phase === 'failed' && <span className="err">{run.problem}</span>}
      {err && <span className="err">{err}</span>}
      <span className="grow" />
      {run.phase === 'done' && <button className="primary" onClick={() => openDoc('CLAUDE.md')}>Open</button>}
      {run.phase === 'failed' && <button onClick={start}>Try again</button>}
      {run.phase === 'finding' || run.phase === 'writing' ? stop : hide}
    </div>
  )
}

// One line until you want to choose: the list can be long, and it must not push your work down (SIGNOFF-82).
function ChooseFlows({ run, err, write }: { run: FlowDocsRun; err: string | null; write: (slugs: string[]) => void }): React.JSX.Element {
  const [choosing, setChoosing] = useState(false)
  const cancel = (): void => void window.api.flows.stop()
  const count = run.flows.length
  return (
    <div className="notice access-line" role="status">
      <span><b>{count === 1 ? '1 flow' : `${count} flows`} found in {projectName(run.folder)}.</b> Claude writes one doc for each, in the background. More docs use more of your Claude plan.</span>
      {err && <span className="err">{err}</span>}
      <span className="grow" />
      <button className="primary" onClick={() => setChoosing(true)}>Choose…</button>
      <button onClick={cancel}>Cancel</button>
      {choosing && <FlowChoice run={run} write={(slugs) => { setChoosing(false); write(slugs) }} close={() => setChoosing(false)} />}
    </div>
  )
}

function FlowChoice({ run, write, close }: { run: FlowDocsRun; write: (slugs: string[]) => void; close: () => void }): React.JSX.Element {
  const [picked, setPicked] = useState(() => new Set(run.flows.map((f) => f.slug)))
  const flip = (slug: string): void => setPicked((p) => { const next = new Set(p); if (!next.delete(slug)) next.add(slug); return next })
  const all = picked.size === run.flows.length
  return (
    <div className="overlay" onKeyDown={(e) => { if (e.key === 'Escape') close() }}>
      <div className="dialog flow-choice" role="dialog" aria-modal="true" aria-label="Which flows to document">
        <h3>Which flows of {projectName(run.folder)} should be documented?</h3>
        <button className="link" autoFocus onClick={() => setPicked(new Set(all ? [] : run.flows.map((f) => f.slug)))}>{all ? 'Select none' : 'Select all'}</button>
        <div className="flow-choice-list">
          {run.flows.map((f) => (
            <label key={f.slug}><input type="checkbox" checked={picked.has(f.slug)} onChange={() => flip(f.slug)} /><span><b>{f.name}</b><span className="meta">{f.covers}</span></span></label>
          ))}
        </div>
        <div className="bar">
          <span className="meta grow">{picked.size} of {run.flows.length} selected</span>
          <button onClick={close}>Back</button>
          <button className="primary" disabled={!picked.size} onClick={() => write([...picked])}>Write {picked.size} {picked.size === 1 ? 'doc' : 'docs'}</button>
        </div>
      </div>
    </div>
  )
}
