// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import type { Tokens } from '../../../shared/css-tokens'
import type { AppliedLook } from '../../../shared/look'

// A small drawing of the app under one look: the rail, session rows with their status chips, a card with its flag
// and the Approve and Decline buttons, and the status bar with its tally.
// - tokens: every token of one theme with the look's on top (look-gate.ts effectiveTokens), set on the drawing
//   itself, so each swatch has its own colours whatever the app shows.
// - A picture only: hidden from screen readers; the card around it carries the name.
const glyph = {
  flag: <path d="M3 1v10M3 2h6l-1.6 2L9 6H3" />,
  dots: <path d="M3 6h.1M6 6h.1M9 6h.1" />,
  tick: <path d="M2.5 6.5l2.2 2.2L9.5 3.5" />,
  alert: <path d="M6 2.5v4.5M6 9.2v.1" />
}
const Glyph = ({ name }: { name: keyof typeof glyph }): React.JSX.Element => <svg className="lk-glyph" viewBox="0 0 12 12">{glyph[name]}</svg>

const ROWS = [
  { name: 'Refund to gift card', chip: 'needs', word: 'Needs you', icon: 'flag', n: 2 },
  { name: 'Write refund specs', chip: 'working', word: 'Working', icon: 'dots', n: 0 },
  { name: 'Add refund method', chip: 'done', word: 'Done', icon: 'tick', n: 0 },
  { name: 'Audit coupon rules', chip: 'stuck', word: 'Stuck', icon: 'alert', n: 0 }
] as const

export function LookPreview({ tokens, applied, big }: { tokens: Tokens; applied: AppliedLook; big?: boolean }): React.JSX.Element {
  const a = applied.attrs
  return (
    <div className={'lk-win' + (big ? ' big' : '')} style={tokens as React.CSSProperties} aria-hidden="true"
      data-accent={a['data-look-accent'] ?? 'flag'} data-density={a['data-look-density'] ?? 'comfortable'} data-rail={a['data-look-rail'] ?? 'labels'} data-dock={a['data-look-dock'] ?? 'bottom'}>
      <div className="lk-top"><i /><i /><i /></div>
      <div className="lk-body">
        <div className="lk-rail">
          {['on', '', '', ''].map((on, i) => <span key={i} className={'lk-rail-item ' + on}><b />{i === 1 && <em>2</em>}<u /></span>)}
        </div>
        <div className="lk-side">
          <div className="lk-head">SESSIONS</div>
          {ROWS.map((r, i) => (
            <div key={r.name} className={'lk-row' + (i === 0 ? ' on' : '')}>
              <span className="lk-name">{r.name}</span>
              <span className={'lk-chip ' + r.chip}><Glyph name={r.icon} />{r.word}{r.n > 0 && <b>{r.n}</b>}</span>
            </div>
          ))}
        </div>
        <div className="lk-main">
          <div className="lk-you">Refund to the card</div>
          <div className="lk-claude">One thing is <span>yours to decide</span>.</div>
          <div className="lk-card">
            <span className="lk-flag"><Glyph name="flag" />Sign here</span>
            <div className="lk-q">Card expired. Reactivate?</div>
            <div className="lk-meta">Always asks: money</div>
            <div className="lk-acts"><span className="lk-btn approve">Approve</span><span className="lk-btn decline">Decline</span></div>
          </div>
        </div>
      </div>
      <div className="lk-status"><span className="lk-tally needs">2 need you</span><span className="lk-tally working">1 working</span><span className="lk-tally done">1 done</span></div>
    </div>
  )
}
