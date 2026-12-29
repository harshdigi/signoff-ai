// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { addComment, addVisualComment, openComments, replyComment, sendComments } from '../../shared/comments'
import { HOUSE_TINTED, STATUS_TINT } from '../../shared/look-gate'
import { frameDocument, LIVE_CSP, LIVE_CSP_META, LIVE_KIT, LIVE_KIT_VERSION, LIVE_MAX_HEIGHT, LIVE_MAX_HTML, LIVE_MAX_MESSAGE, LIVE_RATE, LIVE_TOKENS, readLiveEvent } from '../../shared/live-visual'
import { RateLimiter } from '../../renderer/src/addons/frame-protocol'
import { ID_PATTERN } from '../addon-manifest'
import { ADDON_SCHEME, serveAddonFile } from '../addon-scheme'
import { cellNumber, isAsciiDiagram, sortRows, tableChart, taskProgress } from '../../shared/markdown-upgrades'
import { parseBlock, STATUSES } from '../../shared/visual-blocks'
import { VISUAL_ROOT, visualAnchor } from '../../shared/visual-comments'
import { visualId } from '../../shared/visual-kinds'
import { inView, STATUS } from '../../renderer/src/visuals/card'
import { openStore, type Store } from '../store'
import { FRAMES_KEPT, LIVE_HOST, liveFrame, LiveFrames } from '../visual-live'

// The three levels of visuals (SIGNOFF-61): what the app does to plain Markdown by itself (0), what makes a described
// visual a small artifact (1: statuses, comments), and the sealed frame of a live one (2).
const src = (file: string): string => readFileSync(join(__dirname, '../../renderer/src', file), 'utf8')

describe('level 0: an ASCII box drawing is recognised, and nothing else is', () => {
  const BOXES = '+-------------+      +-----------+\n| Code + email| ---> |   match   |\n+-------------+      +-----------+\n                           |\n                           v\n                     +-----------+\n                     | send code |\n                     +-----------+'
  const UNICODE = '┌────────┐     ┌────────┐\n│ lookup │ ──▶ │  send  │\n└────────┘     └────────┘\n     │\n     ▼\n┌────────┐\n│  otp   │\n└────────┘'
  it('boxes with sides and an arrow, in a plain fence', () => {
    for (const fence of [null, '', 'text', 'txt', 'ascii']) expect(isAsciiDiagram(BOXES, fence), String(fence)).toBe(true)
    expect(isAsciiDiagram(UNICODE, null)).toBe(true)
  })
  it('not: a result table, a Markdown table, code with arrows, a file tree, a diff, a short or a huge block, another language', () => {
    const not: [string, string, string | null][] = [
      ['a database result', '+----+-------+\n| id | name  |\n+----+-------+\n|  1 | Ada   |\n|  2 | Grace |\n+----+-------+', null],
      ['a Markdown table', '| a | b |\n|---|---|\n| 1 | 2 |\n| 3 | 4 |', null],
      ['code with arrows', 'fn main() -> i32 {\n  let f = |x| x + 1;\n  items.iter().map(|i| f(*i)).sum()\n}\n// a --> b', null],
      ['a file tree', 'app\n├── models\n│   └── order.rb\n└── services\n    └── refund.rb', null],
      ['a diff', '--- a/x.rb\n+++ b/x.rb\n@@ -1,3 +1,3 @@\n-old\n+new\n context', null],
      ['a ruled heading', '+----------+\nTotal: 5\n+----------+\ndone -->', null],
      ['two lines', '+---+\n| a | --> b', null],
      ['boxes in a ruby fence', BOXES, 'ruby'],
      ['boxes in a json fence', BOXES, 'json'],
      ['too long', Array(201).fill('+-----+ --> | a |').join('\n'), null]
    ]
    for (const [what, code, fence] of not) expect(isAsciiDiagram(code, fence), what).toBe(false)
    // It is only offered: the drawing itself is still shown, and the app never rewrites it.
    expect(src('ide/CodeBlock.tsx')).toContain('return <><pre>{children}</pre>')
    expect(src('visuals/MdUpgrades.tsx')).toContain('Redraw as a visual')
  })
})

describe('level 0: tables and task lists', () => {
  it('a cell is a number only when all of it is one', () => {
    expect(cellNumber('1,284')).toEqual({ value: 1284, unit: '' })
    expect(cellNumber(' 12.5 ms ')).toEqual({ value: 12.5, unit: 'ms' })
    expect(cellNumber('40%')).toEqual({ value: 40, unit: '%' })
    expect(cellNumber('$25')).toEqual({ value: 25, unit: '$' })
    expect(cellNumber('−3')).toEqual({ value: -3, unit: '' })
    for (const no of ['', 'n/a', '12 of 20', 'v2', '2026-12-29', '1.2.3', '10:02', 'ABC-12', '12 widgets sold']) expect(cellNumber(no), no).toBeNull()
  })
  it('rows sort by number when the column is numbers, else by text; ties keep their order', () => {
    const rows = [['models', '12 s'], ['services', '41 s'], ['system', '9 s'], ['requests', '41 s']]
    expect(sortRows(rows, (r) => r[1], false).map((r) => r[0])).toEqual(['system', 'models', 'services', 'requests'])
    expect(sortRows(rows, (r) => r[1], true).map((r) => r[0])).toEqual(['services', 'requests', 'models', 'system'])
    expect(sortRows(rows, (r) => r[0], false).map((r) => r[0])).toEqual(['models', 'requests', 'services', 'system'])
    expect(sortRows([['b', 'file10'], ['a', 'file2'], ['c', 'n/a']], (r) => r[1], false).map((r) => r[0])).toEqual(['a', 'b', 'c']) // mixed: as text, numbers inside read naturally
  })
  it('a table is offered as a chart only when it is one, and that chart is a block the app draws', () => {
    const chart = tableChart(['Folder', 'Before', 'After'], [['models', '12 s', '11 s'], ['services', '41 s', '22 s']])
    expect(chart).toEqual({ type: 'bar', x: ['models', 'services'], series: [{ name: 'Before', values: [12, 11].slice(0, 1).concat(41) }, { name: 'After', values: [11, 22] }], unit: 's' })
    expect(parseBlock('chart', JSON.stringify(chart)).ok).toBe(true)
    // A column of words is left out; the rest still charts.
    expect(tableChart(['File', 'Owner', 'Lines'], [['a.rb', 'Ada', '10'], ['b.rb', 'Grace', '20']])).toEqual({ type: 'bar', x: ['a.rb', 'b.rb'], series: [{ name: 'Lines', values: [10, 20] }] })
    const no: [string, string[], string[][]][] = [
      ['one row', ['a', 'b'], [['x', '1']]],
      ['no numbers', ['Option', 'Verdict'], [['Enum', 'yes'], ['Table', 'no']]],
      ['numbers as row names', ['Year', 'Sales'], [['2025', '10'], ['2026', '20']]],
      ['mixed units', ['Step', 'Cost'], [['build', '12 s'], ['deploy', '3 min']]],
      ['two rows with one name', ['Folder', 'n'], [['a', '1'], ['a', '2']]],
      ['a ragged row', ['Folder', 'n'], [['a', '1'], ['b']]],
      ['one column', ['n'], [['1'], ['2']]],
      ['too many rows', ['Folder', 'n'], Array.from({ length: 41 }, (_, i) => [`f${i}x`, '1'])]
    ]
    for (const [what, header, rows] of no) expect(tableChart(header, rows), what).toBeNull()
  })
  it('a task list says how many are ticked', () => {
    expect(taskProgress([true, true, false, false])).toEqual({ done: 2, of: 4 })
    expect(taskProgress([])).toEqual({ done: 0, of: 0 })
  })
})

describe('level 1: where a part stands', () => {
  it('every status has a word, an icon and a sentence, and its own colour token set in the stylesheet', () => {
    expect(Object.keys(STATUS).sort()).toEqual([...STATUSES].sort())
    expect(new Set(Object.values(STATUS).map((s) => s.word)).size).toBe(STATUSES.length)
    expect(new Set(Object.values(STATUS).map((s) => s.icon)).size).toBe(STATUSES.length)
    const [tokens, css] = [src('assets/main.css'), src('assets/visuals.css')]
    for (const s of STATUSES) {
      expect(tokens, s).toMatch(new RegExp(`--st-${s}: var\\(--[\\w-]+\\);`))
      expect(css, s).toContain(`.st-${s} { --st: var(--st-${s}); }`)
    }
    expect(new Set(STATUSES.map((s) => new RegExp(`--st-${s}: (var\\(--[\\w-]+\\));`).exec(tokens)![1])).size).toBe(STATUSES.length) // eight different colours
    // The chip is the status colour on its own tint: the gate measures that same tint for every look.
    expect(css).toContain(`.vb-st { display: inline-flex;`)
    expect(css).toContain(`background: color-mix(in srgb, var(--st) ${STATUS_TINT}%, var(--sheet)); color: var(--st);`)
    expect(HOUSE_TINTED.map((t) => t.text)).toEqual(STATUSES.map((s) => `--st-${s}`))
  })
  it('Today shows what exists, After what will: the rest is faded in place', () => {
    const shown = (view: 'before' | 'after' | 'both'): string[] => [...STATUSES, undefined].filter((s) => inView(s, view)).map(String)
    expect(shown('both')).toHaveLength(9)
    expect(shown('before')).toEqual(['live', 'branch', 'changed', 'removed', 'problem', 'undefined'])
    expect(shown('after')).toEqual(['live', 'branch', 'new', 'changed', 'missing', 'planned', 'problem', 'undefined'])
  })
})

describe('level 1: a comment on a part of a visual', () => {
  let dir: string
  let db: Store
  beforeAll(() => {
    dir = realpathSync(mkdtempSync(join(tmpdir(), 'visual-comments-')))
    db = openStore(join(dir, 'board.db'))
  })
  afterAll(() => rmSync(dir, { recursive: true, force: true }))
  const visual = visualId('flow', '{"nodes":[]}')
  it('is kept in the comments table with its anchor, and read back', () => {
    const c = addVisualComment(db, { session: 's1', visual, part: 'n:otp', label: 'Enter OTP', title: 'Gift card at checkout', text: ' Does a resend reset the tries? ' })
    expect(c).toMatchObject({ session_id: 's1', root: VISUAL_ROOT, path: visual, start_line: 1, end_line: 1, text: 'Does a resend reset the tries?', status: 'draft', reply: null })
    expect(visualAnchor(c)).toEqual({ visual, part: 'n:otp', label: 'Enter OTP', title: 'Gift card at checkout' })
    expect(() => addVisualComment(db, { session: 's1', visual, part: '', label: '', title: 't', text: '  ' })).toThrow('the comment is empty')
    expect(() => addVisualComment(db, { session: 's1', visual: '../x', part: '', label: '', title: 't', text: 'hi' })).toThrow('not a visual')
    // A code comment has no anchor, and an anchor that cannot be read pins the comment to the whole visual.
    expect(visualAnchor(addComment(db, { session: 's1', root: '/repo', path: 'app/a.rb', start: 1, end: 2, code: 'x', text: 'why?' }))).toBeNull()
    expect(visualAnchor({ root: VISUAL_ROOT, path: visual, code: 'not json' })).toEqual({ visual, part: '', label: '', title: '' })
  })
  it('goes to the session in the same message as code comments, and is answered with the same command', () => {
    const [one, code] = db.prepare('SELECT id FROM comments ORDER BY id').all() as { id: number }[]
    const whole = addVisualComment(db, { session: 's1', visual, part: '', label: '', title: 'Gift card at checkout', text: 'Where is the email step?' })
    const message = sendComments(db, 's1', [one.id, code.id, whole.id])
    expect(message.split('\n\n')).toEqual([
      'Review comments (3). Answer each one here, and record each answer with: signoff comment reply --id <n> --text "..." (n is the number after #c).',
      `#c${one.id} Comment on visual 'Gift card at checkout' → part 'Enter OTP': Does a resend reset the tries?`,
      `#c${code.id} /repo/app/a.rb:1-2\n\`\`\`rb\nx\n\`\`\`\nwhy?`,
      `#c${whole.id} Comment on visual 'Gift card at checkout': Where is the email step?`
    ])
    expect(openComments(db, 's1').map((c) => c.id)).toEqual([one.id, code.id, whole.id])
    expect(replyComment(db, one.id, 'No: tries are counted per attempt.')).toMatchObject({ status: 'answered', reply: 'No: tries are counted per attempt.' })
    expect(openComments(db, 's1').map((c) => c.id)).toEqual([code.id, whole.id])
  })
  it('the window sends it through one call, and the command lists it by its part', () => {
    expect(readFileSync(join(__dirname, '../ipc-ide.ts'), 'utf8')).toMatch(/ipcMain\.handle\('comments:addVisual'[\s\S]{0,200}addVisualComment\(db, c\)[\s\S]{0,120}chat\.send\(c\.session, sendComments\(db, c\.session, \[made\.id\]\)\)/)
    expect(readFileSync(join(__dirname, '../../cli/decide.ts'), 'utf8')).toContain("visualAnchor(c) ? `visual '${visualAnchor(c)!.title}' → '${visualAnchor(c)!.label}'`")
  })
})

describe('level 2: the sealed frame of a live visual', () => {
  it('the page is wrapped with the policy first, then the kit, then the page as written', () => {
    const doc = frameDocument('<div id="x">hi</div><script>go()</script>')
    // Nothing loads from anywhere: only the page's own inline code and data: images. Not even the add-on scheme.
    expect(LIVE_CSP).toBe("default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:; connect-src 'none'; frame-src 'none'; child-src 'none'; worker-src 'none'; object-src 'none'; media-src 'none'; manifest-src 'none'; base-uri 'none'; form-action 'none'; sandbox allow-scripts")
    expect(LIVE_CSP).not.toMatch(/signoff-addon|https?:|blob:|'unsafe-eval'|\*/)
    expect(LIVE_CSP_META).toBe(LIVE_CSP.replace('; sandbox allow-scripts', ''))
    expect(doc.startsWith(`<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${LIVE_CSP_META}">`)).toBe(true)
    expect(doc.indexOf('Content-Security-Policy')).toBeLessThan(doc.indexOf('<script>'))
    expect(doc.indexOf(LIVE_KIT)).toBeLessThan(doc.indexOf('<div id="x">'))
    expect(doc).toContain('<div id="x">hi</div><script>go()</script>')
    // The kit: parts, the three calls, theme and size messages. It reaches the app only through the port the app's
    // page hands it, and takes that port from its parent only.
    for (const has of ['window.signoff={kit:' + LIVE_KIT_VERSION, 'part:function(el,p)', 'ask:function(id)', 'comment:function(id)', 'openRef:function(ref)', "type:'ready'", "type:'resize'", "type:'select-part'",
      "if(e.source!==window.parent||!e.data||e.data.t!=='init'||!e.ports||!e.ports[0])return", "window.removeEventListener('message',first)", 'port.postMessage(']) expect(LIVE_KIT, has).toContain(has)
    for (const not of ['fetch(', 'XMLHttpRequest', 'eval(', 'localStorage', 'document.cookie', 'parent.document', 'parent.postMessage', 'top.', 'frames[']) expect(LIVE_KIT, not).not.toContain(not)
    for (const t of ['--sheet', '--ink', '--accent', '--chart-1', '--st-new']) expect(LIVE_TOKENS).toContain(t)
  })
  it('the frame is sandboxed to scripts only and talks over its own port, as an add-on frame does', () => {
    const frame = src('visuals/LiveVisualFrame.tsx')
    // The frame's attributes are set in one place, each once: scripts only, no delegated permission.
    expect(frame.match(/setAttribute\('sandbox', [^)]*\)/g)).toEqual(["setAttribute('sandbox', 'allow-scripts')"])
    expect(frame.match(/setAttribute\('allow', [^)]*\)/g)).toEqual(["setAttribute('allow', '')"])
    expect(frame).toContain("setAttribute('referrerpolicy', 'no-referrer')")
    expect(frame).not.toContain('<iframe')
    for (const never of ['allow-same-origin', 'allow-top-navigation', 'allow-popups', 'allow-forms', 'allow-modals', 'allow-downloads', 'srcDoc', "addEventListener('message'", 'file:']) expect(frame, never).not.toContain(never)
    // Who a message is from is the port the page made for this frame; it is counted before it is read.
    expect(frame).toContain("frame.contentWindow?.postMessage({ t: 'init' }, '*', [channel.port2])")
    expect(frame).toContain('channel.port1.onmessage = (e) => {')
    expect(frame.indexOf('limiter.take(')).toBeLessThan(frame.indexOf('readLiveEvent(e.data)'))
    expect(frame).toContain("if (++loads > 1) return stop('it left its own page')")
    // The page can ask to show a line, never to open it: opening is the user's click in the details.
    const live = src('visuals/Live.tsx')
    expect(live).not.toMatch(/openRef|openCode|open-code/)
    expect(live).toContain("e.type === 'open-ref'")
    // The window's own CSP is as the current source has it: frames from the add-on scheme only, no inline or
    // eval'd script, no file:, blob: or data: frame, no remote source of any kind. This work adds nothing to it.
    const csp = /http-equiv="Content-Security-Policy"\s+content="([^"]+)"/.exec(readFileSync(join(__dirname, '../../renderer/index.html'), 'utf8'))![1]
    const of = (name: string): string => csp.split(';').map((d) => d.trim()).find((d) => d.startsWith(name + ' ')) ?? ''
    expect(of('default-src')).toBe("default-src 'self'")
    expect(of('frame-src')).toBe('frame-src signoff-addon:')
    expect(of('script-src')).toBe("script-src 'self' 'wasm-unsafe-eval'")
    expect(of('img-src')).not.toMatch(/https?:|\*/)
    expect(csp).not.toMatch(/https?:|file:|'unsafe-eval'|(?<!['-])\*/)
  })
  it('only the known messages are read, in their exact shapes', () => {
    const part = { id: 'wrong', label: '5 wrong codes', detail: 'Locks the attempt.', refs: ['app/models/otp.rb:31'] }
    expect(readLiveEvent({ type: 'ready', kit: 1 })).toEqual({ type: 'ready', kit: 1 })
    expect(readLiveEvent({ type: 'select-part', part, extra: 'dropped' })).toEqual({ type: 'select-part', part })
    expect(readLiveEvent({ type: 'comment-part', part: { id: 'a', label: 'A' } })).toEqual({ type: 'comment-part', part: { id: 'a', label: 'A' } })
    expect(readLiveEvent({ type: 'ask', part: null })).toEqual({ type: 'ask', part: null })
    expect(readLiveEvent({ type: 'ask' })).toEqual({ type: 'ask', part: null })
    expect(readLiveEvent({ type: 'open-ref', ref: 'app/a.rb:3' })).toEqual({ type: 'open-ref', ref: 'app/a.rb:3' })
    expect(readLiveEvent({ type: 'resize', height: 311.2 })).toEqual({ type: 'resize', height: 312 })
    expect(readLiveEvent({ type: 'resize', height: LIVE_MAX_HEIGHT * 5 })).toEqual({ type: 'resize', height: LIVE_MAX_HEIGHT })
    expect(readLiveEvent({ type: 'error', message: 'x is not defined' })).toEqual({ type: 'error', message: 'x is not defined' })
    const cycle: Record<string, unknown> = { type: 'ready', kit: 1 }
    cycle.self = cycle
    const bad: unknown[] = [null, 'ready', 42, [], { type: 'run', code: 'alert(1)' }, { type: 'navigate', url: 'https://example.com' }, { type: 'ready' }, { type: 'resize', height: -1 }, { type: 'resize', height: '300' },
      { type: 'select-part' }, { type: 'select-part', part: { id: 'a' } }, { type: 'select-part', part: { id: 'a b', label: 'A' } }, { type: 'select-part', part: { id: 'a', label: 'A', refs: 'a.rb:1' } },
      { type: 'select-part', part: { id: 'a', label: 'A', detail: 'x'.repeat(601) } }, { type: 'select-part', part: { id: 'a', label: 'y'.repeat(50_000) } }, { type: 'ask', part: { id: '', label: '' } },
      { type: 'open-ref', ref: '' }, { type: 'open-ref', ref: 'x'.repeat(301) }, { type: 'error', message: 'x'.repeat(301) }, { type: 'ready', kit: 1, pad: 'x'.repeat(LIVE_MAX_MESSAGE) }, cycle]
    for (const m of bad) expect(readLiveEvent(m), JSON.stringify(m as never, (_k, v: unknown) => (v === cycle ? '[cycle]' : v))?.slice(0, 60)).toBeNull()
  })
  it('a frame that floods is slowed, then cut off (the add-on frames\' limiter, with the live visuals\' own numbers)', () => {
    expect(LIVE_RATE).toEqual({ burst: 40, perSecond: 20, floodDrops: 200 })
    const limiter = new RateLimiter(0, LIVE_RATE)
    expect(Array.from({ length: LIVE_RATE.burst }, () => limiter.take(0)).every((t) => t === 'ok')).toBe(true)
    expect(limiter.take(0)).toBe('throttled') // the burst is spent
    expect(limiter.take(1000)).toBe('ok') // a second later it may speak again
    const flood = new RateLimiter(0, LIVE_RATE)
    const taken = Array.from({ length: 5000 }, () => flood.take(0))
    expect(taken.filter((t) => t === 'ok')).toHaveLength(LIVE_RATE.burst)
    expect(taken.indexOf('flood')).toBe(LIVE_RATE.burst + LIVE_RATE.floodDrops) // where LiveVisualFrame removes the frame
  })

  let top: string
  let repo: string
  beforeAll(() => {
    top = realpathSync(mkdtempSync(join(tmpdir(), 'visual-live-')))
    repo = join(top, 'shop_service')
    mkdirSync(join(repo, 'tmp/visuals'), { recursive: true })
    writeFileSync(join(repo, 'tmp/visuals/otp.html'), '<b id="x">otp</b>')
    writeFileSync(join(repo, 'tmp/visuals/big.html'), 'x'.repeat(LIVE_MAX_HTML + 1))
    writeFileSync(join(repo, 'tmp/visuals/page.txt'), '<b>')
    writeFileSync(join(top, 'outside.html'), '<b>secret</b>')
    symlinkSync(join(top, 'outside.html'), join(repo, 'tmp/visuals/link.html'))
  })
  afterAll(() => rmSync(top, { recursive: true, force: true }))
  it('main reads the page under the folder guard and keeps a wrapped copy for the frame, under an address of its own', () => {
    const places = { folders: [repo], bases: [repo], scratch: null }
    const frames = new LiveFrames()
    const a = liveFrame('tmp/visuals/otp.html', places, frames)
    expect(a.ok && a.url).toMatch(/^signoff-addon:\/\/visuals\.live\/[a-f0-9]{32}\/frame\.html$/)
    const url = (a as { url: string }).url
    expect(liveFrame('tmp/visuals/otp.html', places, frames)).toEqual(a) // the same page: the same address
    const refused = (src: string): string => { const r = liveFrame(src, places, frames); return r.ok ? 'shown' : r.why }
    expect(refused('tmp/visuals/big.html')).toBe('Larger than 512 KB: not shown')
    expect(refused('tmp/visuals/page.txt')).toBe('A live visual is an .html file')
    expect(refused('tmp/visuals/gone.html')).toBe('No such file')
    expect(refused(join(top, 'outside.html'))).toBe("Outside this session's folders: not shown")
    expect(refused('../outside.html')).toBe("Outside this session's folders: not shown")
    expect(refused('tmp/visuals/link.html')).toBe("Outside this session's folders: not shown")
    expect(refused('https://example.com/a.html')).toBe('Only local files are shown; remote images stay blocked')
    return served(frames, url)
  })
  const served = async (frames: LiveFrames, url: string): Promise<void> => {
    const res = frames.serve(url)!
    expect(res.status).toBe(200)
    expect(await res.text()).toBe(frameDocument('<b id="x">otp</b>'))
    expect(Object.fromEntries(res.headers)).toEqual({ 'content-type': 'text/html; charset=utf-8', 'content-security-policy': LIVE_CSP, 'x-content-type-options': 'nosniff', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' })
    // Anything else under the live host is refused there, with the same policy; it never becomes an add-on request.
    for (const other of [url.replace('frame.html', 'main.js'), url.replace(/[a-f0-9]{32}/, 'f'.repeat(32)), `${url}?x=1`, `signoff-addon://${LIVE_HOST}/`, `signoff-addon://${LIVE_HOST}/../some-addon/abc/main.js`]) {
      const no = frames.serve(other)!
      expect([other, no.status, no.headers.get('content-security-policy')]).toEqual([other, 404, LIVE_CSP])
    }
    // An add-on's address, and anything that is not this scheme, is not answered here at all.
    for (const theirs of ['signoff-addon://some-addon/abc123/main.js', 'signoff-addon://visuals-live/abc/frame.html', 'https://visuals.live/x/frame.html', 'not a url']) expect(frames.serve(theirs), theirs).toBeNull()
  }
  it('a live visual is not an add-on: its host can never be an add-on id, and the add-on path refuses it', () => {
    expect(ADDON_SCHEME).toBe('signoff-addon')
    expect(ID_PATTERN.test(LIVE_HOST)).toBe(false) // an add-on id has no dot
    // Were the live handler not in front, the add-on handler would say 404: it serves nothing for this host.
    const addons = join(top, 'addons')
    mkdirSync(join(addons, LIVE_HOST), { recursive: true })
    writeFileSync(join(addons, LIVE_HOST, 'frame.html'), '<b>planted</b>')
    for (const developerOn of [true, false]) expect(serveAddonFile(addons, `signoff-addon://${LIVE_HOST}/${'a'.repeat(32)}/frame.html`, { developerOn, bootstrap: '' }).status).toBe(404)
    // The scheme handler asks the live pages first, with no developer switch, manifest or approval in the way.
    const handler = readFileSync(join(__dirname, '../ipc-addons.ts'), 'utf8')
    expect(handler).toContain('protocol.handle(ADDON_SCHEME, (req) => liveFrames.serve(req.url) ?? serveAddonFile(host.dir, req.url, { developerOn: developer.on(), bootstrap }))')
    // What serves it imports nothing of the add-on host, its approvals, its broker or the developer switch.
    const imports = (file: string): string[] => [...readFileSync(join(__dirname, file), 'utf8').matchAll(/^import .* from '([^']+)'$/gm)].map((m) => m[1])
    expect(imports('../visual-live.ts')).toEqual(['crypto', 'fs', '../shared/live-visual', './addon-scheme', './visual-images'])
    expect(imports('../ipc-visuals.ts')).toEqual(['electron', 'path', '../shared/visual-blocks', './workspace', './visual-refs', './visual-images', './visual-live'])
  })
  it('old pages are let go: the newest are kept', () => {
    const frames = new LiveFrames()
    const first = frames.put('<i>first</i>')
    for (let i = 0; i < FRAMES_KEPT - 1; i++) frames.put(`<i>${i}</i>`)
    expect(frames.serve(first)!.status).toBe(200)
    frames.put('<i>first</i>') // asked for again: it is the newest now
    frames.put('<i>one more</i>')
    expect(frames.serve(first)!.status).toBe(200)
    expect(frames.serve(frames.put('<i>0</i>'))!.status).toBe(200)
    const many = new LiveFrames()
    const oldest = many.put('<i>oldest</i>')
    for (let i = 0; i < FRAMES_KEPT; i++) many.put(`<i>${i}</i>`)
    expect(many.serve(oldest)!.status).toBe(404)
  })
})
