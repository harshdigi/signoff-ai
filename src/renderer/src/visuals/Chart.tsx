// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { useEffect, useRef, useState } from 'react'
import type { ChartSpec } from '../../../shared/visual-blocks'
import { useCard } from './card'
import { PartBox } from './card-parts'
import { arcPath, changeOf, formatValue, niceTicks, slices, tickLabels } from './chart-math'

// The chart block, drawn as SVG by the app (no chart library).
// - Series take the look's chart colours in order (--chart-1…6, main.css), never cycled; text stays in the text colours.
// - Each series also has its own shape: in the legend, in the tooltip, and on a line's points.
// - Hover or the arrow keys read one x at a time: a tooltip with every series' exact value there.
// - A click (or Enter) on an x pins it: the card's drawer shows its exact numbers and any note written for it.
// - "Show as table" (the block's header) shows the same numbers as a table; nothing is only in the picture.
const SHAPES = ['circle', 'square', 'diamond', 'triangle', 'bar', 'ring'] as const
type Shape = (typeof SHAPES)[number]
const HEIGHT = 236
const CHAR = 6.1 // about one 11px character
const BAR_MAX = 24

// A series' shape, centred on x, y. r: half its size.
function Glyph({ shape, x, y, r, n }: { shape: Shape; x: number; y: number; r: number; n: number }): React.JSX.Element {
  const c = `vb-c${n} vb-glyph`
  if (shape === 'square') return <rect className={c} x={x - r} y={y - r} width={2 * r} height={2 * r} rx={1} />
  if (shape === 'diamond') return <path className={c} d={`M${x},${y - r * 1.25} L${x + r * 1.25},${y} L${x},${y + r * 1.25} L${x - r * 1.25},${y} Z`} />
  if (shape === 'triangle') return <path className={c} d={`M${x},${y - r * 1.2} L${x + r * 1.2},${y + r} L${x - r * 1.2},${y + r} Z`} />
  if (shape === 'bar') return <rect className={c} x={x - r * 1.3} y={y - r * 0.6} width={2.6 * r} height={1.2 * r} rx={1} />
  if (shape === 'ring') return <circle className={`vb-c${n} vb-glyph hollow`} cx={x} cy={y} r={r * 0.8} />
  return <circle className={c} cx={x} cy={y} r={r} />
}
function Key({ n, shape }: { n: number; shape: Shape }): React.JSX.Element {
  return <svg className="vb-key" viewBox="0 0 12 12" aria-hidden="true"><Glyph shape={shape} x={6} y={6} r={4} n={n} /></svg>
}

// A bar from the baseline to its value, 4px round at the data end only.
function barPath(x: number, w: number, y0: number, y1: number): string {
  const r = Math.min(4, w / 2, Math.abs(y1 - y0))
  const s = y1 < y0 ? 1 : -1 // up or down from the baseline
  return `M${x},${y0} L${x},${y1 + s * r} Q${x},${y1} ${x + r},${y1} L${x + w - r},${y1} Q${x + w},${y1} ${x + w},${y1 + s * r} L${x + w},${y0} Z`
}

export function ChartTable({ spec }: { spec: ChartSpec }): React.JSX.Element {
  const paired = pairOf(spec)
  return (
    <div className="vb-scroll">
      <table className="vb-table">
        <thead><tr><td />{spec.series.map((s) => <th key={s.name} scope="col">{s.name}</th>)}{paired && <th scope="col">Change</th>}</tr></thead>
        <tbody>
          {spec.x.map((x, i) => (
            <tr key={i}>
              <th scope="row">{x}</th>
              {spec.series.map((s) => <td key={s.name}>{formatValue(s.values[i], spec.unit)}</td>)}
              {paired && <td>{changeOf({ value: paired.after.values[i], was: paired.before.values[i] })?.by ?? ''}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

type Series = ChartSpec['series'][number]
const pairOf = (spec: ChartSpec): { before: Series; after: Series } | null => {
  const [before, after] = [spec.series.find((s) => s.name === spec.before), spec.series.find((s) => s.name === spec.after)]
  return before && after ? { before, after } : null
}

export default function Chart({ spec }: { spec: ChartSpec }): React.JSX.Element {
  const box = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  const card = useCard()
  const [hover, setActive] = useState<number | null>(null)
  // The pinned x (selected in the card) stays lit when the pointer leaves.
  const pinned = /^x:(\d+)$/.exec(card.selected ?? '')
  const active = hover ?? (pinned ? Number(pinned[1]) : null)
  useEffect(() => {
    const el = box.current
    if (!el) return
    const watch = new ResizeObserver(([e]) => setWidth(Math.floor(e.contentRect.width)))
    watch.observe(el)
    return () => watch.disconnect()
  }, [])
  const n = spec.x.length
  const pick = (i: number): void => card.select(`x:${i}`)
  const move = (e: React.KeyboardEvent): void => {
    const to = e.key === 'ArrowRight' ? (active === null ? 0 : Math.min(n - 1, active + 1)) : e.key === 'ArrowLeft' ? (active === null ? n - 1 : Math.max(0, active - 1))
      : e.key === 'Home' ? 0 : e.key === 'End' ? n - 1 : undefined
    if ((e.key === 'Enter' || e.key === ' ') && active !== null) { e.preventDefault(); card.select(`x:${active}`); return }
    if (to === undefined) return
    e.preventDefault()
    setActive(to)
  }
  const pie = spec.type === 'pie'
  const paired = pairOf(spec)
  // The pair's "before" is drawn in grey; every other series takes the next chart colour.
  const colour = (i: number): number => (paired ? (spec.series[i] === paired.before ? 0 : 1) : i + 1)
  const said = active === null ? '' : pie
    ? `${spec.x[active]}: ${formatValue(spec.series[0].values[active], spec.unit)}`
    : `${spec.x[active]}: ${spec.series.map((s) => `${s.name} ${formatValue(s.values[active], spec.unit)}`).join('; ')}`
  return (
    <div className="vb-chart">
      <div className="vb-plot" ref={box} tabIndex={0} role="group" aria-label={`${spec.title ?? 'Chart'}: ${n} ${pie ? 'parts' : 'points'}. Arrow keys read each one; Enter shows its details.`}
        onKeyDown={move} onMouseLeave={() => setActive(null)} onBlur={() => setActive(null)}>
        {width > 0 && (pie ? <Pie spec={spec} width={width} active={active} setActive={setActive} pick={pick} /> : <Plot spec={spec} width={width} active={active} setActive={setActive} pick={pick} colour={colour} />)}
        <span className="vb-sr" aria-live="polite">{said}</span>
      </div>
      {!pie && spec.series.length > 1 && (
        <div className="vb-legend">
          {spec.series.map((s, i) => <PartBox key={s.name} as="span" id={`s:${s.name}`} className="vb-legend-item" chip><Key n={colour(i)} shape={SHAPES[i]} />{s.name}</PartBox>)}
        </div>
      )}
    </div>
  )
}

type PlotProps = { spec: ChartSpec; width: number; active: number | null; setActive: (i: number | null) => void; pick: (i: number) => void }

function Plot({ spec, width, active, setActive, pick, colour }: PlotProps & { colour: (i: number) => number }): React.JSX.Element {
  const { type, x, series, unit } = spec
  const n = x.length
  const stacked = type === 'stacked'
  const lines = type === 'line' || type === 'area'
  const paired = pairOf(spec)
  const sums = x.map((_, i) => series.reduce((t, s) => t + s.values[i], 0))
  const all = stacked ? sums : series.flatMap((s) => s.values)
  const ticks = niceTicks(Math.min(...all), Math.max(...all))
  const [low, high] = [ticks[0], ticks[ticks.length - 1]]
  const tickText = tickLabels(ticks)
  const endLabels = lines && series.length <= 4
  const m = { left: Math.ceil(Math.max(...tickText.map((t) => t.length)) * CHAR) + 12, right: endLabels ? Math.ceil(Math.max(...series.map((s) => formatValue(s.values[n - 1], undefined, true).length)) * CHAR) + 14 : 10, top: unit ? 22 : 12, bottom: 26 }
  const [pw, ph] = [Math.max(40, width - m.left - m.right), HEIGHT - m.top - m.bottom]
  const band = pw / n
  const cx = (i: number): number => m.left + (lines ? (n === 1 ? pw / 2 : (i * pw) / (n - 1)) : band * (i + 0.5))
  const y = (v: number): number => m.top + ph - ((v - low) / (high - low)) * ph
  // x labels: every k-th when they would touch.
  const widest = Math.max(...x.map((l) => l.length)) * CHAR + 10
  const every = Math.max(1, Math.ceil(widest / (lines && n > 1 ? pw / (n - 1) : band)))
  // Bars: side by side (or one stack), never wider than BAR_MAX, a 2px gap between neighbours.
  const k = stacked || lines ? 1 : series.length
  const bw = Math.max(2, Math.min(BAR_MAX, (band * 0.76 - 2 * (k - 1)) / k))
  const groupW = k * bw + 2 * (k - 1)
  const tipLabels = !lines && n * k <= 14 && bw >= 14
  const points = (s: Series): string => s.values.map((v, i) => `${i ? 'L' : 'M'}${cx(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ')
  // End labels that would sit on each other are left to the tooltip and the table.
  const ends = series.map((s) => y(s.values[n - 1]))
  const clear = (i: number): boolean => ends.every((e, j) => j === i || Math.abs(e - ends[i]) >= 13)
  return (
    <>
      <svg className="vb-svg" width={width} height={HEIGHT} role="img" aria-label={`${type} chart${spec.title ? `: ${spec.title}` : ''}`}>
        {unit && <text className="vb-axis" x={m.left} y={12} textAnchor="end">{unit}</text>}
        {ticks.map((t, i) => (
          <g key={t}>
            <line className={t === 0 ? 'vb-base' : 'vb-grid'} x1={m.left} x2={m.left + pw} y1={y(t)} y2={y(t)} />
            <text className="vb-axis" x={m.left - 7} y={y(t) + 3.5} textAnchor="end">{tickText[i]}</text>
          </g>
        ))}
        {x.map((label, i) => (i % every === 0 ? <text key={i} className={'vb-axis' + (active === i ? ' on' : '') + (spec.notes?.some((nt) => nt.at === label) ? ' noted' : '')} x={cx(i)} y={HEIGHT - 8} textAnchor={lines && i === 0 ? 'start' : lines && i === n - 1 && n > 1 ? 'end' : 'middle'}>{label}</text> : null))}
        {active !== null && <rect className={'vb-hover' + (lines ? ' line' : '')} x={lines ? cx(active) - 0.5 : m.left + band * active} y={m.top} width={lines ? 1 : band} height={ph} />}
        {!lines && x.map((_, i) => {
          let from = 0 // a stack starts at the baseline
          return series.map((s, j) => {
            const v = s.values[i]
            const left = cx(i) - groupW / 2 + (stacked ? 0 : j * (bw + 2))
            if (!stacked) return <path key={`${i}-${j}`} className={`vb-c${colour(j)} vb-bar`} d={barPath(left, bw, y(0), y(v))} />
            const [a, b] = [y(from), y(from + v)]
            from += v
            if (v <= 0) return null
            const top = j === series.length - 1 || series.slice(j + 1).every((r) => r.values[i] <= 0)
            // A 2px gap in the surface colour between segments; the top one has the round end.
            return top ? <path key={`${i}-${j}`} className={`vb-c${colour(j)} vb-bar`} d={barPath(left, bw, a - (j ? 2 : 0), b)} /> : <rect key={`${i}-${j}`} className={`vb-c${colour(j)} vb-bar`} x={left} y={b} width={bw} height={Math.max(0, a - b - (j ? 2 : 0))} />
          })
        })}
        {tipLabels && x.map((_, i) => {
          if (paired) {
            const c = changeOf({ value: paired.after.values[i], was: paired.before.values[i] })
            return c ? <text key={i} className="vb-value" x={cx(i)} y={y(Math.max(paired.after.values[i], paired.before.values[i], 0)) - 6} textAnchor="middle">{c.way === 'same' ? '0%' : `${c.way === 'up' ? '+' : '−'}${c.by.split(' ')[0]}`}</text> : null
          }
          if (stacked) return <text key={i} className="vb-value" x={cx(i)} y={y(sums[i]) - 6} textAnchor="middle">{formatValue(sums[i], undefined, true)}</text>
          return series.map((s, j) => <text key={`${i}-${j}`} className="vb-value" x={cx(i) - groupW / 2 + j * (bw + 2) + bw / 2} y={s.values[i] >= 0 ? y(s.values[i]) - 5 : y(s.values[i]) + 13} textAnchor="middle">{formatValue(s.values[i], undefined, true)}</text>)
        })}
        {lines && series.map((s, j) => (
          <g key={s.name}>
            {type === 'area' && <path className={`vb-c${colour(j)} vb-area`} d={`${points(s)} L${cx(n - 1).toFixed(1)},${y(0)} L${cx(0).toFixed(1)},${y(0)} Z`} />}
            <path className={`vb-c${colour(j)} vb-line`} d={points(s)} />
            {s.values.map((v, i) => (n <= 16 || i === n - 1 || i === active ? <Glyph key={i} shape={SHAPES[j]} x={cx(i)} y={y(v)} r={active === i ? 5 : 4} n={colour(j)} /> : null))}
            {endLabels && clear(j) && <text className="vb-value" x={cx(n - 1) + 9} y={ends[j] + 3.5}>{formatValue(s.values[n - 1], undefined, true)}</text>}
          </g>
        ))}
        {/* One hit area per x, as tall as the plot: the pointer only has to be over the column. */}
        {x.map((_, i) => <rect key={i} className="vb-hit" x={lines ? cx(i) - (n > 1 ? pw / (n - 1) / 2 : pw / 2) : m.left + band * i} y={m.top} width={lines ? (n > 1 ? pw / (n - 1) : pw) : band} height={ph} onMouseEnter={() => setActive(i)} onClick={() => pick(i)} />)}
      </svg>
      {active !== null && (
        <div className="vb-tip" style={{ left: Math.max(4, Math.min(width - 4, cx(active))), top: m.top }} data-side={cx(active) > width / 2 ? 'left' : 'right'}>
          <div className="vb-tip-x">{x[active]}</div>
          {series.map((s, j) => <div key={s.name} className="vb-tip-row"><Key n={colour(j)} shape={SHAPES[j]} /><span>{s.name}</span><b>{formatValue(s.values[active], unit)}</b></div>)}
          {paired && <div className="vb-tip-row total"><span>Change</span><b>{changeOf({ value: paired.after.values[active], was: paired.before.values[active] })?.by}</b></div>}
          {stacked && series.length > 1 && <div className="vb-tip-row total"><span>Total</span><b>{formatValue(sums[active], unit)}</b></div>}
        </div>
      )}
    </>
  )
}

// One whole, split into parts: a ring, each part named beside it with its amount and share.
function Pie({ spec, width, active, setActive, pick }: PlotProps): React.JSX.Element {
  const values = spec.series[0].values
  const total = values.reduce((a, b) => a + b, 0)
  const size = Math.min(HEIGHT - 36, Math.max(120, width * 0.42))
  const r = size / 2 - 4
  const parts = slices(values)
  return (
    <div className="vb-pie">
      <svg className="vb-svg" width={size} height={size} role="img" aria-label={`Pie chart${spec.title ? `: ${spec.title}` : ''}`}>
        {parts.map((p, i) => (values[i] > 0 ? <path key={i} className={`vb-c${i + 1} vb-slice${active === i ? ' on' : ''}`} d={arcPath(size / 2, size / 2, r, r * 0.6, p.from, p.to)} onMouseEnter={() => setActive(i)} onClick={() => pick(i)} /> : null))}
        <text className="vb-pie-total" x={size / 2} y={size / 2 + 2} textAnchor="middle">{formatValue(active === null ? total : values[active], undefined, true)}</text>
        <text className="vb-axis" x={size / 2} y={size / 2 + 18} textAnchor="middle">{active === null ? (spec.unit ?? 'total') : `${Math.round(parts[active].share * 1000) / 10}%`}</text>
      </svg>
      <ul className="vb-pie-legend">
        {spec.x.map((label, i) => (
          <li key={i} className={active === i ? 'on' : ''} onMouseEnter={() => setActive(i)} onClick={() => pick(i)}>
            <Key n={i + 1} shape={SHAPES[i]} /><span>{label}</span><b>{formatValue(values[i], spec.unit)}</b><span className="vb-pie-share">{Math.round(parts[i].share * 1000) / 10}%</span>
          </li>
        ))}
      </ul>
    </div>
  )
}
