// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { join } from '../../shared/path'
import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'
import { diffCounts, hasDetails, LIMITS, MAX_PROBLEMS, MAX_SOURCE, parseBlock, parseRef, partsOf, problemText, STATUSES, type Parsed, type Specs } from '../../shared/visual-blocks'
import { aboutAsk, fenceClosed, fixAsk, hasVisual, interactiveAsk, isVisualKind, KIND_NAME, redrawAsk, VISUAL_KINDS, visualId, visualizeAsk, type VisualKind } from '../../shared/visual-kinds'
import { LIVE_MAX_HTML } from '../../shared/live-visual'

// Visual blocks (SIGNOFF-61): what Claude may write in each, and what the app says when it is wrong.
const parse = (kind: VisualKind, spec: unknown): Parsed => parseBlock(kind, typeof spec === 'string' ? spec : JSON.stringify(spec))
const problems = (kind: VisualKind, spec: unknown): string[] => {
  const p = parse(kind, spec)
  return p.ok ? [] : p.problems.map(problemText)
}
const spec = (kind: VisualKind, s: unknown): unknown => {
  const p = parse(kind, s)
  if (!p.ok) throw new Error(p.problems.map(problemText).join('; '))
  return p.spec
}

// One good block of each kind: the smallest that says something.
const GOOD: Record<Exclude<VisualKind, 'mermaid'>, unknown> = {
  flow: { nodes: [{ id: 'a', label: 'RefundService#call', kind: 'service', ref: 'app/services/refund_service.rb:5' }, { id: 'b', label: 'gift_cards', kind: 'table' }], edges: [{ from: 'a', to: 'b', label: 'top_up!' }], steps: [{ at: 'a', say: 'Picks the method.' }] },
  walkthrough: { file: 'app/services/refund_service.rb', lines: [5, 14], steps: [{ lines: [7, 9], say: 'The gift card branch.' }] },
  compare: { options: [{ id: 'a', name: 'Enum', recommended: true }, { id: 'b', name: 'Table' }], rows: [{ criterion: 'No migration', values: { a: { mark: 'yes' }, b: { mark: 'no', text: 'one new table' } } }] },
  chart: { type: 'bar', x: ['Mon', 'Tue'], series: [{ name: 'p95', values: [120, 90] }], unit: 'ms' },
  stats: [{ label: 'Specs passing', value: 412, was: 398, better: 'higher' }],
  timeline: [{ at: '10:02', title: 'Deployed', kind: 'done' }],
  steps: [{ title: 'Add the column', state: 'done' }],
  changemap: { files: [{ path: 'app/models/order.rb', added: 12, removed: 3 }] },
  callout: { kind: 'warning', title: 'top_up! raises', text: 'On an expired card.' },
  live: { file: 'tmp/visuals/otp.html', title: 'OTP limits' }
}

describe('the block names', () => {
  it('are eleven, each with a name in the app’s words; live is the only one that is not drawn from a description', () => {
    expect([...VISUAL_KINDS]).toEqual(['flow', 'walkthrough', 'compare', 'chart', 'stats', 'timeline', 'steps', 'changemap', 'callout', 'mermaid', 'live'])
    expect(Object.keys(KIND_NAME).sort()).toEqual([...VISUAL_KINDS].sort())
    expect(isVisualKind('flow')).toBe(true)
    for (const not of ['ruby', 'json', 'Flow', '', null, undefined]) expect(isVisualKind(not)).toBe(false)
  })
})

describe('a good block', () => {
  it('of every kind parses to what was written', () => {
    for (const [kind, s] of Object.entries(GOOD)) expect(parse(kind as VisualKind, s), kind).toEqual({ ok: true, spec: s })
    expect(parse('mermaid', 'graph TD\n  a --> b')).toEqual({ ok: true, spec: { text: 'graph TD\n  a --> b' } })
  })
  it('takes the short forms: a mark as a word, a number as an x label, a snippet instead of a file', () => {
    expect(spec('compare', { options: [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }], rows: [{ criterion: 'c', values: { a: 'yes', b: 'n/a' } }] })).toMatchObject({ rows: [{ values: { a: { mark: 'yes' }, b: { mark: 'n/a' } } }] })
    expect(spec('chart', { type: 'line', x: [2025, 2026], series: [{ name: 'n', values: [1, -2] }] })).toMatchObject({ x: ['2025', '2026'] })
    expect(spec('walkthrough', { code: 'def call\n  1\nend\n', lang: 'ruby', steps: [{ lines: [2, 2], say: 'x' }] })).toMatchObject({ code: 'def call\n  1\nend', lang: 'ruby' })
    expect(spec('changemap', { from: 'review' })).toEqual({ from: 'review' })
    expect(spec('stats', [{ label: 'Run', value: '2m 4s' }])).toEqual([{ label: 'Run', value: '2m 4s' }])
    expect(spec('chart', { type: 'bar', x: ['a'], series: [{ name: 'Before', values: [2] }, { name: 'After', values: [1] }], before: 'Before', after: 'After' })).toMatchObject({ before: 'Before', after: 'After' })
  })
})

describe('a bad block says which field is wrong', () => {
  it('not JSON, empty, or too long: the block as a whole', () => {
    expect(problems('flow', '{"nodes": [')[0]).toMatch(/^not valid JSON: /)
    expect(problems('chart', '   ')).toEqual(['the block is empty'])
    expect(problems('mermaid', '')).toEqual(['the block is empty'])
    expect(problems('callout', 'x'.repeat(MAX_SOURCE + 1))).toEqual([`the block is ${MAX_SOURCE + 1} characters; at most ${MAX_SOURCE}`])
    expect(problems('mermaid', 'x'.repeat(MAX_SOURCE + 1))).toHaveLength(1)
  })
  it('a wrong type or value names the field and what it may be', () => {
    expect(problems('flow', { nodes: [{ id: 'a', label: 'A', kind: 'worker' }] })).toEqual(['nodes[0].kind: must be one of service, job, table, screen, external, decision (got "worker")'])
    expect(problems('flow', { nodes: 'a' })).toEqual(['nodes: must be a list'])
    expect(problems('flow', [])).toEqual(['must be an object with title, sub, dir, groups, compare, nodes, edges, steps', 'nodes: must be a list'])
    expect(problems('flow', { nodes: [{ id: 'a', label: 7 }] })).toEqual(['nodes[0].label: must be text'])
    expect(problems('chart', { type: 'bar', x: ['a'], series: [{ name: 'n', values: ['1'] }] })).toEqual(['series[0].values[0]: must be a number'])
    expect(problems('chart', { type: 'donut', x: ['a'], series: [{ name: 'n', values: [1] }] })).toEqual(['type: must be one of bar, line, area, pie, stacked (got "donut")'])
    expect(problems('stats', [{ label: 'x', value: true }])).toEqual(['[0].value: must be a number or short text'])
    expect(problems('stats', { label: 'x', value: 1 })).toEqual(['must be a list'])
    expect(problems('steps', [{ title: 'x', state: 'finished' }])).toEqual(['[0].state: must be one of done, doing, todo, blocked (got "finished")'])
    expect(problems('timeline', [{ at: 'now', title: '' }])).toEqual(['[0].title: must be text'])
    expect(problems('callout', { kind: 'decision card', title: 'x', text: 'y' })).toEqual(['kind: must be one of finding, warning, decision, note (got "decision card")'])
    expect(problems('walkthrough', { file: 'a.rb', lines: [9, 2], steps: [{ lines: [1, 1], say: 'x' }] })[0]).toBe('lines: must be [first line, last line], counted from 1')
    expect(problems('changemap', { files: [{ path: 'a.rb', added: 1.5, removed: -1 }] })).toEqual(['files[0].added: must be a whole number', 'files[0].removed: must be 0 or more'])
  })
  it('an unknown key is refused by name, never dropped', () => {
    expect(problems('flow', { nodes: [{ id: 'a', label: 'A', colour: 'green' }] })).toEqual(['nodes[0].colour: unknown key; allowed: id, label, kind, ref, note, notes, group, detail, refs, status, tags, changes'])
    expect(problems('callout', { kind: 'note', title: 'x', text: 'y', buttons: ['Approve'] })).toEqual(['buttons: unknown key; allowed: kind, title, text, refs, status, tags, changes'])
    expect(problems('chart', { ...(GOOD.chart as object), colors: ['red'] })).toEqual(['colors: unknown key; allowed: type, title, sub, x, series, unit, before, after, notes'])
    expect(problems('stats', [{ label: 'x', value: 1, trend: [1, 2] }])).toEqual(['[0].trend: unknown key; allowed: label, value, unit, was, better, detail, refs, status, tags, changes'])
    expect(problems('compare', { ...(GOOD.compare as object), rows: [{ criterion: 'c', values: { a: 'yes', b: 'no', z: 'yes' } }] })).toEqual(['rows[0].values.z: unknown key; allowed: a, b'])
  })
  it('parts that must agree with each other', () => {
    expect(problems('flow', { nodes: [{ id: 'a', label: 'A' }, { id: 'a', label: 'B' }], edges: [{ from: 'a', to: 'c' }], steps: [{ at: 'x', say: 's' }] }))
      .toEqual(['nodes[1].id: "a" is used twice', 'edges[0].to: no node has the id "c"', 'steps[0].at: no node has the id "x"'])
    expect(problems('flow', { nodes: [{ id: 'a', label: 'A', ref: 'app/a.rb' }] })).toEqual(['nodes[0].ref: must be "path:line"'])
    expect(problems('walkthrough', { file: 'a.rb', lines: [5, 14], steps: [{ lines: [3, 6], say: 'x' }] })).toEqual(['steps[0].lines: must be inside 5 to 14 (the lines shown)'])
    expect(problems('walkthrough', { code: 'a\nb', lang: 'ruby', steps: [{ lines: [2, 3], say: 'x' }] })).toEqual(['steps[0].lines: must be inside 1 to 2 (the snippet)'])
    expect(problems('walkthrough', { file: 'a.rb', lines: [1, 2], code: 'x', steps: [{ lines: [1, 1], say: 'x' }] })[0]).toBe('code: give either file with lines, or code with lang (one of the two)')
    expect(problems('walkthrough', { steps: [{ lines: [1, 1], say: 'x' }] })[0]).toBe('file: give either file with lines, or code with lang (one of the two)')
    expect(problems('compare', { options: [{ id: 'a', name: 'A', recommended: true }, { id: 'b', name: 'B', recommended: true }], rows: [{ criterion: 'c', values: { a: 'yes' } }] }))
      .toEqual(['options: only one option can be recommended', 'rows[0].values.b: missing; every option needs a value (use "n/a")'])
    expect(problems('chart', { type: 'bar', x: ['a', 'b'], series: [{ name: 'n', values: [1] }] })).toEqual(['series[0].values: has 1 numbers for 2 x labels'])
    expect(problems('chart', { type: 'pie', x: ['a'], series: [{ name: 'n', values: [-1] }] })).toEqual(['series[0].values[0]: must be 0 or more', 'series[0].values: a pie needs at least one number above 0'])
    expect(problems('chart', { type: 'bar', x: ['a'], series: [{ name: 'n', values: [1] }], before: 'n' })).toEqual(['after: before and after go together'])
    expect(problems('chart', { type: 'line', x: ['a'], series: [{ name: 'n', values: [1] }, { name: 'm', values: [1] }], before: 'n', after: 'm' })).toEqual(['before: only a bar chart pairs before and after', 'after: only a bar chart pairs before and after'])
    expect(problems('chart', { type: 'bar', x: ['a'], series: [{ name: 'n', values: [1] }, { name: 'm', values: [1] }, { name: 'o', values: [1] }], before: 'n', after: 'm' })).toEqual(['series: a before and after chart has exactly those two series'])
    expect(problems('stats', [{ label: 'x', value: 'fast', was: 3 }])).toEqual(['[0].was: needs value to be a number'])
    expect(problems('changemap', {})).toEqual(['files: give either files, or "from": "review" (one of the two)'])
    expect(problems('changemap', { from: 'review', files: [] })[0]).toBe('from: give either files, or "from": "review" (one of the two)')
  })
  it('sizes are capped, and the cap is said', () => {
    const nodes = Array.from({ length: LIMITS.flowNodes + 1 }, (_, i) => ({ id: `n${i}`, label: 'x' }))
    expect(problems('flow', { nodes })).toEqual([`nodes: has ${LIMITS.flowNodes + 1}; at most ${LIMITS.flowNodes}`])
    expect(problems('flow', { nodes: [{ id: 'a', label: 'x'.repeat(LIMITS.label + 1) }] })).toEqual([`nodes[0].label: is ${LIMITS.label + 1} characters; at most ${LIMITS.label}`])
    expect(problems('walkthrough', { file: 'a.rb', lines: [1, LIMITS.codeLines + 1], steps: [{ lines: [1, 1], say: 'x' }] })).toEqual([`lines: covers ${LIMITS.codeLines + 1} lines; at most ${LIMITS.codeLines}`])
    expect(problems('compare', { options: [{ id: 'a', name: 'A' }], rows: [{ criterion: 'c', values: { a: 'yes' } }] })).toEqual(['options: needs at least 2'])
    expect(problems('chart', { type: 'pie', x: ['a', 'b', 'c', 'd', 'e', 'f', 'g'], series: [{ name: 'n', values: [1, 1, 1, 1, 1, 1, 1] }] })[0]).toBe(`x: has 7; at most ${LIMITS.pieSlices}`)
    expect(problems('chart', { type: 'pie', x: ['a'], series: [{ name: 'n', values: [1] }, { name: 'm', values: [1] }] })).toEqual(['series: has 2; at most 1'])
    expect(problems('stats', Array.from({ length: LIMITS.stats + 1 }, () => ({ label: 'x', value: 1 })))).toEqual([`: has ${LIMITS.stats + 1}; at most ${LIMITS.stats}`.replace(/^: /, '')])
    expect(problems('steps', [])).toEqual(['needs at least 1'])
    // A block with many mistakes lists the first few, not hundreds.
    expect(problems('timeline', Array.from({ length: 20 }, () => ({})))).toHaveLength(MAX_PROBLEMS)
  })
})

// What every part may carry, and the parts the card lets you click.
describe('the parts of a block', () => {
  const journey = { compare: { before: 'Today', after: 'After ABC-12' }, groups: [{ id: 'web', label: 'Browser' }],
    nodes: [{ id: 'otp', label: 'Enter OTP', kind: 'screen', group: 'web', status: 'new', ref: 'app/views/otp.html.erb:3', notes: ['Expires in 10 min'], detail: 'The shopper types the code.', changes: 'A new step.', refs: ['app/models/otp.rb:31'], tags: ['rate limited'] }, { id: 'amount', label: 'Amount', status: 'changed', note: 'how much to spend' }],
    edges: [{ from: 'otp', to: 'amount', label: 'code ok', status: 'new', detail: 'Only with the right code.' }, { from: 'otp', to: 'amount' }] }
  it('a flow takes two states, groups, rules in a box, and facts on boxes and arrows', () => {
    expect(parse('flow', journey)).toEqual({ ok: true, spec: journey })
    expect(problems('flow', { ...journey, compare: { before: 'Today' } })).toEqual(['compare.after: must be text'])
    expect(problems('flow', { nodes: [{ id: 'a', label: 'A', group: 'nowhere' }] })).toEqual(['nodes[0].group: no group has the id "nowhere"'])
    expect(problems('flow', { nodes: [{ id: 'a', label: 'A', status: 'done', refs: ['ok.rb:1', ''], tags: 'x' }] })).toEqual(['nodes[0].refs[1]: must be text', 'nodes[0].status: must be one of live, branch, new, changed, removed, missing, planned, problem (got "done")', 'nodes[0].tags: must be a list'])
    expect(problems('flow', { nodes: [{ id: 'a', label: 'A', detail: 'x'.repeat(LIMITS.detail + 1), notes: Array(LIMITS.nodeNotes + 1).fill('r') }] })).toEqual([`nodes[0].notes: has ${LIMITS.nodeNotes + 1}; at most ${LIMITS.nodeNotes}`, `nodes[0].detail: is ${LIMITS.detail + 1} characters; at most ${LIMITS.detail}`])
    expect([...STATUSES]).toEqual(['live', 'branch', 'new', 'changed', 'removed', 'missing', 'planned', 'problem'])
  })
  it('every block names its parts, each with a stable id, a label, its facts and every line it cites', () => {
    const flow = partsOf('flow', journey as Specs['flow'])
    expect(flow.map((p) => [p.id, p.what, p.label])).toEqual([['n:otp', 'Box', 'Enter OTP'], ['n:amount', 'Box', 'Amount'], ['e:0', 'Arrow', 'code ok: Enter OTP → Amount'], ['e:1', 'Arrow', 'Enter OTP → Amount']])
    expect(flow[0]).toMatchObject({ cites: ['app/views/otp.html.erb:3', 'app/models/otp.rb:31'], names: 'Enter OTP', info: { status: 'new', detail: 'The shopper types the code.', changes: 'A new step.', tags: ['rate limited'] } })
    expect(flow[1].info.detail).toBe('how much to spend') // a box's note is its detail when it has no other
    expect(flow.map(hasDetails)).toEqual([true, true, true, false])
    expect(partsOf('compare', spec('compare', GOOD.compare) as Specs['compare']).map((p) => p.id)).toEqual(['o:a', 'o:b', 'r:0', 'c:0:a', 'c:0:b'])
    const chart = partsOf('chart', spec('chart', { type: 'line', x: ['W1', 'W2'], unit: 'ms', series: [{ name: 'p95', values: [1200, 90], detail: 'The slow path.' }], notes: [{ at: 'W2', detail: 'The cache went in.', status: 'changed' }] }) as Specs['chart'])
    expect(chart.map((p) => [p.id, p.what, p.info.detail, p.info.status])).toEqual([['s:p95', 'Series', 'The slow path.', undefined], ['x:0', 'Point', '- p95: **1,200 ms**', undefined], ['x:1', 'Point', '- p95: **90 ms**\n\nThe cache went in.', 'changed']])
    expect(problems('chart', { type: 'bar', x: ['a'], series: [{ name: 'n', values: [1] }], notes: [{ at: 'b', detail: 'x' }] })).toEqual(['notes[0].at: no x label is "b"'])
    expect(partsOf('walkthrough', spec('walkthrough', GOOD.walkthrough) as Specs['walkthrough'])).toEqual([{ id: 'w:0', what: 'Step', label: 'Lines 7–9', info: { detail: 'The gift card branch.' }, cites: ['app/services/refund_service.rb:7'], names: null }])
    expect(partsOf('changemap', spec('changemap', GOOD.changemap) as Specs['changemap'])).toEqual([{ id: 'f:app/models/order.rb', what: 'File', label: 'app/models/order.rb', info: { detail: '12 added, 3 removed' }, cites: ['app/models/order.rb'], names: null }])
    expect(partsOf('stats', spec('stats', GOOD.stats) as Specs['stats']).map((p) => p.id)).toEqual(['k:0'])
    expect(partsOf('timeline', spec('timeline', [{ at: 'now', title: 'Failed', refs: ['a.rb:1'], status: 'problem' }]) as Specs['timeline'])).toMatchObject([{ id: 't:0', cites: ['a.rb:1'], info: { status: 'problem' } }])
    expect(partsOf('steps', spec('steps', GOOD.steps) as Specs['steps']).map((p) => p.id)).toEqual(['i:0'])
    expect(partsOf('callout', spec('callout', { ...(GOOD.callout as object), refs: ['a.rb:2'] }) as Specs['callout'])).toEqual([{ id: 'self', what: 'Callout', label: 'top_up! raises', cites: ['a.rb:2'], info: { refs: ['a.rb:2'] }, names: null }])
    expect(partsOf('callout', spec('callout', GOOD.callout) as Specs['callout']).map(hasDetails)).toEqual([false]) // its text is already on screen
    expect(partsOf('mermaid', { text: 'graph TD' })).toEqual([]) // the diagram is one picture: only the whole can be commented on
    expect(partsOf('live', { file: 'a.html' })).toEqual([]) // its parts are named by the page, as they are clicked
  })
  it('a live visual is a file the session wrote, with a height inside the limits', () => {
    expect(problems('live', { file: 'tmp/otp.txt' })).toEqual(['file: must be an .html file the session wrote'])
    expect(problems('live', { file: 'a.html', height: 5000, html: '<b>' })).toEqual(['html: unknown key; allowed: file, title, sub, height', `height: must be ${LIMITS.liveHeight[1]} or less`])
    expect(problems('live', {})).toEqual(['file: must be text'])
  })
})

describe('file:line', () => {
  it('reads a path with a line, a range, or neither', () => {
    expect(parseRef('app/models/order.rb:12')).toEqual({ path: 'app/models/order.rb', line: 12, to: null })
    expect(parseRef(' app/models/order.rb:12-20 ')).toEqual({ path: 'app/models/order.rb', line: 12, to: 20 })
    expect(parseRef('db/schema.rb')).toEqual({ path: 'db/schema.rb', line: null, to: null })
    expect(parseRef('a.rb:0')).toBeNull()
    expect(parseRef('')).toBeNull()
    expect(parseRef('a\nb.rb:1')).toBeNull()
  })
  it('counts a diff’s added and removed lines, not its file header', () => {
    expect(diffCounts('--- a/x.rb\n+++ b/x.rb\n@@ -1,3 +1,4 @@\n class X\n-  old\n+  new\n+  more\n end')).toEqual({ added: 2, removed: 1 })
    expect(diffCounts('')).toEqual({ added: 0, removed: 0 })
  })
})

describe('a fence that is still arriving', () => {
  it('is closed only by a fence of the same kind, at least as long', () => {
    expect(fenceClosed('```flow\n{"nodes": []}\n```')).toBe(true)
    expect(fenceClosed('```flow\n{"nodes": []}\n```\n')).toBe(true)
    expect(fenceClosed('~~~~chart\n{}\n~~~~')).toBe(true)
    expect(fenceClosed('  > ```flow\n  > {}\n  > ```')).toBe(true)
    expect(fenceClosed('```flow\n{"nodes": [')).toBe(false)
    expect(fenceClosed('```flow')).toBe(false)
    expect(fenceClosed('````flow\n{}\n```')).toBe(false)
    expect(fenceClosed('```flow\n{}\n~~~')).toBe(false)
    expect(fenceClosed('```flow\n{}\n``` trailing')).toBe(false)
  })
  it('a reply that already holds a visual is told apart from one that only shows code', () => {
    expect(hasVisual('Here:\n\n```flow\n{}\n```')).toBe(true)
    expect(hasVisual('- a list\n  ```chart\n  {}\n  ```')).toBe(true)
    expect(hasVisual('```ruby\nflow = 1\n```')).toBe(false)
    expect(hasVisual('the flow block')).toBe(false)
  })
})

describe('what the app puts in the chat box', () => {
  it('Visualize names the newest reply as "above" and quotes an older one', () => {
    expect(visualizeAsk('Found it.', true)).toBe('Show the reply above as a visual (flow / compare / chart, whichever fits).')
    expect(visualizeAsk('## Found it\n`RefundService#call` always creates **store credit**, whatever the customer paid with.', false))
      .toBe('Show your reply that starts "Found it" as a visual (flow / compare / chart, whichever fits).')
    expect(visualizeAsk('`RefundService#call` always creates **store credit**, whatever the customer paid with, and more', false))
      .toBe('Show your reply that starts "RefundService#call always creates store credit, whatever the" as a visual (flow / compare / chart, whichever fits).')
  })
  it('Make it interactive asks for a live visual; Redraw names the ASCII drawing; Ask Claude starts a question', () => {
    expect(interactiveAsk('Found it.', true)).toBe('Show the reply above as a live visual I can click through (a `live` block; use the kit so its parts can be selected).')
    expect(redrawAsk('+-----+   +-----+\n| a   |-->| b   |\n')).toBe('Redraw the ASCII diagram that starts "+-----+   +-----+" as a visual block (flow or compare, whichever fits), with a detail for each part.')
    expect(aboutAsk('Gift card at checkout', 'Enter OTP')).toBe('About "Enter OTP" in "Gift card at checkout": ')
    expect(aboutAsk('Gift card at checkout', null)).toBe('About "Gift card at checkout": ')
  })
  it('a visual keeps one id for what was written, so its comments find it again', () => {
    expect(visualId('flow', '{"nodes":[]}')).toBe(visualId('flow', '{"nodes":[]}'))
    expect(visualId('flow', '{"nodes":[]}')).toMatch(/^flow-[0-9a-z]{4,8}$/)
    expect(visualId('flow', '{"nodes":[]}')).not.toBe(visualId('flow', '{"nodes":[ ]}'))
    expect(visualId('chart', '{"nodes":[]}')).not.toBe(visualId('flow', '{"nodes":[]}'))
  })
  it('"Ask Claude to fix" says which block, where, and what is wrong', () => {
    expect(fixAsk('flow', 'your reply above', ['nodes[0].kind: must be one of service, job (got "worker")', 'edges[0].to: no node has the id "c"']))
      .toBe('The flow block in your reply above cannot be drawn: nodes[0].kind: must be one of service, job (got "worker"); edges[0].to: no node has the id "c". Send it again, corrected.')
  })
})

// What sessions are told (resources/protocol.md), and the longer reference they can print (signoff visuals).
describe('the guidance for Claude', () => {
  const resources = join(__dirname, '../../../resources')
  const protocol = readFileSync(join(resources, 'protocol.md'), 'utf8')
  const section = protocol.slice(protocol.indexOf('## Visuals'), protocol.indexOf('## God mode beta'))
  it('has a Visuals section that says when to draw (cheapest first), names every block, and stays small', () => {
    expect(section.startsWith('## Visuals\n')).toBe(true)
    for (const kind of VISUAL_KINDS) expect(section, `${kind} in the table`).toMatch(new RegExp(`\\| ${kind} \\|`))
    for (const rule of ['A short or simple answer stays text', 'only when the content has a shape', 'only when the user asks for one', 'Never on your own', 'Never draw ASCII diagrams', 'Do not repeat it in words',
      'signoff visuals', '"detail"', '"refs"', '"status"', '"changes"', 'path:line', 'Never put secrets, tokens or customer data', 'signoff comment reply']) expect(section, rule).toContain(rule)
    // The order is the rule: text, then a block, then a live visual.
    expect(section.indexOf('stays text')).toBeLessThan(section.indexOf('A visual block, only when'))
    expect(section.indexOf('A visual block, only when')).toBeLessThan(section.indexOf('A live visual (a page you write)'))
    // Every session pays for this text: it stays well under the 900 words it was allowed. The shapes are in the reference.
    expect(section.split(/\s+/).filter(Boolean).length).toBeLessThan(600)
    expect(section).not.toContain('{"')
    // No setting changes it: the rule is the same for every session.
    const settings = readFileSync(join(__dirname, '../settings.ts'), 'utf8')
    expect(settings).not.toMatch(/visuals|liveVisuals/i)
  })
  it('the reference has an example of every block, each one drawable, and quotes the real limits', () => {
    const reference = readFileSync(join(resources, 'visuals-reference.md'), 'utf8')
    const fences = [...reference.matchAll(/^```(\w+)\n([\s\S]*?)\n```$/gm)].map((m) => [m[1], m[2]])
    expect([...new Set(fences.map(([k]) => k))].sort()).toEqual([...VISUAL_KINDS].sort())
    for (const [kind, body] of fences) expect(problems(kind as VisualKind, body), `${kind}: ${body}`).toEqual([])
    for (const line of [`| flow | ${LIMITS.flowNodes} boxes, ${LIMITS.flowEdges} arrows, ${LIMITS.playSteps} steps, ${LIMITS.groups} groups; label ${LIMITS.label}, note ${LIMITS.note}, caption ${LIMITS.say}; ${LIMITS.nodeNotes} rules in a box |`,
      `| walkthrough | ${LIMITS.codeLines} lines of code, ${LIMITS.walkSteps} steps; caption ${LIMITS.say} |`, `| compare | 2 to ${LIMITS.options} options, ${LIMITS.rows} rows; a cell's text ${LIMITS.cell} |`,
      `| chart | ${LIMITS.chartPoints} x labels, ${LIMITS.chartSeries} series; pie: 1 series, ${LIMITS.pieSlices} parts |`, `| stats | ${LIMITS.stats} |`, `| timeline, steps | ${LIMITS.timeline} |`,
      `| changemap | ${LIMITS.files} files |`, `| callout | title ${LIMITS.title}, text ${LIMITS.text * 2} |`, `| any | ${MAX_SOURCE.toLocaleString('en-US')} characters; title ${LIMITS.title}; a part: detail ${LIMITS.detail}, changes ${LIMITS.changes}, ${LIMITS.refs} refs, ${LIMITS.tags} tags |`,
      `| live | a page of ${LIVE_MAX_HTML / 1024} KB; height ${LIMITS.liveHeight[0]} to ${LIMITS.liveHeight[1]} |`]) expect(reference).toContain(line)
  })
})
