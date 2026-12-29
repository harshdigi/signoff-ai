// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { useEffect, useRef, useState } from 'react'
import { LIVE_RATE, LIVE_TOKENS, readLiveEvent, type LiveEvent } from '../../../shared/live-visual'
import { RateLimiter } from '../addons/frame-protocol'

// The one place a live visual meets the window (SIGNOFF-61, level 2). Built like an add-on's frame
// (addons/frame-dom.ts), with none of an add-on's reach.
// - In: the address main gave (the add-on scheme under the live visuals' own host, main/visual-live.ts) and a height.
// - Out: the few events of shared/live-visual.ts, already checked. Nothing else leaves the frame.
// - sandbox="allow-scripts" and nothing more, allow="": an origin of its own, no way to this window, no popups, no
//   forms, no top navigation, no delegated browser permission.
// - One MessagePort, handed over in the first message after the page loads. Whatever arrives on it is this frame's:
//   who it is comes from the port the page made for it, never from what a message says. Messages posted to the
//   window itself are not listened to (and the add-on layer stops them, frame-dom.ts).
// - Every message is counted (the add-on frames' RateLimiter), then checked for its shape and size. A page that
//   floods, or that leaves its own page (a second load), is cut off: the frame is removed and a line says why.
// - The look's colours go in as CSS variables when the page says it is ready, and again when the theme changes.
export type LiveFrameProps = { url: string; title: string; height: number; selected: string | null; onEvent: (e: LiveEvent) => void }

const theme = (): { type: 'theme'; vars: Record<string, string>; dark: boolean } => {
  const page = getComputedStyle(document.documentElement)
  return { type: 'theme', vars: Object.fromEntries(LIVE_TOKENS.map((t) => [t, page.getPropertyValue(t).trim()])), dark: matchMedia('(prefers-color-scheme: dark)').matches }
}

export function LiveVisualFrame({ url, title, height, selected, onEvent }: LiveFrameProps): React.JSX.Element {
  const host = useRef<HTMLDivElement>(null)
  const [cut, setCut] = useState<{ url: string; why: string } | null>(null)
  const say = useRef<((message: unknown) => void) | null>(null) // set once the page is ready
  const handler = useRef(onEvent)
  useEffect(() => { handler.current = onEvent }, [onEvent])
  useEffect(() => {
    const place = host.current
    if (!place) return
    // One frame per run of this effect, made here: its port, its load count and its limiter are only ever its own
    // (React may run an effect twice; a reused frame element would then load twice and look like it left its page).
    const frame = document.createElement('iframe')
    frame.className = 'vb-live-frame'
    frame.setAttribute('sandbox', 'allow-scripts')
    frame.setAttribute('allow', '')
    frame.setAttribute('referrerpolicy', 'no-referrer')
    const channel = new MessageChannel()
    const limiter = new RateLimiter(performance.now(), LIVE_RATE)
    const end = (): void => {
      channel.port1.close()
      say.current = null
      frame.remove()
    }
    const stop = (why: string): void => {
      end()
      setCut({ url, why })
    }
    channel.port1.onmessage = (e) => {
      const taken = limiter.take(performance.now())
      if (taken === 'flood') return stop('it sent too many messages')
      if (taken !== 'ok') return
      const event = readLiveEvent(e.data)
      if (!event) return
      if (event.type === 'ready') {
        say.current = (m) => channel.port1.postMessage(m)
        say.current(theme())
      }
      handler.current(event)
    }
    let loads = 0
    frame.addEventListener('load', () => {
      // One page per frame. A second load means it navigated itself: whatever is there now is not the visual.
      // - Main already refuses a navigation to any address on the frame's scheme, before a request (security.ts).
      // - This catches the rest: a blank page, or a page the window's CSP refused.
      if (++loads > 1) return stop('it left its own page')
      // '*' because a sandboxed frame has no origin to name; the port goes to the page loaded from `url`.
      frame.contentWindow?.postMessage({ t: 'init' }, '*', [channel.port2])
    })
    frame.src = url // after the listener: no load is missed
    place.append(frame)
    const retheme = (): void => say.current?.(theme())
    const dark = matchMedia('(prefers-color-scheme: dark)')
    dark.addEventListener('change', retheme)
    const look = new MutationObserver(retheme) // a look sets attributes and tokens on <html>
    look.observe(document.documentElement, { attributes: true })
    return () => {
      dark.removeEventListener('change', retheme)
      look.disconnect()
      end()
    }
  }, [url])
  useEffect(() => {
    const frame = host.current?.querySelector('iframe')
    if (!frame) return
    frame.title = title
    frame.style.height = `${height}px`
  }, [url, title, height, cut])
  useEffect(() => { say.current?.({ type: 'select', id: selected }) }, [selected])
  if (cut?.url === url) return <p className="vb-live-cut" role="alert">This live visual was stopped: {cut.why}. Ask Claude to fix it, or reopen the chat to load it again.</p>
  return <div ref={host} className="vb-live-host" />
}
