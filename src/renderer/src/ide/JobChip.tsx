// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { BoardState, Session } from '../board/types'
import { ConfirmAct } from '../components/ConfirmAct'
import { Chev, Icon } from './icons'
import { CHIP_SHORTS, chipCard, chipLabel, chipText, chipTitle, fitShort, panelOf, STATE_CHIP, type JobStrip, type StateChip } from './job-view'
import { Menu } from './Menu'
import { errText } from './types'
import { useJob } from './use-job'

// Job chip (a session's tab row, SIGNOFF-62): the factory job of this session's ticket, on the lead's page and its
// team's. One chip, no row of its own, on any tab.
// - Says the setup, how far the job is and where; its look and icon say the state (job-view.ts STATE_CHIP).
// - Waiting for you: a click opens the card. Any other state: a click opens the panel (the stages, what it waits
//   for, Stop, Resume). While it waits for you the arrow beside it opens the panel.
// - A narrow row: the chip shortens before the row takes another line (fitShort).
// - The app works the stage out; this only shows it. Nothing starts by itself.
type Props = { s: Session; b: BoardState; open: (session: string) => void; openDecisions: () => void; row: React.RefObject<HTMLElement | null> }

// A state as an icon and its word, in the status chip's look.
function StateTag({ chip }: { chip: StateChip }): React.JSX.Element {
  return <span className={'status-chip ' + chip.kind}><Icon name={chip.icon} /><span className="status-word">{chip.word}</span></span>
}

export default function JobChip({ s, b, open, openDecisions, row }: Props): React.JSX.Element | null {
  const { job, error, reload } = useJob(s, b)
  const chip = useRef<HTMLButtonElement>(null)
  const arrow = useRef<HTMLButtonElement>(null)
  // Every form is drawn; data-short picks the one shown. Set here, not by React: the row is measured with each.
  const fit = (): void => {
    const [el, tabs] = [chip.current, row.current]
    if (!el || !tabs) return
    el.dataset.short = String(fitShort((short) => { el.dataset.short = String(short); return tabs.getBoundingClientRect().height }))
  }
  // After every draw: the tabs' counts and the other chips change the room.
  useLayoutEffect(fit)
  // And when the room changes without a draw:
  // - the page around the row gets wider or narrower: fitted at once, before it is painted;
  // - the row takes another line (a chip beside this one arrived): fitted on the next frame, outside the observer,
  //   since fitting changes the row's own height.
  useEffect(() => {
    const tabs = row.current
    if (!tabs?.parentElement) return
    const watch = new ResizeObserver((seen) => { for (const e of seen) if (e.target === tabs) requestAnimationFrame(fit); else fit() })
    watch.observe(tabs)
    watch.observe(tabs.parentElement)
    return () => watch.disconnect()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- fit reads refs only
  }, [row])
  if (!job) return error ? <span className="err" title={error}>Job: could not be read</span> : null
  const state = STATE_CHIP[job.state]
  const card = chipCard(job)
  // The card is its poster's: the lead's as a rule, the setup session's for a gate card. On another session's page
  // the link opens that session first.
  const poster = b.decisions.find((d) => d.id === job.waits?.card)?.session ?? job.lead.session
  const openCard = (): void => (s.id === poster ? openDecisions() : open(poster))
  const look = `status-chip job-chip ${state.kind}`
  return (
    <Menu className="job" align="right" panelClass="job-menu" closeOnPick={false} trigger={({ toggle, open: shown }) => (
      <>
        <button ref={chip} className={look} title={chipTitle(job)} aria-label={chipLabel(job)} aria-haspopup={card ? undefined : 'dialog'} aria-expanded={card ? undefined : shown} onClick={card ? openCard : toggle}>
          <Icon name={state.icon} />
          {CHIP_SHORTS.map((short) => <span key={short} className="job-chip-text" data-form={short}>{chipText(job, short)}</span>)}
          {!card && <Chev open />}
        </button>
        {card && <button ref={arrow} className={`${look} job-chip-more`} title="The job's stages, and Stop" aria-label={`Job ${job.id}: show the stages`} aria-haspopup="dialog" aria-expanded={shown} onClick={toggle}><Chev open /></button>}
        {/* The last read failed: the chip shows the job as it was last read, and says so. The reason is in the panel too. */}
        {error && <span className="err job-stale" title={error}>not updated</span>}
      </>
    )}>
      {(close) => <JobPanel job={job} error={error} reload={reload} openCard={() => { close(); openCard() }} back={() => (card ? arrow : chip).current?.focus()} />}
    </Menu>
  )
}

// The panel under the chip: the job top to bottom. Focus moves into it when it opens; Escape gives it back to the
// button that opened it (back).
function JobPanel({ job, error, reload, openCard, back }: { job: JobStrip; error: string | null; reload: () => void; openCard: () => void; back: () => void }): React.JSX.Element {
  const [err, setErr] = useState<string | null>(null)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => box.current?.focus(), [])
  const p = panelOf(job)
  const resume = (): void => {
    setErr(null)
    void Promise.all(job.notRunning.map((x) => window.api.chat.restart(x.session))).then(reload, (e: unknown) => setErr(errText(e)))
  }
  return (
    <div ref={box} className="job-panel" role="dialog" aria-label={`Job ${p.id}`} tabIndex={-1} onKeyDown={(e) => { if (e.key === 'Escape') back() }}>
      <div className="job-panel-head"><b>{p.setup}</b><span className="meta">{p.id}</span><span className="grow" /><StateTag chip={p.state} /></div>
      <div className="meta">{p.lead}</div>
      <ol className="job-stages" aria-label="Stages">
        {p.stages.map((st) => (
          <li key={st.n} className={`job-stage ${st.status.replace(' ', '-')}`} title={st.needs} aria-current={st.status === 'current' ? 'step' : undefined}>
            <span className="job-stage-name">{st.n}. {st.name}</span><span className="grow" />
            {st.chip ? <StateTag chip={st.chip} /> : <span className="meta">{st.word}</span>}
          </li>
        ))}
      </ol>
      {p.paused && <p className="job-waits">{p.paused}</p>}
      {p.waits && <p className="job-waits">{p.waits}</p>}
      {p.missing.length > 0 && <ul className="job-missing">{p.missing.map((line) => <li key={line}>{line}</li>)}</ul>}
      {p.card && <button className="link" onClick={openCard}>Open the card</button>}
      {p.risk && <div className="meta job-risk">{p.risk}</div>}
      {p.lenses && <div className="meta">{p.lenses}</div>}
      {(err || error) && <div className="err">{err ?? error}</div>}
      {(p.canStop || p.canResume) && (
        <div className="job-panel-foot">
          {p.canStop && <ConfirmAct label="Stop job" title="Stop this job. Its sessions keep running; the stages are no longer tracked." ask="Stop the job?" yes="Stop" no="Keep" className="sm" run={() => window.api.job.stop(job.id).then(reload)} />}
          <span className="grow" />
          {p.canResume && <button className="sm primary" title="Start these sessions again with their conversations. This uses tokens." onClick={resume}>Resume</button>}
        </div>
      )}
    </div>
  )
}
