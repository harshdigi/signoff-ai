// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import type { IpcMain, IpcMainInvokeEvent } from 'electron'
import { shellPathKnown } from './shell-env'

// The window opens while the login shell's PATH is still being read (shell-env.ts, SIGNOFF-60). Until it is known, a
// call from the window that may start a program waits; once known, every call runs at once, as before.
// - Applied once, before handlers register (as guardIpc is).
// - READS_BEFORE_PATH answer at once, so the first screen has its data: they read the store or files, or run only git
//   (git-run.ts waits by itself). A channel not listed waits: always safe, only slower in the first second.
export const READS_BEFORE_PATH: ReadonlySet<string> = new Set([
  'window:isFullScreen', 'developer:state', 'board:state', 'board:sync', 'board:history', 'board:thread', 'board:reviewDiff', 'ws:get', 'ws:changes', 'ws:scoped', 'settings:get', 'workflows:list', 'term:list',
  'tasks:list', 'catalog:list', 'flows:detect', 'flows:touched', 'flows:list', 'chat:tail', 'chat:status', 'chat:points', 'chat:agents', 'autonomy:catalog', 'autonomy:get', 'looks:current', 'looks:list', 'looks:house'
])

type Handler = (e: IpcMainInvokeEvent, ...a: unknown[]) => unknown

export function holdIpcUntilShellPath(ipc: Pick<IpcMain, 'handle'>, known: () => Promise<void> = shellPathKnown): void {
  const handle = ipc.handle.bind(ipc)
  let pathKnown = false
  ipc.handle = ((channel: string, fn: Handler) =>
    handle(channel, (e, ...a) => {
      if (pathKnown || READS_BEFORE_PATH.has(channel)) return fn(e, ...a)
      return known().then(() => {
        pathKnown = true
        return fn(e, ...a)
      })
    })) as IpcMain['handle']
}
