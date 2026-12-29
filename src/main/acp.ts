// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { spawn, type ChildProcess } from 'child_process'

// A client for the Agent Client Protocol (ACP): JSON-RPC 2.0, one message per line over a child's stdin/stdout.
// Used for Antigravity sessions (`agy acp`, SIGNOFF-49). Checked against agy 1.5.18: initialize, session/new,
// session/load, session/prompt, session/set_mode, session/cancel, session/update notifications and
// session/request_permission requests from the agent.

type Id = number | string
type Msg = { jsonrpc?: string; id?: Id; method?: string; params?: Record<string, unknown>; result?: unknown; error?: { code: number; message: string } }
export type Notification = { method: string; params: Record<string, unknown> }

export class AcpClient {
  private child: ChildProcess
  private buf = ''
  private next = 1
  private waiting = new Map<Id, { resolve: (v: unknown) => void; reject: (e: Error) => void }>()
  private notified = new Set<(n: Notification) => void>()
  private exited = new Set<(code: number | null) => void>()
  // The agent asks the client something (a permission): answered by the handler; no handler answers "not supported".
  onRequest: ((method: string, params: Record<string, unknown>) => Promise<unknown>) | null = null

  constructor(command: string, args: string[], opts: { cwd: string; env: NodeJS.ProcessEnv }) {
    this.child = spawn(command, args, { cwd: opts.cwd, env: opts.env, stdio: ['pipe', 'pipe', 'ignore'] })
    this.child.stdout!.setEncoding('utf8')
    this.child.stdout!.on('data', (d: string) => {
      this.buf += d
      let nl: number
      while ((nl = this.buf.indexOf('\n')) >= 0) {
        const line = this.buf.slice(0, nl).trim()
        this.buf = this.buf.slice(nl + 1)
        if (line) this.receive(line)
      }
    })
    const end = (code: number | null): void => {
      for (const w of this.waiting.values()) w.reject(new Error(`the agent stopped (exit ${code ?? 'signal'})`))
      this.waiting.clear()
      for (const l of this.exited) l(code)
    }
    this.child.on('exit', end)
    this.child.on('error', (e) => {
      for (const w of this.waiting.values()) w.reject(e)
      this.waiting.clear()
    })
  }

  get pid(): number | null {
    return this.child.pid ?? null
  }

  request<T>(method: string, params: Record<string, unknown>): Promise<T> {
    const id = this.next++
    return new Promise<T>((resolve, reject) => {
      this.waiting.set(id, { resolve: resolve as (v: unknown) => void, reject })
      this.write({ id, method, params })
    })
  }

  notify(method: string, params: Record<string, unknown>): void {
    this.write({ method, params })
  }

  onNotification(l: (n: Notification) => void): () => void {
    this.notified.add(l)
    return () => this.notified.delete(l)
  }

  onExit(l: (code: number | null) => void): () => void {
    this.exited.add(l)
    return () => this.exited.delete(l)
  }

  kill(): void {
    this.child.kill()
  }

  private write(m: Msg): void {
    if (this.child.stdin && !this.child.stdin.destroyed) this.child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\n')
  }

  private receive(line: string): void {
    let m: Msg
    try {
      m = JSON.parse(line) as Msg
    } catch {
      return // not JSON-RPC (a stray log line): skipped
    }
    if (m.method && m.id !== undefined) {
      const answer = this.onRequest ? this.onRequest(m.method, m.params ?? {}) : Promise.reject(new Error('not supported'))
      answer.then((result) => this.write({ id: m.id, result }), (e: Error) => this.write({ id: m.id, error: { code: -32601, message: e.message } }))
      return
    }
    if (m.method) {
      for (const l of this.notified) l({ method: m.method, params: m.params ?? {} })
      return
    }
    const w = m.id !== undefined ? this.waiting.get(m.id) : undefined
    if (!w) return
    this.waiting.delete(m.id!)
    if (m.error) w.reject(new Error(m.error.message))
    else w.resolve(m.result)
  }
}
