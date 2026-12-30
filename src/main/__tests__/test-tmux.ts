// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { join } from '../../shared/path'
import { execFileSync } from 'child_process'
import { readdirSync, rmSync } from 'fs'

// tmux servers the tests start, one socket each: dide-test-<pid>, dide-chat-<pid>-<n>, dide-agy-<pid>-<n>.
// - A run cut short (Ctrl+C, a timeout, a crash) skips afterEach, so its server and socket file stay behind.
//   One such server ran for 54 days; about 5,000 socket files had piled up.
const TEST_SOCKET = /^dide-(?:test|chat|agy)-(\d+)(?:-\d+)?$/
const socketDir = (): string => join(process.env.TMUX_TMPDIR ?? '/tmp', `tmux-${process.getuid?.() ?? 0}`)

const running = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    return (e as { code?: string }).code === 'EPERM' // alive, owned by someone else
  }
}

// Ends a test's tmux server and removes its socket file.
export function endTestServer(socket: string): void {
  try { execFileSync('tmux', ['-L', socket, 'kill-server'], { stdio: 'ignore' }) } catch { /* no server */ }
  rmSync(join(socketDir(), socket), { force: true })
}

// Ends servers left by earlier runs whose test process is gone. Servers of runs still going are left alone.
export function endLeftoverTestServers(): void {
  let names: string[]
  try { names = readdirSync(socketDir()) } catch { return } // no tmux socket folder yet
  for (const name of names) {
    const m = TEST_SOCKET.exec(name)
    if (m && Number(m[1]) !== process.pid && !running(Number(m[1]))) endTestServer(name)
  }
}
