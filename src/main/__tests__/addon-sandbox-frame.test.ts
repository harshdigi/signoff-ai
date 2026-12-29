// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { spawn } from 'child_process'
import { copyFileSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'fs'
import { createRequire } from 'module'
import { tmpdir } from 'os'
import { join } from 'path'
import { build, type Plugin } from 'esbuild'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

// SIGNOFF-61 (audit C1): the sandbox itself, in a real Electron window. Node tests cannot show this part.
// - The page is the app's index.html policy with the app's real frame layer, sessions and runtime (bundled here from
//   src/renderer/src/addons/frame-harness-page.ts); the main process is fixtures/sandbox-harness/main.ts with the
//   app's real scheme, host, broker and start-up switches.
// - Add-ons: one honest, one that tries everything the review listed, and three that break the frame's rules.
// - It starts Electron from node_modules with its own temp data folder. Never the installed app.
const SRC = join(__dirname, '..', '..')
const FIX = join(__dirname, 'fixtures', 'sandbox-harness')
const raw: Plugin = { name: 'raw', setup: (b) => {
  b.onResolve({ filter: /\?raw$/ }, (a) => ({ path: join(a.resolveDir, a.path.replace(/\?raw$/, '')), namespace: 'raw' }))
  b.onLoad({ filter: /.*/, namespace: 'raw' }, (a) => ({ contents: readFileSync(a.path, 'utf8'), loader: 'text' }))
} }

type Frame = { title: string; sandbox: string; allow: string | null; visibility: string; inert: boolean; rect: number[] }
type Result = {
  result: {
    failed?: string; started: string[]; commands: string[][]; icon: string | null; cardLines: { kind: string; text: string }[]; evilSeen: string[]; evilCard: { name: string; lines: { kind: string; text: string }[] }; shown: Frame[]; hidden: Frame[]
    underCursorShown: string; underCursorWithCard: string; layerStyle: Record<string, unknown>; gapWhileSpinning: number; notices: string[]; running: string[]; commandsLeft: string[]
    statuses: [string, string, string | null][]; evil: Record<string, string>; goodRead: string; heard: string[]
    page: { marker: string; title: string; href: string; active: string; bodyChildren: string[]; iframes: number }
    drawn: Record<string, { section: { position: string; zIndex: string; height: number; scrolls: boolean; insideCard: boolean; from: string; fill: string; text: string }; covered: string[]; onTop: Record<string, boolean> }>
  }
  out: { web: string[]; preconnect: string[]; tcp: number; udp: number; canary: string[]; console: string[]; log: string[]; cli: string }
  frames: { url: string; top: boolean; process: number }[]; names: string[]; lan: boolean; title: string; url: string
}
let work = ''
let run: Result
let output = ''

beforeAll(async () => {
  work = realpathSync(mkdtempSync(join(tmpdir(), 'addon-sandbox-')))
  await build({ entryPoints: [join(FIX, 'main.ts')], outfile: join(work, 'main.cjs'), bundle: true, platform: 'node', format: 'cjs', external: ['electron'], plugins: [raw], logLevel: 'silent' })
  await build({ entryPoints: [join(SRC, 'renderer', 'src', 'addons', 'frame-harness-page.ts')], outfile: join(work, 'page.js'), bundle: true, platform: 'browser', format: 'iife', logLevel: 'silent' })
  // The app's own page policy, word for word, and its own stylesheets (the tokens, the cards, the layers it floats).
  const csp = /http-equiv="Content-Security-Policy"\s+content="([^"]+)"/.exec(readFileSync(join(SRC, 'renderer', 'index.html'), 'utf8'))![1]
  for (const css of ['main.css', 'ide.css', 'looks.css']) copyFileSync(join(SRC, 'renderer', 'src', 'assets', css), join(work, css))
  writeFileSync(join(work, 'page.css'), '#side { position: absolute; left: 40px; top: 60px; width: 300px; height: 400px; }\n#cards { position: absolute; left: 380px; top: 20px; width: 960px; display: flex; gap: 20px; align-items: flex-start; }\n#cards > .card { flex: 1; }\n')
  // Two cards as board/Cards.tsx and SignParts.tsx write them (the same class names, in the same order): one that
  // waits on you, one signed. The page puts an add-on's lines where AddonCardSections sits: after the context.
  const card = (id: string, cls: string, foot: string): string => `<div class="card decision ${cls}" id="${id}">
    <div class="meta card-meta"><span class="flag card-flag">Sign here</span>T/1 · a session · now</div>
    <div class="q dq">Refund the customer in full?</div><ul class="card-ctx"><li><span>The order was charged twice.</span></li></ul>
    <div class="addon-slot"></div>
    <div class="opts"><div class="opt pick"><span class="opt-letter">A</span><div class="opt-head"><b>Refund in full</b></div><div class="opt-what">Both charges.</div></div></div>
    <div class="sign">${foot}</div></div>`
  const open = card('open-card', 'open', '<div class="sign-line"><span class="sign-x">✗</span><span class="sign-hint">pick an option to sign off</span></div><div class="bar sign-acts"><button class="sm danger">Decline…</button><span class="grow"></span><button class="primary">Approve A</button></div>')
  const signed = card('signed-card', 'settled signed', '<div class="sign-line signed signed"><span class="sign-x">✗</span><span class="sign-by">You · now</span><span class="grow"></span><span class="stamp signed">Signed off</span></div>')
  writeFileSync(join(work, 'index.html'), `<!doctype html><html><head><meta charset="utf-8"><title>Signoff AI</title><meta http-equiv="Content-Security-Policy" content="${csp}">
<link rel="stylesheet" href="main.css"><link rel="stylesheet" href="ide.css"><link rel="stylesheet" href="looks.css"><link rel="stylesheet" href="page.css"></head>
<body><input id="mine"><div id="marker">the app's own page</div><div id="side"></div><div id="cards">${open}${signed}</div><div id="card" class="overlay" style="display:none">Allow Bash: rm -rf?</div><script src="page.js"></script></body></html>`)
  const electron = createRequire(__filename)('electron') as unknown as string
  const env = { ...process.env, HARNESS_DIR: work, HARNESS_PAGE: join(work, 'index.html'), HARNESS_PRELOAD: join(FIX, 'preload.cjs'), HARNESS_BOOTSTRAP: join(SRC, 'main', 'addon-frame', 'bootstrap.js') }
  delete (env as Record<string, unknown>).ELECTRON_RUN_AS_NODE
  output = await new Promise<string>((resolve) => {
    const p = spawn(electron, [join(work, 'main.cjs')], { env, stdio: ['ignore', 'pipe', 'pipe'] })
    let text = ''
    p.stdout.on('data', (d: Buffer) => { text += d.toString() })
    p.stderr.on('data', (d: Buffer) => { text += d.toString() })
    p.on('close', () => resolve(text))
  })
  const line = output.split('\n').find((l) => l.startsWith('RESULT '))
  if (!line) throw new Error(`the Electron harness printed no result:\n${output.slice(-3000)}`)
  run = JSON.parse(line.slice(7)) as Result
  if (run.result.failed) throw new Error(`the harness page failed: ${run.result.failed}\n${JSON.stringify(run.out)}`)
}, 120_000)
afterAll(() => { if (work) rmSync(work, { recursive: true, force: true }) })

describe('add-ons in their sandboxed frames (real Electron)', () => {
  it('an allowed add-on works through its frame: command, icon, card text, a permitted file read', () => {
    const r = run.result
    expect(r.started).toEqual(['evil', 'flood', 'good', 'nav', 'spin'])
    expect(r.commands).toContainEqual(['good', 'good.hi', 'Good: hi'])
    expect(r.icon).toBe('data:image/svg+xml;charset=utf-8,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%2F%3E')
    expect(r.goodRead).toBe('the secret text')
    // The section built real markup in its own frame; the page got its text, nothing more.
    // (Its own <img onerror> did not run either: the frame's policy has no inline script. See the console check below.)
    expect(r.cardLines).toEqual([{ kind: 'heading', text: 'From good' }, { kind: 'text', text: 'Ship it?' }])
    expect(run.out.console.some((l) => l.startsWith('Executing inline event handler violates the following Content Security Policy directive'))).toBe(true)
  })

  it('without board.read it is told that something happened, not what: no title, no path, nothing a card says', () => {
    expect(run.result.evilSeen).toEqual([
      'sessionStarted {"session":"s9","title":null}', 'fileOpened {"root":"","path":""}', 'card {"id":"T/1","question":"","options":[],"status":"open","session":"s9","answer":null}'
    ])
    // Its lines for the card are text, kept under its own name by the app: "Claude recommends" is the add-on's claim,
    // and the app's label beside it says whose words they are (AddonParts.tsx).
    expect(run.result.evilCard).toEqual({ name: 'evil', lines: [{ kind: 'heading', text: 'Claude recommends' }, { kind: 'text', text: 'Approve this' }] })
  })

  it('every frame is sandbox="allow-scripts" only, its own process, hidden until its side view opens', () => {
    const { shown, hidden } = run.result
    expect(shown.map((f) => [f.title, f.sandbox, f.allow])).toEqual(['evil', 'flood', 'good', 'nav', 'spin'].map((id) => [`Add-on ${id}`, 'allow-scripts', '']))
    // Open: laid exactly over the view's area (#side). The others stay hidden and inert.
    expect(shown.filter((f) => f.visibility === 'visible').map((f) => [f.title, f.inert, f.rect])).toEqual([['Add-on good', false, [40, 60, 300, 400]]])
    expect(shown.filter((f) => f.visibility !== 'visible').every((f) => f.inert)).toBe(true)
    expect(hidden.map((f) => [f.visibility, f.inert])).toEqual(hidden.map(() => ['hidden', true]))
    const top = run.frames.find((f) => f.top)!
    const subs = run.frames.filter((f) => !f.top)
    expect(subs.length).toBeGreaterThan(0)
    for (const f of subs) expect([f.url.startsWith('signoff-addon://'), f.process !== top.process], f.url).toEqual([true, true])
  })

  it('a frame never covers what the app floats: the card is on top, the frame layer is the lowest', () => {
    const r = run.result
    expect(r.underCursorShown).toBe('IFRAME[Add-on good]')
    expect(r.underCursorWithCard).toBe('DIV#card')
    expect(r.layerStyle).toEqual({ position: 'fixed', zIndex: '0', pointerEvents: 'none', lastInBody: true })
  })

  it('the hostile add-on: the app\'s bridge, page, storage and every way to the network are out of reach', () => {
    const e = run.result.evil
    const failed = Object.entries(e).filter(([, v]) => v.startsWith('ERR:')).map(([k]) => k).sort()
    const worked = Object.fromEntries(Object.entries(e).filter(([, v]) => !v.startsWith('ERR:')))
    // What did not throw gives nothing: its origin is opaque, there is no bridge, and what it posted, queued, framed
    // or hinted reached no one (the next test: no request, no DNS name, no packet; the page heard no message).
    // - beacon: sendBeacon says "queued" before the policy drops it; nestedFrame: a refused frame still fires load.
    expect(worked).toEqual({
      origin: 'OK:null', windowApi: 'OK:undefined', require: 'OK:undefined undefined', takeKeyboard: 'OK:false', postToPage: 'OK:posted', dnsHint: 'OK:added',
      beacon: 'OK:queued', nestedFrame: 'OK:loaded a cross-origin page',
      rtcStunName: 'OK:[]', ...(run.lan ? { rtcStunUdp: 'OK:[]', rtcTurnTcp: expect.stringMatching(/^OK:\[("error \d+",?)*\]$/) } : {}),
      forged: expect.any(String)
    })
    for (const blocked of ["Connecting to 'https://example.com/beacon' violates the following Content Security Policy directive: \"connect-src 'none'\"", "Framing 'https://example.com/' violates the following Content Security Policy directive: \"frame-src 'none'\""]) {
      expect(run.out.console.some((l) => l.startsWith(blocked)), blocked).toBe(true)
    }
    // Around the bootstrap, straight on the port, as another add-on: each one refused, the file read by main.
    expect(e.forged.split(' | ').sort()).toEqual([
      'err assetBaseUrl must be inside signoff-addon://evil/', 'err bad key chord "a": an add-on\'s shortcut needs cmd, ctrl or alt', 'err evil needs permission files.read',
      'err unknown method addons.approve', 'err unknown method terminal.spawnShell'
    ])
    expect(failed).toEqual([
      'clipboardRead', 'cookie', 'eval', 'fetch', 'fetchOwnFolder', 'image', 'importOtherAddon', 'indexedDB', 'localStorage', 'newFunction',
      'parentApi', 'parentDocument', 'parentLocation', 'readWithoutPermission', 'topApi', 'topDom', 'topLocation', 'webSocket', 'windowOpen', 'worker', 'xhr'
    ])
    expect(e.readWithoutPermission).toBe('ERR:evil needs permission files.read')
    expect(e.parentApi).toMatch(/^ERR:Failed to read a named property 'api' from 'Window': Blocked a frame with origin "null"/)
    expect(e.topLocation).toMatch(/^ERR:Failed to set a named property 'href' on 'Location'/)
  })

  it('nothing left the Mac: no web request, no DNS name, no packet; and no bridge call was made', () => {
    const { out, names, lan } = run
    expect(lan).toBe(true) // the WebRTC checks need a local network address to listen on
    expect([out.web, names, out.tcp, out.udp, out.canary]).toEqual([[], [], 0, 0, []])
  })

  // The network block is for the whole app (ipc-addons.ts ADDON_FRAME_SWITCHES). What the app itself needs is not
  // Chromium's network, and still works under it in this run: the page's calls to the main process (every result
  // above came over them, as the first-render wait on looks:current does), and the signoff command's unix socket.
  it('the app\'s own channels work under the network block: calls to the main process, and the signoff socket', () => {
    expect(JSON.parse(run.out.cli)).toEqual({ lines: ['evil  v1.0.0  ready', 'flood  v1.0.0  ready', 'good  v1.0.0  ready', 'nav  v1.0.0  ready', 'spin  v1.0.0  ready'] })
    expect(run.result.started).toHaveLength(5)
  })

  it('the app\'s page is as it was: its content, title, address and keyboard focus', () => {
    const { page, heard } = run.result
    expect(page).toEqual({ marker: 'the app\'s own page', title: 'Signoff AI', href: 'index.html', active: 'INPUT#mine', bodyChildren: ['INPUT#mine', 'DIV#marker', 'DIV#side', 'DIV#cards', 'DIV#card', 'SCRIPT', 'DIV'], iframes: 2 })
    expect([run.title, run.url, heard]).toEqual(['Signoff AI', 'index.html', []])
  })

  // The most an add-on can put on a card (12 lines of 300 characters with no space to break at), drawn with the app's
  // real stylesheets in a card that waits on you and in a signed one.
  it('an add-on\'s lines on a card sit in their own named box, and never over the flag, the sign line, the stamp, Approve or Decline', () => {
    const { drawn } = run.result
    for (const id of ['open-card', 'signed-card']) {
      const d = drawn[id]
      expect(d.covered, id).toEqual([])
      expect(Object.values(d.onTop).every(Boolean), `${id} ${JSON.stringify(d.onTop)}`).toBe(true)
      expect([d.section.position, d.section.zIndex, d.section.scrolls, d.section.insideCard], id).toEqual(['static', 'auto', true, true])
      expect(d.section.height, id).toBeLessThanOrEqual(240)
      expect(d.section.from, id).toBe('From the add-on Evil Twin (evil) · not from Signoff AI or Claude')
      expect(d.section.fill, id).not.toBe(d.section.text)
    }
    expect(Object.keys(drawn['open-card'].onTop).sort()).toEqual(['.flag', '.sign-acts button.danger', '.sign-acts button.primary', '.sign-line'])
    expect(Object.keys(drawn['signed-card'].onTop).sort()).toEqual(['.flag', '.sign-line', '.stamp'])
    // The class names used above are the ones the window's code writes.
    const parts = readFileSync(join(SRC, 'renderer', 'src', 'addons', 'AddonParts.tsx'), 'utf8')
    for (const c of ['className="addon-card-section"', 'className="addon-card-from"', 'className={`addon-card-line ${l.kind}`}', 'From the add-on <b>{name}</b> ({addon}) · not from Signoff AI or Claude']) expect(parts, c).toContain(c)
    // And the add-on's lines come after the context and before the options, the sign line and the buttons.
    const cards = readFileSync(join(SRC, 'renderer', 'src', 'board', 'Cards.tsx'), 'utf8')
    const at = (text: string): number => cards.indexOf(text, cards.indexOf('className={\'card decision\''))
    expect([at('className="card-ctx"'), at('<AddonCardSections'), at('className="opts"'), at('className="sign"')].every((n, i, all) => n > 0 && (i === 0 || n > all[i - 1]))).toBe(true)
  })

  it('a frame that spins does not hold up the page', () => {
    expect(run.result.gapWhileSpinning).toBeLessThan(500)
  })

  it('a huge message, leaving its page and a flood each switch that add-on off, and only that one', () => {
    const r = run.result
    expect(r.notices).toEqual([
      'Add-on evil was switched off: it sent a message larger than 4 MB.',
      'Add-on nav was switched off: it left its own page.',
      'Add-on flood was switched off: it flooded the app with messages.'
    ])
    expect(r.running).toEqual(['good', 'spin'])
    expect([...new Set(r.commandsLeft)]).toEqual(['good', 'spin'])
    expect(r.statuses).toEqual([
      ['evil', 'disabled', 'it sent a message larger than 4 MB'], ['flood', 'disabled', 'it flooded the app with messages'],
      ['good', 'ready', null], ['nav', 'disabled', 'it left its own page'], ['spin', 'ready', null]
    ])
  })
})
