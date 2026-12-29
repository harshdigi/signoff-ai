// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { pathToFileURL } from 'url'
import { createFrameRuntime } from '../addon-frame/bootstrap.js'
import { resolveAddonFile } from '../addon-scheme'
import { ADDON_API_VERSION, type AddonInfo } from '../../shared/addon-api'
import { FrameSession, type SessionDeps, type SessionHooks, type Timers } from '../../renderer/src/addons/frame-broker'

// An add-on's frame without a browser, for the runtime tests: the real bootstrap (addon-frame/bootstrap.js) on one end
// of a real MessageChannel (so everything is structured-cloned, as between a page and a frame), the real FrameSession
// on the other. What Node cannot give is the sandbox itself: that is the Electron test (addon-sandbox-frame.test.ts).
export const realTimers: Timers = { now: () => Date.now(), set: (fn, ms) => setTimeout(fn, ms), clear: (t) => clearTimeout(t as NodeJS.Timeout) }

// A stand-in for a DOM element: enough for textContent, append and children, which is what add-ons' render uses here.
export type FakeEl = { tagName: string; nodeType: 1; textContent: string; childNodes: FakeEl[]; children: FakeEl[]; attrs: Record<string, string>; removed: boolean
  setAttribute(k: string, v: string): void; append(...n: FakeEl[]): void; appendChild(n: FakeEl): void; replaceChildren(...n: FakeEl[]): void; remove(): void }
export function fakeEl(tag = 'div'): FakeEl {
  const el: FakeEl = {
    tagName: tag.toUpperCase(), nodeType: 1, textContent: '', childNodes: [], children: [], attrs: {}, removed: false,
    setAttribute: (k, v) => { el.attrs[k] = v },
    append: (...n) => { el.childNodes.push(...n); el.children.push(...n) },
    appendChild: (n) => el.append(n),
    replaceChildren: (...n) => { el.childNodes = [...n]; el.children = [...n]; el.textContent = '' },
    remove: () => { el.removed = true }
  }
  return el
}
export type FakeDocument = { made: FakeEl[]; body: FakeEl; documentElement: { style: { setProperty(k: string, v: string): void } }; createElement(tag: string): FakeEl }
export function fakeDocument(): FakeDocument {
  const doc: FakeDocument = { made: [], body: fakeEl('body'), documentElement: { style: { setProperty: () => {} } }, createElement: (tag) => { const el = fakeEl(tag); doc.made.push(el); return el } }
  return doc
}

export type NodeFrame = { session: FrameSession; document: FakeDocument; frame: ReturnType<typeof createFrameRuntime> }

// dir: the add-ons folder. The entry URL is mapped to its file the way main serves it; the hash in the URL keeps
// Node's module cache from handing back an older version.
export function nodeFrame(dir: string, info: AddonInfo, deps: Omit<SessionDeps, 'timers' | 'heartbeat'>, hooks: SessionHooks): NodeFrame {
  const { port1, port2 } = new MessageChannel()
  const session = new FrameSession({ id: info.id, name: info.manifest!.name, granted: info.granted ?? [] }, { post: (m) => port1.postMessage(m), close: () => { port1.close(); port2.close() } }, { ...deps, timers: realTimers, heartbeat: false }, hooks)
  port1.onmessage = (e) => session.receive(e.data)
  const document = fakeDocument()
  const frame = createFrameRuntime({
    port: port2 as never, document, entryUrl: info.entryUrl!,
    init: { id: info.id, version: info.manifest!.version, apiVersion: ADDON_API_VERSION, entry: info.manifest!.entry!, frameUrl: info.frameUrl!, permissions: info.manifest!.permissions, settings: info.settings },
    importModule: (url) => {
      const hit = resolveAddonFile(dir, url)
      if (!hit) throw new Error(`refused ${url}`)
      return import(/* @vite-ignore */ `${pathToFileURL(hit.file).href}?h=${new URL(url).pathname.split('/')[1]}`)
    }
  })
  void frame.start()
  return { session, document, frame }
}
