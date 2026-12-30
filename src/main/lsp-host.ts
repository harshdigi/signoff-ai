// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { basename, slashed } from '../shared/path'
import { spawn, type ChildProcessWithoutNullStreams } from 'child_process'
import { fileURLToPath, pathToFileURL } from 'url'
import { isInside, relativePath } from '../shared/system-paths'
import { createMessageConnection, StreamMessageReader, StreamMessageWriter, type MessageConnection } from 'vscode-jsonrpc/node'
import type { AddonsState, LanguageServerSpec } from '../shared/addon-api'
import { LSP_LOCATION_REQUESTS, LSP_NOTIFICATIONS, LSP_REQUESTS, type LspDiagnostic, type LspEvent, type LspOpened, type LspSpot, type LspSpots } from '../shared/lsp'
import { programLine } from './addon-manifest'
import { approvedProgram, type AddonApproval } from './addon-approvals'
import { insideRoot, readText } from './code-search'
import { DEVELOPER_OFF } from './developer-mode'
import { APP_SERVERS } from '../shared/language-servers'
export { commandOnPath } from './program-path'

// The language-server host (SIGNOFF-59 step 4). Two owners of a server:
// - the app itself (SIGNOFF-63, language-servers.ts): the servers it knows, for everyone; addonId is APP_SERVERS;
// - an add-on, which declares servers in addon.json (languageServers): the one use of its process.spawn permission.
// Either way main starts one on the first open of a matching file.
// - One process per (owner, server, repo root). It speaks LSP over stdin/stdout (vscode-jsonrpc).
// - Stopped after IDLE_MS without a message either way, and on quit. A server that exits on its own 3 times is not
//   started again until its add-on changes (a new folder hash), or for the app's own until the program file changes.
// - Main does the handshake and answers the server's own requests; the window may send only the methods in shared/lsp.ts.
// - What starts is the program you approved in the macOS dialog, by its absolute path (SIGNOFF-61, audit M8): the
//   path, the arguments, the SHA-256 of the program file and the add-on's content hash must all be what you were
//   shown. Nothing is looked up on PATH when it starts, and a relative command never runs.
export const IDLE_MS = 10 * 60_000
export const STOP_WAIT_MS = 10_000
export const MAX_EXITS = 3
export const MAX_SPOTS = 200

// program: what is started, as approved: an absolute path and its arguments.
export type ApprovedStart = { path: string; args: string[] }
// addonId: the add-on's id, or APP_SERVERS for the app's own. hash: the add-on's content hash, or the program file's.
export type ServerRef = { addonId: string; hash: string; spec: LanguageServerSpec; program: ApprovedStart }
export type SpawnServer = (program: ApprovedStart, root: string) => ChildProcessWithoutNullStreams
// allowed: whether this server may start now: an add-on's only while developer tools are on (developer-mode.ts); the
// app's own always. Absent: every server may.
export type LspHostDeps = { onEvent: (e: LspEvent) => void; spawn?: SpawnServer; idleMs?: number; stopWaitMs?: number; allowed?: (ref: ServerRef) => boolean }
type Running = { key: string; ref: ServerRef; root: string; proc: ChildProcessWithoutNullStreams; conn: MessageConnection; ready: Promise<LspOpened>; idle: NodeJS.Timeout; stopping: boolean; stderr: string }

// The server an add-on may run, by the host's own list: refused in safe mode, for an add-on that is not ready
// (off, waiting for approval, invalid), without process.spawn, for a server it does not declare, or when the program
// is not exactly the one you approved (approvedProgram reads the program file again, every time).
// path: where to look the command up now, to compare with the approved path.
export function serverFor(state: AddonsState, addonId: string, serverId: string, approval: AddonApproval | undefined, path: string): ServerRef {
  if (state.safeMode) throw new Error('add-ons are off (safe mode)')
  const a = state.addons.find((x) => x.id === addonId)
  if (!a?.manifest || !a.hash) throw new Error(`no add-on ${addonId}`)
  if (a.status !== 'ready') throw new Error(`add-on ${addonId} is ${a.status}`)
  if (!a.manifest.permissions.includes('process.spawn') || !approval?.permissions.includes('process.spawn')) throw new Error(`${addonId} needs permission process.spawn`)
  const spec = a.manifest.languageServers?.find((s) => s.id === serverId)
  if (!spec) throw new Error(`add-on ${addonId} declares no language server ${serverId}`)
  return { addonId, hash: a.hash, spec, program: approvedProgram(approval, spec, a.hash, path) }
}

const defaultSpawn: SpawnServer = (program, root) => spawn(program.path, program.args, { cwd: root, stdio: ['pipe', 'pipe', 'pipe'], env: process.env })

export class LspHost {
  private servers = new Map<string, Running>()
  private exits = new Map<string, number>() // key#hash -> exits it did not ask for

  constructor(private deps: LspHostDeps) {}

  static keyOf(ref: ServerRef, root: string): string {
    return `${ref.addonId}/${ref.spec.id}@${root}`
  }

  running(): string[] {
    return [...this.servers.keys()]
  }

  // Starts the server for this root if it is not running; resolves after the LSP handshake.
  open(ref: ServerRef, root: string): Promise<LspOpened> {
    if (this.deps.allowed && !this.deps.allowed(ref)) return Promise.reject(new Error(DEVELOPER_OFF))
    const key = LspHost.keyOf(ref, root)
    const have = this.servers.get(key)
    if (have && have.ref.hash === ref.hash && have.ref.program.path === ref.program.path && have.ref.program.args.join('\0') === ref.program.args.join('\0')) {
      this.touch(have)
      return have.ready
    }
    if (have) void this.stop(key, 'its add-on changed')
    if ((this.exits.get(`${key}#${ref.hash}`) ?? 0) >= MAX_EXITS) return Promise.reject(new Error(`${programLine(ref.spec)} stopped on its own ${MAX_EXITS} times; ${ref.addonId === APP_SERVERS ? 'it is tried again after the app restarts' : 'change or reload the add-on to try again'}`))
    return this.start(key, ref, root).ready
  }

  async request(key: string, method: string, params: unknown): Promise<unknown> {
    if (!(LSP_REQUESTS as readonly string[]).includes(method)) throw new Error(`LSP request ${method} is not allowed`)
    return this.send(key, method, params)
  }

  // Definition or references, as places inside the given roots (with the line's text). Places outside are left out.
  async locations(key: string, method: string, params: unknown, roots: string[]): Promise<LspSpots> {
    if (!(LSP_LOCATION_REQUESTS as readonly string[]).includes(method)) throw new Error(`LSP request ${method} is not allowed`)
    return spotsOf(await this.send(key, method, params), roots)
  }

  notify(key: string, method: string, params: unknown): void {
    if (!(LSP_NOTIFICATIONS as readonly string[]).includes(method)) throw new Error(`LSP notification ${method} is not allowed`)
    const s = this.live(key)
    this.touch(s)
    void s.ready.then(() => s.conn.sendNotification(method, params), () => {})
  }

  // shutdown, then exit, then a kill if it is still there after stopWaitMs.
  async stop(key: string, reason: string): Promise<void> {
    const s = this.servers.get(key)
    if (!s || s.stopping) return
    s.stopping = true
    clearTimeout(s.idle)
    this.servers.delete(key)
    const wait = this.deps.stopWaitMs ?? STOP_WAIT_MS
    const exited = new Promise<void>((r) => { if (s.proc.exitCode !== null || s.proc.signalCode !== null) r(); else s.proc.once('exit', () => r()) })
    try {
      await withTimeout(s.conn.sendRequest('shutdown'), wait)
      await s.conn.sendNotification('exit')
    } catch {
      // not answering: it is killed below
    }
    const timer = setTimeout(() => s.proc.kill('SIGKILL'), wait)
    await exited
    clearTimeout(timer)
    s.conn.dispose()
    this.deps.onEvent({ key, type: 'stopped', reason })
  }

  stopAll(reason: string): Promise<void> {
    return this.stopThose(() => true, reason)
  }

  // Stops the servers `which` picks (a language switched off, a program that changed).
  stopThose(which: (ref: ServerRef) => boolean, reason: string): Promise<void> {
    return Promise.all([...this.servers.values()].filter((s) => which(s.ref)).map((s) => this.stop(s.key, reason))).then(() => undefined)
  }

  // On quit, when there is no time to wait: exit, and SIGTERM.
  killAll(): void {
    this.killThose(() => true)
  }

  // The same for the servers `which` picks (developer tools turned off: the add-ons' servers, not the app's own).
  killThose(which: (ref: ServerRef) => boolean): void {
    for (const s of [...this.servers.values()].filter((x) => which(x.ref))) {
      s.stopping = true
      clearTimeout(s.idle)
      // The process is killed right after, so this message may find its pipe closed: there is nobody left to tell.
      try { s.conn.sendNotification('exit').catch(() => {}) } catch { /* gone already */ }
      s.proc.kill('SIGTERM')
      this.servers.delete(s.key)
    }
  }

  private start(key: string, ref: ServerRef, root: string): Running {
    const proc = (this.deps.spawn ?? defaultSpawn)(ref.program, root)
    const conn = createMessageConnection(new StreamMessageReader(proc.stdout), new StreamMessageWriter(proc.stdin))
    const idleMs = this.deps.idleMs ?? IDLE_MS
    const s: Running = { key, ref, root, proc, conn, ready: Promise.resolve({ key, capabilities: {} }), idle: setTimeout(() => void this.stop(key, 'idle'), idleMs), stopping: false, stderr: '' }
    this.servers.set(key, s)
    proc.stderr.on('data', (d: Buffer) => { s.stderr = (s.stderr + d.toString()).slice(-2000) })
    const failed = new Promise<never>((_, reject) => {
      proc.once('error', (e: NodeJS.ErrnoException) => reject(new Error(e.code === 'ENOENT' ? `${ref.spec.command} is not installed or not on your PATH` : `${ref.spec.command}: ${e.message}`)))
      proc.once('exit', (code, signal) => {
        if (!s.stopping) {
          const k = `${key}#${ref.hash}`
          this.exits.set(k, (this.exits.get(k) ?? 0) + 1)
          this.forget(s, `stopped on its own (${signal ?? `exit ${code}`})`)
        }
        reject(new Error(`${programLine(ref.spec)} stopped before it was ready (${signal ?? `exit ${code}`})${s.stderr ? `: ${s.stderr.trim().split('\n').pop()}` : ''}`))
      })
    })
    failed.catch(() => {}) // also read through `ready`
    conn.onRequest((method: string, params: unknown) => {
      this.touch(s)
      return answerServer(method, params, root)
    })
    conn.onNotification((method: string, params: unknown) => {
      this.touch(s)
      if (method === 'textDocument/publishDiagnostics') {
        const p = params as { uri: string; diagnostics?: LspDiagnostic[] }
        this.deps.onEvent({ key, type: 'diagnostics', uri: p.uri, diagnostics: p.diagnostics ?? [] })
      }
    })
    conn.onError(([e]) => console.error(`language server ${key}:`, e.message))
    conn.listen()
    s.ready = Promise.race([failed, (async (): Promise<LspOpened> => {
      const uri = pathToFileURL(root).href
      const result = await conn.sendRequest<{ capabilities?: Record<string, unknown> }>('initialize', {
        processId: process.pid, clientInfo: { name: 'Signoff AI' }, rootUri: uri, rootPath: root,
        workspaceFolders: [{ uri, name: basename(root) }], capabilities: CLIENT_CAPABILITIES
      })
      await conn.sendNotification('initialized', {})
      return { key, capabilities: result?.capabilities ?? {} }
    })()])
    s.ready.catch(() => { if (this.servers.get(key) === s) void this.stop(key, 'it did not start') })
    return s
  }

  private live(key: string): Running {
    const s = this.servers.get(key)
    if (!s) throw new Error(`language server ${key} is not running`)
    return s
  }

  private async send(key: string, method: string, params: unknown): Promise<unknown> {
    const s = this.live(key)
    this.touch(s)
    await s.ready
    return s.conn.sendRequest(method, params)
  }

  private touch(s: Running): void {
    s.idle.refresh()
  }

  private forget(s: Running, reason: string): void {
    if (this.servers.get(s.key) !== s) return
    clearTimeout(s.idle)
    this.servers.delete(s.key)
    s.conn.dispose()
    this.deps.onEvent({ key: s.key, type: 'stopped', reason })
  }
}

const CLIENT_CAPABILITIES = {
  textDocument: {
    synchronization: { didSave: true, dynamicRegistration: false },
    hover: { contentFormat: ['markdown', 'plaintext'] },
    definition: { linkSupport: true },
    references: {},
    documentSymbol: { hierarchicalDocumentSymbolSupport: true },
    publishDiagnostics: {}
  },
  workspace: { workspaceFolders: true, configuration: true }
}

// What a server asks of the client: settings (none), the folder, and registrations (accepted, not used).
function answerServer(method: string, params: unknown, root: string): unknown {
  if (method === 'workspace/configuration') return ((params as { items?: unknown[] })?.items ?? []).map(() => null)
  if (method === 'workspace/workspaceFolders') return [{ uri: pathToFileURL(root).href, name: basename(root) }]
  return null
}

const withTimeout = <T>(p: Promise<T>, ms: number): Promise<T> => {
  let t: NodeJS.Timeout
  return Promise.race([p, new Promise<never>((_, reject) => { t = setTimeout(() => reject(new Error('timed out')), ms) })]).finally(() => clearTimeout(t))
}

type LocationLike = { uri?: string; range?: { start: { line: number } }; targetUri?: string; targetSelectionRange?: { start: { line: number } }; targetRange?: { start: { line: number } } }

// The file an address names. null: this system has no such file name (Windows: no drive in it; anywhere: another computer).
function fileOf(uri: string): string | null {
  try { return slashed(fileURLToPath(uri)) } catch { return null }
}

// LSP Location / Location[] / LocationLink[] to places in `roots` (the longest root holding the file), each with its
// line's text. A file outside every root, or one that cannot be read as text, is left out.
export function spotsOf(result: unknown, roots: string[]): LspSpots {
  const list = (Array.isArray(result) ? result : result ? [result] : []) as LocationLike[]
  const sorted = [...roots].sort((a, b) => b.length - a.length)
  const texts = new Map<string, string[] | null>()
  const hits: LspSpot[] = []
  for (const l of list) {
    if (hits.length >= MAX_SPOTS) return { hits, truncated: true }
    const uri = l.targetUri ?? l.uri
    const line = (l.targetSelectionRange ?? l.targetRange ?? l.range)?.start.line
    if (!uri?.startsWith('file:') || line === undefined) continue
    const file = fileOf(uri)
    if (!file) continue
    const root = sorted.find((r) => isInside(r, file))
    if (!root) continue
    const path = relativePath(root, file)
    if (!texts.has(file)) {
      try {
        texts.set(file, readText(insideRoot(roots, root, path), path).split('\n'))
      } catch {
        texts.set(file, null)
      }
    }
    const lines = texts.get(file)
    if (!lines) continue
    hits.push({ root, path, line: line + 1, text: (lines[line] ?? '').trim() })
  }
  return { hits, truncated: false }
}
