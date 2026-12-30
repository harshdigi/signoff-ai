// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { ipcMain } from 'electron'
import { isInside } from '../shared/system-paths'
import type { RefCheck } from '../shared/visual-blocks'
import { TRUST_FIRST } from './workspace'
import { checkRefs } from './visual-refs'
import { claudeScratch, localImage, type ImageAnswer, type ImagePlaces } from './visual-images'
import { liveFrame, liveFrames, type LiveAnswer } from './visual-live'

// Visual blocks (SIGNOFF-61): what only main may do for them.
// - visuals:refs: the file:line a block cites, checked (visual-refs.ts).
// - visuals:image: a local picture in a message, as a data: URL (visual-images.ts).
// - visuals:live: a live visual's page, as the address its sealed frame loads (visual-live.ts).
// A folder not trusted yet: nothing is read; refs stay text and pictures say to trust first.
export type VisualsDeps = {
  folder: () => string | null // the open folder, null while it is not trusted
  roots: (session: string | null) => Promise<string[]> // where files may be read, the session's own repo first
  cwdOf: (session: string | null) => string | null // the session's recorded folder
}

export function registerVisualsIpc(d: VisualsDeps): void {
  ipcMain.handle('visuals:refs', async (_e, session: string | null, items: { ref: string; label?: string | null }[]): Promise<RefCheck[]> => {
    const folder = d.folder()
    if (!Array.isArray(items)) throw new Error('visuals:refs needs a list')
    if (!folder) return items.map(() => ({ state: 'missing', why: TRUST_FIRST }))
    return checkRefs(await d.roots(session), folder, items)
  })
  // Where a session's pictures and live visuals may be read from.
  const places = async (session: string | null, folder: string): Promise<ImagePlaces> => {
    const roots = await d.roots(session)
    // The session's own folder counts when it is the open folder or inside it; its worktree is already a root.
    const cwd = d.cwdOf(session)
    const own = cwd && (cwd === folder || isInside(folder, cwd) || roots.includes(cwd)) ? [cwd] : []
    return { folders: [...own, ...roots], bases: [...own, ...roots, folder], scratch: claudeScratch() }
  }
  ipcMain.handle('visuals:image', async (_e, session: string | null, src: string): Promise<ImageAnswer> => {
    const folder = d.folder()
    if (!folder) return { ok: false, why: TRUST_FIRST }
    if (typeof src !== 'string' || !src) return { ok: false, why: 'No path' }
    return localImage(src, await places(session, folder))
  })
  // A live visual: the session's page, wrapped and kept for its sealed frame; the address is on the add-on scheme
  // under a host of its own (visual-live.ts), served by the handler in ipc-addons.ts.
  ipcMain.handle('visuals:live', async (_e, session: string | null, src: string): Promise<LiveAnswer> => {
    const folder = d.folder()
    if (!folder) return { ok: false, why: TRUST_FIRST }
    if (typeof src !== 'string' || !src) return { ok: false, why: 'No path' }
    return liveFrame(src, await places(session, folder), liveFrames)
  })
}
