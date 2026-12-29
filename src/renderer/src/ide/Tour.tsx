// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { keys } from './platform'
import { useEffect, useRef, useState } from 'react'
import type { BoardState } from '../board/types'
import { errText } from './types'
import type { Layout } from './simple-layout'
import { Display } from './EmptyState'
import { StampMark } from '../board/SignParts'
import {
  cardPlace, findTarget, FIRST_MESSAGE, firstRun, LAST_STEP, reopen, stepTargets, stepText, TOUR_CLOSED, TOUR_STEPS, tourKey, tourStep,
  type Rect, type TourAction, type TourState
} from './tour-flow'

// The first-run walkthrough: where it is, what each step does on screen, and when a step is done by itself.
// - Session: opens a new session with the first message typed in; done when you press Send.
// - Watch: done when that session reaches Done or idle (after it was seen working), or on Next.
// - Decision / Review: a sample is posted on entry and removed on leaving the step (tour:clear).
type Deps = {
  board: BoardState | null; folder: string | null; chatId: string | null; setupOk: boolean | null; refresh: () => void
  layout: Layout // Simple or Pro: only a step's words differ (stepText)
  openNewSession: () => void; prefill: (text: string) => void; showSessions: () => void; openDecisions: () => void
}
export type Tour = {
  state: TourState; atSetup: boolean; press: (a: TourAction) => void
  targets: string[]; text: string[]; error: string | null
}

export function useTour(d: Deps): Tour {
  const deps = useRef(d)
  useEffect(() => { deps.current = d })
  const [state, setState] = useState<TourState>(TOUR_CLOSED)
  const [error, setError] = useState<string | null>(null)
  const [ids, setIds] = useState<{ decision: string | null; review: string | null }>({ decision: null, review: null })
  const press = (a: TourAction): void => {
    setError(null)
    setState((s) => tourStep(s, a))
  }
  const step = TOUR_STEPS[state.at]
  const live = state.open ? step.id : null

  // First start: once per install, after setup was checked. An interrupted tour goes on from the step it reached.
  const started = useRef(false)
  useEffect(() => {
    if (started.current || d.setupOk === null) return
    started.current = true
    void window.api.settings.get().then((s: { tourDone: boolean; tourStep: number }) => {
      const first = firstRun(s.tourDone, !!d.setupOk)
      setState(first.open && d.setupOk ? { ...first, at: Math.min(LAST_STEP, Math.max(first.at, s.tourStep)) } : first)
    })
  }, [d.setupOk])
  useEffect(() => window.api.tour.onOpen(() => setState(reopen(!!deps.current.setupOk))), [])

  // Saved: the step reached; closing marks it done and removes any sample left on the board.
  useEffect(() => {
    if (state.open) void window.api.settings.save({ tourStep: state.at })
    else if (state.finished) {
      void window.api.settings.save({ tourDone: true, tourStep: state.at })
      void window.api.tour.clear()
    }
  }, [state])

  // Keys while the tour is open (tour-flow.ts tourKey).
  useEffect(() => {
    if (!state.open) return
    const on = (e: KeyboardEvent): void => {
      const t = e.target as HTMLElement | null
      const inField = !!t && (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName))
      const a = tourKey(e.key, inField, t?.tagName === 'BUTTON')
      if (!a) return
      e.preventDefault()
      press(a)
    }
    window.addEventListener('keydown', on)
    return () => window.removeEventListener('keydown', on)
  }, [state.open])

  // Step entry: what each step opens on screen.
  const prefilled = useRef(false)
  const sawWorking = useRef(false)
  const folderAtEntry = useRef<string | null>(null)
  useEffect(() => {
    if (live === 'project') folderAtEntry.current = deps.current.folder
    if (live === 'session') { prefilled.current = false; deps.current.openNewSession() }
    if (live === 'watch') { sawWorking.current = false; deps.current.showSessions() }
    if (live !== 'decision' && live !== 'review') return
    deps.current.openDecisions()
    let current = true
    const kind = live
    const post = kind === 'decision' ? window.api.tour.postDecision() : window.api.tour.postReview()
    post.then((id) => {
      if (!current) return
      setIds((x) => ({ ...x, [kind]: id }))
      deps.current.refresh()
    }, (e: unknown) => current && setError(`Could not post the sample: ${errText(e)}`))
    return () => {
      current = false
      setError(null)
      setIds((x) => ({ ...x, [kind]: null }))
      void window.api.tour.clear()
    }
  }, [live, state.at])

  // Steps that finish by themselves.
  useEffect(() => {
    if (live === 'project' && d.folder && d.folder !== folderAtEntry.current) press('next')
    if (live === 'session' && !prefilled.current && d.chatId === null && d.folder) {
      prefilled.current = true
      d.prefill(FIRST_MESSAGE)
    } else if (live === 'session' && prefilled.current && d.chatId) press('next')
    if (live === 'watch') {
      const s = d.board?.sessions.find((x) => x.id === d.chatId)
      const status = s?.activity?.status ?? s?.state
      if (status === 'working') sawWorking.current = true
      if (sawWorking.current && (status === 'done' || status === 'idle')) press('next')
    }
    const decision = d.board?.decisions.find((x) => x.id === ids.decision)
    if (live === 'decision' && decision && decision.status !== 'open') press('next')
    const review = d.board?.reviews.find((x) => x.id === ids.review)
    if (live === 'review' && review && review.status !== 'open') press('next')
  }, [live, d.folder, d.chatId, d.board, ids]) // eslint-disable-line react-hooks/exhaustive-deps -- d.prefill changes every render

  return { state, atSetup: live === 'setup', press, targets: stepTargets(step, ids), text: stepText(step, d.layout).map(keys), error }
}

// The spotlight: everything dimmed but the target, and a short card. No target on screen: the card sits centred
// and says where to look. Clicks pass through to the app, so you can press what is lit.
// The target is found again on every animation frame while the tour is shown, so the light follows it.
export function TourOverlay({ tour }: { tour: Tour }): React.JSX.Element | null {
  const { state, targets, press, error } = tour
  const [found, setFound] = useState<{ name: string; rect: Rect } | null>(null)
  const [view, setView] = useState({ width: window.innerWidth, height: window.innerHeight })
  const shown = state.open && !tour.atSetup
  const key = targets.join('|')
  useEffect(() => {
    if (!shown) return
    let frame = 0
    const tick = (): void => {
      const next = findTarget(targets, (n) => [...document.querySelectorAll(`[data-tour="${CSS.escape(n)}"]`)].map((e) => {
        const r = e.getBoundingClientRect()
        return { top: r.top, left: r.left, width: r.width, height: r.height }
      }))
      setFound((was) => (JSON.stringify(was) === JSON.stringify(next) ? was : next))
      setView((v) => (v.width === window.innerWidth && v.height === window.innerHeight ? v : { width: window.innerWidth, height: window.innerHeight }))
      frame = requestAnimationFrame(tick)
    }
    tick()
    return () => cancelAnimationFrame(frame)
  }, [shown, key]) // eslint-disable-line react-hooks/exhaustive-deps -- targets is a new array each render; key holds it
  if (!shown) return null
  const step = TOUR_STEPS[state.at]
  const at = cardPlace(found?.rect ?? null, view)
  const last = state.at === LAST_STEP
  return (
    <div className="tour">
      {found
        ? <div className="tour-hole" style={{ top: found.rect.top - 4, left: found.rect.left - 4, width: found.rect.width + 8, height: found.rect.height + 8 }} />
        : <div className="tour-dim" />}
      <div className="tour-card run-card" role="dialog" aria-label={`Walkthrough: ${step.title}`} style={at}>
        {/* One dash per step, the ones reached in marigold; the count says the same in words. */}
        <div className="tour-steps" role="img" aria-label={`Step ${state.at + 1} of ${TOUR_STEPS.length}`}>{TOUR_STEPS.map((x, i) => <i key={x.id} className={i <= state.at ? 'on' : ''} />)}</div>
        <div className="tour-head"><h4 className="display"><Display text={step.title} /></h4>{last && <StampMark stamp={{ kind: 'signed', word: 'You are set', who: 'You', at: null }} label="You are set" land />}</div>
        <div aria-live="polite">{tour.text.map((t) => <p key={t}>{t}</p>)}</div>
        {!found && step.missing && <p className="meta">{step.missing}</p>}
        {error && <div className="err">{error}</div>}
        <div className="bar">
          {!last && <button className="sm ghost" aria-label="Skip tour" onClick={() => press('skip')}>Skip tour</button>}
          <span className="grow" />
          <span className="meta tour-count" aria-hidden="true">{state.at + 1} of {TOUR_STEPS.length}</span>
          <button className="sm" aria-label="Back one step" disabled={state.at === 0} onClick={() => press('back')}>Back</button>
          <button className="sm primary" aria-label={last ? 'Finish the walkthrough' : 'Next step'} onClick={() => press('next')}>{last ? 'Finish' : 'Next'}</button>
        </div>
      </div>
    </div>
  )
}
