// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { delimiter, dirname, homedir, join } from '../shared/path'
import { programName } from '../shared/system-paths'
import { randomUUID } from 'crypto'
import { existsSync, readFileSync } from 'fs'
import * as b from '../shared/board'
import { needFolder } from '../shared/session-folder'
import { PERMISSION_HOOK_MS } from '../shared/approvals'
import type { ApprovalDesk } from './approval-desk'
import { indexChatEvent } from '../shared/memory'
import { AcpClient, type Notification } from './acp'
import { setContext } from './context'
import type { ClaudeLaunch } from './protocol'
import type { Store } from './store'
import { SESSION_VARS } from './terminals'

// Antigravity sessions (SIGNOFF-49): driven through `agy acp` (Agent Client Protocol), not a terminal screen.
// - Each running session is one `agy acp` process; stopping or suspending it ends the process, the conversation stays
//   with Antigravity and comes back with session/load (its id is kept in sessions.engine_ref).
// - The protocol and the session brief (what a Claude session gets from its SessionStart hook) are appended to the
//   system prompt.
// - Its events become the same chat lines a Claude transcript gives (prompt, assistant, tool use and result, turn end),
//   saved in chat_events, so the chat panel, search and history work unchanged.
// - Permission requests become the same approval cards as Claude's PermissionRequest hook.
// - Board messages are sent as the next prompt when a turn ends (what Claude's Stop hook does).

export const AGY_MODES: Record<string, string> = { default: 'default', acceptEdits: 'accept-edits', plan: 'plan', auto: 'auto' }

type Run = {
  client: AcpClient; ref: string; busy: boolean; queue: string[]; text: string; started: number; lastActive: number
  loading: boolean; turnStart: number
}
type Hooks = {
  launch: (cwd: string) => ClaudeLaunch & { decide: string }
  note: (session: string, event: Record<string, unknown>) => void
  status: (session: string) => void
  command: () => string | null // the agy binary, or null when Antigravity is not installed
  approvals: ApprovalDesk // permission prompts: filed, signed and checked in one place (approval-desk.ts)
  cli: RunCli
}
// Runs a signoff command to its end as a child of the app (index.ts, the same way the app's socket runs them);
// stdin: the hook input. Resolves with what it printed; rejects when it could not run or failed.
export type RunCli = (argv: string[], stdin: string, cwd: string) => Promise<string>

const ev = (o: Record<string, unknown>): Record<string, unknown> => ({ uuid: randomUUID(), ...o })

export class AgyEngine {
  private runs = new Map<string, Run>()

  constructor(private db: Store, private hooks: Hooks) {}

  running(session: string): boolean {
    return this.runs.has(session)
  }

  busy(session: string): boolean {
    return !!this.runs.get(session)?.busy
  }

  pid(session: string): number | null {
    return this.runs.get(session)?.client.pid ?? null
  }

  // When the session last did something (ms), for idle suspend.
  lastActive(session: string): number {
    return this.runs.get(session)?.lastActive ?? 0
  }

  sessions(): string[] {
    return [...this.runs.keys()]
  }

  // Sends a message; starts (or resumes) the session first. A message sent while a turn runs waits for it to end.
  send(session: string, text: string): void {
    const r = this.runs.get(session)
    if (r) return this.enqueue(session, r, text)
    void this.start(session).then((run) => this.enqueue(session, run, text), (e: Error) => this.fail(session, `Antigravity could not start: ${e.message}`))
  }

  // Board messages waiting for this session are sent once it is idle (started here when it is not running).
  wake(session: string): 'running' | 'started' {
    if (this.runs.has(session)) {
      this.deliver(session)
      return 'running'
    }
    void this.start(session).then(() => this.deliver(session), (e: Error) => this.fail(session, `Antigravity could not start: ${e.message}`))
    return 'started'
  }

  interrupt(session: string): void {
    const r = this.runs.get(session)
    if (r?.busy) r.client.notify('session/cancel', { sessionId: r.ref })
  }

  async setMode(session: string, mode: string): Promise<void> {
    const modeId = AGY_MODES[mode]
    if (!modeId) throw new b.BoardError(`not a mode: ${mode}`)
    this.db.prepare('UPDATE sessions SET mode = ? WHERE id = ?').run(mode, session)
    const r = this.runs.get(session)
    if (r) await r.client.request('session/set_mode', { sessionId: r.ref, modeId })
  }

  stop(session: string): void {
    const r = this.runs.get(session)
    if (!r) return
    this.runs.delete(session)
    r.client.kill()
    this.hooks.status(session)
  }

  stopAll(): void {
    for (const s of [...this.runs.keys()]) this.stop(s)
  }

  private fail(session: string, text: string): void {
    this.hooks.note(session, { type: 'error', text })
    this.stop(session)
    this.hooks.status(session)
  }

  private enqueue(session: string, r: Run, text: string): void {
    r.queue.push(text)
    r.lastActive = Date.now()
    this.pump(session, r)
  }

  // One prompt at a time: the next queued one goes when the current turn ends.
  private pump(session: string, r: Run): void {
    if (r.busy || r.loading || !r.queue.length) return
    const text = r.queue.shift()!
    r.busy = true
    r.turnStart = Date.now()
    const at = b.now()
    const prompt = ev({ type: 'prompt', text })
    this.hooks.note(session, prompt)
    indexChatEvent(this.db, session, String(prompt.uuid), { type: 'prompt', text }, at)
    this.hooks.status(session)
    r.client.request<{ stopReason?: string }>('session/prompt', { sessionId: r.ref, prompt: [{ type: 'text', text }] }).then(
      (res) => this.turnEnded(session, r, res.stopReason ?? 'end_turn'),
      (e: Error) => this.turnEnded(session, r, `error: ${e.message}`)
    )
  }

  private turnEnded(session: string, r: Run, reason: string): void {
    this.flushText(session, r)
    if (reason.startsWith('error')) this.hooks.note(session, { type: 'error', text: `Antigravity: ${reason.slice(7)}` })
    else if (reason === 'cancelled') this.hooks.note(session, { type: 'notice', text: 'Stopped.' })
    this.hooks.note(session, ev({ type: 'turn_end', ms: Date.now() - r.turnStart }))
    r.busy = false
    r.lastActive = Date.now()
    this.hooks.status(session)
    if (!this.runs.has(session)) return
    this.deliver(session)
    this.pump(session, r)
  }

  private deliver(session: string): void {
    const r = this.runs.get(session)
    if (!r || r.busy || r.loading) return
    const msgs = b.popMessages(this.db, session, 'acp')
    if (msgs.length) this.enqueue(session, r, msgs.map((m) => `Message from the decision board (${m.by}):\n${m.text}`).join('\n\n'))
  }

  // Text arrives in pieces; it is saved as one assistant line before a tool call and at the end of the turn.
  private flushText(session: string, r: Run): void {
    if (!r.text.trim()) return
    const message = { role: 'assistant', content: [{ type: 'text', text: r.text }] }
    const line = ev({ type: 'assistant', message })
    this.hooks.note(session, line)
    indexChatEvent(this.db, session, String(line.uuid), { type: 'assistant', message } as never, b.now())
    r.text = ''
  }

  private async start(session: string): Promise<Run> {
    const s = this.db.prepare('SELECT COALESCE(start_cwd, cwd) AS cwd, mode, engine_ref, title FROM sessions WHERE id = ?').get(session) as
      { cwd: string; mode: string | null; engine_ref: string | null; title: string | null } | undefined
    if (!s) throw new b.BoardError(`no session ${session}`)
    needFolder(s.cwd)
    const launch = this.hooks.launch(s.cwd)
    const env: NodeJS.ProcessEnv = { ...process.env, ...launch.env, PATH: `${dirname(launch.decide)}${delimiter}${process.env.PATH ?? ''}` }
    for (const k of SESSION_VARS) delete env[k]
    // signoff finds its session from this variable, as in a Claude session.
    env.CLAUDE_CODE_SESSION_ID = session
    env.DECISION_IDE_SESSION = session
    const bin = this.hooks.command()
    if (!bin) throw new b.BoardError('Antigravity (agy) is not installed: Settings → Agent → Install')
    const client = new AcpClient(bin, ['acp'], { cwd: s.cwd, env })
    const run: Run = { client, ref: s.engine_ref ?? '', busy: false, queue: [], text: '', started: Date.now(), lastActive: Date.now(), loading: true, turnStart: 0 }
    this.runs.set(session, run)
    client.onNotification((n) => this.onUpdate(session, run, n))
    client.onRequest = (method, params) => this.onAgentRequest(session, run, method, params)
    client.onExit(() => {
      if (this.runs.get(session) === run) {
        this.runs.delete(session)
        this.hooks.status(session)
      }
    })
    await client.request('initialize', { protocolVersion: 1, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false } })
    const meta = { antigravity: { systemPrompt: { append: await this.brief(session, s.cwd, launch) } } }
    if (s.engine_ref) {
      // session/load replays the conversation as updates; they are already saved here, so they are skipped (loading).
      await client.request('session/load', { sessionId: s.engine_ref, cwd: s.cwd, mcpServers: [], _meta: meta })
    } else {
      const res = await client.request<{ sessionId: string }>('session/new', { cwd: s.cwd, mcpServers: [], _meta: meta })
      run.ref = res.sessionId
      this.db.prepare('UPDATE sessions SET engine_ref = ? WHERE id = ?').run(res.sessionId, session)
    }
    run.loading = false
    const modeId = AGY_MODES[s.mode ?? 'default'] ?? 'default'
    if (modeId !== 'default') await client.request('session/set_mode', { sessionId: run.ref, modeId })
    b.touchSession(this.db, session, { state: 'working' })
    this.hooks.status(session)
    return run
  }

  // What a Claude session gets at start: the protocol, the ticket's decisions, autonomy, flow docs, code graph.
  // It comes from the same CLI hook. If that fails, the protocol text alone is used (logged), so the session still
  // follows the decision protocol, without the ticket's decisions.
  private async brief(session: string, cwd: string, launch: ClaudeLaunch & { decide: string }): Promise<string> {
    try {
      // --terminal: the hook also prints the protocol text, which Claude sessions get as a system prompt instead.
      const out = await this.hooks.cli(['hook', 'session-start', '--terminal'], JSON.stringify({ session_id: session, cwd }), cwd)
      return (JSON.parse(out) as { hookSpecificOutput: { additionalContext: string } }).hookSpecificOutput.additionalContext
    } catch (e) {
      console.error(`antigravity brief for ${session} failed, protocol text only:`, e)
      const i = launch.args.indexOf('--append-system-prompt-file')
      return i >= 0 ? readFileSync(launch.args[i + 1], 'utf8') : ''
    }
  }

  private onUpdate(session: string, r: Run, n: Notification): void {
    if (n.method !== 'session/update' || r.loading) return
    const u = (n.params.update ?? {}) as Record<string, unknown>
    r.lastActive = Date.now()
    switch (u.sessionUpdate) {
      case 'agent_message_chunk': {
        const c = u.content as { type?: string; text?: string } | undefined
        if (c?.type === 'text' && c.text) r.text += c.text
        return
      }
      case 'tool_call': {
        this.flushText(session, r)
        const input = (u.rawInput ?? u.args ?? {}) as Record<string, unknown>
        this.hooks.note(session, ev({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: u.toolCallId, name: toolName(u), input }] } }))
        return
      }
      case 'tool_call_update': {
        if (u.status !== 'completed' && u.status !== 'failed') return
        this.hooks.note(session, ev({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: u.toolCallId, content: toolOutput(u), is_error: u.status === 'failed' }] } }))
        return
      }
      case 'session_info_update': {
        const title = typeof u.title === 'string' ? u.title.slice(0, 80) : ''
        const s = this.db.prepare('SELECT title FROM sessions WHERE id = ?').get(session) as { title: string | null }
        // Only over a title nobody chose, as with Claude's ai-title.
        if (title && (!s.title || s.title === 'New chat')) b.touchSession(this.db, session, { title })
        return
      }
      case 'usage_update': {
        if (typeof u.used === 'number') setContext(this.db, session, { used: u.used, ...(typeof u.size === 'number' ? { window: u.size } : {}) })
        return
      }
      default:
        return
    }
  }

  // A permission request becomes an approval card; the answer goes back as the matching option.
  // - "Answer in terminal" does not exist for Antigravity (no terminal): it counts as a refusal.
  // - Nobody answers within PERMISSION_HOOK_MS: refused, the same limit as Claude's permission hook.
  private async onAgentRequest(session: string, r: Run, method: string, params: Record<string, unknown>): Promise<unknown> {
    if (method !== 'session/request_permission') throw new Error('not supported')
    const call = (params.toolCall ?? {}) as Record<string, unknown>
    const options = (params.options ?? []) as { optionId: string; kind?: string }[]
    const pick = (kind: string): { outcome: { outcome: 'selected'; optionId: string } } | { outcome: { outcome: 'cancelled' } } => {
      const o = options.find((x) => x.kind === kind) ?? options.find((x) => x.kind?.startsWith(kind.split('_')[0]))
      return o ? { outcome: { outcome: 'selected', optionId: o.optionId } } : { outcome: { outcome: 'cancelled' } }
    }
    const { tool, input } = approvalOf(call)
    // Only an answer the app signed comes back from the desk (SIGNOFF-61): one written to the store by anything else
    // is put back to waiting.
    const desk = this.hooks.approvals
    const a = await desk.wait(desk.request(session, tool, input, String(call.toolCallId ?? '')), Date.now() + PERMISSION_HOOK_MS, () => this.runs.get(session) === r)
    r.lastActive = Date.now()
    if (a.status === 'allowed') return pick(a.scope === 'chat' ? 'allow_always' : 'allow_once')
    const why = a.status === 'denied' && a.result ? (JSON.parse(a.result) as { message?: string }).message : null
    if (why) r.queue.unshift(`The user refused that (${tool}): ${why}`)
    return pick('reject_once')
  }
}

// Tool names as the chat panel and approval cards know them (Claude's), so they show the same.
function toolName(u: Record<string, unknown>): string {
  const kind = String(u.kind ?? '')
  if (kind === 'execute') return 'Bash'
  if (kind === 'edit') return 'Edit'
  if (kind === 'read') return 'Read'
  if (kind === 'search') return 'Grep'
  if (kind === 'fetch') return 'WebFetch'
  return String(u.name ?? u.title ?? 'tool')
}

function approvalOf(call: Record<string, unknown>): { tool: string; input: Record<string, unknown> } {
  const raw = (call.rawInput ?? call.args ?? {}) as Record<string, unknown>
  const tool = toolName(call)
  if (tool === 'Bash') return { tool, input: { command: String(raw.CommandLine ?? raw.command ?? call.title ?? ''), description: raw.toolSummary ?? '' } }
  return { tool, input: { ...raw, title: call.title ?? '' } }
}

function toolOutput(u: Record<string, unknown>): string {
  const content = (u.content ?? []) as { type?: string; content?: { type?: string; text?: string }; text?: string }[]
  const texts = content.map((c) => c.content?.text ?? c.text ?? '').filter(Boolean)
  if (texts.length) return texts.join('\n').slice(0, 4000)
  const raw = u.rawOutput
  return raw === undefined ? '' : (typeof raw === 'string' ? raw : JSON.stringify(raw)).slice(0, 4000)
}

export const isAgy = (db: Store, session: string): boolean =>
  (db.prepare('SELECT engine FROM sessions WHERE id = ?').get(session) as { engine: string | null } | undefined)?.engine === 'antigravity'


// The agy binary: on PATH, or in ~/.local/bin where its installer puts it. null when not installed.
export function agyBin(env: NodeJS.ProcessEnv = process.env): string | null {
  for (const d of [...(env.PATH ?? '').split(delimiter), join(homedir(), '.local', 'bin')]) {
    if (d && existsSync(join(d, programName('agy')))) return join(d, programName('agy'))
  }
  return null
}
