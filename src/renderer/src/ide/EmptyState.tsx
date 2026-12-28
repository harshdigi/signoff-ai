// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { markSplit } from './display'

// Empty states in the "Sign Here" stationery: a small drawing (a sheet, a flag, a sign line, a stamp), a title with
// one word under the highlighter swipe, one grey line, and at most one action. Drawn inline: no image files.
// Colours come from the tokens, so every drawing follows light and dark.

// A title with its swipe (display.ts markSplit).
export function Display({ text, mark }: { text: string; mark?: string }): React.JSX.Element {
  const [before, marked, after] = markSplit(text, mark)
  return <>{before}<span className="swipe">{marked}</span>{after}</>
}

const sheet = { fill: 'var(--sheet)', stroke: 'var(--line-strong)', strokeWidth: 1.5 }
const rule = { stroke: 'var(--line-strong)', strokeWidth: 2 }
const ART = {
  // Needs you, nothing waiting: the tray, a signed sheet, the green stamp.
  signed: (
    <>
      <path d="M22 70h106l-8 22H30z" fill="var(--raise)" stroke="var(--line-strong)" strokeWidth="1.5" />
      <g transform="rotate(-5 75 45)"><rect x="44" y="12" width="62" height="64" rx="5" {...sheet} /><path d="M54 26h42M54 35h34M54 44h40" {...rule} /><path d="M54 63c4-7 6-9 8-8s-4 9-1 9 5-7 8-7-2 6 1 6 9-5 16-5" stroke="var(--ink)" strokeWidth="1.6" /></g>
      <g transform="rotate(-12 108 56)" stroke="var(--ok)"><circle cx="108" cy="56" r="17" strokeWidth="2.5" fill="var(--ok-tint)" /><circle cx="108" cy="56" r="21.5" strokeWidth="1" /><path d="M100 56.5l5.5 5.5L117 50" strokeWidth="3.2" /></g>
    </>
  ),
  // Sessions, none yet: a blank sheet with its sign line, the flag on its edge, a pen.
  start: (
    <>
      <g transform="rotate(4 75 52)"><rect x="40" y="10" width="68" height="84" rx="5" {...sheet} /><path d="M52 28h44M52 38h36M52 48h40" stroke="var(--line)" strokeWidth="2" /><path d="M52 78h44" stroke="var(--line-strong)" strokeWidth="1.5" strokeDasharray="3 4" /><path d="M52 68l5 5M57 68l-5 5" stroke="var(--brand-ink)" strokeWidth="2" /></g>
      <path d="M14 62h22l7 9-7 9H14z" fill="var(--brand)" stroke="var(--brand-edge)" strokeWidth="1.2" />
      <path d="M118 76l18-44 7 3-18 44-8 5z" fill="var(--accent-tint)" stroke="var(--accent)" strokeWidth="1.8" /><path d="M133 38l7 3" stroke="var(--accent)" strokeWidth="1.8" />
    </>
  ),
  // Files, no folder: an open folder with one flagged sheet in it.
  files: (
    <>
      <g transform="rotate(-4 78 40)"><rect x="52" y="10" width="52" height="60" rx="5" {...sheet} /><path d="M61 24h34M61 33h26M61 42h30" {...rule} /></g>
      <path d="M104 26h18l6 8-6 8h-18z" fill="var(--brand)" stroke="var(--brand-edge)" strokeWidth="1.2" />
      <path d="M26 46a5 5 0 0 1 5-5h22l8 9h58a5 5 0 0 1 5 5v33a5 5 0 0 1-5 5H31a5 5 0 0 1-5-5z" fill="var(--raise)" stroke="var(--line-strong)" strokeWidth="1.5" />
      <path d="M40 78h70" stroke="var(--line-strong)" strokeWidth="1.5" strokeDasharray="3 4" />
    </>
  ),
  // Search: a sheet with one line under the highlighter, and a lens.
  search: (
    <>
      <g transform="rotate(-3 66 52)"><rect x="34" y="10" width="68" height="84" rx="5" {...sheet} /><rect x="44" y="40" width="40" height="10" rx="2" fill="var(--mark)" /><path d="M46 28h44M46 45h36M46 62h40M46 74h28" {...rule} /></g>
      <circle cx="104" cy="58" r="17" fill="var(--accent-tint)" stroke="var(--accent)" strokeWidth="2.2" /><path d="M116.500 70.500L131 85" stroke="var(--accent)" strokeWidth="3.4" />
    </>
  ),
  // Changes, none: two sheets, the top one with an added and a removed line and its sign line.
  changes: (
    <>
      <g transform="rotate(6 84 50)"><rect x="52" y="12" width="64" height="80" rx="5" fill="var(--raise)" stroke="var(--line-strong)" strokeWidth="1.5" /></g>
      <g transform="rotate(-3 70 52)"><rect x="36" y="10" width="66" height="84" rx="5" {...sheet} /><path d="M46 26h40" {...rule} /><path d="M46 37h46" stroke="var(--ok)" strokeWidth="2.4" /><path d="M46 48h34" stroke="var(--bad)" strokeWidth="2.4" /><path d="M46 59h42" {...rule} /><path d="M46 80h46" stroke="var(--line-strong)" strokeWidth="1.5" strokeDasharray="3 4" /><path d="M46 70l5 5M51 70l-5 5" stroke="var(--brand-ink)" strokeWidth="2" /></g>
      <path d="M8 34h20l6 8-6 8H8z" fill="var(--brand)" stroke="var(--brand-edge)" strokeWidth="1.2" />
    </>
  )
} as const
export type EmptyArt = keyof typeof ART

// compact: for a side view (a narrow column); otherwise a page.
export function EmptyState({ art, title, mark, compact = false, action, children }: {
  art: EmptyArt; title: string; mark?: string; compact?: boolean
  action?: { label: string; run: () => void }
  children?: React.ReactNode
}): React.JSX.Element {
  return (
    <div className={'empty-state' + (compact ? ' compact' : '')}>
      <svg viewBox="0 0 150 104" fill="none" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{ART[art]}</svg>
      <h4 className="display"><Display text={title} mark={mark} /></h4>
      {children && <p>{children}</p>}
      {action && <button className="primary" onClick={action.run}>{action.label}</button>}
    </div>
  )
}
