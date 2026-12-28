// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { ADDON_API_VERSION, type AddonInfo } from '../../../shared/addon-api'
import { FrameSession, type SessionDeps, type SessionHooks, type Timers, type Transport } from './frame-broker'
import { FRAME_LAYER_Z_INDEX, type FrameInit, type LookTokens } from './frame-protocol'

// The frames themselves (SIGNOFF-61): one sandboxed iframe per code add-on, in one layer of the page.
// - sandbox="allow-scripts" and nothing else: an opaque origin, so no way to the page's DOM, window.api, cookies or
//   storage; no popups, no top navigation, no forms. allow="": no delegated browser permission.
// - The frame talks through one MessagePort, handed over in the first message after its page loads. The session
//   made here for that port is what binds every later message to this add-on.
// - Hidden unless the add-on's side view is open: then it is laid over that view's area, sized by the page.
// - The frame is never moved in the DOM (that would reload it); only its position and visibility change.
// - Styles are set inline here, not in the stylesheet, so a look cannot restyle the layer.
const timers: Timers = { now: () => performance.now(), set: (fn, ms) => window.setTimeout(fn, ms), clear: (t) => window.clearTimeout(t as number) }

type Frame = { iframe: HTMLIFrameElement; session: FrameSession; shown: boolean; untrack: (() => void) | null }

// Colours and the font of the place a frame is shown in, read from the page as drawn: no stylesheet names involved.
export function lookOf(el: HTMLElement): LookTokens {
  const cs = getComputedStyle(el)
  let bg = 'transparent'
  for (let n: HTMLElement | null = el; n; n = n.parentElement) {
    const c = getComputedStyle(n).backgroundColor
    if (c && c !== 'transparent' && c !== 'rgba(0, 0, 0, 0)') { bg = c; break }
  }
  return { dark: matchMedia('(prefers-color-scheme: dark)').matches, vars: { fg: cs.color, bg, font: cs.fontFamily, 'font-size': cs.fontSize } }
}

export class FrameLayer {
  private layer: HTMLDivElement | null = null
  private frames = new Map<string, Frame>()

  constructor(private deps: Omit<SessionDeps, 'timers' | 'heartbeat'>) {
    layers.add(this)
  }

  // Makes the add-on's frame and the session bound to it. The add-on starts when its page has loaded.
  open(info: AddonInfo, hooks: SessionHooks): FrameSession {
    if (!info.manifest?.entry || !info.frameUrl) throw new Error(`add-on ${info.id} has no code to run`)
    this.frames.get(info.id)?.session.end()
    const id = info.id
    const iframe = document.createElement('iframe')
    iframe.setAttribute('sandbox', 'allow-scripts')
    iframe.setAttribute('allow', '')
    iframe.setAttribute('referrerpolicy', 'no-referrer')
    iframe.setAttribute('tabindex', '-1')
    iframe.setAttribute('aria-hidden', 'true')
    iframe.title = `Add-on ${info.manifest.name}`
    iframe.inert = true
    iframe.style.cssText = 'position:absolute;left:0;top:0;width:320px;height:240px;border:0;visibility:hidden;pointer-events:auto;background:transparent'
    const channel = new MessageChannel()
    const transport: Transport = {
      post: (m) => channel.port1.postMessage(m),
      close: () => {
        channel.port1.close()
        const f = this.frames.get(id)
        if (f?.iframe === iframe) this.frames.delete(id)
        f?.untrack?.()
        iframe.remove() // ends the frame's process, also one that hangs
      }
    }
    const session = new FrameSession({ id, name: info.manifest.name, granted: info.granted ?? [] }, transport, { ...this.deps, timers, heartbeat: true }, hooks)
    channel.port1.onmessage = (e) => session.receive(e.data)
    const init: FrameInit = { id, version: info.manifest.version, apiVersion: ADDON_API_VERSION, entry: info.manifest.entry, frameUrl: info.frameUrl, permissions: info.manifest.permissions, settings: info.settings }
    let loads = 0
    iframe.addEventListener('load', () => {
      // One page per frame. A second load means it navigated itself: whatever is there now is not what was started.
      if (++loads > 1) return session.violation('it left its own page')
      // '*' because a sandboxed frame has no origin to name. The port goes to the page loaded from frameUrl; the
      // bootstrap there starts only if frameUrl is its own address.
      iframe.contentWindow?.postMessage({ t: 'init', init, tokens: lookOf(document.body) }, '*', [channel.port2])
    })
    this.frames.set(id, { iframe, session, shown: false, untrack: null })
    // The address first, then into the page: an iframe added without one loads an empty page first, a load too many.
    iframe.src = info.frameUrl
    this.layerEl().append(iframe)
    return session
  }

  // Lays the add-on's frame over `anchor` (its side view's area) and tells it to draw that view. Returns the undo.
  showView(addon: string, handle: number, anchor: HTMLElement): () => void {
    const f = this.frames.get(addon)
    if (!f) return () => {}
    f.untrack?.()
    let last = ''
    let raf = 0
    const place = (): void => {
      const r = anchor.getBoundingClientRect()
      const now = `${r.left},${r.top},${r.width},${r.height}`
      if (now !== last) {
        last = now
        Object.assign(f.iframe.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` })
      }
      raf = requestAnimationFrame(place) // the area can move without resizing (a notice above it); followed while shown
    }
    place()
    f.shown = true
    f.iframe.inert = false
    f.iframe.removeAttribute('aria-hidden')
    f.iframe.style.visibility = 'visible'
    f.session.look(lookOf(anchor))
    f.session.showView(handle)
    const hide = (): void => {
      cancelAnimationFrame(raf)
      if (f.untrack !== hide) return
      f.untrack = null
      f.shown = false
      f.iframe.inert = true
      f.iframe.setAttribute('aria-hidden', 'true')
      f.iframe.style.visibility = 'hidden'
      if (document.activeElement === f.iframe) f.iframe.blur()
      f.session.hideView(handle)
    }
    f.untrack = hide
    return hide
  }

  private layerEl(): HTMLDivElement {
    if (this.layer?.isConnected) return this.layer
    const layer = document.createElement('div')
    layer.setAttribute('data-addon-frames', '')
    layer.style.cssText = `position:fixed;inset:0;z-index:${FRAME_LAYER_Z_INDEX};overflow:hidden;pointer-events:none;contain:strict`
    document.body.append(layer)
    this.layer = layer
    return layer
  }

  // A frame of ours that has the keyboard while it has nothing on screen: it is switched off.
  checkFocus(): void {
    const a = document.activeElement
    for (const f of this.frames.values()) {
      if (f.iframe !== a || f.shown) continue
      f.iframe.blur()
      f.session.violation('it took the keyboard while it had nothing on screen')
    }
  }
}

// Set when this module loads, which is before the editor and its libraries do (they are loaded later, on demand):
// - A frame can post to the page's own window. Nothing in the app listens for such messages, and this keeps any
//   library loaded afterwards from hearing them: a message from another window stops here. Listeners run in the
//   order they were added, so one added before this module loaded would still hear it; the app has none.
// - layers: asked when the window loses the keyboard, which is what happens when a frame takes it.
const layers = new Set<FrameLayer>()
if (typeof window !== 'undefined') {
  window.addEventListener('message', (e) => { if (e.source && e.source !== window) e.stopImmediatePropagation() }, true)
  window.addEventListener('blur', () => window.setTimeout(() => { for (const l of layers) l.checkFocus() }, 0))
}
