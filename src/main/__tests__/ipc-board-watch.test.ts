// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { randomBytes } from 'crypto'
import { Signer } from '../signer'
import Database from 'better-sqlite3'
import { mkdtempSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { describe, expect, it, vi } from 'vitest'
import { openStore } from '../store'

const sent: { channel: string; args: unknown[]; at: number }[] = []
vi.mock('electron', () => ({ ipcMain: { handle: () => {} } }))
vi.mock('../window-send', () => ({ sendTo: (_w: unknown, channel: string, ...args: unknown[]) => sent.push({ channel, args, at: Date.now() }) }))

const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

describe('board:changed without the 2 s poll', () => {
  it('a commit by another connection is pushed soon; a burst inside the gap is one more push at its end; off screen, nothing', async () => {
    const { registerBoardIpc, BOARD_PUSH_GAP_MS, BOARD_SAFETY_POLL_MS } = await import('../ipc-board')
    const { setOnScreen } = await import('../visibility')
    const path = join(mkdtempSync(join(tmpdir(), 'ipcb-')), 'board.db')
    const db = openStore(path)
    const other = new Database(path)
    const stop = registerBoardIpc(db, () => null, () => 'running', new Signer(randomBytes(32)))
    await wait(200) // the store watch starts a moment late on macOS
    const write = (id: string): void => void other.prepare("INSERT INTO sessions (id, state, started_at, updated_at) VALUES (?, 'working', 't', 't')").run(id)
    const t0 = Date.now()
    write('a')
    await wait(600)
    expect(sent.map((s) => [s.channel, s.args])).toEqual([['board:changed', [{ map: false }]]])
    expect(sent[0].at - t0).toBeLessThan(600)
    write('b')
    await wait(200)
    write('c')
    await wait(BOARD_PUSH_GAP_MS)
    expect(sent).toHaveLength(2)
    expect(sent[1].at - sent[0].at).toBeGreaterThanOrEqual(BOARD_PUSH_GAP_MS - 20)
    setOnScreen(false)
    write('d')
    await wait(600)
    expect(sent).toHaveLength(2)
    setOnScreen(true) // back on screen: the change made meanwhile is pushed (after the gap)
    await wait(BOARD_PUSH_GAP_MS + 300)
    expect(sent).toHaveLength(3)
    expect([BOARD_PUSH_GAP_MS, BOARD_SAFETY_POLL_MS >= 15_000]).toEqual([2000, true])
    stop()
    other.close()
  }, 15_000)
})
