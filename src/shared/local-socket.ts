// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { randomBytes } from 'crypto'
import { chmodSync, readFileSync, writeFileSync } from 'fs'
import type { Server } from 'net'

// A socket other programs of yours find by a file (SIGNOFF-75).
// - macOS and Linux: the file is the socket.
// - Windows has no socket files that Node can use, only named pipes, which live in one space for the whole PC. The pipe
//   gets a random name, and the file, in your own data folder, says which.
const PIPE = '\\\\.\\pipe\\signoff-'

// Where to connect for the socket at this file. Windows, no file: the file's own path, which refuses like a missing socket.
export function socketAddress(file: string, win = process.platform === 'win32'): string {
  if (!win) return file
  let name: string
  try {
    name = readFileSync(file, 'utf8').trim()
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return file
    throw e
  }
  if (!name.startsWith(PIPE)) throw new Error(`${file} does not name a Signoff AI pipe`)
  return name
}

// Starts a server there, for this user only.
export async function listenAt(server: Server, file: string, win = process.platform === 'win32'): Promise<void> {
  const address = win ? PIPE + randomBytes(16).toString('hex') : file
  await new Promise<void>((res) => server.listen(address, res))
  if (win) writeFileSync(file, `${address}\n`)
  else chmodSync(file, 0o600)
}
