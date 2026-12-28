// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import type { ProofKind, Who } from './proof'

// How the signoff command talks to the running app (SIGNOFF-61, finding H7): a unix socket in the app's data folder.
// - The command no longer runs the app's binary as Node. A small client (native/cli/signoff-cli.c) sends what was
//   typed; the app does the work and sends back what to print.
// - Request: one JSON line, then whatever came on the command's stdin, until the client closes its half.
// - Reply: frames. One byte for the kind, four bytes for the length (big-endian), then that many bytes.
//   out and err: text for stdout and stderr. json: a reply to the app's own questions. exit: the exit code, last.
//   alive: empty, sent every second while the app works. A client ignores it; writing it is how the app notices
//   that the client is gone (the client has closed its half already, so nothing else would tell).
export const SOCKET_NAME = 'signoff.sock'
export const ALIVE_MS = 1000
export const FRAME = { out: 'o', err: 'e', json: 'j', exit: 'x', alive: 'k' } as const
export type FrameKind = (typeof FRAME)[keyof typeof FRAME]

// The only variables a client may set for the command it asks for. Everything else comes from the app.
export const CLIENT_ENV = ['CLAUDE_CODE_SESSION_ID', 'CLAUDECODE', 'CLAUDE_PID', 'DECISION_IDE_SESSION', 'DECISION_IDE_APP', 'DECISION_IDE_TMUX'] as const

export type PermissionAsk = { session: string; tool: string; input: Record<string, unknown>; toolUseId?: string }
export type Request =
  // A signoff command as typed: its words, the folder it ran in, CLIENT_ENV, and the client's process id.
  | { op: 'run'; argv: string[]; cwd: string; env: Record<string, string>; pid: number }
  // Whose answer a decision, permission prompt or review carries (shared/proof.ts); null: nobody's.
  | { op: 'who'; kind: ProofKind; ref: string }
  // A permission prompt: waits for your answer in the app. waitMs null: no limit.
  | { op: 'permission'; ask: PermissionAsk; waitMs: number | null }
  // signoff answer from your own terminal: the app asks you to confirm it, then signs it.
  | { op: 'answer'; id: string; text: string }
  // signoff addon list: one line per add-on. Only the app can tell which approvals are yours (it signs them).
  | { op: 'addons' }
export type WhoReply = { who: Who | null }
export type PermissionReply = { decision: Record<string, unknown> | null }
export type AnswerReply = { answered: boolean }
export type AddonsReply = { lines: string[] }

export function frame(kind: FrameKind, payload: Buffer | string): Buffer {
  const body = typeof payload === 'string' ? Buffer.from(payload, 'utf8') : payload
  const head = Buffer.alloc(5)
  head.write(kind, 0, 'latin1')
  head.writeUInt32BE(body.length, 1)
  return Buffer.concat([head, body])
}
export const exitFrame = (code: number): Buffer => {
  const b = Buffer.alloc(4)
  b.writeInt32BE(code)
  return frame(FRAME.exit, b)
}

// Collects bytes and gives back whole frames.
export class FrameReader {
  private buf = Buffer.alloc(0)
  push(chunk: Buffer): { kind: string; payload: Buffer }[] {
    this.buf = Buffer.concat([this.buf, chunk])
    const out: { kind: string; payload: Buffer }[] = []
    while (this.buf.length >= 5) {
      const len = this.buf.readUInt32BE(1)
      if (this.buf.length < 5 + len) break
      out.push({ kind: this.buf.toString('latin1', 0, 1), payload: this.buf.subarray(5, 5 + len) })
      this.buf = this.buf.subarray(5 + len)
    }
    return out
  }
}
