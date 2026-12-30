// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
// The parts of the landing page you can play with. Everything happens in the page: nothing is saved or sent.
const $ = (id) => document.getElementById(id)
const el = (tag, props = {}, ...kids) => { const { on, ...rest } = props; const e = Object.assign(document.createElement(tag), rest); if (on) e.onclick = on; e.append(...kids); return e }
const still = matchMedia('(prefers-reduced-motion: reduce)').matches
const wait = (ms) => new Promise((r) => setTimeout(r, still ? Math.min(ms, 150) : ms))
const press = (buttons, one) => buttons.forEach((b) => b.setAttribute('aria-pressed', String(b === one)))
const diff = (lines, fresh = -1) => el('pre', { className: 'diff', tabIndex: 0 }, ...lines.map((l, i) => el('span', { className: `${l[0] === '+' ? 'a' : l[0] === '-' ? 'd' : ''}${i === fresh ? ' new' : ''}` }, l)))
const SIGNATURE = 'M8 44 C 22 4, 38 6, 30 40 S 50 30, 58 26 S 66 46, 76 32 S 92 20, 94 38 S 112 40, 118 20 S 128 52, 144 32 S 172 30, 212 24'

// ---- the sample app: one ticket, three signatures ----
const TICKET = 'Refund gift cards back to the card.'
const ANSWERS = [
  { text: 'Reactivate it for 90 days', code: '+ reactivate!(90.days) if expired?', title: 'Reactivate expired cards on refund' },
  { text: 'Send a new gift card', code: '+ return GiftCard.issue!(amount) if expired?', title: 'Send a new card when one expired' },
  { text: 'Give store credit', code: '+ return StoreCredit.create!(amount) if expired?', title: 'Refund expired cards as store credit' }
]
const ASKS = [{ text: 'Log every refund', code: '+ RefundLog.record(self, amount)' }, { text: 'Email the customer', code: '+ RefundMailer.sent(self).deliver_later' }]

const app = $('try'), log = el('div', { className: 'log', tabIndex: 0 }), foot = el('div', { className: 'send' }), status = el('span', { className: 'chip' }, 'New')
log.setAttribute('role', 'log'); log.setAttribute('aria-label', 'The conversation')
const row = (title, chip, on) => el('div', { className: `sess${on ? ' on' : ''}` }, title, el('small', {}, chip))
app.append(el('div', { className: 'side' }, el('div', { className: 'dots' }, el('i'), el('i'), el('i')), row('Refund gift cards', status, true), row('Speed up search', el('span', { className: 'chip work' }, 'Working')), row('Fix the cart total', el('span', { className: 'chip ok' }, 'Done'))),
  el('div', { className: 'talk' }, log, foot))

// The ticket starts by itself, so the keyboard moves into the app only after the visitor has used it.
let theirs = false
app.addEventListener('click', () => { theirs = true }, true)

const say = (kind, text) => {
  status.className = `chip ${kind}`; status.textContent = text
  if (kind === 'work' || kind === 'need') foot.replaceChildren(el('p', {}, kind === 'need' ? 'Waiting for you.' : 'Claude is on it.'))
}
const add = (node) => { log.append(node); log.scrollTo({ top: log.scrollHeight, behavior: still ? 'auto' : 'smooth' }); return node }
async function work(...lines) {
  say('work', 'Working')
  for (const text of lines) { const line = add(el('p', { className: 'does' }, el('i'), text)); await wait(850); line.classList.add('ok') }
}
function card(flag, title, ...rest) {
  say('need', 'Needs you')
  const h = el('h3', { tabIndex: -1 }, title)
  const c = add(el('div', { className: 'qcard' }, el('span', { className: 'flag' }, flag), h, ...rest))
  if (theirs) h.focus({ preventScroll: true })
  return c
}
function signed(c) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), path = document.createElementNS('http://www.w3.org/2000/svg', 'path')
  svg.setAttribute('viewBox', '0 0 220 60'); svg.setAttribute('aria-hidden', 'true'); path.setAttribute('d', SIGNATURE); path.setAttribute('pathLength', '1'); svg.append(path)
  c.querySelector('.acts')?.remove(); c.querySelector('.asks')?.remove()
  c.append(el('div', { className: 'done' }, svg, el('span', { className: 'stamp' }, 'Signed off')))
  log.scrollTo({ top: log.scrollHeight, behavior: still ? 'auto' : 'smooth' })
  return wait(1300)
}

function start() {
  log.replaceChildren(el('p', { className: 'does' }, 'A new ticket')); say('', 'New')
  foot.hidden = false
  const text = el('p', {}, still ? TICKET : ''), send = el('button', { type: 'button', className: 'go', on: question }, 'Send')
  foot.replaceChildren(text, send)
  // It writes and sends itself once it is on screen. A visitor may press Send sooner.
  const seen = new IntersectionObserver(async ([at]) => {
    if (!at.isIntersecting) return
    seen.disconnect()
    for (let i = text.textContent.length; i < TICKET.length && send.isConnected; i++) { text.textContent = TICKET.slice(0, i + 1); await wait(32) }
    await wait(700)
    if (!send.isConnected) return
    if (document.activeElement === send) theirs = true
    void question()
  }, { threshold: 0.3 })
  seen.observe(app)
}
async function question() {
  log.replaceChildren(); add(el('p', { className: 'me' }, TICKET))
  await work('Reading refund_service.rb', 'Reading gift_card.rb')
  const pick = el('div', { className: 'pick' })
  const c = card('Sign here', 'What if the card has expired?', pick)
  pick.append(...ANSWERS.map((a) => el('button', { type: 'button', on: async (e) => {
    e.currentTarget.classList.add('chosen'); [...pick.children].forEach((b) => { b.disabled = true })
    await signed(c); void review(a)
  } }, a.text)))
  log.scrollTo({ top: log.scrollHeight })
}
async function review(a) {
  await work('Changing gift_card.rb', 'Writing the test')
  const lines = ['  def refund!(amount)', '-   raise Expired if expired?', a.code.replace('+ ', '+   '), '    update!(balance: balance + amount)', '  end']
  let shown = diff(lines)
  const asks = el('div', { className: 'asks', hidden: true })
  const sign = el('button', { type: 'button', className: 'go', on: async () => { await signed(c); void ship(a) } }, 'Sign off')
  const change = el('button', { type: 'button', on: () => { asks.hidden = false; change.disabled = true; log.scrollTo({ top: log.scrollHeight, behavior: 'smooth' }); asks.firstChild.focus({ preventScroll: true }) } }, 'Ask for a change')
  asks.append(...ASKS.map((ask) => el('button', { type: 'button', on: async () => {
    asks.remove(); sign.disabled = true; say('work', 'Working'); c.querySelector('h3').textContent = 'Claude is changing it…'
    await wait(1100)
    const next = diff([...lines.slice(0, 4), ask.code.replace('+ ', '+   '), lines[4]], 4)
    shown.replaceWith(next); shown = next
    c.querySelector('h3').textContent = 'Same card, updated.'; say('need', 'Needs you'); sign.disabled = false; sign.focus({ preventScroll: true })
  } }, ask.text)))
  const c = card('Review', 'One change to look at', shown, el('div', { className: 'acts' }, sign, change), asks)
}
async function ship(a) {
  await work('Running 412 tests', 'All green')
  const c = card('Sign here', 'Open this pull request?', diff([`ABC-12 | ${a.title}`]), el('div', { className: 'acts' }, el('button', { type: 'button', className: 'go', on: async () => { await signed(c); done() } }, 'Approve')))
}
function done() {
  say('ok', 'Done'); foot.hidden = true
  const h = el('h3', { tabIndex: -1 }, 'Ticket done. You signed three times.')
  add(el('div', { className: 'end' }, h, el('div', { className: 'acts' }, el('a', { className: 'go', href: '/install/' }, 'Use it on your code'), el('button', { type: 'button', on: start }, 'Play again'))))
  h.focus({ preventScroll: true })
}
start()

// The five looks of the app, with its own colours (dark).
const NAMES = ['desk', 'page', 'sheet', 'raise', 'ink2', 'dim', 'edge', 'brand', 'on', 'blue', 'bluebg', 'ok', 'okbg', 'r', 'f']
const LOOKS = {
  'Sign Here': ['#181818', '#1f1f1f', '#282828', '#313131', '#ededed', '#a3a3a3', '#3a3a3a', '#ffc53d', '#1f1600', '#6aadff', '#152b47', '#5bdb95', '#12301f', '12px', 'inherit'],
  Ledger: ['#0e1522', '#131b2a', '#1b2537', '#263249', '#e6ecf5', '#98a5bc', '#2e3a51', '#ff6b7d', '#2a0308', '#7fb0ff', '#172a4a', '#5dd6a0', '#12302a', '3px', "'Avenir Next', Avenir, sans-serif"],
  'Terminal Green': ['#070b07', '#0a0f0a', '#101810', '#192619', '#b5f5b5', '#74b274', '#1e301e', '#ffb000', '#1a1000', '#4de8c2', '#0c2a24', '#7cff7c', '#0f2a0f', '3px', 'ui-monospace, Menlo, monospace'],
  Blossom: ['#1c1517', '#221a1c', '#2b2124', '#382b2f', '#f5e9ea', '#b49da1', '#413236', '#ff8fab', '#3d0a1a', '#b8b2ff', '#2a2850', '#7fdda8', '#1b3327', '18px', 'ui-rounded, system-ui, sans-serif'],
  'Graphite Mono': ['#141414', '#1a1a1a', '#232323', '#2e2e2e', '#ededed', '#9c9c9c', '#363636', '#ff7a1a', '#1f0d00', '#dadada', '#333333', '#c8c8c8', '#2e2e2e', '8px', 'Helvetica, Arial, sans-serif']
}
$('looks').append(...Object.entries(LOOKS).map(([name, v]) => {
  const swatch = el('i'); swatch.style.background = v[7]; swatch.style.borderColor = v[1]
  return el('button', { type: 'button', on: (e) => { NAMES.forEach((n, i) => app.style.setProperty(`--${n}`, v[i])); press([...$('looks').children], e.currentTarget) } }, swatch, name)
}))
press([...$('looks').children], $('looks').firstChild)

// ---- why decisions: 100 issues, without and with asking (54.80% and 70.40% for Claude Sonnet 4.5 in arxiv.org/abs/2603.26233) ----
const RIGHT = [55, 70]
// Spread the misses over the grid: 37 has no factor in common with 100, so every place comes up once.
const dots = Array.from({ length: 100 }, () => el('i')), order = dots.map((_, i) => dots[(i * 37) % 100])
$('dots').append(...dots)
function tasks(asked) {
  order.forEach((d, i) => { d.className = i < RIGHT[0] ? 'right' : asked && i < RIGHT[1] ? 'right won' : ''; d.style.transitionDelay = `${Math.max(0, i - RIGHT[0]) * 45}ms` })
  $('score').textContent = RIGHT[asked ? 1 : 0]
}
;[...$('askfirst').children].forEach((b, i, all) => { b.onclick = () => { press(all, b); tasks(i === 1) } })
tasks(false)

// ---- the dial: who does what at each level ----
const JOBS = ['Plan', 'Code', 'Tests', 'Commit', 'Push', 'Pull request', 'Merge', 'Delete']
const ALWAYS = ['Merge', 'Delete']
const LEVELS = [['Everything', JOBS], ['The important things', ['Plan', 'Push', 'Pull request', ...ALWAYS]], ['Nothing, runs on its own', ALWAYS]]
const jobs = JOBS.map((name) => el('li', { className: `job${ALWAYS.includes(name) ? ' lock' : ''}` }, name))
function level(i) {
  const before = jobs.map((j) => j.getBoundingClientRect())
  jobs.forEach((j, k) => $(LEVELS[i][1].includes(JOBS[k]) ? 'you' : 'claude').append(j))
  press([...$('stops').children], $('stops').children[i])
  if (!still) jobs.forEach((j, k) => { const a = before[k], b = j.getBoundingClientRect(); if (a.width && (a.x !== b.x || a.y !== b.y)) j.animate([{ transform: `translate(${a.x - b.x}px, ${a.y - b.y}px)` }, { transform: 'none' }], { duration: 480, delay: k * 35, easing: 'cubic-bezier(.3, 1.3, .5, 1)', fill: 'backwards' }) })
}
$('stops').append(...LEVELS.map(([name], i) => el('button', { type: 'button', on: () => level(i) }, name)))
level(1)

// ---- the map ----
const NODES = [
  { id: 'button', at: [50, 12], name: 'Refund button', kind: 'screen', now: ['The support desk presses it.', ['  RefundService.call(order)']] },
  { id: 'service', at: [50, 48], name: 'RefundService', kind: 'changed', was: ['Every refund becomes store credit.', ['  StoreCredit.create!(amount)']], now: ['Now it looks at how the customer paid.', ['- StoreCredit.create!(amount)', '+ payment.gift_card? ? card.refund! : credit']] },
  { id: 'credit', at: [23, 86], name: 'Store credit', kind: 'table', now: ['Still used when someone paid by card.', ['  StoreCredit.create!(amount)']] },
  { id: 'card', at: [77, 86], name: 'Gift card', kind: 'new', now: ['New: the money goes back on the card.', ['+ update!(balance: balance + amount)']] }
]
let after = true, open = 'service'
const nodes = NODES.map((n) => { const b = el('button', { type: 'button', className: 'node', on: () => { open = n.id; draw() } }, n.name, el('small', {})); b.style.left = `${n.at[0]}%`; b.style.top = `${n.at[1]}%`; return b })
$('map').innerHTML = '<svg viewBox="0 0 600 500" aria-hidden="true"><path d="M300 95V205"/><path d="M300 275V340H138V395"/><path data-new d="M300 275V340H462V395"/></svg>'
$('map').append(...nodes)
function draw() {
  if (!after && open === 'card') open = 'service'
  NODES.forEach((n, i) => {
    const b = nodes[i], fresh = after && n.kind === 'new', changed = after && n.kind === 'changed'
    b.className = `node${fresh ? ' new' : changed ? ' chg' : ''}${!after && n.kind === 'new' ? ' gone' : ''}`
    b.lastChild.textContent = fresh ? 'New' : changed ? 'Changed' : 'As it is'
    b.setAttribute('aria-pressed', String(n.id === open))
  })
  $('map').querySelector('[data-new]').classList.toggle('gone', !after)
  const n = NODES.find((x) => x.id === open), [text, code] = (!after && n.was) || n.now
  $('peek').replaceChildren(el('h3', {}, n.name), el('p', {}, text), diff(code))
}
;[...$('when').children].forEach((b, i, all) => { b.onclick = () => { after = i === 1; press(all, b); draw() } })
draw()

// ---- the team ----
const LANES = ['Lead', 'Refund rules', 'Refund email', 'Reviewer']
const lanes = LANES.map((name) => { const bar = el('i'), word = el('em', {}, ''); const li = el('li', { className: 'wait' }, name, el('span', { className: 'track' }, bar), word); return { li, bar, word } })
$('lanes').append(...lanes.map((l) => l.li))
async function run(i, word, from, to, ms, ready) {
  const { li, bar, word: w } = lanes[i]
  li.className = ''; w.textContent = word
  await bar.animate([{ width: `${from}%` }, { width: `${to}%` }], { duration: still ? 1 : ms, easing: 'ease-in-out', fill: 'forwards' }).finished
  if (ready) { li.className = 'ready'; w.textContent = ready }
}
$('split').onclick = async () => {
  const b = $('split'), tell = (t) => { $('racesay').textContent = t }
  b.disabled = true
  lanes.forEach((l) => { l.li.className = 'wait'; l.word.textContent = ''; l.bar.getAnimations().forEach((a) => a.cancel()) })
  tell('The lead splits it. You approved that.'); await run(0, 'Splitting', 0, 25, 700)
  tell('Two builders, two branches, same time.')
  const email = run(2, 'Building', 0, 100, 3600, 'Built')
  await run(1, 'Building', 0, 100, 2000, 'Built')
  tell('The reviewer found something. Back it goes.'); await run(3, 'Reading', 0, 40, 900); await run(1, 'Fixing', 60, 100, 1100, 'Fixed')
  await email
  tell('Both pieces pass.'); await run(3, 'Reading', 40, 100, 900, 'Passed'); await run(0, 'Joining', 25, 100, 900, 'Ready')
  tell('You sign the result.'); b.textContent = 'Split it again'; b.disabled = false
}

// ---- the clips: a tile becomes its video, wide. It loads only then. ----
let playing = null
$('tiles').addEventListener('click', (e) => {
  const tile = e.target.closest('.tile')
  if (!tile) return
  if (playing) { playing.video.replaceWith(playing.tile); playing.li.classList.remove('on') }
  const li = tile.parentElement, video = el('video', { src: `/clips/${tile.dataset.clip}.mp4`, poster: `/clips/${tile.dataset.clip}.webp`, controls: true, muted: true, playsInline: true })
  video.setAttribute('aria-label', tile.textContent)
  tile.replaceWith(video); li.classList.add('on'); playing = { tile, li, video }
  video.focus({ preventScroll: true }); li.scrollIntoView({ block: 'center', behavior: still ? 'auto' : 'smooth' }); void video.play()
})

// ---- the paper ----
const pad = $('pad'), ink = pad.getContext('2d')
let last = null, length = 0
const spot = (e) => { const r = pad.getBoundingClientRect(); return [(e.clientX - r.left) * pad.width / r.width, (e.clientY - r.top) * pad.height / r.height] }
const stamp = () => { $('padstamp').hidden = false }
Object.assign(ink, { lineWidth: 7, lineCap: 'round', lineJoin: 'round', strokeStyle: '#2a3fd0' })
pad.onpointerdown = (e) => { pad.setPointerCapture(e.pointerId); last = spot(e) }
pad.onpointermove = (e) => { if (!last) return; const p = spot(e); ink.beginPath(); ink.moveTo(...last); ink.lineTo(...p); ink.stroke(); length += Math.hypot(p[0] - last[0], p[1] - last[1]); last = p }
pad.onpointerup = pad.onpointercancel = () => { last = null; if (length > 300) stamp() }
$('clear').onclick = () => { ink.clearRect(0, 0, pad.width, pad.height); length = 0; $('padstamp').hidden = true }
$('forme').onclick = async () => {
  $('clear').onclick()
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path'); path.setAttribute('d', SIGNATURE)
  const total = path.getTotalLength(), at = (l) => { const p = path.getPointAtLength(l); return [p.x * 4 + 80, p.y * 4 + 60] }
  for (let l = 0; l < total; l += 9) { ink.beginPath(); ink.moveTo(...at(l)); ink.lineTo(...at(l + 9)); ink.stroke(); if (!still) await new Promise(requestAnimationFrame) }
  stamp()
}

// ---- copy the command ----
// The command is for a Mac; on Windows and Linux its place holds a download button.
const elsewhere = /Windows/.test(navigator.userAgent) ? 'Windows' : /Linux|X11/.test(navigator.userAgent) && !/Android/.test(navigator.userAgent) ? 'Linux' : null
if (elsewhere) for (const c of document.querySelectorAll('.command')) c.replaceWith(el('a', { className: 'get', href: '/install/' }, `Download for ${elsewhere}`))
for (const b of document.querySelectorAll('[data-copy]')) b.onclick = async () => {
  const code = b.previousElementSibling
  try { await navigator.clipboard.writeText(code.textContent); b.textContent = 'Copied' }
  catch { getSelection().selectAllChildren(code); b.textContent = 'Press ' + (/Mac/.test(navigator.userAgent) ? '⌘C' : 'Ctrl+C') } // the browser refused: it is selected instead
  setTimeout(() => { b.textContent = 'Copy' }, 2000)
}
