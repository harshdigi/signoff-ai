// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import type { CalloutSpec, ChangedFile, CompareSpec, Mark, StatsSpec, StepsSpec, TimelineSpec } from '../../../shared/visual-blocks'
import { Icon } from '../ide/icons'
import { PartBox, StatusChip } from './card-parts'
import { changeOf, formatValue, isMoney } from './chart-math'
import { groupFiles } from './changemap'
import { VbIcon, type VbIconName } from './vb-icons'

// The blocks that are plain HTML: callout, numbers, timeline, checklist, comparison, change map.
// - Every part is a PartBox: click it (or Enter) and the card's drawer shows its details, refs and comments.
// - A state or a mark is always an icon and a word; colour only repeats it.

const CALLOUT: Record<CalloutSpec['kind'], [VbIconName, string]> = { finding: ['finding', 'Finding'], warning: ['alert', 'Warning'], decision: ['decided', 'Decision'], note: ['note', 'Note'] }
// Set apart by a rule down its side. Not a card: no flag, no sign line, no stamp, no approve button (SIGNOFF-61/D5).
export function Callout({ spec }: { spec: CalloutSpec }): React.JSX.Element {
  const [icon, word] = CALLOUT[spec.kind]
  return (
    <PartBox id="self" className={`vb-callout k-${spec.kind}`}>
      <span className="vb-callout-kind"><VbIcon name={icon} />{word}{spec.status && <StatusChip status={spec.status} />}</span>
      <b className="vb-callout-title">{spec.title}</b>
      <p className="vb-callout-text">{spec.text}</p>
    </PartBox>
  )
}

export function Stats({ spec }: { spec: StatsSpec }): React.JSX.Element {
  return (
    <div className="vb-stats">
      {spec.map((s, i) => {
        const change = changeOf(s)
        const money = isMoney(s.unit)
        return (
          <PartBox key={i} id={`k:${i}`} className="vb-stat" chip>
            <div className="vb-stat-label">{s.label}</div>
            <div className="vb-stat-value">{typeof s.value === 'number' ? formatValue(s.value, money ? s.unit : undefined, true) : s.value}{s.unit && !money && <span className="vb-stat-unit">{s.unit}</span>}</div>
            {change && (
              <div className={'vb-stat-change ' + (change.good === null ? 'flat' : change.good ? 'good' : 'bad')}>
                <VbIcon name={change.way} />{change.by}{change.good !== null && <span className="vb-stat-verdict">{change.good ? 'better' : 'worse'}</span>}
              </div>
            )}
            {s.was !== undefined && <div className="vb-stat-was">was {formatValue(s.was, s.unit)}</div>}
          </PartBox>
        )
      })}
    </div>
  )
}

// tone: the colour that repeats a state (ok, now, wait, bad); the icon and the word carry it.
type Tone = 'ok' | 'now' | 'wait' | 'bad'
const WHEN: Record<NonNullable<TimelineSpec[number]['kind']> | 'plain', [VbIconName, string, Tone]> = { done: ['yes', 'Done', 'ok'], now: ['now', 'Now', 'now'], next: ['ring', 'Next', 'wait'], problem: ['alert', 'Problem', 'bad'], plain: ['ring', '', 'wait'] }
export function Timeline({ spec }: { spec: TimelineSpec }): React.JSX.Element {
  return (
    <ol className="vb-timeline">
      {spec.map((e, i) => {
        const [icon, word, tone] = WHEN[e.kind ?? 'plain']
        return (
          <PartBox key={i} as="li" id={`t:${i}`} className="vb-tl">
            <span className={`vb-mk t-${tone}`} aria-hidden="true"><VbIcon name={icon} /></span>
            <div className="vb-tl-head"><span className="vb-tl-at">{e.at}</span>{word && <span className={`vb-word t-${tone}`}>{word}</span>}{e.status && <StatusChip status={e.status} />}</div>
            <div className="vb-tl-title">{e.title}</div>
            {e.detail && <div className="vb-tl-detail">{e.detail}</div>}
          </PartBox>
        )
      })}
    </ol>
  )
}

const STATE: Record<StepsSpec[number]['state'], [VbIconName, string, Tone]> = { done: ['yes', 'Done', 'ok'], doing: ['now', 'Doing', 'now'], todo: ['ring', 'To do', 'wait'], blocked: ['blocked', 'Blocked', 'bad'] }
export function Steps({ spec }: { spec: StepsSpec }): React.JSX.Element {
  const done = spec.filter((s) => s.state === 'done').length
  return (
    <div className="vb-steps">
      <div className="vb-steps-top">
        <span className="vb-steps-count"><b>{done}</b> of {spec.length} done</span>
        <span className="vb-progress" role="progressbar" aria-valuemin={0} aria-valuemax={spec.length} aria-valuenow={done} aria-label={`${done} of ${spec.length} done`}><i style={{ width: `${(100 * done) / spec.length}%` }} /></span>
      </div>
      <ul>
        {spec.map((s, i) => {
          const [icon, word, tone] = STATE[s.state]
          return (
            <PartBox key={i} as="li" id={`i:${i}`} className="vb-step">
              <span className={`vb-mk t-${tone}`} aria-hidden="true"><VbIcon name={icon} /></span>
              <div className="vb-step-title"><span>{s.title}</span><span className={`vb-word t-${tone}`}>{word}</span>{s.status && <StatusChip status={s.status} />}</div>
              {s.detail && <div className="vb-step-detail">{s.detail}</div>}
            </PartBox>
          )
        })}
      </ul>
    </div>
  )
}

const MARK: Record<Mark, [VbIconName, string, string]> = { yes: ['yes', 'Yes', 'yes'], no: ['no', 'No', 'no'], partial: ['partial', 'Partly', 'partial'], 'n/a': ['na', 'N/A', 'na'] }
export function Compare({ spec }: { spec: CompareSpec }): React.JSX.Element {
  return (
    <>
      <div className="vb-scroll">
        <table className="vb-compare">
          <thead>
            <tr>
              <td />
              {spec.options.map((o) => (
                <PartBox key={o.id} as="th" id={`o:${o.id}`} className={o.recommended ? 'rec' : ''} chip>
                  <span className="vb-opt-name">{o.name}</span>
                  {o.recommended && <span className="vb-suggests"><Icon name="spark" />Claude suggests</span>}
                </PartBox>
              ))}
            </tr>
          </thead>
          <tbody>
            {spec.rows.map((r, i) => (
              <tr key={i}>
                <PartBox as="th" id={`r:${i}`}>{r.criterion}</PartBox>
                {spec.options.map((o) => {
                  const v = r.values[o.id]
                  const [icon, word, cls] = MARK[v.mark]
                  return <PartBox key={o.id} as="td" id={`c:${i}:${o.id}`} className={o.recommended ? 'rec' : ''} chip><span className={`vb-mark m-${cls}`}><VbIcon name={icon} />{word}</span>{v.text && <span className="vb-cell-text">{v.text}</span>}</PartBox>
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {spec.note && <p className="vb-note">{spec.note}</p>}
    </>
  )
}

// Files in groups, each with its added and removed lines as numbers and as a bar. Click one for what changed in it.
export function Changemap({ files }: { files: ChangedFile[] }): React.JSX.Element {
  const most = Math.max(1, ...files.map((f) => f.added + f.removed))
  const total = files.reduce((t, f) => ({ added: t.added + f.added, removed: t.removed + f.removed }), { added: 0, removed: 0 })
  const count = (n: number): string => `${n} file${n === 1 ? '' : 's'}`
  return (
    <div className="vb-changemap">
      <div className="vb-cm-total"><b>{count(files.length)}</b><Lines added={total.added} removed={total.removed} /></div>
      {groupFiles(files).map((g) => (
        <section key={g.area}>
          <div className="vb-cm-area"><span className="vb-cm-name">{g.area}</span><span className="vb-cm-n">{count(g.files.length)}</span><Lines added={g.added} removed={g.removed} /></div>
          <ul>
            {g.files.map((f) => {
              const at = f.path.lastIndexOf('/') + 1
              return (
                <PartBox key={f.path} as="li" id={`f:${f.path}`} className="vb-cm-row" title={f.path}>
                  <span className="vb-cm-path"><span className="vb-cm-dir">{f.path.slice(0, at)}</span><b>{f.path.slice(at)}</b>{f.status && <StatusChip status={f.status} />}</span>
                  <span className="vb-cm-bar" aria-hidden="true"><i className="add" style={{ width: `${(100 * f.added) / most}%` }} /><i className="del" style={{ width: `${(100 * f.removed) / most}%` }} /></span>
                  <Lines added={f.added} removed={f.removed} />
                </PartBox>
              )
            })}
          </ul>
        </section>
      ))}
    </div>
  )
}
// The + and − signs say which is which; the colours repeat it.
function Lines({ added, removed }: { added: number; removed: number }): React.JSX.Element {
  return <span className="vb-cm-lines" aria-label={`${added} added, ${removed} removed`}><span className="add">+{added}</span><span className="del">−{removed}</span></span>
}
