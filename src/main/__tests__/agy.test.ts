// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { randomBytes } from 'crypto'
import { ApprovalDesk } from '../approval-desk'
import { Signer } from '../signer'
import { mkdtempSync, readFileSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { answerApproval, pendingApprovals } from '../../shared/approvals'
import { queueMessage } from '../../shared/board'
import { ChatManager } from '../chat'
import { DEFAULTS, type Settings } from '../settings'
import { TranscriptCopies } from '../transcript-copies'
import { openStore, type Store } from '../store'
import { TerminalManager } from '../terminals'
import { Tmux } from '../tmux'
import { endLeftoverTestServers, endTestServer } from './test-tmux'
import { pathWith, runnable } from './any-system'

beforeAll(endLeftoverTestServers)

// SIGNOFF-49: Antigravity sessions through ACP. A fake `agy acp` on PATH logs each request it gets and answers the way
// agy 1.5.18 did in a real run: session/new returns an id; a prompt streams text, a titled session, usage, and for a
// prompt containing "run" a shell tool call that asks permission first; then end_turn.
const FAKE = `#!/usr/bin/env node
const fs = require('fs')
let buf = ''
const send = (m) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\\n')
const log = (m) => fs.appendFileSync(process.env.FAKE_LOG, JSON.stringify(m) + '\\n')
const update = (sessionId, u) => send({ method: 'session/update', params: { sessionId, update: u } })
const waiting = new Map()
let nextId = 100
process.stdin.setEncoding('utf8')
process.stdin.on('data', (d) => {
  buf += d
  let nl
  while ((nl = buf.indexOf('\\n')) >= 0) {
    const m = JSON.parse(buf.slice(0, nl)); buf = buf.slice(nl + 1)
    if (!m.method) { const w = waiting.get(m.id); if (w) { waiting.delete(m.id); w(m.result) } continue }
    log({ method: m.method, params: m.params })
    if (m.method === 'initialize') send({ id: m.id, result: { protocolVersion: 1, agentCapabilities: { loadSession: true } } })
    else if (m.method === 'session/new') send({ id: m.id, result: { sessionId: 'agy-conv-1' } })
    else if (m.method === 'session/load') { update(m.params.sessionId, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'old reply, replayed' } }); send({ id: m.id, result: {} }) }
    else if (m.method === 'session/set_mode') send({ id: m.id, result: {} })
    else if (m.method === 'session/prompt') prompt(m)
  }
})
async function prompt(m) {
  const sid = m.params.sessionId, text = m.params.prompt[0].text
  update(sid, { sessionUpdate: 'session_info_update', title: 'Fake title' })
  if (text.includes('run')) {
    const call = { toolCallId: 'call_1', kind: 'execute', title: 'echo hi', rawInput: { CommandLine: 'echo hi' }, status: 'pending' }
    update(sid, { sessionUpdate: 'tool_call', ...call })
    const id = nextId++
    const answer = new Promise((r) => waiting.set(id, r))
    send({ id, method: 'session/request_permission', params: { sessionId: sid, toolCall: call, options: [{ optionId: 'ok', kind: 'allow_once' }, { optionId: 'always', kind: 'allow_always' }, { optionId: 'no', kind: 'reject_once' }] } })
    const res = await answer
    log({ permission: res.outcome.optionId })
    update(sid, { sessionUpdate: 'tool_call_update', toolCallId: 'call_1', status: 'completed', content: [{ type: 'content', content: { type: 'text', text: 'hi' } }] })
  }
  update(sid, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'echo: ' } })
  update(sid, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: text.slice(0, 40) } })
  update(sid, { sessionUpdate: 'usage_update', used: 1234, size: 100000 })
  send({ id: m.id, result: { stopReason: 'end_turn' } })
}
`

let dir: string
let log: string
let db: Store
let chat: ChatManager
let terms: TerminalManager
let socket: string
let n = 0
const env = { PATH: process.env.PATH, HOME: process.env.HOME }
let settings: Settings
let desk: ApprovalDesk
let deskLog: string[]
beforeEach(() => {
  deskLog = []
  dir = mkdtempSync(join(tmpdir(), 'tagy-'))
  writeFileSync(join(dir, 'agy'), FAKE)
  runnable(join(dir, 'agy'))
  log = join(dir, 'log.jsonl')
  writeFileSync(log, '')
  process.env.PATH = pathWith(dir, env.PATH)
  process.env.HOME = dir
  process.env.FAKE_LOG = log
  db = openStore(join(dir, 'board.db'))
  terms = new TerminalManager()
  settings = { ...DEFAULTS, defaultEngine: 'antigravity' }
  socket = `dide-agy-${process.pid}-${n++}`
  const tmux = new Tmux(join(__dirname, '../../../resources/tmux.conf'), socket)
  // The brief comes from the CLI hook; with no CLI here it falls back to the protocol file in the launch args.
  writeFileSync(join(dir, 'session-prompt.md'), 'PROTOCOL TEXT')
  chat = new ChatManager(db, () => ({ args: ['--append-system-prompt-file', join(dir, 'session-prompt.md')], env: { DECISION_IDE_DB: 'x' }, decide: join(dir, 'bin', 'decide') }),
    {
      mayStart: () => {}, settings: () => settings, files: () => [], attachments: join(dir, 'att'), host: tmux, copies: new TranscriptCopies(join(dir, 'copies'), () => settings.keepTranscriptCopies),
      approvals: (desk = new ApprovalDesk(db, new Signer(randomBytes(32)), (line) => deskLog.push(line))), cli: () => Promise.reject(new Error('no CLI in this test'))
    }, terms)
})
afterEach(() => {
  chat.stopAll()
  terms.closeAll()
  endTestServer(socket)
  process.env.PATH = env.PATH
  process.env.HOME = env.HOME
})

const until = async (cond: () => boolean, ms = 8000): Promise<void> => {
  const end = Date.now() + ms
  while (!cond()) {
    if (Date.now() > end) throw new Error('timed out waiting')
    await new Promise((r) => setTimeout(r, 30))
  }
}
const logged = (): Record<string, unknown>[] => readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l))
const methods = (): string[] => logged().filter((m) => m.method).map((m) => String(m.method))
const said = (id: string): string[] => chat.history(id).flatMap((e) => {
  if (e.type === 'prompt') return [`> ${e.text}`]
  if (e.type === 'turn_end') return ['(turn end)']
  const content = ((e.message as { content?: { type: string; text?: string; name?: string; content?: string }[] } | undefined)?.content ?? [])
  return content.map((c) => (c.type === 'text' ? c.text! : c.type === 'tool_use' ? `[tool ${c.name}]` : c.type === 'tool_result' ? `[result ${c.content}]` : c.type))
})
const engineOf = (id: string): unknown => (db.prepare('SELECT engine, engine_ref FROM sessions WHERE id = ?').get(id) as Record<string, unknown>)

describe('Antigravity sessions', () => {
  it('new sessions take the default agent; a sub-session its parent\'s; a choice given wins', () => {
    const a = chat.create('/tmp')
    settings = { ...DEFAULTS, defaultEngine: 'claude' }
    const sub = chat.create('/tmp', { parent: a })
    const c = chat.create('/tmp', { engine: 'antigravity' })
    expect([engineOf(a), engineOf(sub), engineOf(c)].map((x) => (x as { engine: string }).engine)).toEqual(['antigravity', 'antigravity', 'antigravity'])
    expect((engineOf(chat.create('/tmp')) as { engine: string }).engine).toBe('claude')
  })

  it('a message starts agy acp with the protocol in the system prompt; replies, title and context come back; no terminal', async () => {
    const id = chat.create(dir)
    chat.send(id, 'hello there')
    await until(() => said(id).includes('(turn end)'))
    expect(said(id)).toEqual(['> hello there', 'echo: hello there', '(turn end)'])
    const nw = logged().find((m) => m.method === 'session/new') as { params: { cwd: string; _meta: { antigravity: { systemPrompt: { append: string } } } } }
    expect([nw.params.cwd, nw.params._meta.antigravity.systemPrompt.append]).toEqual([dir, 'PROTOCOL TEXT'])
    expect(engineOf(id)).toEqual({ engine: 'antigravity', engine_ref: 'agy-conv-1' })
    expect(db.prepare('SELECT title, context_used, context_window FROM sessions WHERE id = ?').get(id)).toEqual({ title: 'hello there', context_used: 1234, context_window: 100000 })
    expect(chat.status(id)).toEqual({ session: id, running: true, busy: false, sending: false, terminal: null, menu: null })
    expect(() => chat.terminalOf(id)).toThrow('an Antigravity session has no terminal: it runs through the chat')
    expect(() => chat.setEngine(id, 'claude')).toThrow('this conversation has started; start a new session to use another agent')
  })

  it('a permission request becomes an approval card; your answer goes back as the matching option', async () => {
    const id = chat.create(dir)
    chat.send(id, 'please run it')
    await until(() => pendingApprovals(db).length === 1)
    const a = pendingApprovals(db)[0]
    expect([a.session_id, a.tool_name, JSON.parse(a.input).command]).toEqual([id, 'Bash', 'echo hi'])
    // SIGNOFF-61: an answer written straight to the store (not by the app) is not an answer. The card waits again.
    answerApproval(db, a.id, { allow: true, scope: 'chat' })
    await until(() => deskLog.length === 1)
    expect(deskLog).toEqual([`ignored an answer to permission prompt ${a.id} (Bash) that was not made in the app`])
    expect([pendingApprovals(db).map((p) => p.id), logged().some((m) => m.permission)]).toEqual([[a.id], false])
    // Your answer in the app is signed, and goes back.
    desk.answer(a.id, { allow: true, scope: 'chat' })
    await until(() => said(id).includes('(turn end)'))
    expect(logged().find((m) => m.permission)).toEqual({ permission: 'always' })
    expect(said(id)).toEqual(['> please run it', '[tool Bash]', '[result hi]', 'echo: please run it', '(turn end)'])
  })

  it('a board message is sent as the next prompt; stop then resume loads the same conversation and skips its replay', async () => {
    const id = chat.create(dir)
    chat.send(id, 'first')
    await until(() => said(id).includes('(turn end)'))
    queueMessage(db, id, 'D1 answered', 'board')
    expect(chat.wake(id)).toBe('running')
    await until(() => said(id).filter((x) => x === '(turn end)').length === 2)
    expect(said(id)[3]).toBe('> Message from the decision board (board):\nD1 answered')
    chat.stop(id)
    expect(chat.status(id).running).toBe(false)
    await chat.setMode(id, 'plan')
    chat.send(id, 'again')
    await until(() => said(id).filter((x) => x === '(turn end)').length === 3)
    expect(methods().slice(-4)).toEqual(['initialize', 'session/load', 'session/set_mode', 'session/prompt'])
    expect(logged().find((m) => m.method === 'session/load')).toMatchObject({ params: { sessionId: 'agy-conv-1' } })
    expect(said(id).some((x) => x.includes('replayed'))).toBe(false)
  })
})
