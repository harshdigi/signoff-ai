// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { useEffect, useState } from 'react'
import type { RefCheck } from '../../../shared/visual-blocks'
import { VbIcon } from './vb-icons'

// Small parts several blocks share.

// What the app found for a cited file:line. The reason is in the tooltip. Same look as a decision card's tags.
export function RefTag({ check }: { check: RefCheck | null | undefined }): React.JSX.Element | null {
  if (!check) return null
  const ok = check.state === 'verified'
  return <span className={'vb-tag ' + (ok ? 'verified' : 'unchecked')} title={check.why}>{ok ? 'Verified' : 'Not checked'}</span>
}

export function CopyButton({ text }: { text: string }): React.JSX.Element {
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (!copied) return
    const t = setTimeout(() => setCopied(false), 1400)
    return () => clearTimeout(t)
  }, [copied])
  return <button type="button" className="ghost sm" onClick={() => void navigator.clipboard.writeText(text).then(() => setCopied(true))}>{copied ? 'Copied' : 'Copy'}</button>
}

// Back / Play / Next for a block with ordered steps (flow, walkthrough), its step dots and the step's caption.
// - Play moves on every PLAY_MS and stops at the last step; pressed there, it starts again from the first.
// - Left and right arrow keys step too, while the controls have the keyboard.
// - A wide block shows every caption as a list beside the picture (the current one lit); a narrow one, only the
//   current caption under it (assets/visuals.css picks by the block's width).
export const PLAY_MS = 2600
// onPick: a click on a listed step also selects the part it is about (the drawer shows its details).
export function StepPlayer({ captions, index, onIndex, what, onPick }: { captions: string[]; index: number; onIndex: (i: number) => void; what: string; onPick?: (i: number) => void }): React.JSX.Element {
  const [playing, setPlaying] = useState(false)
  const count = captions.length
  const last = index >= count - 1
  const running = playing && !last
  useEffect(() => {
    if (!running) return
    const t = setTimeout(() => onIndex(index + 1), PLAY_MS)
    return () => clearTimeout(t)
  }, [running, index, onIndex])
  const go = (i: number): void => {
    setPlaying(false)
    onIndex(Math.max(0, Math.min(count - 1, i)))
  }
  const play = (): void => {
    if (last) onIndex(0)
    setPlaying(last || !running)
  }
  return (
    <div className="vb-player" role="group" aria-label={`Steps of ${what}`}
      onKeyDown={(e) => { if (e.key === 'ArrowRight') go(index + 1); else if (e.key === 'ArrowLeft') go(index - 1) }}>
      <div className="vb-player-bar">
        <button type="button" className="ghost vb-icon-btn" aria-label="Previous step" title="Previous step" disabled={index <= 0} onClick={() => go(index - 1)}><VbIcon name="back" /></button>
        <button type="button" className="sm vb-play" onClick={play}><VbIcon name={running ? 'pause' : last ? 'again' : 'play'} />{running ? 'Pause' : last ? 'Replay' : 'Play'}</button>
        <button type="button" className="ghost vb-icon-btn" aria-label="Next step" title="Next step" disabled={last} onClick={() => go(index + 1)}><VbIcon name="next" /></button>
        <span className="vb-dots">
          {Array.from({ length: count }, (_, i) => <button type="button" key={i} className={'vb-dot' + (i === index ? ' on' : i < index ? ' seen' : '')} aria-label={`Step ${i + 1}`} aria-current={i === index ? 'step' : undefined} onClick={() => go(i)} />)}
        </span>
        <span className="vb-count">Step {index + 1} of {count}</span>
      </div>
      <p className="vb-caption" aria-live="polite"><span className="vb-step-n now" aria-hidden="true">{index + 1}</span><span>{captions[index]}</span></p>
      <ol className="vb-step-list">
        {captions.map((say, i) => (
          <li key={i}><button type="button" className={i === index ? 'on' : ''} aria-current={i === index ? 'step' : undefined} onClick={() => { go(i); onPick?.(i) }}><span className={'vb-step-n' + (i === index ? ' now' : i < index ? ' seen' : '')} aria-hidden="true">{i + 1}</span><span>{say}</span></button></li>
        ))}
      </ol>
    </div>
  )
}
