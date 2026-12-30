// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import type { AddonsState } from '../../../shared/addon-api'
import { FrameLayer } from './frame-dom'
import { AddonRegistry, CardStore, fileIconFor } from './registry'
import { AddonRuntime } from './runtime'
import { EventBus } from './signoff-api'

// Test only: not part of the app (nothing imports it). The page of the sandbox test
// (main/__tests__/addon-sandbox-frame.test.ts), bundled by that test and loaded in a real Electron window under the
// app's own Content-Security-Policy. It runs the app's real frame layer, sessions and runtime against add-ons the
// test wrote, some of them hostile, and reports what it saw to the test's main process.
type Harness = { done(result: unknown): void; log(line: string): void }
const harness = (window as unknown as { harness: Harness }).harness
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
async function until(what: string, check: () => boolean | Promise<boolean>, ms = 15_000): Promise<boolean> {
  const end = performance.now() + ms
  while (performance.now() < end) {
    if (await check()) return true
    await sleep(50)
  }
  harness.log(`timed out waiting for ${what}`)
  return false
}

async function run(): Promise<void> {
  const registry = new AddonRegistry()
  const events = new EventBus()
  const cards = new CardStore()
  const notices: string[] = []
  // A listener a library might have on the page's window, added before any frame exists: it must hear nothing.
  const heard: unknown[] = []
  window.addEventListener('message', (e) => heard.push(`${e.source === window ? 'own' : e.source ? 'other' : 'none'} ${JSON.stringify(e.data).slice(0, 80)}`))
  const layer = new FrameLayer({
    registry, events, cards,
    editor: { registerTheme: () => ({ dispose: () => {} }), registerLanguage: () => ({ dispose: () => {} }) },
    builtinIconTheme: async () => ({ raw: { iconDefinitions: {} }, assetUrl: () => null }),
    call: (id, method, args) => window.api.addons.call(id, method, args)
  })
  const runtime = new AddonRuntime({
    openFrame: (info, hooks) => layer.open(info, hooks),
    applyData: async () => ({ dispose: () => {} }),
    host: { loaded: (id, hash) => window.api.addons.loaded(id, hash), crashed: (id, message, phase) => window.api.addons.crashed(id, message, phase) },
    notify: (text) => notices.push(text)
  })
  const input = document.getElementById('mine') as HTMLInputElement
  input.focus()
  // How long the page's own timer was ever held up, while frames start, spin and misbehave.
  let last = performance.now()
  let maxGap = 0
  const ticker = setInterval(() => { const now = performance.now(); maxGap = Math.max(maxGap, now - last); last = now }, 20)

  const list = (): Promise<AddonsState> => window.api.addons.list()
  const settings = async (id: string): Promise<Record<string, unknown>> => (await list()).addons.find((a) => a.id === id)?.settings ?? {}
  const first = await list()
  await runtime.sync(first)
  const started = runtime.ids()
  await until('the hostile add-on\'s report', async () => 'report' in (await settings('evil')))
  await until('the good add-on\'s read', async () => 'read' in (await settings('good')))

  // The good add-on's parts: a command, a file icon from its frame, a card section, its side view.
  const commands = registry.list('commands').map((c) => [c.addon, c.id, c.title])
  fileIconFor(registry, 'app/user.rb', false)
  await until('a file icon', () => fileIconFor(registry, 'app/user.rb', false) !== null)
  const icon = fileIconFor(registry, 'app/user.rb', false)
  const section = registry.list('cardSections').find((s) => s.addon === 'good')
  runtime.session('good')?.card(section?.section ?? -1, 'T/1', { id: 'T/1', question: 'Ship <b>it</b>?', options: [], status: 'open', session: null, answer: null })
  await until('card lines', () => cards.get('good', section?.section ?? -1, 'T/1').length > 0)
  const cardLines = cards.get('good', section?.section ?? -1, 'T/1')
  // The hostile add-on asked for no board.read: the same events and card reach it with nothing they say.
  events.emit('sessionStarted', { session: 's9', title: 'Acquisition talks' })
  events.emit('fileOpened', { root: '/Users/me/shop', path: 'config/credentials.yml' })
  const evilSection = registry.list('cardSections').find((s) => s.addon === 'evil')
  runtime.session('evil')?.card(evilSection?.section ?? -1, 'T/1', { id: 'T/1', question: 'Ship <b>it</b>?', options: ['Yes', 'No'], status: 'open', session: 's9', answer: 'Yes' })
  await until('what the hostile add-on was told', async () => ((await settings('evil')).seen as unknown[] | undefined)?.length === 3)
  await until('the hostile add-on\'s card lines', () => cards.get('evil', evilSection?.section ?? -1, 'T/1').length > 0)
  const evilSeen = (await settings('evil')).seen
  const evilCard = { name: evilSection?.name, lines: cards.get('evil', evilSection?.section ?? -1, 'T/1') }

  // The most an add-on may put on a card, drawn as AddonParts.tsx draws it (same class names), in both test cards.
  const drawn: Record<string, unknown> = {}
  for (const id of ['open-card', 'signed-card']) {
    const cardEl = document.getElementById(id) as HTMLElement
    const box = document.createElement('div')
    box.className = 'addon-card-section'
    const from = document.createElement('div')
    from.className = 'addon-card-from'
    from.append('From the add-on ', Object.assign(document.createElement('b'), { textContent: 'Evil Twin' }), ' (evil) · not from Signoff AI or Claude')
    box.append(from, ...Array.from({ length: 12 }, (_, i) => Object.assign(document.createElement('div'), { className: `addon-card-line ${['text', 'heading', 'code', 'item'][i % 4]}`, textContent: 'W'.repeat(300) })))
    cardEl.querySelector('.addon-slot')!.append(box)
    const b = box.getBoundingClientRect()
    const c = cardEl.getBoundingClientRect()
    const parts = ['.flag', '.sign-line', '.stamp', '.sign-acts button.primary', '.sign-acts button.danger'].flatMap((sel) => { const el = cardEl.querySelector(sel); return el ? [[sel, el] as const] : [] })
    const overlaps = (r: DOMRect): boolean => r.left < b.right && r.right > b.left && r.top < b.bottom && r.bottom > b.top
    const cs = getComputedStyle(box)
    drawn[id] = {
      section: { position: cs.position, zIndex: cs.zIndex, height: Math.round(b.height), scrolls: box.scrollHeight > box.clientHeight, insideCard: b.left >= c.left && b.right <= c.right, from: from.textContent, fill: cs.backgroundColor, text: cs.color },
      covered: parts.filter(([, el]) => overlaps(el.getBoundingClientRect())).map(([sel]) => sel),
      // The part itself is what is under a point in its middle: nothing lies over it.
      onTop: Object.fromEntries(parts.map(([sel, el]) => { el.scrollIntoView({ block: 'center' }); const r = el.getBoundingClientRect(); const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return [sel, !!hit && (hit === el || el.contains(hit))] }))
    }
  }

  window.scrollTo(0, 0) // the checks above scroll on a small screen

  // Its side view: the frame is laid over the view's area, and anything the app floats is above it.
  const side = document.getElementById('side') as HTMLElement
  const view = registry.list('sideViews').find((v) => v.addon === 'good')
  const hide = layer.showView('good', view?.handle ?? -1, side)
  await sleep(300)
  const frames = (): { title: string; sandbox: string; allow: string | null; visibility: string; inert: boolean; rect: number[] }[] => [...document.querySelectorAll('iframe')].map((f) => {
    const r = f.getBoundingClientRect()
    return { title: f.title, sandbox: f.getAttribute('sandbox') ?? '', allow: f.getAttribute('allow'), visibility: f.style.visibility, inert: f.inert, rect: [r.left, r.top, r.width, r.height].map(Math.round) }
  })
  const shown = frames()
  const sideRect = side.getBoundingClientRect()
  const at = (): string => { const el = document.elementFromPoint(sideRect.left + 20, sideRect.top + 20); return el ? `${el.tagName}${el.id ? `#${el.id}` : ''}${el instanceof HTMLIFrameElement ? `[${el.title}]` : ''}` : 'none' }
  const underCursorShown = at()
  // The app's own card, in the stylesheet's .overlay layer (z-index 50), over the same spot.
  const card = document.getElementById('card') as HTMLElement
  card.style.display = 'block'
  const underCursorWithCard = at()
  card.style.display = 'none'
  const layerEl = document.querySelector('[data-addon-frames]') as HTMLElement
  const layerStyle = { position: getComputedStyle(layerEl).position, zIndex: getComputedStyle(layerEl).zIndex, pointerEvents: getComputedStyle(layerEl).pointerEvents, lastInBody: document.body.lastElementChild === layerEl }
  hide()
  await sleep(100)
  const hidden = frames()

  // A frame that spins: the page's timer keeps its pace (the frame is another process).
  const spin = registry.list('commands').find((c) => c.addon === 'spin')
  maxGap = 0
  last = performance.now()
  spin?.run()
  await until('the spin to end', async () => 'spun' in (await settings('spin')), 10_000)
  const gapWhileSpinning = Math.round(maxGap)

  // The rule breakers, one at a time: a huge message, leaving its page, a flood.
  const off = async (id: string, trigger: string): Promise<void> => {
    registry.list('commands').find((c) => c.addon === id && c.id === trigger)?.run()
    await until(`${id} to be switched off`, () => !runtime.ids().includes(id))
  }
  await off('evil', 'evil.huge')
  await off('nav', 'nav.go')
  await off('flood', 'flood.go')
  await until('three notices', () => notices.length >= 3)
  await sleep(300)
  clearInterval(ticker)
  const after = await list()
  harness.done({
    started, commands, icon, cardLines, evilSeen, evilCard, drawn, shown, hidden, underCursorShown, underCursorWithCard, layerStyle, gapWhileSpinning, notices,
    running: runtime.ids(), commandsLeft: registry.list('commands').map((c) => c.addon),
    statuses: after.addons.map((a) => [a.id, a.status, a.lastError]),
    evil: (first.addons.length, await settings('evil')).report, goodRead: (await settings('good')).read,
    heard,
    page: { marker: document.getElementById('marker')?.textContent, title: document.title, href: location.href.split('/').pop(), active: `${document.activeElement?.tagName}#${document.activeElement?.id}`, bodyChildren: [...document.body.children].map((e) => e.tagName + (e.id ? `#${e.id}` : '')), iframes: document.querySelectorAll('iframe').length }
  })
}

run().catch((e: unknown) => harness.done({ failed: e instanceof Error ? `${e.message}\n${e.stack}` : String(e) }))
