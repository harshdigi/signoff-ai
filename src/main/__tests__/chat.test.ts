// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { dirname, join, realpathSync, tmpdir } from '../../shared/path'
import { randomBytes } from 'crypto'
import { ApprovalDesk } from '../approval-desk'
import { Signer } from '../signer'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { gunzipSync } from 'zlib'
import { afterEach, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { setAutonomy } from '../../shared/autonomy'
import { CHAT_SAFETY_POLL_MS, ChatManager, footerMode, inputHasText } from '../chat'
import { DEFAULTS, type Settings } from '../settings'
import { TranscriptCopies } from '../transcript-copies'
import { openStore, type Store } from '../store'
import { TerminalManager } from '../terminals'
import { proposeSplit } from '../../shared/team'
import { Teams } from '../teams'
import { saveWorkflow } from '../workflows'
import { OwnHost } from '../own-host'
import type { SessionHost } from '../session-host'
import { Tmux } from '../tmux'
import { execFileSync } from 'child_process'
import { mkdirSync } from 'fs'
import { answerFromBoard, postDecision, queueMessage, setRemoved, touchSession } from '../../shared/board'
import { readActivity, recordActivity, runActivityHook } from '../../shared/activity'
import { STUCK_AFTER_MS } from '../watchdog'
import type { Row } from '../processes'
import { endLeftoverTestServers, endTestServer } from './test-tmux'
import { ANY_FOLDER, folderFor, HOST, WINDOWS, hostFolder, pathWith, runnable } from './any-system'

beforeAll(endLeftoverTestServers)

// What Antigravity sessions need from the app (agy.ts); no test here starts one, so the CLI is never run.
const agyDeps = (store: Store): { approvals: ApprovalDesk; cli: () => Promise<string> } =>
  ({ approvals: new ApprovalDesk(store, new Signer(randomBytes(32)), () => {}), cli: () => Promise.reject(new Error('no CLI in this test')) })

// A fake interactive `claude` on PATH, run in a real terminal: it reads keystrokes, writes a transcript
// to $HOME/.claude/projects/p/<id>.jsonl the way Claude Code does (user, assistant, turn_duration lines)
// and draws the mode footer under its prompt.
const FAKE = `#!/usr/bin/env node
const fs = require('fs'), path = require('path')
const a = process.argv.slice(2)
fs.appendFileSync(process.env.FAKE_LOG, JSON.stringify(a) + '\\n')
const resume = a.includes('--resume')
const sid = a[a.indexOf(resume ? '--resume' : '--session-id') + 1]
const file = path.join(process.env.HOME, '.claude', 'projects', 'p', sid + '.jsonl')
if (resume && !fs.existsSync(file)) { process.stderr.write('No conversation found with session ID: ' + sid + '\\n'); process.exit(1) }
fs.mkdirSync(path.dirname(file), { recursive: true })
const line = (o) => fs.appendFileSync(file, JSON.stringify({ sessionId: sid, timestamp: new Date().toISOString(), uuid: Math.random().toString(36).slice(2), ...o }) + '\\n')
const footers = ['\\u23f8 manual mode on \\u00b7 ? for shortcuts', '\\u23f5\\u23f5 accept edits on (shift+tab to cycle)', '\\u23f8 plan mode on (shift+tab to cycle)']
let mode = 0, trusting = !!process.env.FAKE_TRUST, buf = '', menuOn = false, sel = 0
let deafEnters = Number(process.env.FAKE_DEAF_ENTERS || Infinity)
const prompt = () => process.stdout.write('\\r\\n> \\r\\n' + footers[mode] + '\\r\\n')
// Like the plugin's SessionStart hook: records the transcript path and this run's ready mark (FAKE_DB: the board).
const sessionStart = () => {
  if (!process.env.FAKE_DB) return
  const db = new (require(process.env.FAKE_SQLITE))(process.env.FAKE_DB)
  db.pragma('busy_timeout = 2000')
  const at = Date.now(), iso = new Date(at).toISOString()
  db.prepare('UPDATE sessions SET transcript = ? WHERE id = ?').run(file, sid)
  db.prepare("INSERT INTO session_activity (session_id, status, detail, since, updated_at, at_ms) VALUES (?, 'idle', NULL, ?, ?, ?) ON CONFLICT(session_id) DO UPDATE SET status = 'idle', detail = NULL, updated_at = excluded.updated_at, at_ms = excluded.at_ms WHERE excluded.at_ms >= session_activity.at_ms").run(sid, iso, iso, at)
  db.close()
}
// FAKE_LOAD_MS: a resumed conversation loads this long; keys typed meanwhile are lost, then SessionStart runs.
let loading = resume && Number(process.env.FAKE_LOAD_MS || 0) > 0
process.stdin.setRawMode(true)
fs.writeFileSync(process.env.FAKE_LOG + '.up-' + sid, '')
// Like Claude Code: ask for bracketed paste, so a pasted message with line breaks arrives as one.
process.stdout.write('\\x1b[?2004h')
if (process.env.FAKE_TRUST === 'menu') process.stdout.write('Quick safety check: Is this a project you trust?\\r\\n\\r\\n \\u276f 1. Yes, I trust this folder\\r\\n   2. No, exit\\r\\n\\r\\n Enter to confirm\\r\\n')
else if (trusting) process.stdout.write('\\x1b[1mQuick\\x1b[1Csafety\\x1b[1Ccheck:\\x1b[0m Is this a project you created? \\u276fNo, exit  Yes, I trust this folder\\r\\n')
else if (loading) {
  process.stdout.write('Resuming conversation\\u2026\\r\\n')
  setTimeout(() => { loading = false; sessionStart(); prompt() }, Number(process.env.FAKE_LOAD_MS))
} else { sessionStart(); prompt() }
process.stdin.on('data', (d) => {
  let s = d.toString()
  if (loading) { fs.appendFileSync(process.env.FAKE_LOG, JSON.stringify({ lost: s }) + '\\n'); return }
  // After the answer Claude Code redraws its whole screen (welcome box, tips, prompt).
  if (trusting) { if (s.includes('\\r')) { trusting = false; process.stdout.write('Welcome to Claude Code\\r\\n' + 'tip: '.repeat(60)); sessionStart(); prompt() } return }
  if (s === '\\x1b[Z') { mode = (mode + 1) % footers.length; prompt(); return }
  if (s === '\\x1b') { fs.appendFileSync(process.env.FAKE_LOG, JSON.stringify({ key: 'esc' }) + '\\n'); return }
  // FAKE_MENU: like a permission prompt left to the terminal: a numbered menu answered with arrows and Enter.
  if (menuOn) {
    for (const k of s.match(/\\x1b\\[[AB]|\\r/g) ?? []) {
      if (k === '\\x1b[B') sel = Math.min(2, sel + 1)
      else if (k === '\\x1b[A') sel = Math.max(0, sel - 1)
      else { menuOn = false; fs.appendFileSync(process.env.FAKE_LOG, JSON.stringify({ chose: sel }) + '\\n'); spinThen(() => finish('chose ' + sel)); return }
    }
    drawMenu(); return
  }
  // FAKE_DEAF: Enter never submits (FAKE_DEAF_ENTERS: only the first n); the typed text stays in a ─── input box.
  if (process.env.FAKE_DEAF === '1') {
    for (const _ of s.match(/\\r/g) ?? []) fs.appendFileSync(process.env.FAKE_LOG, JSON.stringify({ key: 'enter' }) + '\\n')
    if (s.includes('\\r') && --deafEnters < 0) { const text = buf; buf = ''; line({ type: 'user', message: { role: 'user', content: text } }); finish(text); return }
    buf += s.replace(/\\r/g, '')
    process.stdout.write('\\x1b[2J\\x1b[H' + '\\u2500'.repeat(20) + '\\r\\n\\u276f ' + buf + '\\r\\n' + '\\u2500'.repeat(20) + '\\r\\n'); return
  }
  // Inside a bracketed paste, line breaks (tmux sends them as \\r) are text, not Enter.
  buf += s.replace(/\\x1b\\[200~([\\s\\S]*?)\\x1b\\[201~/g, (_, p) => p.replace(/\\r/g, '\\n'))
  if (!buf.includes('\\r')) return
  fs.appendFileSync(process.env.FAKE_LOG, JSON.stringify({ key: 'enter' }) + '\\n')
  const text = buf.split('\\r')[0]; buf = ''
  // FAKE_SILENT: takes the text in but writes no transcript (like a local slash command).
  if (process.env.FAKE_SILENT === '1') { process.stdout.write('\\x1b[2J\\x1b[Hok'); prompt(); return }
  line({ type: 'user', message: { role: 'user', content: text } })
  if (process.env.FAKE_MENU === '1') { menuOn = true; sel = 0; drawMenu(); return }
  finish(text)
})
// FAKE_SPIN_MS: the approved command runs this long, with Claude Code's spinner redrawing all the time.
function spinThen(then) {
  const until = Date.now() + Number(process.env.FAKE_SPIN_MS || 0)
  const tick = () => { if (Date.now() >= until) return then(); process.stdout.write('\\x1b[2J\\x1b[HRunning ' + Date.now()); setTimeout(tick, 100) }
  tick()
}
function finish(text) {
  // FAKE_TITLE: Claude Code names the chat after its first answer (an ai-title line).
  if (process.env.FAKE_TITLE) line({ type: 'ai-title', aiTitle: process.env.FAKE_TITLE })
  line({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'echo: ' + text.slice(0, 60) }], usage: { input_tokens: 5, cache_read_input_tokens: 95 } } })
  line({ type: 'system', subtype: 'turn_duration', durationMs: 12 })
  process.stdout.write('\\x1b[2J\\x1b[Hdone'); prompt()
}
function drawMenu() {
  const opts = ['Yes', "Yes, and don't ask again", 'No, and tell Claude what to do differently (esc)']
  process.stdout.write('\\x1b[2J\\x1b[H Bash command\\r\\n   ' + (process.env.FAKE_MENU_COMMAND_FILE ? fs.readFileSync(process.env.FAKE_MENU_COMMAND_FILE, 'utf8') : 'rm -rf tmp') + '\\r\\n\\r\\n Do you want to proceed?\\r\\n' + opts.map((o, i) => (i === sel ? ' \\u276f ' : '   ') + (i + 1) + '. ' + o).join('\\r\\n') + '\\r\\n')
}
`

let db: Store
let chat: ChatManager
let terms: TerminalManager
let log: string
let dir: string
// The sessions' host, one per test. tmux: a server of its own, which keeps the environment (PATH with the fake claude,
// HOME) of the test that started it. chat-own-host.test.ts runs this whole file again on Signoff's own host.
const OWN = process.env.SIGNOFF_TEST_HOST === 'own'
let socket: string
let host: SessionHost
let n = 0
const env = { PATH: process.env.PATH, HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE } // USERPROFILE: what Windows calls the home folder
let settings: Settings
beforeEach(() => {
  dir = folderFor('tchat-')
  writeFileSync(join(dir, 'claude'), FAKE)
  runnable(join(dir, 'claude'))
  log = join(dir, 'log.jsonl')
  writeFileSync(log, '')
  process.env.PATH = pathWith(dir, env.PATH)
  process.env.HOME = dir
  if (WINDOWS) process.env.USERPROFILE = dir
  process.env.FAKE_LOG = log
  delete process.env.FAKE_TRUST
  process.env.FAKE_DB = join(dir, 'board.db')
  process.env.FAKE_SQLITE = join(__dirname, '../../../node_modules/better-sqlite3')
  db = openStore(join(dir, 'board.db'))
  terms = new TerminalManager()
  settings = { ...DEFAULTS }
  socket = `dide-chat-${process.pid}-${n++}`
  host = OWN ? new OwnHost(HOST, hostFolder()) : new Tmux(join(__dirname, '../../../resources/tmux.conf'), socket)
  chat = new ChatManager(db, () => ({ args: ['--plugin-dir', '/p'], env: { DECISION_IDE_DB: 'x' }, decide: '/bin/decide' }), { mayStart: () => {}, settings: () => settings, files: () => ['a.rb'], attachments: join(dir, 'att'), host, copies: new TranscriptCopies(join(dir, 'copies'), () => settings.keepTranscriptCopies), ...agyDeps(db) }, terms)
})
afterEach(() => {
  chat.stopAll()
  terms.closeAll()
  if (OWN) host.stopServer()
  else endTestServer(socket)
  process.env.PATH = env.PATH
  process.env.HOME = env.HOME
  if (WINDOWS) process.env.USERPROFILE = env.USERPROFILE
})

const until = async (cond: () => boolean, ms = 8000): Promise<void> => {
  const end = Date.now() + ms
  while (!cond()) {
    if (Date.now() > end) throw new Error('timed out waiting')
    await new Promise((r) => setTimeout(r, 50))
  }
}
const logged = (): unknown[] => readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l))
const argv = (): string[][] => logged().filter((x) => Array.isArray(x)) as string[][]
// Stands in for the plugin's SessionStart hook, which records the transcript path once Claude Code is past trust.
// Only once the fake claude reads keys: a Windows console prints before the program in it has started, and what is typed
// then is lost.
const hookRuns = (id: string): void => {
  const [store, up] = [db, `${log}.up-${id}`]
  const record = (): void => {
    if (!store.open) return
    if (!existsSync(up)) return void setTimeout(record, 10)
    store.prepare('UPDATE sessions SET transcript = ? WHERE id = ?').run(join(dir, '.claude/projects/p', id + '.jsonl'), id)
  }
  record()
}
const said = (id: string): string[] => chat.history(id).flatMap((e) =>
  e.type === 'prompt' ? [`> ${e.text}`] : e.type === 'assistant' ? [((e.message as { content: { text: string }[] }).content[0].text)] : [])

describe('the end of a chat (tail)', () => {
  // A transcript of `count` prompts, one minute apart, and the app's notes at the given minutes.
  const conversation = (count: number, noteMinutes: number[]): string => {
    const id = chat.create(ANY_FOLDER)
    const at = (m: number, sec = 0): string => new Date(Date.UTC(2026, 9, 7, 10, m, sec)).toISOString()
    const file = join(dir, `${id}.jsonl`)
    writeFileSync(file, Array.from({ length: count }, (_, m) => JSON.stringify({ type: 'user', uuid: `u${m}`, timestamp: at(m), message: { content: `m${m}` } }) + '\n').join(''))
    db.prepare('UPDATE sessions SET transcript = ? WHERE id = ?').run(file, id)
    noteMinutes.forEach((m, i) => db.prepare('INSERT INTO chat_events (session_id, seq, event, created_at) VALUES (?, ?, ?, ?)').run(id, i, JSON.stringify({ type: 'notice', text: `n${m}` }), at(m, 30)))
    return id
  }
  const texts = (es: Record<string, unknown>[]): unknown[] => es.map((e) => e.text)

  it('returns the last n events, notes in time order, and says whether more come before', () => {
    const id = conversation(10, [2, 8])
    expect(chat.tail(id, 3)).toEqual({ events: expect.any(Array), more: true })
    expect(texts(chat.tail(id, 3).events)).toEqual(['m8', 'n8', 'm9'])
    expect(texts(chat.tail(id, 20).events)).toEqual(['m0', 'm1', 'm2', 'n2', 'm3', 'm4', 'm5', 'm6', 'm7', 'm8', 'n8', 'm9'])
    expect(chat.tail(id, 20).more).toBe(false)
    expect(chat.tail(id, 20).events).toEqual(chat.history(id))
  })
})

describe("Signoff's copy of a chat (transcript-copies.ts)", () => {
  const copyOf = (id: string): string => join(dir, 'copies', `${id}.jsonl.gz`)
  const withTranscript = (count: number): { id: string; file: string } => {
    const id = chat.create(ANY_FOLDER)
    const file = join(dir, `${id}.jsonl`)
    writeFileSync(file, Array.from({ length: count }, (_, m) => JSON.stringify({ type: 'user', uuid: `u${m}`, timestamp: new Date(Date.UTC(2026, 9, 7, 10, m)).toISOString(), message: { content: `m${m}` } }) + '\n').join(''))
    db.prepare('UPDATE sessions SET transcript = ? WHERE id = ?').run(file, id)
    return { id, file }
  }
  const texts = (es: Record<string, unknown>[]): unknown[] => es.map((e) => e.text)
  const copies = (): TranscriptCopies => new TranscriptCopies(join(dir, 'copies'), () => true)

  it('the chat and its full history read from the copy once Claude Code deleted the original, and say so', async () => {
    const { id, file } = withTranscript(5)
    const before = chat.tail(id, 3)
    await copies().save(id, file)
    rmSync(file)
    expect(chat.tail(id, 3)).toEqual({ ...before, copy: true })
    expect(texts(chat.tail(id, 3).events)).toEqual(['m2', 'm3', 'm4'])
    expect(texts(chat.history(id))).toEqual(['m0', 'm1', 'm2', 'm3', 'm4'])
  })

  it('a chat whose transcript and copy are both gone says gone, not a blank chat', () => {
    const { id, file } = withTranscript(2)
    rmSync(file)
    expect(chat.tail(id, 3)).toEqual({ events: [], more: false, gone: 'deleted' })
    const fresh = chat.create(ANY_FOLDER) // never had a transcript: nothing to explain
    expect(chat.tail(fresh, 3)).toEqual({ events: [], more: false })
  })

  it('a copy is saved when a turn ends', async () => {
    const id = chat.create(ANY_FOLDER)
    hookRuns(id)
    chat.send(id, 'hello there')
    await until(() => !chat.status(id).busy && said(id).length === 2)
    await until(() => existsSync(copyOf(id)))
    expect(gunzipSync(readFileSync(copyOf(id))).toString()).toBe(readFileSync(join(dir, '.claude/projects/p', id + '.jsonl'), 'utf8'))
  })

  it('with the setting off, a turn end saves no copy', async () => {
    settings.keepTranscriptCopies = false
    const id = chat.create(ANY_FOLDER)
    hookRuns(id)
    chat.send(id, 'hello there')
    await until(() => !chat.status(id).busy && said(id).length === 2)
    chat.stop(id)
    await new Promise((r) => setTimeout(r, 200))
    expect(existsSync(copyOf(id))).toBe(false)
  })
})

describe('terminal chats', () => {
  it('a new chat runs claude in a terminal with --session-id; the message is typed in and the reply comes from the transcript', async () => {
    const id = chat.create(ANY_FOLDER)
    hookRuns(id)
    chat.send(id, 'hello there')
    expect(chat.status(id)).toMatchObject({ running: true, busy: true })
    await until(() => said(id).length === 2)
    expect(said(id)).toEqual(['> hello there', 'echo: hello there'])
    await until(() => !chat.status(id).busy)
    expect(argv()[0]).toEqual(['--plugin-dir', '/p', '--session-id', id, '--permission-mode', 'default'])
    expect(db.prepare('SELECT title, context_used FROM sessions WHERE id = ?').get(id)).toEqual({ title: 'hello there', context_used: 100 })
  })

  it('new and resumed chats start in the default mode from Settings; an asked-for mode wins', () => {
    settings.defaultMode = 'acceptEdits'
    const fresh = chat.create(ANY_FOLDER)
    const asked = chat.create(ANY_FOLDER, { mode: 'plan' })
    const resumed = chat.resume('11111111-1111-4111-8111-111111111111', ANY_FOLDER, 'Old chat')
    const mode = (id: string): string => (db.prepare('SELECT mode FROM sessions WHERE id = ?').get(id) as { mode: string }).mode
    expect([mode(fresh), mode(asked), mode(resumed)]).toEqual(['acceptEdits', 'plan', 'acceptEdits'])
  })

  it('a child session starts with its parent\'s autonomy', () => {
    const lead = chat.create(ANY_FOLDER)
    setAutonomy(db, lead, { mode: 'planFirst' })
    const child = chat.create(ANY_FOLDER, { parent: lead })
    const loose = chat.create(ANY_FOLDER)
    const auto = (id: string): string | null => (db.prepare('SELECT autonomy FROM sessions WHERE id = ?').get(id) as { autonomy: string | null }).autonomy
    expect([JSON.parse(auto(child)!).mode, auto(loose)]).toEqual(['planFirst', null])
  })

  it("Claude's short title replaces the first-line stand-in, but never a title you chose", async () => {
    process.env.FAKE_TITLE = 'Gift card refunds'
    onTestFinished(() => { delete process.env.FAKE_TITLE })
    const title = (id: string): string | null => (db.prepare('SELECT title FROM sessions WHERE id = ?').get(id) as { title: string | null }).title
    const a = chat.create(ANY_FOLDER)
    hookRuns(a)
    chat.send(a, 'please look at why refunds on gift cards fail for partial orders and fix it')
    expect(title(a)).toBe('please look at why refunds on gift cards fail for partial or')
    await until(() => title(a) === 'Gift card refunds')

    const b2 = chat.create(ANY_FOLDER)
    hookRuns(b2)
    chat.send(b2, 'second chat')
    db.prepare('UPDATE sessions SET title = ? WHERE id = ?').run('My own name', b2) // a rename, as the sidebar does
    await until(() => !chat.status(b2).busy)
    expect(title(b2)).toBe('My own name')
  })

  it('a menu Claude Code shows in the terminal reaches the chat as waiting, not working, and can be answered from it', async () => {
    process.env.FAKE_MENU = '1'
    onTestFinished(() => { delete process.env.FAKE_MENU })
    const id = chat.create(ANY_FOLDER)
    hookRuns(id)
    chat.send(id, 'clean up')
    await until(() => chat.status(id).menu !== null)
    expect(chat.status(id).menu).toEqual({
      question: 'Do you want to proceed?', detail: ['Bash command', 'rm -rf tmp'],
      options: ['Yes', "Yes, and don't ask again", 'No, and tell Claude what to do differently (esc)'], selected: 0
    })
    const seen = chat.status(id).menu!
    chat.choose(id, seen, 1)
    expect(chat.status(id).menu).toBeNull() // the card goes at once
    await until(() => readFileSync(log, 'utf8').includes('{"chose":1}'))
    await until(() => chat.status(id).menu === null && !chat.status(id).busy)
    expect(() => chat.choose(id, seen, 1)).toThrow('already closed')
  })

  it('no session starts once the app is quitting, though an open terminal tab asks for it again', async () => {
    const id = chat.create(ANY_FOLDER)
    chat.terminalOf(id)
    await until(() => argv().length === 1)
    chat.closeForQuit()
    expect(() => chat.terminalOf(id)).toThrow('Signoff AI is closing')
    expect(host.panes()).toEqual([])
  })

  it('the choice goes away once it is answered, also while the approved command keeps the screen busy', async () => {
    process.env.FAKE_MENU = '1'
    process.env.FAKE_SPIN_MS = '6000'
    onTestFinished(() => { delete process.env.FAKE_MENU; delete process.env.FAKE_SPIN_MS })
    const id = chat.create(ANY_FOLDER)
    hookRuns(id)
    chat.send(id, 'clean up')
    await until(() => chat.status(id).menu !== null)
    host.key(id, 'Enter') // answered in the terminal itself, so the app is not told
    const answered = Date.now()
    await until(() => chat.status(id).menu === null, 3000)
    if (OWN) expect(Date.now() - answered).toBeLessThan(300) // its screen is read while it moves (SIGNOFF-70, criterion 3)
    expect(host.screen(id).join('\n')).toContain('Running') // still at it
  }, 20_000)

  it('a click never answers the same question about another command', async () => {
    const command = join(dir, 'menu-command')
    writeFileSync(command, 'rm -rf tmp')
    process.env.FAKE_MENU = '1'
    process.env.FAKE_MENU_COMMAND_FILE = command
    onTestFinished(() => { delete process.env.FAKE_MENU; delete process.env.FAKE_MENU_COMMAND_FILE })
    const id = chat.create(ANY_FOLDER)
    hookRuns(id)
    chat.send(id, 'clean up')
    await until(() => chat.status(id).menu !== null)
    const seen = chat.status(id).menu!
    writeFileSync(command, 'rm -rf src')
    host.key(id, 'Down') // redraws: the screen now asks about src
    await until(() => host.screen(id).join('\n').includes('rm -rf src'))
    expect(() => chat.choose(id, seen, 0)).toThrow('Claude now asks something else')
    expect(readFileSync(log, 'utf8')).not.toContain('"chose"')
    expect(chat.status(id).menu?.detail).toContain('rm -rf src') // the card shows what it asks now
  })

  it('a message sent while Claude Code shows a choice is held: nothing is typed and no Enter answers the choice', async () => {
    process.env.FAKE_MENU = '1'
    onTestFinished(() => { delete process.env.FAKE_MENU })
    const id = chat.create(ANY_FOLDER)
    hookRuns(id)
    chat.send(id, 'clean up')
    await until(() => chat.status(id).menu !== null)
    const enters = (): number => readFileSync(log, 'utf8').split('{"key":"enter"}').length - 1
    expect(enters()).toBe(1)
    chat.send(id, 'no, stop')
    // Well past the quiet time and the Enter delay: before the fix the text was typed and Enter chose "Yes" (option 0).
    await new Promise((r) => setTimeout(r, 2500))
    expect(readFileSync(log, 'utf8')).not.toContain('"chose"')
    expect(chat.history(id).filter((e) => e.type === 'notice').map((e) => e.text)).toEqual(['Claude Code is asking a question in its terminal. Answer it first (its card here, or the Terminal button); your message is sent after that.'])
    // Answered by the user: the held message goes in after it.
    chat.choose(id, chat.status(id).menu!, 2)
    await until(() => readFileSync(log, 'utf8').includes('{"chose":2}'))
    await until(() => enters() === 2)
    await until(() => chat.history(id).some((e) => e.type === 'prompt' && e.text === 'no, stop'))
  }, 20_000)

  it('picking a mode presses ⇧Tab until the footer shows it; model and effort are kept on the session', async () => {
    const id = chat.create(ANY_FOLDER)
    hookRuns(id)
    chat.send(id, 'hi')
    await until(() => !chat.status(id).busy)
    const row = (): unknown => db.prepare('SELECT mode, model, effort FROM sessions WHERE id = ?').get(id)
    await chat.setMode(id, 'plan')
    expect((row() as { mode: string }).mode).toBe('plan')
    // The fake has no Auto in its cycle, like a model without it: a clear error instead of pressing forever.
    await expect(chat.setMode(id, 'auto')).rejects.toThrow('Claude Code did not switch to that mode')
    chat.command(id, '/model sonnet')
    chat.command(id, '/effort high')
    expect(row()).toMatchObject({ model: 'sonnet', effort: 'high' })
  })

  it('a session started from a team setup records it', () => {
    const id = chat.create(ANY_FOLDER, { workflow: 'implement-review' })
    expect(db.prepare('SELECT workflow, via FROM sessions WHERE id = ?').get(id)).toEqual({ workflow: 'implement-review', via: 'chat' })
  })

  it('an approved split starts one terminal session per kept piece: implementers in their own worktree, each told its piece', async () => {
    mkdirSync(join(dir, 'repo'))
    const repo = realpathSync(join(dir, 'repo')) // git reports /private/var..., not /var...
    const g = (...a: string[]): string => execFileSync('git', a, { cwd: repo, env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' } }).toString().trim()
    g('init', '-q', '-b', 'KA-1-pay'); g('commit', '-q', '--allow-empty', '-m', 'start')
    const lead = chat.create(repo, { workflow: 'parallel', ticket: 'KA-1' })
    const d = proposeSplit(db, { session: lead, ticket: 'KA-1', number: 'D1', pieces: [{ title: 'API', task: 'add the endpoint' }, { title: 'UI', task: 'add the form' }] })
    // A second start while the first is still running (a double click) is refused, not run twice.
    const teams = new Teams(db, chat)
    const first = teams.start(d, [0, 2])
    await expect(teams.start(d, [0, 2])).rejects.toThrow(`${d} is already starting`)
    const kids = await first
    expect(db.prepare('SELECT title, role, cwd, branch, base_branch FROM sessions WHERE parent_id = ? ORDER BY title').all(lead)).toEqual([
      { title: 'API', role: 'implementer', cwd: join(dirname(repo), 'worktrees/repo/KA-1-pay-api'), branch: 'KA-1-pay-api', base_branch: 'KA-1-pay' },
      { title: 'reviewer', role: 'reviewer', cwd: repo, branch: 'KA-1-pay', base_branch: null }
    ])
    expect(g('worktree', 'list', '--porcelain').match(/^branch refs\/heads\/.+$/gm)).toEqual(['branch refs/heads/KA-1-pay', 'branch refs/heads/KA-1-pay-api'])
    expect((db.prepare('SELECT answer FROM decisions WHERE id = ?').get(d) as { answer: string }).answer).toBe(`Started 2:\n- implementer "API": session ${kids[0]}\n- reviewer "reviewer": session ${kids[1]}`)
    for (const k of kids) hookRuns(k)
    await until(() => said(kids[0]).length === 2)
    expect(said(kids[0])[0]).toBe('> Your piece: API\n\nadd the endpoint')
  })

  it('an idle session is suspended (not while shown or busy), says so, and resumes with --resume on the next message', async () => {
    const id = chat.create(ANY_FOLDER)
    hookRuns(id)
    chat.send(id, 'hi')
    await until(() => !chat.status(id).busy && said(id).length === 2)
    const later = Date.now() + 21 * 60_000
    expect(chat.suspendIdle([], 20, id, later)).toEqual([])
    expect(chat.suspendIdle([], 20, null, Date.now())).toEqual([])
    expect(chat.suspendIdle([], 20, null, later)).toEqual([id])
    expect(chat.status(id).running).toBe(false)
    expect(host.has(id)).toBe(false)
    expect(chat.history(id).filter((e) => e.type === 'notice').map((e) => e.text)).toEqual(['Suspended after 20 min idle, to free memory. Send a message to resume it.'])
    chat.send(id, 'back')
    await until(() => said(id).length === 4)
    expect(argv()[1]).toEqual(['--plugin-dir', '/p', '--resume', id, '--permission-mode', 'default'])
  })

  it('a team of reads-only roles starts in a folder that is not a git repo; a role that edits still needs one (SIGNOFF-40-TEAMS)', async () => {
    mkdirSync(join(dir, 'plain'))
    const plain = realpathSync(join(dir, 'plain'))
    saveWorkflow(db, { id: 'oncall', name: 'Oncall', description: '', team: [{ role: 'investigator', count: null, does: 'Reads prod', readsOnly: true }, { role: 'fixer', count: null, does: 'Writes the fix' }] })
    const lead = chat.create(plain, { workflow: 'oncall', ticket: 'ONCALL' })
    const teams = new Teams(db, chat)
    const fix = proposeSplit(db, { session: lead, ticket: 'ONCALL', number: 'D1', pieces: [{ title: 'Patch', task: 'fix it' }], role: 'fixer' })
    await expect(teams.start(fix, [0])).rejects.toThrow(`${plain} is not a git repository; "Patch" edit code and need their own worktrees (mark a role reads only in its team setup if it does not edit)`)
    const d = proposeSplit(db, { session: lead, ticket: 'ONCALL', number: 'D2', pieces: [{ title: 'CAMS 4xx', task: 'find the cause' }] })
    await teams.start(d, [0])
    expect(db.prepare('SELECT title, role, cwd, branch, base_branch FROM sessions WHERE parent_id = ?').all(lead)).toEqual([
      { title: 'CAMS 4xx', role: 'investigator', cwd: plain, branch: null, base_branch: null }
    ])
  })

  it('Suspend from the Background view: refused while a turn runs, then stops the session with a notice', async () => {
    const id = chat.create(ANY_FOLDER)
    hookRuns(id)
    expect(() => chat.suspend(id)).toThrow('this session is not running in the app')
    chat.send(id, 'hi')
    expect(() => chat.suspend(id)).toThrow('a turn is running; suspend it once it is done')
    await until(() => !chat.status(id).busy && said(id).length === 2)
    chat.suspend(id)
    expect(chat.status(id).running).toBe(false)
    expect(chat.history(id).filter((e) => e.type === 'notice').map((e) => e.text)).toEqual(['Suspended from the Background view, to free memory. Send a message to resume it.'])
  })

  it('a board message for an idle session is typed in once', async () => {
    const id = chat.create(ANY_FOLDER)
    hookRuns(id)
    chat.send(id, 'hi')
    await until(() => !chat.status(id).busy && said(id).length === 2)
    queueMessage(db, id, 'implementer done', 'session x')
    await until(() => said(id).length === 4)
    expect(said(id)[2]).toBe('> Message from the decision board (session x):\nimplementer done')
    expect(db.prepare('SELECT delivered_at IS NOT NULL AS d, via FROM messages').all()).toEqual([{ d: 1, via: 'terminal' }])
    // Marked submitted once the input box is empty after Enter.
    await until(() => (db.prepare('SELECT submitted_at FROM messages').get() as { submitted_at: string | null }).submitted_at !== null)
  })

  it('without a fast timer: a board message reaches an idle chat through the store watch, well before the safety poll', async () => {
    const id = chat.create(ANY_FOLDER)
    hookRuns(id)
    chat.send(id, 'hi')
    await until(() => !chat.status(id).busy && said(id).length === 2)
    const queued = Date.now()
    queueMessage(db, id, 'reviewer done', 'session y')
    await until(() => said(id).length === 4)
    expect(Date.now() - queued).toBeLessThan(CHAT_SAFETY_POLL_MS / 2)
    expect(CHAT_SAFETY_POLL_MS).toBeGreaterThanOrEqual(10_000)
  })

  it('the safety check delivers and reads what the watchers missed', async () => {
    const id = chat.create(ANY_FOLDER)
    hookRuns(id)
    chat.send(id, 'hi')
    await until(() => !chat.status(id).busy && said(id).length === 2)
    await new Promise((r) => setTimeout(r, 1500)) // the screen settles; no later output can deliver it
    // As if the store watch had failed: no store change reaches the chat.
    ;(chat as unknown as { offStore: () => void }).offStore()
    queueMessage(db, id, 'missed by the watch', 'session z')
    await new Promise((r) => setTimeout(r, 1000))
    expect(said(id)).toHaveLength(2)
    ;(chat as unknown as { safetyCheck: () => void }).safetyCheck()
    await until(() => said(id).length === 4)
    expect(said(id)[2]).toBe('> Message from the decision board (session z):\nmissed by the watch')
  })

  it('a chat that ends is marked idle, so its last hook status does not stay "working"', async () => {
    const id = chat.create(ANY_FOLDER)
    hookRuns(id)
    chat.send(id, 'hi')
    await until(() => !chat.status(id).busy)
    db.prepare("INSERT OR REPLACE INTO session_activity (session_id, status, detail, since, updated_at, at_ms) VALUES (?, 'working', 'Bash: ls', 't', 't', 1)").run(id)
    chat.stop(id)
    expect(db.prepare('SELECT status, detail FROM session_activity WHERE session_id = ?').get(id)).toEqual({ status: 'idle', detail: null })
  })

  it('your answer for a session that is not running starts it, is typed in, and is marked submitted', async () => {
    const id = chat.create(ANY_FOLDER)
    postDecision(db, { ticket: 'KA-1', number: 'D1', session: id, question: 'Retry?' })
    expect(answerFromBoard(db, 'KA-1/D1', 'Yes, 3 times')).toBe(id)
    expect(chat.status(id).running).toBe(false)
    expect(chat.wake(id)).toBe('started')
    hookRuns(id)
    await until(() => said(id).length === 2)
    expect(said(id)[0]).toBe('> Message from the decision board (board):\nThe user answered KA-1/D1 ("Retry?"): Yes, 3 times\nAct on it now, then: signoff ack --ticket KA-1 --id D1')
    await until(() => (db.prepare('SELECT submitted_at FROM messages').get() as { submitted_at: string | null }).submitted_at !== null)
    expect(db.prepare('SELECT decision_id, via, failed FROM messages').get()).toEqual({ decision_id: 'KA-1/D1', via: 'terminal', failed: null })
    expect(chat.wake(id)).toBe('running')
  })

  it('a team child whose worktree folder is gone is not started anywhere: no claude in $HOME, folder and transcript kept', () => {
    mkdirSync(join(dir, 'repo'))
    const repo = realpathSync(join(dir, 'repo'))
    const g = (...a: string[]): string => execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...a], { cwd: repo, encoding: 'utf8' }).trim()
    g('init', '-q', '-b', 'main'); g('commit', '-q', '--allow-empty', '-m', 'start')
    const wt = join(repo, '.claude/worktrees/ka-1-api')
    g('worktree', 'add', '-q', '-b', 'ka-1-api', wt, 'main')
    const lead = chat.create(repo)
    const child = chat.create(wt, { parent: lead })
    hookRuns(child)
    const before = db.prepare('SELECT cwd, transcript FROM sessions WHERE id = ?').get(child)
    g('worktree', 'remove', wt)
    expect(() => chat.send(child, 'carry on')).toThrow(`This session's folder is gone: ${wt}. Restore it or pick a folder.`)
    expect(() => chat.restart(child)).toThrow(`This session's folder is gone: ${wt}.`)
    expect([argv(), host.has(child), chat.status(child).running]).toEqual([[], false, false])
    expect(db.prepare('SELECT cwd, transcript FROM sessions WHERE id = ?').get(child)).toEqual(before)
  })

  it('a session that moved its work to another folder still starts in the folder it was opened in', async () => {
    const [opened, inside] = [folderFor('opened-'), folderFor('inside-')]
    const id = chat.create(opened, {})
    touchSession(db, id, { cwd: inside }) // as signoff register --cwd does
    const start = vi.spyOn(host, 'start')
    chat.send(id, 'go on')
    expect(start.mock.calls.map(([, o]) => o.cwd)).toEqual([opened])
    expect(db.prepare('SELECT cwd, start_cwd FROM sessions WHERE id = ?').get(id)).toEqual({ cwd: inside, start_cwd: opened })
  })

  it('a removed session is not started again: no terminal, and a board message waits', () => {
    const id = chat.create(ANY_FOLDER)
    setRemoved(db, id, true)
    expect(() => chat.terminalOf(id)).toThrow('this session is removed; restore it to start it again')
    expect(chat.wake(id)).toBe('turn-end')
    expect(chat.status(id).running).toBe(false)
  })

  it('a session started in a Terminal window (through the wrapper) is used from the chat as is, and keeps running when the app quits', async () => {
    const id = 'from-terminal'
    db.prepare("INSERT INTO sessions (id, state, cwd, via, started_at, updated_at) VALUES (?, 'working', ?, NULL, 't', 't')").run(id, ANY_FOLDER)
    host.start('claude-x', { cwd: ANY_FOLDER, command: ['claude', '--session-id', id], env: { DECISION_IDE_TMUX: 'claude-x' }, unset: [], cols: 100, rows: 30 })
    db.prepare("UPDATE sessions SET tmux = 'claude-x' WHERE id = ?").run(id)
    hookRuns(id)
    chat.send(id, 'from the app')
    await until(() => said(id).length === 2)
    expect(said(id)).toEqual(['> from the app', 'echo: from the app'])
    expect(argv()).toHaveLength(1) // no second claude was started
    expect(chat.attachCommand(id).args.at(-1)).toBe(OWN ? 'claude-x' : '=claude-x')
    chat.stopAll()
    expect(host.has('claude-x')).toBe(true)
  })

  it('resuming an earlier conversation makes it a session that starts with claude --resume', async () => {
    const id = 'earlier-1'
    mkdirSync(join(dir, '.claude/projects/p'), { recursive: true })
    writeFileSync(join(dir, '.claude/projects/p', `${id}.jsonl`), JSON.stringify({ type: 'user', uuid: 'u0', timestamp: new Date().toISOString(), message: { content: 'old question' } }) + '\n')
    expect(chat.resume(id, ANY_FOLDER, 'old question')).toBe(id)
    expect(db.prepare('SELECT via, cwd, title FROM sessions WHERE id = ?').get(id)).toEqual({ via: 'chat', cwd: ANY_FOLDER, title: 'old question' })
    chat.send(id, 'and now?')
    await until(() => argv().length === 1)
    expect(argv()[0].slice(2, 4)).toEqual(['--resume', id])
  })

  it('opening the chat again resumes the saved conversation', async () => {
    const id = chat.create(ANY_FOLDER)
    hookRuns(id)
    chat.send(id, 'one')
    await until(() => said(id).length === 2)
    chat.stop(id)
    chat.send(id, 'two')
    await until(() => said(id).length === 4)
    expect(argv().at(-1)!.slice(2, 4)).toEqual(['--resume', id])
    expect(said(id)).toEqual(['> one', 'echo: one', '> two', 'echo: two'])
  })

  it("a note recorded before the first message does not make a new chat try to resume", async () => {
    const first = chat.create(ANY_FOLDER, { ticket: 'KA-1' })
    const created = new Promise<string>((resolve) => chat.onStatus((st) => st.session !== first && resolve(st.session)))
    // Another ticket asks first and sends nothing; choosing "new" starts the chat.
    expect(chat.routeAndSend(first, 'now look at KA-2', ANY_FOLDER)).toEqual({ session: first, ask: { key: 'KA-2', current: 'KA-1', existing: null } })
    const r = chat.routeAndSend(first, 'now look at KA-2', ANY_FOLDER, [], 'new')
    hookRuns(await created)
    await until(() => said(r.session!).length === 2)
    expect(argv().at(-1)).toEqual(expect.arrayContaining(['--session-id', r.session]))
    expect(chat.history(r.session!)[0]).toMatchObject({ type: 'notice', text: 'You started a new chat for KA-2 (from the KA-1 chat).' })
  })

  it('Shift+Tab cycles the mode in the terminal and the mode is read back; Esc reaches the terminal', async () => {
    const id = chat.create(ANY_FOLDER)
    hookRuns(id)
    chat.send(id, 'hi')
    await until(() => said(id).length === 2)
    chat.cycleMode(id)
    await until(() => (db.prepare('SELECT mode FROM sessions WHERE id = ?').get(id) as { mode: string }).mode === 'acceptEdits')
    chat.interrupt(id)
    await until(() => logged().some((x) => (x as { key?: string }).key === 'esc'))
    expect(() => chat.command(id, '/model sonnet; rm -rf ~')).toThrow('not a command the chat sends for you')
  })

  it('the mode shown is the one on Claude Code\'s screen, not the one asked for', async () => {
    const id = chat.create(ANY_FOLDER, { mode: 'auto' })
    hookRuns(id)
    chat.send(id, 'hi') // starts the terminal; the fake has no auto mode, like Claude Code on a model without it
    await until(() => (db.prepare('SELECT mode FROM sessions WHERE id = ?').get(id) as { mode: string }).mode === 'default')
    const said = (): number => chat.history(id).filter((e) => e.type === 'notice' && String(e.text).startsWith('Auto mode is not available')).length
    expect(said()).toBe(1) // one line in the chat, once
  })

  it("tells whether Claude Code's input box still holds text (an unsubmitted paste), ignoring an empty prompt", () => {
    const rule = '─'.repeat(40)
    const screen = (...box: string[]): string[] => ['⏺ done', rule, ...box, rule, '  ⏵⏵ auto mode on (shift+tab to cycle)']
    expect(inputHasText(screen('❯ '))).toBe(false)
    expect(inputHasText(screen('❯   def parse_origin_host', '  end', '  What are these changes ?'))).toBe(true)
    expect(inputHasText(['no rules on this screen'])).toBe(false)
  })

  it("reads the mode from the footer lines Claude Code draws, and nothing when a dialog covers them", () => {
    const rule = '─'.repeat(40)
    const at = (footer: string): string[] => ['⏺ done', '', rule, '❯ ', rule, `  ${footer} · ← for agents`, '', '']
    expect(footerMode(at('⏸ manual mode on · ? for shortcuts'))).toBe('default')
    expect(footerMode(at('⏵⏵ accept edits on (shift+tab to cycle)'))).toBe('acceptEdits')
    expect(footerMode(at('⏸ plan mode on (shift+tab to cycle)'))).toBe('plan')
    expect(footerMode(at('⏵⏵ auto mode on (shift+tab to cycle)'))).toBe('auto')
    expect(footerMode(['⏸ manual mode on', 'Do you want to proceed?', '❯ 1. Yes', '  2. No', 'Esc to cancel · Tab to amend'])).toBeNull()
  })

  it('waits for the folder trust question to be answered before typing', async () => {
    process.env.FAKE_TRUST = '1'
    const id = chat.create(ANY_FOLDER)
    chat.send(id, 'after trust')
    await until(() => chat.history(id).some((e) => e.type === 'notice'))
    expect(said(id)).toEqual([])
    terms.write(chat.status(id).terminal!, '\r') // the user answers in the terminal
    hookRuns(id) // Claude Code runs the startup hook once the folder is trusted
    await until(() => said(id).length === 2)
    expect(said(id)).toEqual(['> after trust', 'echo: after trust'])
  })

  it('the folder trust question asks once: as its card when the screen shows a menu, with no extra line in the chat', async () => {
    process.env.FAKE_TRUST = 'menu'
    const id = chat.create(ANY_FOLDER)
    chat.send(id, 'after trust')
    await until(() => !!chat.status(id).menu)
    expect(chat.status(id).menu!.options).toEqual(['Yes, I trust this folder', 'No, exit'])
    expect(chat.history(id).filter((e) => e.type === 'notice')).toEqual([])
    expect(said(id)).toEqual([])
  })

  it('pasted images are saved to files and their paths go into the message', async () => {
    const id = chat.create(ANY_FOLDER)
    hookRuns(id)
    expect(() => chat.send(id, 'x', [{ mediaType: 'application/pdf' as never, data: 'AA' }])).toThrow('images can be PNG, JPEG, GIF or WebP, not application/pdf')
    chat.send(id, 'what is this', [{ mediaType: 'image/png', data: 'iVBORw0KGgo=' }])
    await until(() => said(id).length === 2)
    const prompt = said(id)[0]
    const path = /\[image: (.+\.png)\]/.exec(prompt)![1]
    expect(prompt.startsWith('> what is this')).toBe(true)
    expect(existsSync(path)).toBe(true)
  })

  it('attached files go into the message as their path; a missing file is refused', async () => {
    const id = chat.create(ANY_FOLDER)
    hookRuns(id)
    const file = join(mkdtempSync(join(tmpdir(), 'attach-')), 'notes.txt')
    writeFileSync(file, 'hi')
    expect(() => chat.send(id, 'x', [], ['/no/such/file.txt'])).toThrow('/no/such/file.txt no longer exists')
    chat.send(id, 'read this', [], [file])
    await until(() => said(id).length === 2)
    expect(said(id)[0]).toBe(`> read this\n[file: ${file}]`)
  })

  it('a handoff starts a fresh chat with the note from the board', async () => {
    const id = chat.create(ANY_FOLDER, { ticket: 'KA-1' })
    hookRuns(id)
    chat.send(id, 'first')
    await until(() => !chat.status(id).busy && said(id).length === 2)
    const created = new Promise<string>((resolve) => chat.onStatus((st) => st.session !== id && st.running && resolve(st.session)))
    const to = await chat.handoff(id, 'manual')
    hookRuns(await created)
    await until(() => said(to).length === 2)
    expect(said(to)[0]).toContain('You are continuing the work of the chat')
    expect(db.prepare('SELECT parent_id, title FROM sessions WHERE id = ?').get(to)).toEqual({ parent_id: id, title: 'first (cont.)' })
    expect(chat.status(id).running).toBe(false)
  })
})

describe('round B: watchdog, checked delivery, mode from hooks, keeping sessions on quit', () => {
  const NOT_TAKEN_IN = 'Your message was typed into the terminal, but Claude Code did not take it in. Press Enter to send it, open the terminal, or send it again.'
  const activity = (id: string): unknown => readActivity(db).find((a) => a.session_id === id)
  const notices = (id: string): string[] => chat.history(id).filter((e) => e.type === 'notice' || e.type === 'error').map((e) => String(e.text))
  const transcriptHas = (id: string, text: string): boolean => {
    const f = join(dir, '.claude/projects/p', id + '.jsonl')
    return existsSync(f) && readFileSync(f, 'utf8').includes(text)
  }
  const claudePid = (id: string): number => host.panes().find((p) => p.name === id)!.pid
  const screenReads = (): { count: number } => {
    const n = { count: 0 }
    const read = host.screenWithoutDim.bind(host)
    host.screenWithoutDim = (name: string) => { n.count++; return read(name) }
    return n
  }
  const ready = async (id: string): Promise<void> => {
    hookRuns(id)
    chat.send(id, 'hi')
    await until(() => !chat.status(id).busy && said(id).length === 2)
  }

  it('a message counts as delivered when its UserPromptSubmit hook reports it: no screen read', async () => {
    const id = chat.create(ANY_FOLDER)
    await ready(id)
    recordActivity(db, id, { status: 'done', detail: null }, Date.now()) // hooks report for this session
    const reads = screenReads()
    queueMessage(db, id, 'reviewer done', 'session y')
    await until(() => transcriptHas(id, 'reviewer done'))
    // What the plugin's hook does when Claude Code takes the prompt in.
    runActivityHook(db, 'UserPromptSubmit', JSON.stringify({ session_id: id, prompt: 'Message from the decision board (session y):\nreviewer done' }), Date.now())
    await until(() => (db.prepare('SELECT submitted_at FROM messages').get() as { submitted_at: string | null }).submitted_at !== null, 3000)
    expect(reads.count).toBe(0)
  })

  it('no hook and no transcript line within the timeout: the screen decides, as before', async () => {
    process.env.FAKE_SILENT = '1'
    onTestFinished(() => { delete process.env.FAKE_SILENT })
    const id = chat.create(ANY_FOLDER)
    hookRuns(id)
    chat.terminalOf(id)
    recordActivity(db, id, { status: 'done', detail: null }, Date.now())
    ;(chat as unknown as { deliveryHookMs: number }).deliveryHookMs = 300
    const reads = screenReads()
    queueMessage(db, id, 'no hook for this one', 'session y')
    await until(() => (db.prepare('SELECT submitted_at FROM messages').get() as { submitted_at: string | null }).submitted_at !== null)
    expect(reads.count).toBe(1)
  })

  it('text still in the input box after three Enters: not delivered, said plainly in the chat', async () => {
    process.env.FAKE_DEAF = '1'
    onTestFinished(() => { delete process.env.FAKE_DEAF })
    const id = chat.create(ANY_FOLDER)
    hookRuns(id)
    ;(chat as unknown as { deliveryHookMs: number }).deliveryHookMs = 300 // hooks report for this run (SessionStart)
    chat.send(id, 'are you there')
    await until(() => notices(id).length > 0, 10_000)
    expect(notices(id)).toEqual([NOT_TAKEN_IN])
    expect(logged().filter((x) => (x as { key?: string }).key === 'enter')).toHaveLength(3)
    expect(chat.status(id)).toMatchObject({ busy: false, sending: false })
  }, 15_000)

  it('Press Enter on the "not taken in" note presses Enter in the terminal, and the message goes in', async () => {
    process.env.FAKE_DEAF = '1'
    process.env.FAKE_DEAF_ENTERS = '3' // like a paste Claude Code is slow to take in
    onTestFinished(() => { delete process.env.FAKE_DEAF; delete process.env.FAKE_DEAF_ENTERS })
    const id = chat.create(ANY_FOLDER)
    ;(chat as unknown as { deliveryHookMs: number }).deliveryHookMs = 300
    chat.send(id, 'are you there')
    await until(() => notices(id).length > 0, 10_000)
    expect(chat.history(id).at(-1)).toMatchObject({ type: 'error', undelivered: true, text: NOT_TAKEN_IN })
    chat.pressEnter(id)
    await until(() => said(id).length === 2)
    expect(said(id)).toEqual(['> are you there', 'echo: are you there'])
    expect(logged().filter((x) => (x as { key?: string }).key === 'enter')).toHaveLength(4)
    expect(() => chat.pressEnter(id)).toThrow('no message is waiting in the terminal; open the terminal to check')
  }, 15_000)

  it('a restarted session is typed into only after this run is ready: nothing lost while the resumed conversation loads, one Enter', async () => {
    const id = chat.create(ANY_FOLDER)
    chat.send(id, 'one')
    await until(() => said(id).length === 2)
    chat.stop(id) // the earlier run leaves its transcript path and an activity row
    process.env.FAKE_LOAD_MS = '2500'
    onTestFinished(() => { delete process.env.FAKE_LOAD_MS })
    chat.send(id, 'two')
    await until(() => said(id).length === 4, 9000)
    expect(said(id)).toEqual(['> one', 'echo: one', '> two', 'echo: two'])
    expect(logged().filter((x) => 'lost' in (x as object))).toEqual([])
    expect(logged().filter((x) => (x as { key?: string }).key === 'enter')).toHaveLength(2) // one per message
  }, 15_000)

  it('the chat says "sending" until Claude Code takes the message in, then "working"', async () => {
    const id = chat.create(ANY_FOLDER)
    chat.send(id, 'one')
    await until(() => said(id).length === 2 && !chat.status(id).busy)
    chat.stop(id)
    process.env.FAKE_LOAD_MS = '1500'
    onTestFinished(() => { delete process.env.FAKE_LOAD_MS })
    const seen: string[] = []
    chat.onStatus((st) => st.session === id && seen.push(st.sending ? 'sending' : st.busy ? 'working' : 'idle'))
    chat.send(id, 'two')
    expect(chat.status(id)).toMatchObject({ busy: true, sending: true })
    await until(() => said(id).length === 4 && !chat.status(id).busy)
    const steps = seen.filter((x, i) => x !== seen[i - 1])
    expect(steps.slice(steps.indexOf('sending'))).toEqual(['sending', 'working', 'idle'])
  }, 15_000)

  it('the mode the hooks report is kept on the session; a mode outside the four is not', async () => {
    const id = chat.create(ANY_FOLDER)
    await ready(id)
    await new Promise((r) => setTimeout(r, 1200)) // the screen settles after the reply, and its footer names a mode too
    runActivityHook(db, 'PostToolUse', JSON.stringify({ session_id: id, permission_mode: 'plan' }), Date.now())
    const mode = (): string => (db.prepare('SELECT mode FROM sessions WHERE id = ?').get(id) as { mode: string }).mode
    await until(() => mode() === 'plan')
    runActivityHook(db, 'Stop', JSON.stringify({ session_id: id, permission_mode: 'bypassPermissions' }), Date.now() + 1)
    await new Promise((r) => setTimeout(r, 400))
    expect(mode()).toBe('plan')
  })

  it('a turn that ends with StopFailure is no longer busy, though the transcript shows no turn end', async () => {
    process.env.FAKE_MENU = '1'
    onTestFinished(() => { delete process.env.FAKE_MENU })
    const id = chat.create(ANY_FOLDER)
    hookRuns(id)
    chat.send(id, 'clean up')
    await until(() => chat.status(id).menu !== null)
    await new Promise((r) => setTimeout(r, 1000)) // its delivery check is done
    expect(chat.status(id).busy).toBe(true)
    runActivityHook(db, 'StopFailure', JSON.stringify({ session_id: id }), Date.now())
    await until(() => !chat.status(id).busy)
  })

  it('Claude dies without SessionEnd: crashed, said in the chat; Resume starts it again with --resume', async () => {
    const id = chat.create(ANY_FOLDER)
    await ready(id)
    recordActivity(db, id, { status: 'working', detail: 'Bash: ls' }, Date.now())
    process.kill(claudePid(id), 'SIGKILL')
    await until(() => !chat.status(id).running)
    expect(activity(id)).toMatchObject({ status: 'crashed', detail: 'Claude Code ended without closing the session; it may have crashed' })
    expect(notices(id)).toEqual(['Claude Code ended unexpectedly. Resume it from the sidebar; the conversation is saved.'])
    chat.restart(id)
    expect(chat.status(id).running).toBe(true)
    expect(activity(id)).toMatchObject({ status: 'idle' })
    await until(() => argv().length === 2)
    expect(argv()[1]).toEqual(['--plugin-dir', '/p', '--resume', id, '--permission-mode', 'default'])
  })

  it('a session that ended after its SessionEnd hook is idle, not crashed; the 30 s poll finds an end its view missed', async () => {
    const quit = chat.create(ANY_FOLDER)
    await ready(quit)
    runActivityHook(db, 'SessionEnd', JSON.stringify({ session_id: quit, reason: 'prompt_input_exit' }), Date.now())
    const gone = chat.create(ANY_FOLDER)
    await ready(gone)
    recordActivity(db, gone, { status: 'done', detail: null }, Date.now())
    host.stop(quit)
    host.stop(gone)
    // Before either view reports its exit: the poll sees both gone.
    ;(chat as unknown as { checkEnded: () => void }).checkEnded()
    expect([chat.status(quit).running, chat.status(gone).running]).toEqual([false, false])
    expect([(activity(quit) as { status: string }).status, (activity(gone) as { status: string }).status]).toEqual(['idle', 'crashed'])
    expect(notices(quit)).toEqual([])
  })

  it('hung: working with no hook, no transcript write and no CPU for 10 min is marked stuck; Resume stops and resumes it', async () => {
    const id = chat.create(ANY_FOLDER)
    await ready(id)
    const started = Date.now()
    recordActivity(db, id, { status: 'working', detail: 'WebFetch: x' }, started)
    const later = started + STUCK_AFTER_MS + 60_000
    const ps = (cpu: number): Row[] => [{ pid: claudePid(id), ppid: 1, cpu, rss: 1, mem: 1, etime: '10:00', command: 'claude' }]
    expect(chat.checkStuck(ps(0), started + 60_000)).toEqual([]) // too soon
    expect(chat.checkStuck(ps(12), later)).toEqual([]) // still computing
    expect(chat.anyWorkingFor(STUCK_AFTER_MS, later)).toBe(true)
    expect(chat.checkStuck(ps(0), later)).toEqual([id])
    expect(activity(id)).toMatchObject({ status: 'stuck', detail: 'No progress for 10 min: no tool calls, no new output and no CPU use' })
    const before = claudePid(id)
    chat.restart(id)
    await until(() => argv().length === 2)
    expect(argv()[1]).toContain('--resume')
    expect(claudePid(id)).not.toBe(before)
  })

  // SIGNOFF-61, Restart background sessions: after an update the tmux server still belongs to the old app.
  it('restartHosted lists what runs, ends the server, and starts each session again with its conversation on a new one', async () => {
    const a = chat.create(ANY_FOLDER)
    const b2 = chat.create(ANY_FOLDER)
    await ready(a)
    await ready(b2)
    recordActivity(db, b2, { status: 'working', detail: 'Bash: npm test' }, Date.now())
    db.prepare("INSERT INTO sessions (id, state, cwd, tmux, started_at, updated_at) VALUES ('from-terminal', 'working', ?, 'claude-1', 't', 't')").run(ANY_FOLDER)
    host.start('claude-1', { cwd: ANY_FOLDER, command: ['sleep', '30'], env: {}, unset: [], cols: 80, rows: 20 })
    host.start('stray', { cwd: ANY_FOLDER, command: ['sleep', '30'], env: {}, unset: [], cols: 80, rows: 20 })
    const byName = (): Record<string, unknown> => Object.fromEntries(chat.hosted().map((h) => [h.name, { id: h.id, working: h.working, inTerminal: h.inTerminal }]))
    expect(byName()).toEqual({
      [a]: { id: a, working: false, inTerminal: false }, [b2]: { id: b2, working: true, inTerminal: false },
      'claude-1': { id: 'from-terminal', working: false, inTerminal: true }, stray: { id: null, working: false, inTerminal: true }
    })
    const pids = [claudePid(a), claudePid(b2)]
    const started = host.serverStartedAt()!
    await new Promise((r) => setTimeout(r, 1100)) // tmux tells its start time in whole seconds
    const done = chat.restartHosted()
    expect(done.failed).toEqual([{ session: 'stray', why: 'no session on the board points at it' }])
    expect(done.restarted).toHaveLength(3)
    expect(host.serverStartedAt()!).toBeGreaterThan(started)
    // Each runs again under its own id (the Terminal one too: it continues in the app), resumed.
    expect(host.panes().map((p) => p.name).sort()).toEqual([a, b2, 'from-terminal'].sort())
    expect([chat.status(a).running, chat.status(b2).running, claudePid(a) !== pids[0], claudePid(b2) !== pids[1]]).toEqual([true, true, true, true])
    await until(() => argv().filter((x) => x.includes('--resume')).length >= 2)
    // Nothing runs: nothing to do.
    chat.stopAll()
    host.stopServer()
    expect([chat.hosted(), chat.restartHosted()]).toEqual([[], { restarted: [], failed: [] }])
  }, 30_000) // two sessions start, a second passes for tmux's clock, three start again: over the default 5 s on a busy Mac

  it('on quit, sessions stop by default; kept running when Settings says so, and attached again at the next start', async () => {
    const stopped = chat.create(ANY_FOLDER)
    await ready(stopped)
    chat.closeForQuit()
    expect(host.has(stopped)).toBe(false)

    chat = new ChatManager(db, () => ({ args: ['--plugin-dir', '/p'], env: { DECISION_IDE_DB: 'x' }, decide: '/bin/decide' }), { mayStart: () => {}, settings: () => settings, files: () => ['a.rb'], attachments: join(dir, 'att'), host, copies: new TranscriptCopies(join(dir, 'copies'), () => settings.keepTranscriptCopies), ...agyDeps(db) }, terms)
    settings.keepSessionsOnQuit = true
    const kept = chat.create(ANY_FOLDER)
    await ready(kept)
    chat.closeForQuit()
    expect([host.has(kept), chat.status(kept).running]).toEqual([true, false])

    chat = new ChatManager(db, () => ({ args: ['--plugin-dir', '/p'], env: { DECISION_IDE_DB: 'x' }, decide: '/bin/decide' }), { mayStart: () => {}, settings: () => settings, files: () => ['a.rb'], attachments: join(dir, 'att'), host, copies: new TranscriptCopies(join(dir, 'copies'), () => settings.keepTranscriptCopies), ...agyDeps(db) }, terms)
    expect(chat.reattachKept()).toEqual([kept])
    expect(chat.status(kept)).toMatchObject({ running: true, busy: false })
    expect(argv().filter((a) => a.includes(kept))).toHaveLength(1) // attached, not started again
    chat.send(kept, 'still there?')
    await until(() => said(kept).length === 4)
    expect(said(kept)[3]).toBe('echo: still there?')
  })
})

