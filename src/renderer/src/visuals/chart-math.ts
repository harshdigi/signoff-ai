// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import type { Stat } from '../../../shared/visual-blocks'

// The arithmetic behind the chart and the number tiles. Pure, so tested.

// Round axis steps: 1, 2 or 5 times a power of ten, about `want` of them, covering low to high (0 is always included).
export function niceTicks(low: number, high: number, want = 4): number[] {
  const [min, max] = [Math.min(0, low), Math.max(0, high)]
  if (min === max) return [0, 1]
  const rough = (max - min) / want
  const power = 10 ** Math.floor(Math.log10(rough))
  const step = [1, 2, 5, 10].map((m) => m * power).find((s) => s >= rough)!
  const ticks: number[] = []
  for (let v = Math.floor(min / step) * step; v < max + step - step * 1e-9; v += step) ticks.push(Number(v.toPrecision(12)))
  return ticks
}

// A number as people write it: 1,284 · 12.9K on an axis · 0.25. Never more digits than it was given with.
const FULL = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 })
const COMPACT = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 })
const MONEY = /^[$€£₹¥]$/
// A currency sign goes in front of the number; any other unit after it.
export const isMoney = (unit?: string): boolean => !!unit && MONEY.test(unit)
export function formatValue(n: number, unit?: string, compact = false): string {
  const text = (compact && Math.abs(n) >= 10_000 ? COMPACT : FULL).format(n)
  if (!unit) return text
  if (isMoney(unit)) return n < 0 ? `-${unit}${text.slice(1)}` : `${unit}${text}`
  return unit === '%' ? `${text}%` : `${text} ${unit}`
}

// An axis' ticks in one style: all compact (10K, 5K) when the axis reaches 10,000, all in full otherwise.
export function tickLabels(ticks: number[]): string[] {
  const format = ticks.some((t) => Math.abs(t) >= 10_000) ? COMPACT : FULL
  return ticks.map((t) => format.format(t))
}

// How a number moved from what it was. good: null when the tile does not say which way is better, or nothing moved.
export type Change = { way: 'up' | 'down' | 'same'; by: string; good: boolean | null }
export function changeOf(s: Pick<Stat, 'value' | 'was' | 'better' | 'unit'>): Change | null {
  if (typeof s.value !== 'number' || s.was === undefined) return null
  const diff = s.value - s.was
  if (diff === 0) return { way: 'same', by: 'No change', good: null }
  const way = diff > 0 ? 'up' : 'down'
  // From zero there is no percentage: the difference itself is shown. A percentage moves by points, not by per cent.
  const by = s.unit === '%' ? `${FULL.format(Math.abs(diff))} pts` : s.was === 0 ? formatValue(Math.abs(diff), s.unit) : `${FULL.format(Math.round((Math.abs(diff) / Math.abs(s.was)) * 1000) / 10)}%`
  return { way, by: `${by} ${way === 'up' ? 'higher' : 'lower'}`, good: s.better ? (s.better === 'higher') === (way === 'up') : null }
}

// A pie's slices as arcs of a ring: start and end angle (radians, from 12 o'clock, clockwise) and share.
export type Slice = { from: number; to: number; share: number }
export function slices(values: number[]): Slice[] {
  const total = values.reduce((a, b) => a + b, 0)
  let at = 0
  return values.map((v) => {
    const share = total ? v / total : 0
    const s = { from: at * 2 * Math.PI, to: (at + share) * 2 * Math.PI, share }
    at += share
    return s
  })
}
// The ring segment between two angles as an SVG path (outer radius r, inner radius r0, centre cx, cy).
export function arcPath(cx: number, cy: number, r: number, r0: number, from: number, to: number): string {
  const end = Math.min(to, from + 2 * Math.PI - 1e-3) // a whole ring still has two distinct ends
  const p = (radius: number, a: number): string => `${(cx + radius * Math.sin(a)).toFixed(2)},${(cy - radius * Math.cos(a)).toFixed(2)}`
  const large = end - from > Math.PI ? 1 : 0
  return `M${p(r, from)} A${r},${r} 0 ${large} 1 ${p(r, end)} L${p(r0, end)} A${r0},${r0} 0 ${large} 0 ${p(r0, from)} Z`
}
