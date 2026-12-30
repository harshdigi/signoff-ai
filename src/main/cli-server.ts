// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { homedir, join } from '../shared/path'
import { existsSync, mkdirSync, rmSync, statSync, unlinkSync, writeFileSync } from 'fs'
import { connect, createServer, type Server, type Socket } from 'net'
import { randomBytes } from 'crypto'
import type { Readable } from 'stream'
import { listenAt, socketAddress } from '../shared/local-socket'
import { PERMISSION_WAIT_MS } from '../shared/approvals'
import { ALIVE_MS, CLIENT_ENV, exitFrame, frame, FRAME, type DeliveryReply, type GateReply, type PermissionAsk, type Request } from '../shared/cli-wire'
import { searchStopped } from './search-guard'
import { PROOF_KINDS, type ProofKind, type Who } from '../shared/proof'

// The app's end of the signoff command (shared/cli-wire.ts; SIGNOFF-61, finding H7).
// - Listens on a socket in the data folder (the folder is 700, the socket 600: your macOS user only).
// - A command runs as a child of the app (out/cli/decide.cjs), with the folder the client ran in. Its environment is
//   the app's, plus the few variables a client may set (CLIENT_ENV).
// - Done here, without a child: status hooks (they fire on every tool call), the status line (after every reply),
//   and what needs the signing key, which stays in this process: the permission hook, proof of who answered, and
//   which add-on approvals are yours.
// - Any program of yours can connect. It can run signoff commands; it cannot run its own code as the app.

const MAX_HEADER = 4 * 1024 * 1024 // one request line: a long --text or --draft still fits
const MAX_STDIN = 64 * 1024 * 1024 // a hook's input (a Write call carries the file)
const DRAIN_MS = 1000 // after a child exits, its last output may still be on the way

export type CliJob = { argv: string[]; cwd: string; env: Record<string, string> }
export type CliProcess = { stdout: Readable | null; stderr: Readable | null; exited: Promise<number>; kill(): void }
export type CliServerDeps = {
  // Starts out/cli/decide.cjs: Electron's utilityProcess in the app, plain node in tests.
  start(job: CliJob): CliProcess
  // The child's environment: the app's own, with what the client may set laid over it.
  env(client: Record<string, string>, clientPid: number): Record<string, string>
  // hook activity <Event>: recorded in this process.
  activity(event: string, stdin: string, atMs: number): void
  // hook statusline: records Claude Code's numbers and gives the app's own line for the terminal (statusline.ts).
  // startedAs: the session the app started that terminal as, or null. Never throws.
  statusline(startedAs: string | null, stdin: string, atMs: number): Promise<string>
  // A permission prompt: the decision for Claude Code, or null (answer in the terminal, or nobody answered).
  permission(ask: PermissionAsk, until: number | null, alive: () => boolean): Promise<Record<string, unknown> | null>
  who(kind: ProofKind, ref: string): Who | null
  // signoff answer from a terminal: asks you in the app; true when you confirmed and it was signed.
  confirmAnswer(id: string, text: string): Promise<boolean>
  // signoff addon list: each add-on's line, with approvals counted only when the app signed them (addon-host.ts lines).
  addons(): string[]
  // signoff deliver: the result report for a plan (delivery-facts.ts), or why there is none.
  delivery(plan: string, session: string, built: string): Promise<DeliveryReply>
  // signoff done and signoff pass: a piece's gate (gate-runner.ts). run: run its commands now.
  gate(session: string, run: boolean): Promise<GateReply>
  // signoff job: the ids of a piece's gate runs that carry the app's seal.
  gateSeals(session: string): number[]
  // Where a hook's stdin is kept for the child to read (it cannot be piped to a utility process).
  stdinDir: string
  log(line: string): void
}

// The environment a command runs with: the app's own, without what marks a Claude session or steers Electron, then the
// few variables the client may set, then what only the app decides (`fixed`: the store, the resources, the socket).
const NOT_INHERITED = /^(ELECTRON_|DECISION_IDE_|SIGNOFF_|CLAUDE_CODE_|CLAUDECODE$|CLAUDE_PID$|NODE_OPTIONS$)/
export function cliEnv(base: NodeJS.ProcessEnv, client: Record<string, string>, fixed: Record<string, string>): Record<string, string> {
  const own = Object.entries(base).filter((e): e is [string, string] => e[1] !== undefined && !NOT_INHERITED.test(e[0]))
  const allowed = Object.entries(client).filter(([k]) => (CLIENT_ENV as readonly string[]).includes(k))
  return { ...Object.fromEntries(own), ...Object.fromEntries(allowed), ...fixed }
}

// A hook's input for a child: a file the child reads (SIGNOFF_STDIN_FILE) and the caller removes.
function stdinFileFor(dir: string, text: string): string {
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const file = join(dir, randomBytes(8).toString('hex'))
  writeFileSync(file, text, { mode: 0o600 })
  return file
}

const drained = (child: CliProcess): Promise<unknown> =>
  Promise.race([Promise.all([ended(child.stdout), ended(child.stderr)]), new Promise((res) => setTimeout(res, DRAIN_MS))])

// Runs one hook command to its end inside the app and gives back what it printed (the Antigravity brief, agy.ts).
// Rejects when it ends with an error or takes longer than timeoutMs (it is stopped then).
export async function runCliToEnd(start: (job: CliJob) => CliProcess, job: CliJob, stdin: string, stdinDir: string, timeoutMs: number): Promise<string> {
  const file = stdinFileFor(stdinDir, stdin)
  try {
    const child = start({ ...job, env: { ...job.env, SIGNOFF_STDIN_FILE: file } })
    // Kept as bytes until the end: a chunk can end in the middle of a character.
    const out: Buffer[] = []
    const err: Buffer[] = []
    child.stdout?.on('data', (d: Buffer) => out.push(d))
    child.stderr?.on('data', (d: Buffer) => err.push(d))
    let timer: NodeJS.Timeout | undefined
    const late = new Promise<never>((_res, rej) => { timer = setTimeout(() => { child.kill(); rej(new Error(`signoff ${job.argv.join(' ')} did not finish in ${timeoutMs / 1000} s`)) }, timeoutMs) })
    const code = await Promise.race([child.exited, late]).finally(() => clearTimeout(timer))
    await drained(child)
    if (code !== 0) throw new Error(`signoff ${job.argv.join(' ')} ended with ${code}: ${Buffer.concat(err).toString('utf8').trim()}`)
    return Buffer.concat(out).toString('utf8')
  } finally {
    rmSync(file, { force: true })
  }
}

const ended = (s: Readable | null): Promise<void> => new Promise((res) => {
  if (!s || s.readableEnded || s.destroyed) return res()
  s.once('end', res)
  s.once('close', res)
  s.once('error', () => res())
})

// Answers go out one after the other, in pieces of at most this much: Windows does not take several MB in one write to
// a pipe, and Node joins writes that wait into one. A frame is never cut by another one: they all pass through here.
// Nothing follows the last one: a slow reader is still taking it in when the next "still here" beat falls due.
const PIECE_BYTES = 256 * 1024
const sending = new WeakMap<Socket, Promise<void>>()
const after = (socket: Socket, next: () => void | Promise<void>): void => void sending.set(socket, (sending.get(socket) ?? Promise.resolve()).then(next))
function send(socket: Socket, whole: Buffer): void {
  for (let at = 0; at < whole.length; at += PIECE_BYTES) {
    after(socket, () => new Promise<void>((sent) => (!socket.writable ? sent() : void socket.write(whole.subarray(at, at + PIECE_BYTES), () => sent()))))
  }
}
const finish = (socket: Socket, last: Buffer): void => after(socket, () => { if (socket.writable) socket.end(last) })

export class CliServer {
  private server: Server | null = null
  private open = new Set<Socket>()

  constructor(private path: string, private deps: CliServerDeps) {}

  // Resolves true once it listens. False: another Signoff AI already answers on this socket (a second copy of the
  // app, or a development run beside the installed one); it keeps the socket and this one serves no commands.
  async start(): Promise<boolean> {
    if (existsSync(this.path)) {
      const taken = await new Promise<boolean>((res) => {
        const probe = connect(socketAddress(this.path))
        probe.once('connect', () => { probe.destroy(); res(true) })
        probe.once('error', () => res(false))
      })
      if (taken) {
        this.deps.log('signoff socket: another Signoff AI is already serving the signoff command; this one does not')
        return false
      }
      unlinkSync(this.path) // left by an app that did not quit cleanly
    }
    // allowHalfOpen: the client closes its side when stdin ends, and still reads the reply.
    const server = createServer({ allowHalfOpen: true }, (socket) => this.connect(socket))
    this.server = server
    server.on('error', (e) => this.deps.log(`signoff socket: ${e.message}`))
    await listenAt(server, this.path)
    return true
  }

  // Only a socket this server made is removed: one it found taken belongs to the other app.
  stop(): void {
    if (!this.server) return
    for (const s of this.open) s.destroy()
    this.server.close()
    this.server = null
    if (existsSync(this.path)) unlinkSync(this.path)
  }

  private connect(socket: Socket): void {
    this.open.add(socket)
    let head: Buffer | null = Buffer.alloc(0)
    let stdin: Buffer[] = []
    let stdinBytes = 0
    let request: Request | null = null
    let inputDone: () => void = () => {}
    const input = new Promise<void>((res) => { inputDone = res })
    // A client that said how much input it sends has sent it all.
    const counted = (): void => { if (request?.op === 'run' && request.stdinBytes !== undefined && stdinBytes >= request.stdinBytes) inputDone() }
    const fail = (message: string): void => {
      if (socket.destroyed) return
      send(socket, frame(FRAME.err, `signoff: ${message}\n`))
      finish(socket, exitFrame(2))
    }
    socket.on('data', (d: Buffer) => {
      if (head) {
        head = Buffer.concat([head, d])
        const nl = head.indexOf(0x0a)
        if (nl < 0) {
          if (head.length > MAX_HEADER) fail('request too long')
          return
        }
        const rest = head.subarray(nl + 1)
        const line = head.subarray(0, nl).toString('utf8')
        head = null
        if (rest.length) { stdin.push(rest); stdinBytes += rest.length }
        try {
          request = JSON.parse(line) as Request
        } catch {
          return fail('bad request')
        }
        counted()
        void this.serve(socket, request, () => input.then(() => Buffer.concat(stdin).toString('utf8'))).catch((e: unknown) => {
          this.deps.log(`signoff socket: ${(e as Error).message}`)
          fail((e as Error).message)
        })
        return
      }
      stdinBytes += d.length
      if (stdinBytes > MAX_STDIN) return fail('input too long')
      stdin.push(d)
      counted()
    })
    // A client that went away (Ctrl-C, a hook that timed out) shows only when the app writes to it.
    const beat = setInterval(() => { if (!socket.destroyed) send(socket, frame(FRAME.alive, '')) }, ALIVE_MS)
    socket.on('end', () => inputDone())
    socket.on('error', (e: NodeJS.ErrnoException) => {
      if (!['EPIPE', 'ECONNRESET', 'EOF'].includes(e.code ?? '')) this.deps.log(`signoff socket: ${e.message}`) // those: the client left
      socket.destroy()
    })
    socket.on('close', () => {
      clearInterval(beat)
      inputDone()
      stdin = []
      this.open.delete(socket)
    })
  }

  private async serve(socket: Socket, r: Request, stdin: () => Promise<string>): Promise<void> {
    const alive = (): boolean => !socket.destroyed
    const done = (code: number): void => { if (alive()) finish(socket, exitFrame(code)) }
    const json = (o: unknown): void => { if (alive()) send(socket, frame(FRAME.json, JSON.stringify(o))) }
    if (r.op === 'who') {
      if (!PROOF_KINDS.includes(r.kind) || typeof r.ref !== 'string') throw new Error('bad request')
      json({ who: this.deps.who(r.kind, r.ref) })
      return done(0)
    }
    if (r.op === 'permission') {
      json({ decision: await this.deps.permission(r.ask, r.waitMs === null ? null : Date.now() + Number(r.waitMs), alive) })
      return done(0)
    }
    if (r.op === 'answer') {
      json({ answered: await this.deps.confirmAnswer(String(r.id), String(r.text)) })
      return done(0)
    }
    if (r.op === 'addons') {
      json({ lines: this.deps.addons() })
      return done(0)
    }
    if (r.op === 'delivery') {
      if (typeof r.plan !== 'string' || typeof r.session !== 'string' || typeof r.built !== 'string') throw new Error('bad request')
      json(await this.deps.delivery(r.plan, r.session, r.built))
      return done(0)
    }
    if (r.op === 'gate') {
      if (typeof r.session !== 'string' || typeof r.run !== 'boolean') throw new Error('bad request')
      // The beat keeps the asking command alive while the commands run; if it goes away, the run still finishes.
      json(await this.deps.gate(r.session, r.run))
      return done(0)
    }
    if (r.op === 'gate-seals') {
      if (typeof r.session !== 'string') throw new Error('bad request')
      json({ sealed: this.deps.gateSeals(r.session) })
      return done(0)
    }
    if (r.op !== 'run' || !Array.isArray(r.argv) || r.argv.some((a) => typeof a !== 'string')) throw new Error('bad request')
    const [cmd, sub] = r.argv
    if (cmd === 'hook' && sub === 'activity') {
      const at = Date.now() // the hook's own start: orders hooks that finish out of order
      // Never blocks or fails the turn: an error is logged and the hook still ends well.
      try {
        this.deps.activity(r.argv[2] ?? '', await stdin(), at)
      } catch (e) {
        this.deps.log(`signoff hook activity: ${(e as Error).message}`)
      }
      return done(0)
    }
    if (cmd === 'hook' && sub === 'search-limit') {
      // Before a command or search runs. A check that breaks is logged and the command runs: it must never stop the work.
      try {
        const why = searchStopped(await stdin(), r.env?.DECISION_IDE_APP === '1')
        if (why && alive()) send(socket, frame(FRAME.out, JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: why } }) + '\n'))
      } catch (e) {
        this.deps.log(`signoff hook search-limit: ${(e as Error).message}`)
      }
      return done(0)
    }
    if (cmd === 'hook' && sub === 'statusline') {
      // Answered here, without a child: Claude Code runs it after every reply and the client waits only briefly.
      // The client prints this line, or your own status line when you have one (it runs yours; the app never does).
      const at = Date.now()
      const startedAs = typeof r.env?.DECISION_IDE_SESSION === 'string' && r.env.DECISION_IDE_SESSION ? r.env.DECISION_IDE_SESSION : null
      const line = await this.deps.statusline(startedAs, await stdin(), at)
      if (alive()) send(socket, frame(FRAME.out, line + '\n'))
      return done(0)
    }
    if (cmd === 'hook' && sub === 'permission') {
      const h = JSON.parse((await stdin()) || '{}') as { session_id?: string; tool_name?: string; tool_input?: Record<string, unknown>; tool_use_id?: string }
      if (!h.session_id || !h.tool_name) throw new Error('permission hook input has no session_id or tool_name')
      const decision = await this.deps.permission({ session: h.session_id, tool: h.tool_name, input: h.tool_input ?? {}, toolUseId: h.tool_use_id }, Date.now() + PERMISSION_WAIT_MS, alive)
      // Nothing printed: Claude Code shows its own prompt in the terminal.
      if (decision && alive()) send(socket, frame(FRAME.out, JSON.stringify({ hookSpecificOutput: { hookEventName: 'PermissionRequest', decision } }) + '\n'))
      return done(0)
    }
    if (cmd === 'mcp') {
      send(socket, frame(FRAME.err, 'signoff: mcp runs only as its own Node program; permission prompts come through the PermissionRequest hook\n'))
      return done(2)
    }
    // Every other command runs as a child. A hook's stdin goes to it in a file it reads and the server removes.
    const client = Object.fromEntries(CLIENT_ENV.flatMap((k) => (typeof r.env?.[k] === 'string' ? [[k, r.env[k]]] : [])))
    const env = this.deps.env(client, Number(r.pid) || 0)
    let stdinFile: string | null = null
    if (cmd === 'hook') {
      stdinFile = stdinFileFor(this.deps.stdinDir, await stdin())
      env.SIGNOFF_STDIN_FILE = stdinFile
    }
    if (!alive()) {
      if (stdinFile) rmSync(stdinFile, { force: true })
      return
    }
    // The folder the client ran in; one that is gone (a removed worktree) falls back to your home folder.
    const cwd = typeof r.cwd === 'string' && existsSync(r.cwd) && statSync(r.cwd).isDirectory() ? r.cwd : homedir()
    const child = this.deps.start({ argv: r.argv, cwd, env })
    child.stdout?.on('data', (d: Buffer) => { if (alive()) send(socket, frame(FRAME.out, d)) })
    child.stderr?.on('data', (d: Buffer) => { if (alive()) send(socket, frame(FRAME.err, d)) })
    // The client went away (Ctrl-C, a hook that timed out): its command stops too.
    const gone = (): void => child.kill()
    socket.once('close', gone)
    const code = await child.exited
    socket.off('close', gone)
    await drained(child)
    if (stdinFile) rmSync(stdinFile, { force: true })
    done(code)
  }
}
