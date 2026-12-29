// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2

// Live visuals (SIGNOFF-61, level 2): a page the session wrote, shown in a sealed frame in the chat.
// - Sealed the way an add-on's frame is (SIGNOFF-61): sandbox="allow-scripts" only (an origin of its own, no way to
//   the app), served by main through the add-on scheme with this policy as a header, so nothing loads from anywhere:
//   no network, no fonts, no remote images, no other frames, not even the add-on scheme itself.
// - It is not an add-on: it has no id an add-on could have, no permissions, no calls to the main process, and it
//   never shows in the add-on lists or approvals (main/visual-live.ts).
// - The page talks to the app only through one MessagePort, handed to it by the app's page after it loads (the
//   landed frames do the same, addons/frame-dom.ts), and only in the few shapes below. Every message is checked for
//   its shape and size, and counted: a page that floods is cut off.
// - The kit is put in front of the page: the look's colours as CSS variables, signoff.part() to make an element
//   selectable (so it can be explained, commented on and asked about like a part of any other block), auto-resize.
// Pure: main wraps the page (frameDocument), the window checks the messages (readLiveEvent), tests use both.
const SEALED = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:; connect-src 'none'; frame-src 'none'; child-src 'none'; worker-src 'none'; object-src 'none'; media-src 'none'; manifest-src 'none'; base-uri 'none'; form-action 'none'"
// The header main sends with the page. `sandbox` closes the page off even if something opens it outside the frame.
export const LIVE_CSP = `${SEALED}; sandbox allow-scripts`
// The same policy in the page itself (a <meta> cannot carry `sandbox`): it holds even if the header were lost.
export const LIVE_CSP_META = SEALED
export const LIVE_KIT_VERSION = 1
export const LIVE_MAX_HTML = 512 * 1024 // bytes of the page the session wrote
export const LIVE_MAX_MESSAGE = 4000 // characters of one message, as JSON
export const LIVE_MAX_HEIGHT = 4000 // px a page may ask for; the card shows less and scrolls (visuals.css)

export type LivePart = { id: string; label: string; detail?: string; refs?: string[] }
export type LiveEvent =
  | { type: 'ready'; kit: number }
  | { type: 'error'; message: string }
  | { type: 'resize'; height: number }
  | { type: 'select-part' | 'comment-part'; part: LivePart }
  | { type: 'ask'; part: LivePart | null }
  | { type: 'open-ref'; ref: string }

const text = (v: unknown, max: number): string | null => (typeof v === 'string' && v.length > 0 && v.length <= max ? v : null)
function readPart(v: unknown): LivePart | null {
  if (typeof v !== 'object' || v === null) return null
  const p = v as Record<string, unknown>
  const [id, label] = [text(p.id, 80), text(p.label, 120)]
  if (!id || !label || !/^[\w.:-]+$/.test(id)) return null
  if (p.detail !== undefined && text(p.detail, 600) === null) return null
  if (p.refs !== undefined && !(Array.isArray(p.refs) && p.refs.length <= 6 && p.refs.every((r) => text(r, 300) !== null))) return null
  return { id, label, ...(p.detail !== undefined ? { detail: p.detail as string } : {}), ...(p.refs !== undefined ? { refs: p.refs as string[] } : {}) }
}
// A message from the frame, or null when it is not one of the shapes above (it is then dropped).
export function readLiveEvent(data: unknown): LiveEvent | null {
  if (typeof data !== 'object' || data === null) return null
  let size: number
  try { size = JSON.stringify(data).length } catch { return null } // a cycle, a BigInt
  if (size > LIVE_MAX_MESSAGE) return null
  const m = data as Record<string, unknown>
  switch (m.type) {
    case 'ready': return typeof m.kit === 'number' ? { type: 'ready', kit: m.kit } : null
    case 'error': return text(m.message, 300) ? { type: 'error', message: m.message as string } : null
    case 'resize': return typeof m.height === 'number' && m.height >= 0 && m.height <= LIVE_MAX_HEIGHT * 10 ? { type: 'resize', height: Math.min(LIVE_MAX_HEIGHT, Math.ceil(m.height)) } : null
    case 'select-part': case 'comment-part': { const part = readPart(m.part); return part ? { type: m.type, part } : null }
    case 'ask': { const part = m.part === null || m.part === undefined ? null : readPart(m.part); return m.part == null || part ? { type: 'ask', part } : null }
    case 'open-ref': return text(m.ref, 300) ? { type: 'open-ref', ref: m.ref as string } : null
    default: return null
  }
}

// How many messages a frame may send: burst at once, then perSecond; floodDrops refused in a row cuts it off.
// The limiter itself is the add-on frames' (addons/frame-protocol.ts RateLimiter).
export const LIVE_RATE = { burst: 40, perSecond: 20, floodDrops: 200 } as const

// The colours handed to the page (the look's own, as the window has them now).
export const LIVE_TOKENS = ['--page', '--sheet', '--raise', '--well', '--ink', '--ink-2', '--quiet', '--line', '--line-strong', '--accent', '--accent-tint', '--ok', '--ok-tint', '--bad', '--bad-tint', '--brand', '--brand-ink', '--brand-tint',
  '--focus', '--chart-1', '--chart-2', '--chart-3', '--chart-4', '--chart-5', '--chart-6', '--st-live', '--st-branch', '--st-new', '--st-changed', '--st-removed', '--st-missing', '--st-planned', '--st-problem', '--font-ui', '--font-mono'] as const

const KIT_CSS = `:root{color-scheme:light dark;font:13px/1.45 var(--font-ui,system-ui,sans-serif)}body{margin:0;padding:14px;color:var(--ink,#222);background:transparent}
[data-signoff-part]{cursor:pointer}[data-signoff-part]:focus-visible{outline:2px solid var(--focus,#1a5fd0);outline-offset:2px}[data-signoff-selected]{outline:2px solid var(--accent,#1a5fd0);outline-offset:2px}`

// Runs inside the frame, before the page's own code. Plain ES5-style: it is a string here, not compiled.
// - The port arrives in the first message from the app's page, and only from it (e.source must be the parent): another
//   frame cannot hand this page a port of its own. Until it arrives, what the page sends is kept (64 at most).
export const LIVE_KIT = `(function(){
var port=null,held=[];var send=function(m){if(port){try{port.postMessage(m)}catch(e){}}else if(held.length<64)held.push(m)};var parts={};
function shape(p){return p?{id:String(p.id),label:String(p.label||p.id).slice(0,120),detail:p.detail?String(p.detail).slice(0,600):undefined,refs:Array.isArray(p.refs)?p.refs.slice(0,6).map(String):undefined}:null}
function mark(id){var old=document.querySelectorAll('[data-signoff-selected]');for(var i=0;i<old.length;i++)old[i].removeAttribute('data-signoff-selected');
var all=document.querySelectorAll('[data-signoff-part]');for(var j=0;j<all.length;j++)if(all[j].getAttribute('data-signoff-part')===id)all[j].setAttribute('data-signoff-selected','')}
window.signoff={kit:${LIVE_KIT_VERSION},
part:function(el,p){if(!el||!p||p.id==null)return;var id=String(p.id);parts[id]=p;el.setAttribute('data-signoff-part',id);el.setAttribute('tabindex','0');el.setAttribute('role','button');
var pick=function(ev){if(ev.type==='keydown'&&ev.key!=='Enter'&&ev.key!==' ')return;ev.preventDefault();mark(id);send({type:'select-part',part:shape(p)})};el.addEventListener('click',pick);el.addEventListener('keydown',pick)},
ask:function(id){send({type:'ask',part:id==null?null:shape(parts[String(id)])})},
comment:function(id){var p=parts[String(id)];if(p)send({type:'comment-part',part:shape(p)})},
openRef:function(ref){send({type:'open-ref',ref:String(ref)})}};
function hear(m){if(!m)return;
if(m.type==='theme'&&m.vars){for(var k in m.vars)if(/^--[\\w-]+$/.test(k))document.documentElement.style.setProperty(k,String(m.vars[k]));document.documentElement.setAttribute('data-theme',m.dark?'dark':'light')}
if(m.type==='select')mark(m.id==null?'':String(m.id))}
var last=-1;function size(){if(!document.body)return;var h=Math.ceil(document.body.getBoundingClientRect().height);if(h!==last){last=h;send({type:'resize',height:h})}}
function first(e){if(e.source!==window.parent||!e.data||e.data.t!=='init'||!e.ports||!e.ports[0])return;window.removeEventListener('message',first);
port=e.ports[0];port.onmessage=function(ev){hear(ev.data)};port.postMessage({type:'ready',kit:${LIVE_KIT_VERSION}});for(var i=0;i<held.length;i++)port.postMessage(held[i]);held=[];last=-1;size()}
window.addEventListener('message',first);
window.addEventListener('error',function(e){send({type:'error',message:String(e.message||'error').slice(0,300)})});
document.addEventListener('DOMContentLoaded',function(){size();if(window.ResizeObserver)new ResizeObserver(size).observe(document.body)});window.addEventListener('load',size)
})()`

// The document the frame loads: the policy first, then the kit, then the session's page as it wrote it.
// A second CSP in the page can only tighten the first; nothing in the page can remove it.
export function frameDocument(html: string): string {
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${LIVE_CSP_META}"><style>${KIT_CSS}</style><script>${LIVE_KIT}</script></head><body>\n${html}\n</body></html>`
}
