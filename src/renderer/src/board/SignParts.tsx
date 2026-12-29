// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { Icon } from '../ide/icons'
import { stampWhen, type Stamp, type StampKind, type Tagged } from './sign-off'

// The three marks of the "Sign Here" look, shared by every card (styles: ide.css, "Sign Here: flag, sign line, stamp").
// - Flag: the marigold tab on a card that waits on you. It always carries a word.
// - Sign line: the dashed line a card ends in. Open: "✗ your sign-off goes here". Settled: who, when and the stamp.
// - Stamp: what a settled card was settled as; the word says it again, so colour is never the only signal.

export function Flag({ children }: { children: React.ReactNode }): React.JSX.Element {
  return <span className="flag card-flag">{children}</span>
}

const STAMP_ICON: Record<StampKind, 'check' | 'close' | 'spark'> = { signed: 'check', declined: 'close', claude: 'spark' }

// land: the card was signed while on screen, so the stamp lands once (320 ms; off under reduced motion).
// label: what a screen reader says; left out: the word, who and when.
export function StampMark({ stamp, land = false, label }: { stamp: Stamp; land?: boolean; label?: string }): React.JSX.Element {
  const when = stampWhen(stamp.at)
  return (
    <span className={`stamp ${stamp.kind}${land ? ' land' : ''}`} role="img" aria-label={label ?? `${stamp.word} by ${stamp.who}${when ? `, ${when}` : ''}`}>
      <Icon name={STAMP_ICON[stamp.kind]} />{stamp.word}
    </span>
  )
}

// The pen stroke on a signed line. Decorative: the words beside it say who signed.
const SCRIBBLE = 'M3 22c5-12 9-18 12-16s-7 17-3 17 8-13 12-13-3 11 1 11 7-8 10-8-2 8 2 8 9-10 13-10-4 10 1 10 12-9 20-11 26-3 73-4'

// stamp null: still open. hint: what to do to sign (open cards only).
export function SignLine({ stamp, land = false, hint = 'your sign-off goes here' }: { stamp: Stamp | null; land?: boolean; hint?: string }): React.JSX.Element {
  if (!stamp) return <div className="sign-line"><span className="sign-x" aria-hidden="true">✗</span><span className="sign-hint">{hint}</span></div>
  const when = stampWhen(stamp.at)
  return (
    <div className={`sign-line signed ${stamp.kind}${land ? ' land' : ''}`}>
      <span className="sign-x" aria-hidden="true">✗</span>
      {stamp.kind === 'signed' && <svg className="scribble" viewBox="0 0 150 30" aria-hidden="true"><path d={SCRIBBLE} pathLength={1} /></svg>}
      <span className="sign-by" title={stamp.at ?? undefined}>{stamp.who}{when ? ` · ${when}` : ''}</span>
      <span className="grow" />
      <StampMark stamp={stamp} land={land} />
    </div>
  )
}

// A settled card folded to one line: a small round seal. none: withdrawn (not signed by anyone).
const SEAL: Record<StampKind | 'none', [string, string]> = { signed: ['✓', 'Signed off'], declined: ['✗', 'Declined'], claude: ['C', 'Claude decided'], none: ['–', 'Withdrawn'] }
export function Seal({ kind }: { kind: StampKind | 'none' }): React.JSX.Element {
  return <span className={'seal ' + kind} role="img" aria-label={SEAL[kind][1]} title={SEAL[kind][1]}>{SEAL[kind][0]}</span>
}

// "Verified" / "Inferred" before a context line that carries the tag (sign-off.ts tagged).
export function PointTag({ t }: { t: Tagged }): React.JSX.Element | null {
  if (!t.tag) return null
  return <span className={'point-tag ' + t.tag} title={t.tag === 'verified' ? `Checked: ${t.source}` : 'Not checked against the code or a test'}>{t.tag === 'verified' ? 'Verified' : 'Inferred'}</span>
}

// The stamp's rough ink edge, defined once for the window (App.tsx). Without it stamps still draw, with clean edges.
export function StampInk(): React.JSX.Element {
  return (
    <svg className="stamp-ink" width="0" height="0" aria-hidden="true">
      <filter id="stamp-ink" x="-5%" y="-10%" width="110%" height="120%">
        <feTurbulence type="fractalNoise" baseFrequency=".9" numOctaves="2" seed="7" result="n" />
        <feDisplacementMap in="SourceGraphic" in2="n" scale="1.4" />
      </filter>
    </svg>
  )
}
