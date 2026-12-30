// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { join } from '../../shared/path'
import { readdirSync, readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'
import { parseCss } from '../../shared/css-tokens'
import type { FlowSpec, WalkthroughSpec } from '../../shared/visual-blocks'
import { VISUAL_KINDS } from '../../shared/visual-kinds'
import { areaOf, groupFiles, reviewFiles } from '../../renderer/src/visuals/changemap'
import { arcPath, changeOf, formatValue, isMoney, niceTicks, slices, tickLabels } from '../../renderer/src/visuals/chart-math'
import { FIT_FLOOR, fitFlow, flowDir, flowGraph, flowScene, groupNode, LABEL_LINE, labelPlaces, layersOf, MAX_HEIGHT, NODE_W, nodeHeight, RULE_LINE, stepEdge, stepsAt } from '../../renderer/src/visuals/flow-scene'
import { mermaidTheme, sizedSvg } from '../../renderer/src/visuals/mermaid-theme'
import { shownLines } from '../../renderer/src/visuals/walk-lines'

// The pure parts behind the visual blocks (SIGNOFF-61), and the rule that a block never dresses as a card.
const src = (file: string): string => readFileSync(join(__dirname, '../../renderer/src', file), 'utf8')

describe('chart arithmetic', () => {
  it('axis steps are round, cover the data and always include 0', () => {
    expect(niceTicks(11, 95)).toEqual([0, 50, 100])
    expect(niceTicks(0, 41)).toEqual([0, 20, 40, 60])
    expect(niceTicks(0, 12900)).toEqual([0, 5000, 10000, 15000])
    expect(niceTicks(0.2, 0.9)).toEqual([0, 0.5, 1])
    expect(niceTicks(-40, 60)).toEqual([-50, 0, 50, 100])
    expect(niceTicks(5, 5)).toEqual([0, 2, 4, 6])
    expect(niceTicks(0, 0)).toEqual([0, 1])
  })
  it('an axis uses one style for all its labels', () => {
    expect(tickLabels([0, 5000, 10000, 15000])).toEqual(['0', '5K', '10K', '15K'])
    expect(tickLabels([0, 2000, 4000])).toEqual(['0', '2,000', '4,000'])
  })
  it('a number is written with its unit the way people write it', () => {
    expect(formatValue(1284)).toBe('1,284')
    expect(formatValue(12900, undefined, true)).toBe('12.9K')
    expect(formatValue(4200, undefined, true)).toBe('4,200')
    expect(formatValue(124, 's')).toBe('124 s')
    expect(formatValue(91.4, '%')).toBe('91.4%')
    expect(formatValue(25, '$')).toBe('$25')
    expect(formatValue(-25, '$')).toBe('-$25')
    expect(isMoney('₹')).toBe(true)
    expect(isMoney('ms')).toBe(false)
  })
  it('a change says how far and which way; whether that is good only when the tile says which way is better', () => {
    expect(changeOf({ value: 124, was: 181, better: 'lower' })).toEqual({ way: 'down', by: '31.5% lower', good: true })
    expect(changeOf({ value: 412, was: 398, better: 'higher' })).toEqual({ way: 'up', by: '3.5% higher', good: true })
    expect(changeOf({ value: 1, was: 0, better: 'lower' })).toEqual({ way: 'up', by: '1 higher', good: false })
    expect(changeOf({ value: 91.4, was: 90.8, unit: '%', better: 'higher' })).toEqual({ way: 'up', by: '0.6 pts higher', good: true })
    expect(changeOf({ value: 11, was: 12 })).toEqual({ way: 'down', by: '8.3% lower', good: null })
    expect(changeOf({ value: 5, was: 5, better: 'lower' })).toEqual({ way: 'same', by: 'No change', good: null })
    expect(changeOf({ value: 5 })).toBeNull()
    expect(changeOf({ value: 'fast', was: 3 })).toBeNull()
  })
  it('a pie’s parts fill the ring in order, and an arc is a closed path', () => {
    const parts = slices([1, 1, 2])
    expect(parts.map((p) => p.share)).toEqual([0.25, 0.25, 0.5])
    expect(parts[0].from).toBe(0)
    expect(parts[2].to).toBeCloseTo(2 * Math.PI)
    expect(slices([0, 0]).map((p) => p.share)).toEqual([0, 0])
    expect(arcPath(50, 50, 40, 20, 0, Math.PI / 2)).toBe('M50.00,10.00 A40,40 0 0 1 90.00,50.00 L70.00,50.00 A20,20 0 0 0 50.00,30.00 Z')
    expect(arcPath(50, 50, 40, 20, 0, 2 * Math.PI)).toMatch(/^M50\.00,10\.00 A40,40 0 1 1 49\.96,10\.00 /) // one part that is the whole
  })
})

const FLOW: FlowSpec = {
  nodes: [{ id: 'ui', label: 'Refund button' }, { id: 'svc', label: 'RefundService#call picks the method', note: 'n', ref: 'a.rb:1' }, { id: 'cards', label: 'gift_cards' }, { id: 'mail', label: 'RefundMailer' }],
  edges: [{ from: 'ui', to: 'svc', label: 'POST /refunds' }, { from: 'svc', to: 'cards' }, { from: 'svc', to: 'mail' }],
  steps: [{ at: 'ui', say: 'a' }, { at: 'svc', say: 'b' }, { at: 'mail', say: 'c' }, { at: 'svc', say: 'd' }]
}
describe('a flow as a scene for the Map’s layout', () => {
  it('has one box per node, sized by what it shows, and labelled arrows laid out with room for the label', () => {
    const scene = flowScene(FLOW, 'down')
    expect(scene.direction).toBe('DOWN')
    expect(scene.nodes.map((n) => [n.id, n.w, n.h])).toEqual([['ui', NODE_W, 46], ['svc', NODE_W, 46 + 17 + 17 + 19], ['cards', NODE_W, 46], ['mail', NODE_W, 46]])
    expect(nodeHeight({ id: 'x', label: 'x'.repeat(LABEL_LINE) })).toBe(46)
    // Rules listed in a box: a line each, two when long.
    expect(nodeHeight({ id: 'x', label: 'x', notes: ['Expires in 10 min', 'y'.repeat(RULE_LINE + 1)] })).toBe(46 + 9 + 16 + 32)
    expect(scene.edges.map((e) => [e.id, e.from, e.to, e.style, e.label])).toEqual([['e0', 'ui', 'svc', 'transition', 'POST /refunds'], ['e1', 'svc', 'cards', 'call', ''], ['e2', 'svc', 'mail', 'call', '']])
    const graph = flowGraph(flowScene(FLOW, 'right'), 'right')
    expect(graph.layoutOptions).toMatchObject({ 'elk.algorithm': 'layered', 'elk.direction': 'RIGHT', 'elk.layered.spacing.nodeNodeBetweenLayers': '64' })
    expect(graph.children).toHaveLength(4)
    expect(graph.edges![0]).toMatchObject({ id: 'e0', sources: ['ui'], targets: ['svc'], labels: [{ text: 'POST /refunds' }] })
  })
  it('reads left to right when its longest path fits the width, top to bottom when not; the block’s own choice wins', () => {
    expect(layersOf(FLOW)).toBe(3)
    expect(layersOf({ nodes: [{ id: 'a', label: 'a' }, { id: 'b', label: 'b' }], edges: [{ from: 'a', to: 'b' }, { from: 'b', to: 'a' }] })).toBe(2) // a loop ends
    expect(flowDir(FLOW, 1000)).toBe('right')
    expect(flowDir(FLOW, 700)).toBe('down')
    expect(flowDir({ ...FLOW, dir: 'right' }, 300)).toBe('right')
    expect(flowDir({ ...FLOW, dir: 'down' }, 3000)).toBe('down')
  })
  it('groups are frames around their boxes, laid out with them in one pass; arrow labels keep ELK’s own places', () => {
    const grouped: FlowSpec = { groups: [{ id: 'web', label: 'Browser' }, { id: 'unused', label: 'Nobody' }], nodes: [{ id: 'a', label: 'A', group: 'web' }, { id: 'b', label: 'B' }], edges: [{ from: 'a', to: 'b', label: 'calls' }] }
    const scene = flowScene(grouped, 'down')
    expect(scene.nodes.map((n) => [n.id, n.type, n.parent])).toEqual([[groupNode('web'), 'group', null], ['a', 'entity', groupNode('web')], ['b', 'entity', null]])
    const graph = flowGraph(scene, 'down')
    expect(graph.layoutOptions).toMatchObject({ 'elk.direction': 'DOWN', 'elk.hierarchyHandling': 'INCLUDE_CHILDREN' })
    expect(graph.children!.map((c) => [c.id, c.layoutOptions, c.children?.map((x) => x.id)])).toEqual([[groupNode('web'), { 'elk.padding': '[top=34,left=14,bottom=14,right=14]' }, ['a']], ['b', undefined, undefined]])
    const laid = { id: 'root', edges: [{ id: 'e0', sources: ['a'], targets: ['b'], labels: [{ text: 'calls', x: 10, y: 40, width: 40, height: 20 }] }, { id: 'e1', sources: ['a'], targets: ['b'] }] }
    expect(labelPlaces(flowScene(FLOW, 'down'), laid)).toEqual({ e0: { x: 30, y: 50 } })
    expect(labelPlaces(scene, laid)).toEqual({}) // inside groups the middle of the route is used
  })
  it('a step lights the arrow it arrived by, when the flow has that arrow', () => {
    expect([0, 1, 2, 3, 9].map((i) => stepEdge(FLOW, i))).toEqual([null, 'e0', 'e2', null, null])
    expect(Object.fromEntries(stepsAt(FLOW))).toEqual({ ui: [1], svc: [2, 4], mail: [3] })
    expect(stepsAt({ nodes: [], edges: [] }).size).toBe(0)
  })
  it('fits its width without shrinking past readable, and is never taller than the cap', () => {
    const box = (x: number, y: number): { x: number; y: number; w: number; h: number } => ({ x, y, w: NODE_W, h: 46 })
    const small = { rel: {}, abs: { a: box(12, 12), b: box(12 + NODE_W + 64, 12) }, edges: {} }
    expect(fitFlow(small, 900)).toEqual({ zoom: 1, x: (900 - (2 * NODE_W + 64)) / 2 - 12, y: 18 - 12, height: 46 + 36 })
    const wide = { rel: {}, abs: { a: box(0, 0), b: box(2000, 0) }, edges: {} }
    expect(fitFlow(wide, 600)).toMatchObject({ zoom: FIT_FLOOR, x: 18 }) // starts at its left edge; the rest is panned
    const tall = { rel: {}, abs: { a: box(0, 0), b: box(0, 3000) }, edges: {} }
    expect(fitFlow(tall, 600)).toMatchObject({ zoom: 1, height: MAX_HEIGHT, y: 18 }) // not shrunk to fit its height: it is panned
    expect(fitFlow(tall, 600, 900)).toMatchObject({ height: 900 }) // expanded: as tall as it is allowed
    expect(fitFlow({ rel: {}, abs: {}, edges: {} }, 600).height).toBe(120)
  })
})

describe('a change map’s groups', () => {
  it('group by the given area, else by the first two folders, in the order written', () => {
    expect(areaOf('app/services/billing/refund.rb')).toBe('app/services')
    expect(areaOf('Gemfile')).toBe('top level')
    const groups = groupFiles([{ path: 'app/services/a.rb', added: 8, removed: 2 }, { path: 'db/schema.rb', added: 2, removed: 0, area: 'database' }, { path: 'app/services/b.rb', added: 1, removed: 1 }, { path: 'db/migrate/1.rb', added: 9, removed: 0, area: 'database' }])
    expect(groups.map((g) => [g.area, g.files.map((f) => f.path), g.added, g.removed])).toEqual([['app/services', ['app/services/a.rb', 'app/services/b.rb'], 9, 3], ['database', ['db/schema.rb', 'db/migrate/1.rb'], 11, 0]])
  })
  it('"from": "review" counts each file’s lines from its diff', () => {
    expect(reviewFiles({ title: 'r', changes: [{ file: 'app/a.rb', diff: '@@ -1 +1,2 @@\n-a\n+b\n+c' }, { file: 'app/b.rb', diff: '' }] })).toEqual([{ path: 'app/a.rb', added: 2, removed: 1 }, { path: 'app/b.rb', added: 0, removed: 0 }])
  })
})

describe('a walkthrough’s lines', () => {
  const file = Array.from({ length: 20 }, (_, i) => (i === 4 ? '  def call(order)' : `line ${i + 1}`))
  const spec: WalkthroughSpec = { file: 'app/a.rb', lines: [5, 8], expect: 'def call(order)', steps: [{ lines: [5, 6], say: 'x' }] }
  it('come from the file as the app read it, numbered as in the file', () => {
    expect(shownLines(spec, file)).toEqual({ first: 5, lines: ['  def call(order)', 'line 6', 'line 7', 'line 8'], notes: [] })
    expect(shownLines({ code: 'a\nb', lang: 'ruby', steps: [] }, null)).toEqual({ first: 1, lines: ['a', 'b'], notes: [] })
  })
  it('a note says when the file no longer has them', () => {
    expect(shownLines({ ...spec, lines: [18, 24] }, file).notes).toEqual(['app/a.rb ends at line 20; lines up to 24 were asked for. It may have changed since this was written.', 'These lines no longer hold "def call(order)". The file may have changed since this was written.'])
    expect(shownLines({ ...spec, lines: [30, 34] }, file)).toEqual({ first: 30, lines: [], notes: ['app/a.rb has 20 lines; lines 30 to 34 were asked for. It may have changed since this was written.'] })
    expect(shownLines({ ...spec, expect: 'def refund' }, file).notes).toEqual(['These lines no longer hold "def refund". The file may have changed since this was written.'])
  })
})

describe('mermaid in the app’s colours', () => {
  it('takes every colour from the page’s tokens', () => {
    const theme = mermaidTheme((name) => ` token(${name}) `)
    expect(theme.primaryTextColor).toBe('token(--ink)')
    expect(theme.background).toBe('token(--sheet)')
    expect(theme.lineColor).toBe('token(--quiet)')
    expect(Object.entries(theme).filter(([k, v]) => k !== 'fontSize' && !/^token\(--[\w-]+\)$/.test(v))).toEqual([])
  })
  it('its SVG gets a size of its own, to be shown as a picture', () => {
    expect(sizedSvg('<svg id="m" width="100%" style="max-width: 500px;" viewBox="0 0 500 250" role="img"><g/></svg>', 1)).toBe('<svg width="500" height="250" id="m" viewBox="0 0 500 250" role="img"><g/></svg>')
    expect(sizedSvg('<svg width="100%" viewBox="-8 -8 400.5 200"><g/></svg>', 0.5)).toBe('<svg width="201" height="100" viewBox="-8 -8 400.5 200"><g/></svg>')
    expect(sizedSvg('<svg><g/></svg>')).toBe('<svg><g/></svg>') // no viewBox: left as it is
  })
})

// SIGNOFF-61/D5: only the app draws what you sign. A block (and the picture and placeholder parts) must never use a
// card's classes, so nothing Claude writes can look like a decision, a review or a permission card.
describe('a visual block never dresses as a card', () => {
  const CARD_CLASSES = ['card', 'ccard', 'flag', 'card-flag', 'sign-line', 'sign-x', 'sign-hint', 'sign-by', 'sign-acts', 'stamp', 'seal', 'scribble', 'opt', 'opts', 'opt-key', 'opt-head', 'point-tag', 'suggests', 'pill', 'primary', 'danger', 'warn', 'draft', 'plan', 'decision', 'settled']
  const dir = join(__dirname, '../../renderer/src/visuals')
  const files = readdirSync(dir).filter((f) => f.endsWith('.tsx'))
  // Class names as the files write them: in className="…" and className={…} (the fixed words of every string in the
  // braces), and in any other string that starts with one of the blocks' own prefixes (a class list built in a const).
  // A class added inside ${ … } (`${on ? ' sel' : ''}`) counts too.
  const HOLE = /\$\{([^{}]*(?:\{[^{}]*\}[^{}]*)*)\}/g
  const words = (text: string): string[] => [...text.replace(HOLE, ' ').split(/\s+/), ...[...text.matchAll(HOLE)].flatMap((m) => [...m[1].matchAll(/'([^']*)'|"([^"]*)"/g)].flatMap((q) => (q[1] ?? q[2]).split(/\s+/)))].filter(Boolean)
  const literals = (code: string): string[] => [...code.matchAll(/'([^'\n]*)'|"([^"\n]*)"|`([^`]*)`/g)].map((m) => m[1] ?? m[2] ?? m[3])
  function classesIn(code: string): string[] {
    const out: string[] = []
    for (const m of code.matchAll(/className=/g)) {
      const at = m.index + m[0].length
      if (code[at] === '"') { out.push(...words(code.slice(at + 1, code.indexOf('"', at + 1)))); continue }
      let [depth, end] = [0, at]
      do { if (code[end] === '{') depth++; else if (code[end] === '}') depth--; end++ } while (depth > 0 && end < code.length)
      out.push(...literals(code.slice(at, end)).flatMap(words))
    }
    return [...out, ...literals(code).filter((l) => /^(vb|md)-/.test(l)).flatMap(words)]
  }
  it('the check sees class names, and knows the card’s', () => {
    expect(files.length).toBeGreaterThanOrEqual(12)
    expect([...new Set(classesIn(`<a className="x y" /><b className={'vb ' + (on ? 'play' : '')} /><i className={\`vb-mk t-\${tone} z\${on ? ' sel' : ''}\`} />; const cls = \`vb-part\${dim ? ' dim' : ''}\``))].sort()).toEqual(['dim', 'play', 'sel', 't-', 'vb', 'vb-mk', 'vb-part', 'x', 'y', 'z'])
    const cards = src('board/SignParts.tsx') + src('board/Cards.tsx') + src('chat/ApprovalCard.tsx')
    for (const c of ['flag', 'card-flag', 'sign-line', 'stamp', 'seal', 'sign-acts', 'ccard', 'point-tag', 'suggests']) expect(classesIn(cards), c).toContain(c)
  })
  it('no file of the blocks writes a card class', () => {
    const used = files.flatMap((f) => classesIn(src(`visuals/${f}`)).map((c) => [f, c] as const))
    expect(used.length).toBeGreaterThan(120)
    expect(used.filter(([, c]) => CARD_CLASSES.includes(c))).toEqual([])
    // Every block is drawn by one of these files; the callout by blocks.tsx.
    expect(src('visuals/blocks.tsx')).toContain('export function Callout(')
    for (const kind of VISUAL_KINDS) expect(src('visuals/BlockBody.tsx'), kind).toContain(`case '${kind}':`)
    // The card's own buttons are tools, not sign-off buttons: none approves, declines or signs anything.
    expect(src('visuals/BlockBody.tsx') + src('visuals/Drawer.tsx')).not.toMatch(/>\s*(Approve|Decline|Sign off|Accept|Allow)\b/)
  })
  it('the blocks’ stylesheet styles no card class, and a callout has no button', () => {
    const selectors = parseCss('visuals.css', src('assets/visuals.css')).flatMap((r) => [...r.selector.matchAll(/\.([A-Za-z][\w-]*)/g)].map((m) => m[1]))
    expect(selectors.length).toBeGreaterThan(200)
    expect([...new Set(selectors.filter((c) => CARD_CLASSES.includes(c)))]).toEqual([])
    const callout = src('visuals/blocks.tsx').match(/export function Callout[\s\S]*?\n}\n/)![0]
    expect(callout).not.toMatch(/<button|<input/)
    // In a plan card the blocks sit inside the plan's own area; the flag, the sign line and the buttons stay the app's.
    const card = src('chat/ApprovalCard.tsx')
    expect(card).toMatch(/<Flag>Sign here<\/Flag>[\s\S]*<VisualScopeContext\.Provider value=\{scope\}><div className="md plan-body">[\s\S]*<\/VisualScopeContext\.Provider>\s*<SignLine stamp=\{null\} \/>/)
  })
})
