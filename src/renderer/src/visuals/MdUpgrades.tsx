// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { Children, cloneElement, isValidElement, useMemo, useState, type ReactElement, type ReactNode } from 'react'
import { isAsciiDiagram, sortRows, tableChart, taskProgress } from '../../../shared/markdown-upgrades'
import { redrawAsk } from '../../../shared/visual-kinds'
import { looksLikeRef } from '../ide/code-ref'
import { fencedLanguage } from '../ide/languages'
import { prefillChat, useVisualScope } from './scope'
import { VisualBlock } from './VisualBlock'

// Level 0 of visuals (SIGNOFF-61): plain Markdown made more useful by the app itself. Claude writes nothing extra.
// - A table sorts by a click on a header, and shows as a chart when it is one (shared/markdown-upgrades.ts tableChart).
// - A task list (- [x]) gets a progress line.
// - A list of nothing but file references is laid out as chips.
// - An ASCII box drawing gets a "Redraw as a visual" button. It is never converted by the app.
// Anything the checks are unsure about is drawn as before.
type El = ReactElement<{ children?: ReactNode; className?: string; checked?: boolean }>
const kids = (node: ReactNode): El[] => Children.toArray(node).filter((c): c is El => isValidElement(c))
const textOf = (node: ReactNode): string => Children.toArray(node).map((c) => (typeof c === 'string' || typeof c === 'number' ? String(c) : isValidElement<{ children?: ReactNode }>(c) ? textOf(c.props.children) : '')).join('')

export function MdTable({ children }: { children?: ReactNode }): React.JSX.Element {
  const [sort, setSort] = useState<{ col: number; desc: boolean } | null>(null)
  const [asChart, setAsChart] = useState(false)
  const read = useMemo(() => {
    const [thead, tbody, ...more] = kids(children)
    const headRow = thead ? kids(thead.props.children)[0] : undefined
    const rows = tbody ? kids(tbody.props.children) : []
    if (!thead || !tbody || !headRow || more.length || rows.length < 2) return null // not the usual shape: left alone
    const texts = rows.map((r) => kids(r.props.children).map((c) => textOf(c.props.children)))
    return { thead, tbody, headRow, rows, texts, chart: tableChart(kids(headRow.props.children).map((c) => textOf(c.props.children)), texts) }
  }, [children])
  if (!read) return <table>{children}</table>
  if (asChart && read.chart) {
    return (
      <div className="md-table">
        <div className="md-table-bar"><button type="button" className="ghost sm" onClick={() => setAsChart(false)}>Show as table</button></div>
        <VisualBlock kind="chart" source={JSON.stringify(read.chart)} span={null} />
      </div>
    )
  }
  const order = sort ? sortRows(read.rows.map((row, i) => ({ row, text: read.texts[i][sort.col] ?? '' })), (r) => r.text, sort.desc).map((r) => r.row) : read.rows
  const heads = kids(read.headRow.props.children).map((th, col) => cloneElement(th as ReactElement<Record<string, unknown>>, {
    className: 'md-sort' + (sort?.col === col ? (sort.desc ? ' desc' : ' asc') : ''), tabIndex: 0, role: 'columnheader', 'aria-sort': sort?.col === col ? (sort.desc ? 'descending' : 'ascending') : 'none', title: 'Sort by this column',
    onClick: () => setSort(sort?.col === col ? (sort.desc ? null : { col, desc: true }) : { col, desc: false }),
    onKeyDown: (e: React.KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); (e.currentTarget as HTMLElement).click() } }
  }))
  return (
    <div className="md-table">
      {read.chart && <div className="md-table-bar"><button type="button" className="ghost sm" title="Drawn by the app from this table: nothing is asked of Claude" onClick={() => setAsChart(true)}>Show as chart</button></div>}
      <table>
        {cloneElement(read.thead, {}, cloneElement(read.headRow, {}, heads))}
        {cloneElement(read.tbody, {}, order)}
      </table>
    </div>
  )
}

// Whether a list item is ticked: its checkbox, wherever Markdown put it (straight in the item, or in its paragraph).
const ticked = (li: El): boolean | null => {
  const walk = (node: ReactNode): boolean | null => {
    for (const c of kids(node)) {
      if (c.type === 'input') return !!c.props.checked
      const inside = walk(c.props.children)
      if (inside !== null) return inside
    }
    return null
  }
  return walk(li.props.children)
}
export function MdList({ children, className }: { children?: ReactNode; className?: string }): React.JSX.Element {
  const items = kids(children)
  if (className?.includes('contains-task-list')) {
    const ticks = items.map(ticked)
    if (ticks.length > 1 && ticks.every((t) => t !== null)) {
      const { done, of } = taskProgress(ticks as boolean[])
      return (
        <div className="md-tasks">
          <div className="vb-steps-top"><span className="vb-steps-count"><b>{done}</b> of {of} done</span><span className="vb-progress" role="progressbar" aria-valuemin={0} aria-valuemax={of} aria-valuenow={done} aria-label={`${done} of ${of} done`}><i style={{ width: `${(100 * done) / of}%` }} /></span></div>
          <ul className={className}>{children}</ul>
        </div>
      )
    }
  }
  // Every item is one file reference and nothing else: chips in a row.
  const onlyRefs = items.length > 1 && items.every((li) => {
    const inside = Children.toArray(li.props.children).filter((c) => typeof c !== 'string' || c.trim())
    return inside.length === 1 && isValidElement<{ children?: ReactNode; className?: string }>(inside[0]) && !inside[0].props.className && typeof inside[0].props.children === 'string' && looksLikeRef(inside[0].props.children)
  })
  return <ul className={onlyRefs ? `${className ?? ''} md-refs`.trim() : className}>{children}</ul>
}

// A fenced block that is an ASCII drawing: shown as it is, with one button under it.
export function AsciiOffer({ code, className }: { code: ReactNode; className?: string }): React.JSX.Element | null {
  const { session } = useVisualScope()
  const text = typeof code === 'string' ? code : ''
  if (!isAsciiDiagram(text.replace(/\n$/, ''), fencedLanguage(className))) return null
  return <div className="md-ascii-offer"><button type="button" className="sm" title="Asks Claude to draw this as a visual block. It goes in the chat box; you send it." onClick={() => prefillChat(redrawAsk(text), session)}>Redraw as a visual</button></div>
}
