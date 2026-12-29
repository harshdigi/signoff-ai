// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
// The script of an add-on's frame (SIGNOFF-61). Served by the app as <hash>/__signoff_bootstrap__.js (addon-scheme.ts).
// - It builds the `signoff` object the add-on's activate gets. Every call is a message to the app's page over one
//   MessagePort, which the page hands over once, in its first message.
// - Nothing here is a safety check: this code runs beside the add-on, inside its closed frame. The page validates
//   every message (renderer addons/frame-protocol.ts) and the main process checks permissions (main/addon-broker.ts).
// - Plain JavaScript, no imports: it is served as it is. The tests run createFrameRuntime in Node with a fake document.
/* eslint-disable @typescript-eslint/explicit-function-return-type -- plain JS, served as it is: no TypeScript */

const MAX_CARD_LINES = 12
const MAX_CARD_LINE_CHARS = 300
const text = (e) => (e instanceof Error ? e.message : String(e))

// A card section's element as text lines: one per child element (see CardLine in addon-api.d.ts).
export function linesOf(el) {
  const out = []
  const push = (kind, raw) => {
    const t = String(raw ?? '').replace(/\s+/g, ' ').trim()
    if (t && out.length < MAX_CARD_LINES) out.push({ kind, text: t.slice(0, MAX_CARD_LINE_CHARS) })
  }
  const nodes = el && el.childNodes ? Array.from(el.childNodes) : []
  if (!nodes.some((n) => n.nodeType === 1)) {
    push('text', el ? el.textContent : '')
    return out
  }
  for (const n of nodes) {
    if (n.nodeType === 3) push('text', n.textContent)
    if (n.nodeType !== 1) continue
    const tag = String(n.tagName).toUpperCase()
    if (/^H[1-6]$/.test(tag)) push('heading', n.textContent)
    else if (tag === 'PRE' || tag === 'CODE') push('code', n.textContent)
    else if (tag === 'UL' || tag === 'OL') for (const li of Array.from(n.children)) push('item', li.textContent)
    else if (tag === 'LI') push('item', n.textContent)
    else push('text', n.textContent)
  }
  return out
}

// env: { port, init, importModule(url), entryUrl, document?, MutationObserver? }
// init: { id, version, apiVersion, entry, permissions, settings } as the page sent it.
export function createFrameRuntime(env) {
  const { port, init } = env
  const doc = env.document
  let seq = 0
  let handles = 0
  let activating = true
  let stopped = false
  let mod = null
  const calls = new Map()       // n -> { resolve, reject }
  const startup = []            // registrations made during activate: all must be accepted for the start to count
  const commands = new Map()    // handle -> run
  const listeners = new Map()   // handle -> event callback
  const providers = new Map()   // handle -> file icon provider
  const views = new Map()       // handle -> { view, el, shown }
  const sections = new Map()    // handle -> render
  const cards = new Map()       // "handle:key" -> { el, shown, observer }
  const settings = { ...(init.settings || {}) }

  const post = (msg) => {
    if (!stopped) port.postMessage(msg)
  }
  const fail = (e) => post({ t: 'error', e: text(e).slice(0, 500) })
  // A callback of the add-on: its error is the add-on's, never the app's.
  const guard = (fn, fallback) => {
    try {
      const r = fn()
      if (r && typeof r.then === 'function') r.then(undefined, fail)
      return r
    } catch (e) {
      fail(e)
      return fallback
    }
  }
  const call = (m, a) => new Promise((resolve, reject) => {
    const n = ++seq
    calls.set(n, { resolve, reject })
    // postMessage throws at once for a value that cannot cross (a function, a DOM node): the add-on sees that.
    try {
      port.postMessage({ t: 'call', n, m, a })
    } catch (e) {
      calls.delete(n)
      reject(e)
    }
  })
  // A registration: the Disposable is returned at once; a refusal fails the start, or later counts as an error.
  const register = (m, a, forget) => {
    const done = call(m, a)
    if (activating) startup.push(done)
    else done.then(undefined, fail)
    done.then(undefined, () => {}) // read above; never an unhandled rejection
    let gone = false
    return {
      dispose() {
        if (gone) return
        gone = true
        if (forget) forget()
        call('dispose', [a[0]]).then(undefined, () => {})
      }
    }
  }
  const need = (p) => {
    if (!init.permissions.includes(p)) throw new Error(`${init.id} needs permission ${p}`)
  }
  const fn = (v, what) => {
    if (typeof v !== 'function') throw new Error(`${what} must be a function`)
    return v
  }

  const signoff = {
    apiVersion: init.apiVersion,
    addon: { id: init.id, version: init.version },
    commands: {
      register(id, title, run) {
        const h = ++handles
        commands.set(h, fn(run, 'a command'))
        return register('commands.register', [h, id, title], () => commands.delete(h))
      }
    },
    keys: { bind: (chord, commandId) => register('keys.bind', [++handles, chord, commandId]) },
    views: {
      registerSide(view) {
        const h = ++handles
        fn(view && view.render, 'a side view\'s render')
        views.set(h, { view, el: null, shown: null })
        return register('views.registerSide', [h, { id: view.id, title: view.title }], () => { hideView(h); views.delete(h) })
      }
    },
    settings: {
      get: (key) => settings[key],
      async set(key, value) {
        await call('settings.set', [key, value])
        if (value === undefined) delete settings[key]
        else settings[key] = value
      }
    },
    events: {
      on(event, cb) {
        const h = ++handles
        listeners.set(h, fn(cb, 'an event listener'))
        return register('events.on', [h, event], () => listeners.delete(h))
      }
    },
    fileIcons: {
      register(provider) {
        const h = ++handles
        providers.set(h, fn(provider, 'a file icon provider'))
        return register('fileIcons.register', [h], () => providers.delete(h))
      },
      registerTheme: (theme, assetBaseUrl) => register('fileIcons.registerTheme', [++handles, theme, String(assetBaseUrl)]),
      useBuiltinTheme: (id) => register('fileIcons.useBuiltinTheme', [++handles, id])
    },
    editor: {
      registerTheme: (name, data, options) => register('editor.registerTheme', [++handles, name, data, (options && options.use) || null]),
      registerLanguage: (language) => register('editor.registerLanguage', [++handles, language])
    },
    decisions: {
      registerCardSection(render) {
        const h = ++handles
        sections.set(h, fn(render, 'a card section'))
        return register('decisions.registerCardSection', [h], () => {
          sections.delete(h)
          for (const k of [...cards.keys()]) if (k.startsWith(`${h}:`)) dropCard(k)
        })
      }
    },
    files: {
      read(root, path) {
        need('files.read')
        return call('files.read', [root, path])
      }
    },
    process: {
      spawn() {
        need('process.spawn')
        throw new Error('process.spawn runs only language servers: declare them as languageServers in addon.json')
      },
      checkLanguageServers() {
        need('process.spawn')
        return call('process.checkLanguageServers', [])
      }
    }
  }

  // Side views: the element is in this frame's document; the page lays the frame over the view's area.
  function showView(h) {
    const v = views.get(h)
    if (!v || v.shown || !doc) return
    for (const other of views.keys()) if (other !== h) hideView(other)
    const el = doc.createElement('div')
    el.setAttribute('data-signoff-view', String(v.view.id))
    doc.body.appendChild(el)
    v.el = el
    v.shown = guard(() => v.view.render(el), null) || { dispose: () => undefined }
  }
  function hideView(h) {
    const v = views.get(h)
    if (!v || !v.shown) return
    const d = v.shown
    v.shown = null
    guard(() => d.dispose && d.dispose(), undefined)
    if (v.el && v.el.remove) v.el.remove()
    v.el = null
  }

  // Card sections: rendered into an element kept out of sight here; the page gets its text, again when it changes.
  function showCard(h, key, decision) {
    const render = sections.get(h)
    if (!render || !doc) return
    const k = `${h}:${key}`
    dropCard(k)
    const el = doc.createElement('div')
    const card = { el, shown: null, observer: null, last: '' }
    cards.set(k, card)
    const send = () => {
      const lines = linesOf(el)
      const now = JSON.stringify(lines)
      if (now === card.last || !cards.has(k)) return
      card.last = now
      call('card.update', [h, key, lines]).then(undefined, fail)
    }
    card.shown = guard(() => render(el, decision), undefined)
    send()
    if (env.MutationObserver) {
      card.observer = new env.MutationObserver(send)
      card.observer.observe(el, { childList: true, characterData: true, subtree: true })
    }
  }
  function dropCard(k) {
    const card = cards.get(k)
    if (!card) return
    cards.delete(k)
    if (card.observer) card.observer.disconnect()
    const d = card.shown
    if (d && d.dispose) guard(() => d.dispose(), undefined)
  }

  function icons(n, h, items) {
    const provider = providers.get(h)
    const r = items.map(([path, isFolder]) => {
      const v = provider ? guard(() => provider(path, isFolder), null) : null
      if (!v || typeof v !== 'object') return null
      return typeof v.svg === 'string' ? { svg: v.svg } : typeof v.url === 'string' ? { url: v.url } : null
    })
    post({ t: 'iconsDone', n, r })
  }

  // The look the page hands over: a few colours and the font, as CSS variables for the add-on's own styles.
  function look(tokens) {
    if (!doc || !doc.documentElement || !tokens) return
    const root = doc.documentElement.style
    for (const [k, v] of Object.entries(tokens.vars || {})) root.setProperty(`--signoff-${k}`, String(v))
    root.setProperty('color-scheme', tokens.dark ? 'dark' : 'light')
  }

  async function stop() {
    if (stopped) return
    for (const h of [...views.keys()]) hideView(h)
    for (const k of [...cards.keys()]) dropCard(k)
    try {
      if (mod && typeof mod.deactivate === 'function') await mod.deactivate()
    } catch (e) {
      if (typeof console !== 'undefined') console.error(`add-on ${init.id}: deactivate failed`, e)
    }
    post({ t: 'stopped' })
    stopped = true
  }

  function receive(msg) {
    if (!msg || typeof msg !== 'object') return
    if (msg.t === 'ok' || msg.t === 'err') {
      const c = calls.get(msg.n)
      if (!c) return
      calls.delete(msg.n)
      if (msg.t === 'ok') c.resolve(msg.v)
      else c.reject(new Error(String(msg.e)))
    } else if (msg.t === 'run') guard(() => commands.get(msg.h) && commands.get(msg.h)(), undefined)
    else if (msg.t === 'event') guard(() => listeners.get(msg.h) && listeners.get(msg.h)(msg.p), undefined)
    else if (msg.t === 'icons') icons(msg.n, msg.h, Array.isArray(msg.items) ? msg.items : [])
    else if (msg.t === 'view') (msg.show ? showView : hideView)(msg.h)
    else if (msg.t === 'card') showCard(msg.h, msg.key, msg.d)
    else if (msg.t === 'cardGone') dropCard(`${msg.h}:${msg.key}`)
    else if (msg.t === 'look') look(msg.tokens)
    else if (msg.t === 'ping') post({ t: 'pong' })
    else if (msg.t === 'stop') void stop()
  }

  async function start() {
    port.onmessage = (e) => receive(e.data)
    if (port.start) port.start()
    try {
      mod = await env.importModule(env.entryUrl)
      if (!mod || typeof mod.activate !== 'function') throw new Error('its entry exports no activate function')
      await mod.activate(signoff)
      activating = false
      await Promise.all(startup)
      post({ t: 'ready' })
    } catch (e) {
      activating = false
      post({ t: 'failed', e: text(e).slice(0, 500) })
    }
  }

  return { signoff, start, receive, fail }
}

// In the frame: wait for the page's first message (it carries the port), then run the add-on.
if (typeof window !== 'undefined' && typeof document !== 'undefined' && window.parent !== window) {
  const first = (e) => {
    // Only the page that made this frame may start it: not another add-on's frame.
    if (e.source !== window.parent || !e.data || e.data.t !== 'init' || !e.ports || !e.ports[0]) return
    // And only as the add-on this page belongs to: a frame that was sent to another add-on's page does not start.
    if (!e.data.init || e.data.init.frameUrl !== location.href) return
    window.removeEventListener('message', first)
    const style = document.createElement('style')
    style.textContent = 'html,body{margin:0;padding:0}body{background:var(--signoff-bg,transparent);color:var(--signoff-fg,inherit);font:var(--signoff-font-size,13px)/1.45 var(--signoff-font,system-ui,sans-serif)}[data-signoff-view]{box-sizing:border-box;min-height:100vh;padding:8px 10px}'
    document.head.appendChild(style)
    const runtime = createFrameRuntime({
      port: e.ports[0], init: e.data.init, document, MutationObserver: window.MutationObserver,
      entryUrl: new URL(String(e.data.init.entry), location.href).href, importModule: (url) => import(url)
    })
    window.addEventListener('error', (ev) => runtime.fail(ev.error || ev.message))
    window.addEventListener('unhandledrejection', (ev) => runtime.fail(ev.reason))
    runtime.receive({ t: 'look', tokens: e.data.tokens })
    void runtime.start()
  }
  window.addEventListener('message', first)
}
