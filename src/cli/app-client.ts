// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { join } from '../shared/path'
import { connect } from 'net'
import { FRAME, FrameReader, SOCKET_NAME, type Request } from '../shared/cli-wire'
import { socketAddress } from '../shared/local-socket'
import { dataDir } from './db-path'

// Asks the running app something only it can answer (shared/cli-wire.ts): whose answer a card carries, a permission
// prompt, a terminal answer to confirm. The app's socket sits beside the store; SIGNOFF_SOCK names another one.
export const socketPath = (): string => process.env.SIGNOFF_SOCK || join(dataDir(), SOCKET_NAME)

// The app's reply, or null when the app is not running (nothing listens, or it quit before it answered).
// An error the app reported is thrown.
export function askApp<T>(request: Request): Promise<T | null> {
  return new Promise((resolve, reject) => {
    const socket = connect(socketAddress(socketPath()))
    const frames = new FrameReader()
    let reply: T | null = null
    let error = ''
    let settled = false
    const finish = (fn: () => void): void => {
      if (settled) return
      settled = true
      socket.destroy()
      fn()
    }
    // Not ended after it: a Windows pipe closes both ways at once, and the reply would be lost.
    socket.on('connect', () => socket.write(JSON.stringify(request) + '\n'))
    socket.on('data', (d: Buffer) => {
      for (const f of frames.push(d)) {
        if (f.kind === FRAME.json) reply = JSON.parse(f.payload.toString('utf8')) as T
        else if (f.kind === FRAME.err) error += f.payload.toString('utf8')
        else if (f.kind === FRAME.exit) finish(() => (f.payload.readInt32BE(0) === 0 ? resolve(reply) : reject(new Error(error.trim().replace(/^signoff: /, '') || 'the app refused the request'))))
      }
    })
    socket.on('error', () => finish(() => resolve(null)))
    socket.on('close', () => finish(() => resolve(null)))
  })
}
