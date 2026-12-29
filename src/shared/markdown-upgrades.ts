// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2

// Level 0 of visuals (SIGNOFF-61): what the app makes of plain Markdown by itself. Claude writes nothing extra, so
// it costs no tokens. Conservative: when a check is unsure, the Markdown is shown as before. Pure, so tested.

// ---- an ASCII box drawing in a code block ------------------------------------------------------------------------------
// Offered a "Redraw as a visual" button; never converted by the app. It must have all three:
// - box edges (+-----+ or ┌────┐) on two lines or more,
// - a box side (| text |),
// - an arrow (-->, <--, ▼, or a lone v / ^ / | under a box).
// A database result table has edges and sides but no arrows; code has arrows but no boxes.
const PLAIN_FENCES = ['', 'text', 'txt', 'ascii', 'plain', 'plaintext']
const EDGE = /\+[-=]{3,}\+|[┌└╔╚├][─═┬┴┼]{3,}/
const SIDE = /^\s*[|│║].*[|│║]\s*$/
const ARROW = /-{2,}>|<-{2,}|={2,}>|[▶►▼▲→←↓↑]|^\s*[vV^]\s*$|^\s*[|│]\s*$/
export function isAsciiDiagram(code: string, fence: string | null): boolean {
  if (!PLAIN_FENCES.includes((fence ?? '').toLowerCase())) return false
  const lines = code.split('\n')
  if (lines.length < 4 || lines.length > 200) return false
  return lines.filter((l) => EDGE.test(l)).length >= 2 && lines.some((l) => SIDE.test(l)) && lines.some((l) => ARROW.test(l))
}

// ---- tables ----------------------------------------------------------------------------------------------------------
// A cell as a number: 1,284 · 12.5 · 40% · $25 · 120 ms. null: not a number (or empty).
const NUMBER = /^([-+−]?)([$€£₹¥]?)(\d{1,3}(?:,\d{3})+|\d+)(\.\d+)?\s*(%|[a-zA-Zµ]{1,5})?$/
export function cellNumber(text: string): { value: number; unit: string } | null {
  const m = NUMBER.exec(text.trim())
  if (!m) return null
  const value = Number(`${m[3].replace(/,/g, '')}${m[4] ?? ''}`) * (m[1] === '-' || m[1] === '−' ? -1 : 1)
  return { value, unit: m[2] || m[5] || '' }
}

// Rows sorted by one column: by number when every filled cell of it is one, else as text. Stable.
export function sortRows<T>(rows: T[], cellText: (row: T) => string, descending: boolean): T[] {
  const keyed = rows.map((row, i) => ({ row, i, text: cellText(row).trim() }))
  const numeric = keyed.some((k) => k.text) && keyed.every((k) => !k.text || cellNumber(k.text))
  const compare = (a: string, b: string): number => (numeric ? (cellNumber(a)?.value ?? -Infinity) - (cellNumber(b)?.value ?? -Infinity) : a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }))
  return keyed.sort((a, b) => (descending ? -1 : 1) * compare(a.text, b.text) || a.i - b.i).map((k) => k.row)
}

// A table as a bar chart ("Show as chart"), when it is one: the first column names the rows, and one to six other
// columns are numbers in one unit all the way down. 2 to 40 rows. null: not a chart.
export type TableChart = { type: 'bar'; x: string[]; series: { name: string; values: number[] }[]; unit?: string }
export function tableChart(header: string[], rows: string[][]): TableChart | null {
  if (rows.length < 2 || rows.length > 40 || header.length < 2 || rows.some((r) => r.length !== header.length)) return null
  const x = rows.map((r) => r[0].trim())
  if (x.some((label) => !label || label.length > 40 || cellNumber(label)) || new Set(x).size !== x.length) return null
  const columns = header.slice(1).map((name, i) => ({ name: name.trim(), cells: rows.map((r) => cellNumber(r[i + 1])) }))
  const numeric = columns.filter((c): c is { name: string; cells: { value: number; unit: string }[] } => !!c.name && c.cells.every((n) => n !== null))
  const units = new Set(numeric.flatMap((c) => c.cells.map((n) => n.unit)))
  if (!numeric.length || numeric.length > 6 || units.size !== 1 || new Set(numeric.map((c) => c.name)).size !== numeric.length) return null
  const unit = [...units][0]
  return { type: 'bar', x, series: numeric.map((c) => ({ name: c.name, values: c.cells.map((n) => n.value) })), ...(unit ? { unit } : {}) }
}

// ---- task lists --------------------------------------------------------------------------------------------------------
// "- [x]" items of one list: how many are ticked.
export const taskProgress = (checked: boolean[]): { done: number; of: number } => ({ done: checked.filter(Boolean).length, of: checked.length })
