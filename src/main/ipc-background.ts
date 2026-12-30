// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { homedir } from '../shared/path'
import { execFile } from 'child_process'
import { ipcMain } from 'electron'
import { promisify } from 'util'
import { listChecks } from './checks'
import type { DoneKept } from './done-worktrees'
import { funesEntry, SHARE_FUNES, shimFallback, UNSHARE_FUNES, writeShim, type FunesHub, CAN_SHARE_FUNES, NO_SHARING } from './funes-hub'
import { getSettings, saveSettings } from './settings'
import { processList } from '../shared/process-list'
import { classify, parsePs, parseTop, sameStop, withFootprint, type Proc, type Stop } from './processes'
import type { Store } from './store'
import type { TerminalManager } from './terminals'
import type { SessionHost } from './session-host'

const run = promisify(execFile)
const FOOTPRINT_MS = 15_000

// Before the funes entry is switched to the shim: the entry it replaces is kept (for "One per session again"),
// and the shim runs that entry when the app is not running.
export function rememberFunesEntry(db: Store, funes: { socket: string; shim: string }, entry: string[]): void {
  saveSettings(db, { funesOriginal: entry, shareFunes: true })
  writeShim(funes.shim, funes.socket, entry)
}

// Background view (SIGNOFF-39-PROCS): what the app runs and what wakes it. Read only while the view is open.
// suspend: stops an idle app session (ChatManager.suspend); it throws when the session has work running.
// funes: the shared funes (D9): the hub, and where its socket and shim are.
// agyPanes: Antigravity sessions' processes, listed like tmux panes (SIGNOFF-49).
// doneKept: worktrees whose pull request is done but that were kept, and why (done-worktrees.ts).
export function registerBackgroundIpc(db: Store, tmuxSocket: string, host: SessionHost, terms: TerminalManager, suspend: (session: string) => void, agyPanes: () => { name: string; pid: number }[], funes: { hub: FunesHub; socket: string; shim: string }, doneKept: () => DoneKept[]): void {
  // Footprint (top) costs about half a second of CPU, so it is read at most every 15 s; the 3 s refresh reuses it.
  // - top fails: memory falls back to rss (ps) for that read, and the view says so (memory: 'resident').
  let footprint: { at: number; kb: Map<number, number> } | null = null
  const readFootprint = async (): Promise<Map<number, number> | null> => {
    if (process.platform !== 'darwin') return null // only macOS's top reports it
    if (footprint && Date.now() - footprint.at < FOOTPRINT_MS) return footprint.kb
    try {
      const { stdout } = await run('top', ['-l', '1', '-stats', 'pid,mem'], { maxBuffer: 16 * 1024 * 1024 })
      footprint = { at: Date.now(), kb: parseTop(stdout) }
      return footprint.kb
    } catch (e) {
      console.error('Background view: top failed, showing resident memory', e)
      return null
    }
  }
  const session = db.prepare('SELECT title, archived FROM sessions WHERE id = ?')
  // kb: footprint by pid, or null to count rss (Stop only needs to know what is a leftover).
  const list = async (kb: Map<number, number> | null): Promise<Proc[]> => {
    const listing = processList()
    const { stdout } = await run(listing.command, listing.args, { windowsHide: true, maxBuffer: 16 * 1024 * 1024 })
    const rows = parsePs(stdout)
    return classify(kb ? withFootprint(rows, kb) : rows, {
      appPid: process.pid,
      socket: tmuxSocket,
      panes: [...host.panes(), ...agyPanes()],
      terminals: terms.list().filter((t) => !t.exited),
      session: (id) => {
        const r = session.get(id) as { title: string | null; archived: number } | undefined
        return r ? { title: r.title, live: !r.archived } : null
      }
    })
  }
  ipcMain.handle('bg:list', async () => {
    const kb = await readFootprint()
    return { processes: await list(kb), checks: listChecks(), memory: kb ? 'footprint' : 'resident' }
  })
  ipcMain.handle('bg:suspend', (_e, session: string) => suspend(session))
  ipcMain.handle('worktrees:doneKept', () => doneKept())
  // Stop (D3): only what is still a leftover now; the window's list can be seconds old.
  ipcMain.handle('bg:stop', async (_e, stop: Stop) => {
    if (!(await list(null)).some((p) => p.kind === 'leftover' && sameStop(p.stop, stop))) throw new Error('That is no longer a leftover, so nothing was stopped.')
    if ('server' in stop) await run('tmux', ['-L', stop.server, 'kill-server'])
    else host.stop(stop.session)
  })
  // Shared funes (D9): your funes entry is switched with Claude Code's own `claude mcp` commands, in a visible terminal.
  // - Sharing remembers the entry it replaces, and the shim runs that entry when the app is not running.
  // - Going back re-adds exactly that entry.
  ipcMain.handle('funes:state', () => {
    const entry = funesEntry(homedir())
    return { entry, shared: entry?.[0] === funes.shim, sessions: funes.hub.sessions(), running: funes.hub.pid() !== null }
  })
  ipcMain.handle('funes:share', () => {
    if (!CAN_SHARE_FUNES) throw new Error(NO_SHARING)
    const entry = funesEntry(homedir())
    if (!entry) throw new Error('funes is not set up in Claude Code (no funes entry in your user config)')
    if (entry[0] === funes.shim) throw new Error('funes is already shared')
    rememberFunesEntry(db, funes, entry)
    return { ...terms.spawn({ command: '/bin/sh', args: ['-c', SHARE_FUNES, 'sh', funes.shim] }), title: 'Share one funes' }
  })
  ipcMain.handle('funes:unshare', () => {
    if (!CAN_SHARE_FUNES) throw new Error(NO_SHARING)
    // The saved entry, else the one the shim still runs (it is written from the same entry when sharing starts).
    const original = getSettings(db).funesOriginal ?? shimFallback(funes.shim)
    if (!original) throw new Error('the app does not know your funes entry from before; re-add it with claude mcp add')
    saveSettings(db, { shareFunes: false })
    return { ...terms.spawn({ command: '/bin/sh', args: ['-c', UNSHARE_FUNES, 'sh', ...original] }), title: 'One funes per session' }
  })
}
