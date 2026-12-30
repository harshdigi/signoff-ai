// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { homedir } from '../shared/path'
import { checkClaudeArgs, windowClaudeArgs } from './security-rules'
import { BrowserWindow, ipcMain } from 'electron'
import type { ClaudeLaunch } from './protocol'
import type { SpawnOptions, TerminalManager } from './terminals'
import { sendTo } from './window-send'

// The only terminal channels the window may use. Spawning stays limited to a shell or `claude`;
// arbitrary commands from the renderer are refused.
const ALLOWED = new Set([undefined, 'claude'])
// Terminals start in the open folder (IDE/D12); with no folder open, in the home folder.

// Every claude the app starts gets the decision protocol (IDE/D7): its flags go first, the renderer's after.
export function registerTerminalIpc(terms: TerminalManager, window: () => BrowserWindow | null, launch: (cwd: string) => ClaudeLaunch, folder: () => string | null): void {
  ipcMain.handle('term:spawn', (_e, opts: SpawnOptions) => {
    if (!ALLOWED.has(opts?.command)) throw new Error(`command not allowed: ${opts?.command}`)
    const cwd = folder() || homedir()
    // Only these come from the window. The shell's arguments and every environment variable are main's own (terminals.ts).
    const session = typeof opts.session === 'string' ? opts.session : undefined
    const size = { cols: Number.isInteger(opts.cols) ? opts.cols : undefined, rows: Number.isInteger(opts.rows) ? opts.rows : undefined }
    if (opts.command !== 'claude') return terms.spawn({ ...size, session, cwd: typeof opts.cwd === 'string' && opts.cwd ? opts.cwd : cwd, closeAfterExit: !!session })
    const claude = launch(cwd)
    const args = [...claude.args, ...windowClaudeArgs(opts.args)]
    checkClaudeArgs(args) // the window cannot start claude with a permission-skipping flag
    return terms.spawn({ ...size, session, command: 'claude', cwd, args, env: claude.env, closeAfterExit: !!session })
  })
  ipcMain.on('term:write', (_e, id: string, data: string) => terms.write(id, data))
  ipcMain.on('term:resize', (_e, id: string, cols: number, rows: number) => terms.resize(id, cols, rows))
  ipcMain.handle('term:show', (_e, id: string) => terms.show(id))
  ipcMain.on('term:hide', (_e, id: string) => terms.hide(id))
  ipcMain.on('term:hideAll', () => terms.hideAll())
  ipcMain.handle('term:list', () => terms.list())
  ipcMain.handle('term:close', (_e, id: string) => terms.close(id))
  // Only terminals on screen: a hidden one's redraws (Claude's spinner) cost the window nothing.
  terms.onShownData((ev) => sendTo(window(), 'term:data', ev))
  terms.onSize((ev) => sendTo(window(), 'term:size', ev))
  terms.onExit((ev) => sendTo(window(), 'term:exit', ev))
  terms.onClose((ev) => sendTo(window(), 'term:closed', ev))
}
