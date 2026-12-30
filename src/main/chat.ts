// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { basename, dirname, join } from '../shared/path'
import { defineCheck } from './checks'
import { randomUUID } from 'crypto'
import { existsSync, mkdirSync, statSync, watch, writeFileSync, type FSWatcher } from 'fs'
import * as b from '../shared/board'
import { needFolder } from '../shared/session-folder'
import { indexChatEvent } from '../shared/memory'
import { bloated, BLOATED_MINUTES, idleVerdict, runningShells } from './idle'
import { agyBin, AgyEngine, isAgy, type RunCli } from './agy'
import type { ApprovalDesk } from './approval-desk'
import type { Row } from './processes'
import { checkClaudeArgs } from './security-rules'
import { contextUsed, handoffNote, route, setContext, type RouteAsk, type RouteChoice } from './context'
import type { ClaudeLaunch } from './protocol'
import type { Settings } from './settings'
import type { Store } from './store'
import { SESSION_VARS, type TerminalManager } from './terminals'
import type { AttachCommand, SessionHost } from './session-host'
import { chatLinesOf, endOfLines, findTranscript, loadChatLines, readNew, tailChatLines, toChatLines, type ChatLine } from './transcript'
import type { TranscriptCopies } from './transcript-copies'
import { keysToChoose, sameMenu, terminalMenu, type TerminalMenu } from './terminal-menu'
import { ensureStoreWatch, onStoreChange } from './db-watch'
import { promptKey, readActivity, readSessionActivity, recordActivity, type SessionActivity } from '../shared/activity'
import { sessionLabel } from '../shared/need-notice'
import type { Hosted } from './stale-sessions'
import { endedActivity, stuckReason, WATCHDOG_EVERY_POLLS } from './watchdog'

// Chats are real Claude Code terminal sessions. Each chat runs the normal `claude` screen in a tmux session named
// after the chat; the Terminals tab attaches to it, and so can any Terminal window (tmux.ts). The chat panel types
// into it and shows the conversation from Claude Code's saved transcript.
// - You can open the terminal at any time and work there directly; all are the same session.
// - Sessions the app started end when the app quits (closeForQuit), unless Settings keeps them running; the
//   conversation stays saved and resumes.
// - Permission prompts reach the chat as cards through the plugin's PermissionRequest hook (signoff hook permission).
// - Claude's questions and plan approval stay in the terminal (that hook does not fire for them).

export const MODES = ['default', 'acceptEdits', 'plan', 'auto'] as const
export type Mode = (typeof MODES)[number]
export type ChatEvent = { session: string; event: Record<string, unknown> }
// A pasted or dropped image: saved to a file whose path goes into the message (Claude Code reads image files).
export type ChatImage = { mediaType: 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp'; data: string }
const IMAGE_EXT: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' }
const MAX_IMAGE_BYTES = 5 * 1024 * 1024
// menu: a choice Claude Code shows in the terminal right now (terminal-menu.ts); while it is there Claude is not working.
// busy: a turn runs or a message waits to go in (idle suspend, handoff and Ask rely on it).
// sending: a message is queued or typed but not yet taken in, and no turn runs: the chat says "Sending", not "working".
export type ChatStatus = { session: string; running: boolean; busy: boolean; sending: boolean; terminal: string | null; menu: TerminalMenu | null }
export type Handoff = { from: string; to: string; reason: 'auto' | 'manual' }
// approvals, cli: for Antigravity sessions (agy.ts): their permission prompts, and the start-up brief from the CLI hook.
type Deps = { mayStart: () => void; failed?: (what: string) => void; // failed: for the maker's failure reports (failures.ts)
  settings: () => Settings; files: (cwd: string) => string[] | Promise<string[]>; attachments: string; host: SessionHost; copies: TranscriptCopies; approvals: ApprovalDesk; cli: RunCli }

// Claude Code asks once per folder whether to trust it, and its default answer is "No, exit": typing a message there
// would answer it and end the session. E.g. "Quick safety check: Is this a project you created or one you trust?".
const TRUST_PROMPT = /Quick safety check|trust this folder|trust the files in this folder/i
// The footer under Claude Code's input box names the permission mode, e.g. "⏵⏵ accept edits on (shift+tab to cycle)".
// - Read from the screen because the transcript saves the mode only when the next message is sent.
// - It also shows a mode Claude Code did not apply: auto is left out on models without it.
const FOOTER_MODE: [RegExp, Mode][] = [[/auto mode on/, 'auto'], [/accept edits on/, 'acceptEdits'], [/plan mode on/, 'plan'], [/manual mode on/, 'default']]
const FOOTER_LINES = 4
export const footerMode = (screen: string[]): Mode | null => {
  const footer = screen.filter((l) => l.trim()).slice(-FOOTER_LINES).join('\n')
  return FOOTER_MODE.find(([re]) => re.test(footer))?.[1] ?? null
}
// Whether Claude Code's input box (between the last two ─── rules above the footer) still holds text.
export const inputHasText = (screen: string[]): boolean => {
  const rules = screen.map((l, i) => (/^\s*─{10,}/.test(l) ? i : -1)).filter((i) => i >= 0)
  if (rules.length < 2) return false
  const box = screen.slice(rules[rules.length - 2] + 1, rules[rules.length - 1])
  return box.some((l) => l.replace(/^\s*❯/, '').trim() !== '')
}
// Transcript lines and the app's notes as one conversation, by time.
const byTime = (lines: ChatLine[], notes: Record<string, unknown>[]): Record<string, unknown>[] =>
  ([...lines, ...notes] as Record<string, unknown>[]).sort((x, y) => Date.parse(String(x.at)) - Date.parse(String(y.at)))
// When a transcript was last written (ms); 0 when there is none yet.
const modified = (path: string | null): number => {
  if (!path) return 0
  try {
    return statSync(path).mtimeMs
  } catch {
    return 0 // moved or deleted: the app start time counts instead (suspendIdle)
  }
}
const QUICK_LOOK_MS = 100    // a screen that costs nothing to read (screenNow) is looked at this soon after it changed
const READY_QUIET_MS = 800   // after the startup hook ran, the screen is ready once output is quiet this long
const SLOW_START_MS = 20_000 // still not ready after this long: tell the user to look at the terminal
const TRANSCRIPT_DEBOUNCE_MS = 100 // a burst of transcript writes is read once
// Chats run on events: terminal output going quiet, transcript writes (fs.watch), store changes (db-watch.ts:
// hooks, board messages) and your own sends. This slow poll catches what those missed: a transcript write or
// store change the watchers did not report, a transcript that appeared without a store change, a queued message
// whose "quiet" moment passed unseen. It never reads the screen.
export const CHAT_SAFETY_POLL_MS = 10_000
// After Enter, a message counts as delivered when the session's UserPromptSubmit hook reports a prompt that starts
// like it. No such hook this long after Enter: the screen is read instead (is the text still in the input box?).
export const DELIVERY_HOOK_TIMEOUT_MS = 8_000
// A session with no hook status yet (hooks not reporting for it): the screen is read this long after Enter.
const SCREEN_CHECK_MS = 800
const SUBMIT_TRIES = 3 // Enters at most

// One thing to type: your chat message, or board messages (ids: their rows, marked submitted or failed afterwards).
type Queued = { text: string; ids: string[] }
// A typed message waiting for its UserPromptSubmit hook. after: when its first Enter was pressed.
type PendingSubmit = { key: string; after: number; timer: NodeJS.Timeout; done: (ok: boolean) => void }
// name: the tmux session; terminal: the app's attached view of it; owned: the app started it (it ends when the app quits).
// launchedAt: when the app launched Claude Code for this run; null when it attached to one already running.
// turnRunning: Claude Code took a prompt in and the turn has not ended. typing: messages typed, not yet confirmed.
// undelivered: your last message that stayed in the input box (Press Enter sends it).
type Chat = {
  name: string; owned: boolean; terminal: string; busy: boolean; transcript: string | null; offset: number; menu: TerminalMenu | null
  lastOutput: number; modeReadAt: number; trustReadAt: number; started: number; queue: Queued[]; trustNoted: boolean; slowNoted: boolean
  launchedAt: number | null; turnRunning: boolean; typing: number; undelivered: string | null
  askedForAuto: boolean // started in Auto mode, and the footer has not named the mode yet
  heldNoted: boolean // the "answer it first" note was shown for the choice now on screen
  stand_in: string | null // the first-line title, shown until Claude's own title arrives
  watcher: FSWatcher | null; readTimer: NodeJS.Timeout | null; settleTimer: NodeJS.Timeout | null; quickTimer: NodeJS.Timeout | null; slowTimer: NodeJS.Timeout | null
  activityAt: string | null // updated_at of the last hook status seen for it
  hookMode: string | null // permission_mode the hooks last reported
  submits: PendingSubmit[]
}

// Whether a process still runs (signal 0 checks without touching it).
const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM' // exists, owned by someone else
  }
}

export class ChatManager {
  private chats = new Map<string, Chat>()
  private eventListeners = new Set<(e: ChatEvent) => void>()
  private statusListeners = new Set<(s: ChatStatus) => void>()
  private handoffListeners = new Set<(h: Handoff) => void>()
  private safetyTimer: NodeJS.Timeout
  private offStore: () => void
  // Antigravity sessions (SIGNOFF-49) run here instead of in tmux; each method below hands them over.
  private agy: AgyEngine
  private ran = defineCheck('chat', 'Chat: safety check for missed output and board messages', '10 s', false)
  private polls = 0
  private closing = false // the app is quitting (or Reset is clearing it): no session starts any more
  // Tests shorten it.
  private deliveryHookMs = DELIVERY_HOOK_TIMEOUT_MS

  // launch() is read at every start, so saved settings apply to the next start.
  constructor(private db: Store, private launch: (cwd: string) => ClaudeLaunch & { decide: string }, private deps: Deps, private terms: TerminalManager) {
    terms.onData(({ id }) => {
      const c = this.byTerminal(id)
      if (!c) return
      c.chat.lastOutput = Date.now()
      this.armSettle(c.session, c.chat)
      this.armQuickLook(c.session, c.chat)
      // A turn whose transcript is not watched yet (a new chat: the file and its folder appear with the first
      // message): look for it on output, so the reply shows without waiting for the screen to settle.
      if (c.chat.busy && !c.chat.watcher) this.readTranscript(c.session, c.chat)
    })
    terms.onExit(({ id }) => {
      const c = this.byTerminal(id)
      if (!c) return
      // Detached in the app's view (Ctrl-b d) while the session runs on: attach again; the exited view is let go.
      if (deps.host.has(c.chat.name)) {
        terms.close(id)
        return this.attach(c.session, c.chat)
      }
      this.ended(c.session, c.chat)
    })
    this.safetyTimer = setInterval(() => this.safetyCheck(), CHAT_SAFETY_POLL_MS)
    this.offStore = onStoreChange(db, () => this.storeChanged())
    this.agy = new AgyEngine(db, { launch, note: (session, e) => this.note(session, e), status: (session) => this.emitStatus(session), command: () => agyBin(), approvals: deps.approvals, cli: deps.cli })
    // Typing that was cut off when the app last closed never got submitted: show it as not submitted, so Resend appears.
    this.db.prepare("UPDATE messages SET failed = 'typing was cut off (the app closed)' WHERE via = 'terminal' AND delivered_at IS NOT NULL AND submitted_at IS NULL AND failed IS NULL").run()
  }

  onEvent(l: (e: ChatEvent) => void): () => void {
    this.eventListeners.add(l)
    return () => this.eventListeners.delete(l)
  }

  onStatus(l: (s: ChatStatus) => void): () => void {
    this.statusListeners.add(l)
    return () => this.statusListeners.delete(l)
  }

  onHandoff(l: (h: Handoff) => void): () => void {
    this.handoffListeners.add(l)
    return () => this.handoffListeners.delete(l)
  }

  // Throws while the app may not start sessions or send messages (access-desk.ts). Asked here and in create and send,
  // which everything passes; callers that make a worktree first ask before they do.
  needAccess(): void {
    try { this.deps.mayStart() } catch (e) { throw new b.BoardError((e as Error).message) }
  }

  // A new chat is a board session too, so its decisions and reviews land in the same place.
  // engine: the agent it runs on (SIGNOFF-49); not given: a sub-session takes its parent's, else Settings' default.
  // cwd: the folder Claude starts in, now and at every restart. worksIn: where its work is, when that is another folder.
  create(cwd: string, o: { worksIn?: string | null; ticket?: string | null; branch?: string | null; title?: string; parent?: string; mode?: string | null; model?: string | null; workflow?: string | null; role?: string | null; engine?: 'claude' | 'antigravity' } = {}): string {
    this.needAccess()
    const id = randomUUID()
    b.touchSession(this.db, id, { cwd: o.worksIn ?? cwd, start_cwd: cwd, via: 'chat', state: 'starting', title: o.title ?? 'New chat', ticket: o.ticket ?? undefined, branch: o.branch ?? undefined })
    this.db.prepare('UPDATE sessions SET mode = ?, model = ?, parent_id = ?, workflow = ?, role = ? WHERE id = ?').run(o.mode ?? this.deps.settings().defaultMode, o.model ?? null, o.parent ?? null, o.workflow ?? null, o.role ?? null, id)
    // A team member or sub-session starts with its parent's autonomy (SIGNOFF-24/D1).
    if (o.parent) this.db.prepare('UPDATE sessions SET autonomy = (SELECT autonomy FROM sessions WHERE id = ?) WHERE id = ?').run(o.parent, id)
    const parentEngine = o.parent ? (this.db.prepare('SELECT engine FROM sessions WHERE id = ?').get(o.parent) as { engine: string | null } | undefined)?.engine : null
    this.db.prepare('UPDATE sessions SET engine = ? WHERE id = ?').run(o.engine ?? parentEngine ?? this.deps.settings().defaultEngine, id)
    return id
  }

  // Resume: an earlier Claude Code conversation becomes a session here, under its own id. Its terminal starts with the
  // first message (claude --resume, since the conversation is saved). A session already on the board is reused.
  resume(id: string, cwd: string, title: string): string {
    const known = this.db.prepare('SELECT id FROM sessions WHERE id = ?').get(id)
    if (known) b.setRemoved(this.db, id, false)
    else {
      b.touchSession(this.db, id, { cwd, start_cwd: cwd, via: 'chat', state: 'starting', title })
      this.db.prepare('UPDATE sessions SET mode = ? WHERE id = ?').run(this.deps.settings().defaultMode, id)
    }
    return id
  }

  // The window sends here. A message naming another ticket comes back with `ask` and is not sent: the window asks
  // where it should go and sends again with the choice.
  // engine: for a session made here (a new chat): Claude or Antigravity, else Settings' default (SIGNOFF-49).
  routeAndSend(current: string | null, text: string, folder: string, images: ChatImage[] = [], choice?: RouteChoice, files: string[] = [], engine?: 'claude' | 'antigravity'): { session: string | null; notice?: string; ask?: RouteAsk } {
    const r = route(this.db, current, text, folder, choice)
    if (r.ask) return { session: current, ask: r.ask }
    const target = r.session ?? this.create(folder, { ticket: r.ticket, engine })
    if (r.session && r.ticket) b.touchSession(this.db, target, { ticket: r.ticket })
    if (r.notice) this.note(target, { type: 'notice', text: r.notice })
    this.send(target, text, images, files)
    return { session: target, notice: r.notice }
  }

  // A session's agent can change only before its conversation starts (nothing sent, not running) (SIGNOFF-49).
  setEngine(session: string, engine: 'claude' | 'antigravity'): void {
    if (!['claude', 'antigravity'].includes(engine)) throw new b.BoardError(`not an agent: ${engine}`)
    const s = this.db.prepare('SELECT transcript, engine_ref FROM sessions WHERE id = ?').get(session) as { transcript: string | null; engine_ref: string | null } | undefined
    if (!s) throw new b.BoardError(`no session ${session}`)
    const said = this.db.prepare("SELECT 1 FROM chat_events WHERE session_id = ? AND event LIKE '%\"type\":\"prompt\"%' LIMIT 1").get(session)
    if (s.transcript || s.engine_ref || said || this.chats.has(session) || this.agy.running(session)) throw new b.BoardError('this conversation has started; start a new session to use another agent')
    this.db.prepare('UPDATE sessions SET engine = ? WHERE id = ?').run(engine, session)
    this.emitStatus(session)
  }

  // The conversation: Claude Code's transcript, plus the app's own notes (route notices, handoff markers), by time.
  // The original transcript, else Signoff's copy of it (transcript-copies.ts).
  history(session: string): Record<string, unknown>[] {
    const { path } = this.transcriptSource(session)
    return byTime(path ? chatLinesOf(path) : [], this.notes(session))
  }
  // The same, read in turns so a long transcript does not hold the app up (Agents tab, points).
  async historyInTurns(session: string): Promise<Record<string, unknown>[]> {
    const { path } = this.transcriptSource(session)
    return byTime(path ? await loadChatLines(path) : [], this.notes(session))
  }

  // The last n events (SIGNOFF-38-PERF/D1): the window shows the end of a chat and asks for more on Load earlier.
  // Only the transcript's end is read (tailChatLines); notes older than the first line read are left for Load earlier.
  // more: events come before these. copy: read from Signoff's copy (the original was deleted).
  // gone: the session had a transcript, and neither it nor a copy is left.
  tail(session: string, n: number): { events: Record<string, unknown>[]; more: boolean; copy?: true; gone?: 'deleted' } {
    const { path, copy, gone } = this.transcriptSource(session)
    const t = path ? tailChatLines(path, n) : { lines: [], more: false }
    const notes = this.notes(session)
    const from = t.more && t.lines.length ? Date.parse(t.lines[0].at) : -Infinity
    const kept = notes.filter((x) => !(Date.parse(String(x.at)) < from))
    const all = byTime(t.lines, kept)
    return { events: all.slice(-n), more: t.more || kept.length < notes.length || all.length > n, ...(copy ? { copy } : {}), ...(gone ? { gone: 'deleted' as const } : {}) }
  }

  private transcriptSource(session: string): ReturnType<TranscriptCopies['locate']> {
    const s = this.db.prepare('SELECT transcript FROM sessions WHERE id = ?').get(session) as { transcript: string | null } | undefined
    return this.deps.copies.locate(session, s?.transcript ?? null)
  }

  // Signoff's copy of the transcript, refreshed when a turn or the session ends. A failure is logged; the next turn end tries again.
  private keepCopy(session: string, c: Chat): void {
    if (!c.transcript) return
    this.deps.copies.save(session, c.transcript).catch((e: unknown) => console.error(`could not copy the conversation of ${session}:`, e))
  }

  private notes(session: string): Record<string, unknown>[] {
    return (this.db.prepare('SELECT event, created_at FROM chat_events WHERE session_id = ? ORDER BY seq').all(session) as { event: string; created_at: string }[])
      .map((r) => ({ ...JSON.parse(r.event), at: r.created_at }))
  }

  status(session: string): ChatStatus {
    if (isAgy(this.db, session)) return { session, running: this.agy.running(session), busy: this.agy.busy(session), sending: false, terminal: null, menu: null }
    const c = this.chats.get(session)
    const sending = !!c && (c.queue.length > 0 || c.typing > 0) && !c.turnRunning
    return { session, running: !!c, busy: !!c?.busy, sending, terminal: c?.terminal ?? null, menu: c?.menu ?? null }
  }

  // Whether the session runs anywhere: in the app, in its tmux session (a Terminal window), or as a live process.
  runsAnywhere(session: string): boolean {
    if (this.status(session).running) return true
    const s = this.db.prepare('SELECT tmux, pid FROM sessions WHERE id = ?').get(session) as { tmux: string | null; pid: number | null } | undefined
    return (!!s?.tmux && this.deps.host.has(s.tmux)) || (!!s?.pid && alive(s.pid))
  }

  // The chat's terminal, started if needed (to show it, or to type into it).
  // A removed session is not started again from here (SIGNOFF-29/D6): restore it first.
  terminalOf(session: string): string {
    if (isAgy(this.db, session)) throw new b.BoardError('an Antigravity session has no terminal: it runs through the chat')
    const c = this.chats.get(session)
    if (c) return c.terminal
    if (this.removed(session)) throw new b.BoardError('this session is removed; restore it to start it again')
    return this.start(session).terminal
  }

  // Files go by their path on disk (Claude reads them as they are); pasted images are saved as a copy first.
  send(session: string, text: string, images: ChatImage[] = [], files: string[] = []): void {
    this.needAccess()
    if (!text.trim() && !images.length && !files.length) throw new b.BoardError('message is empty')
    const gone = files.find((f) => !existsSync(f))
    if (gone) throw new b.BoardError(`${gone} no longer exists`)
    const paths = images.map((i) => this.saveImage(i))
    const message = [text.trim(), ...paths.map((p) => `[image: ${p}]`), ...files.map((f) => `[file: ${f}]`)].filter(Boolean).join('\n')
    if (isAgy(this.db, session)) {
      if (this.removed(session)) throw new b.BoardError('this session is removed; restore it to start it again')
      const t = this.db.prepare('SELECT title FROM sessions WHERE id = ?').get(session) as { title: string | null }
      if (t.title === 'New chat' && text.trim()) b.touchSession(this.db, session, { title: text.trim().split('\n')[0].slice(0, 60) })
      return this.agy.send(session, message)
    }
    const c = this.chats.get(session) ?? this.start(session)
    const s = this.db.prepare('SELECT title FROM sessions WHERE id = ?').get(session) as { title: string | null }
    // Until Claude names the chat (ai-title, a short summary), its first line stands in; Claude's title then replaces it.
    if (s.title === 'New chat' && text.trim()) {
      c.stand_in = text.trim().split('\n')[0].slice(0, 60)
      b.touchSession(this.db, session, { title: c.stand_in })
    }
    c.queue.push({ text: message, ids: [] })
    c.busy = true
    this.emitStatus(session)
    this.flush(session, c)
  }

  // How a Terminal window attaches to this session (Open in Terminal). Only while it runs.
  attachCommand(session: string): AttachCommand {
    if (isAgy(this.db, session)) throw new b.BoardError('an Antigravity session has no terminal: it runs through the chat')
    const s = this.db.prepare('SELECT tmux FROM sessions WHERE id = ?').get(session) as { tmux: string | null } | undefined
    const name = this.chats.get(session)?.name ?? s?.tmux
    if (!name || !this.deps.host.has(name)) throw new b.BoardError('this session is not running; send it a message to start it')
    return this.deps.host.attach(name)
  }

  // Esc: stops Claude's current turn, as in the terminal. The session keeps running.
  interrupt(session: string): void {
    if (isAgy(this.db, session)) return this.agy.interrupt(session)
    const c = this.chats.get(session)
    if (c) this.deps.host.key(c.name, 'Escape')
  }

  // Press Enter on the "not taken in" note: Enter in the terminal, then the same delivery check as a sent message.
  pressEnter(session: string): void {
    const c = this.chats.get(session)
    if (!c) throw new b.BoardError('this session is not running; send the message again')
    const text = c.undelivered
    if (!text) throw new b.BoardError('no message is waiting in the terminal; open the terminal to check')
    c.undelivered = null
    c.busy = true // idle suspend waits while it is checked
    c.typing++
    this.emitStatus(session)
    // One Enter only (the last try): it fails again with the same note.
    this.submit(session, c, text, 0, SUBMIT_TRIES - 1, Date.now(), (ok) => this.typed(session, c, ok, () => this.notDelivered(session, c, text)))
  }

  // Shift+Tab: Claude Code's own mode cycle. The mode it lands on is read back from the screen.
  cycleMode(session: string): void {
    if (isAgy(this.db, session)) {
      const now = (this.db.prepare('SELECT mode FROM sessions WHERE id = ?').get(session) as { mode: string | null }).mode ?? 'default'
      void this.agy.setMode(session, MODES[(MODES.indexOf(now as Mode) + 1) % MODES.length]).then(() => this.emitStatus(session), (e: Error) => this.note(session, { type: 'error', text: e.message }))
      return
    }
    this.deps.host.key((this.chats.get(session) ?? this.start(session)).name, 'BTab')
  }

  // Model and effort: Claude Code's own commands, typed in. The choice is kept on the session, so the composer shows it.
  command(session: string, line: string): void {
    if (isAgy(this.db, session)) throw new b.BoardError('model and effort for Antigravity sessions are not set from here yet')
    const m = /^\/(model|effort) ([\w.[\]-]+)$/.exec(line)
    if (!m) throw new b.BoardError(`not a command the chat sends for you: ${line}`)
    this.send(session, line)
    this.db.prepare(`UPDATE sessions SET ${m[1] === 'model' ? 'model' : 'effort'} = ? WHERE id = ?`).run(m[2], session)
  }

  // A mode picked from the composer: ⇧Tab in the terminal until Claude Code's footer shows it (at most once round).
  // Not running yet: the mode is saved and the chat starts in it.
  async setMode(session: string, mode: Mode): Promise<void> {
    if (!(MODES as readonly string[]).includes(mode)) throw new b.BoardError(`not a mode: ${mode}`)
    if (isAgy(this.db, session)) return this.agy.setMode(session, mode)
    const c = this.chats.get(session)
    if (!c) return void this.db.prepare('UPDATE sessions SET mode = ? WHERE id = ?').run(mode, session)
    for (let i = 0; i <= MODES.length; i++) {
      if (footerMode(this.deps.host.screen(c.name)) === mode) return void this.db.prepare('UPDATE sessions SET mode = ? WHERE id = ?').run(mode, session)
      this.deps.host.key(c.name, 'BTab')
      await new Promise((r) => setTimeout(r, 350))
    }
    throw new b.BoardError(`Claude Code did not switch to that mode; it may not be available for this model`)
  }

  // Continue in a fresh chat with a handoff note built from the board (IDE/D16 B).
  async handoff(session: string, reason: 'auto' | 'manual'): Promise<string> {
    const s = this.db.prepare('SELECT id, title, ticket, branch, cwd, COALESCE(start_cwd, cwd) AS startsIn, mode, model, context_used, context_window FROM sessions WHERE id = ?').get(session) as
      { id: string; title: string | null; ticket: string | null; branch: string | null; cwd: string; startsIn: string; mode: string | null; model: string | null; context_used: number | null; context_window: number | null } | undefined
    if (!s) throw new b.BoardError(`no chat ${session}`)
    const idle = (): void => { if (this.chats.get(session)?.busy) throw new b.BoardError('wait for the current turn to finish, or stop it first') }
    idle()
    const changed = await this.deps.files(s.cwd) // git, without blocking the app
    idle() // a turn may have started meanwhile
    const events = this.history(session)
    const prompts = events.filter((e) => e.type === 'prompt').map((e) => String(e.text)).slice(-3)
    const lastReply = [...events].reverse().flatMap((e) => (e.type === 'assistant' ? ((e.message as { content?: { type: string; text?: string }[] }).content ?? []).filter((c) => c.type === 'text').map((c) => c.text ?? '') : [])).find((t) => t.trim()) ?? ''
    const note = handoffNote(this.db, s, changed, { prompts, lastReply })
    const title = (s.title ?? 'Chat').replace(/ \(cont\.( \d+)?\)$/, '') + ' (cont.)'
    const to = this.create(s.startsIn, { worksIn: s.cwd, ticket: s.ticket, branch: s.branch, title, parent: s.id, mode: s.mode, model: s.model })
    const pct = s.context_used && s.context_window ? Math.round((100 * s.context_used) / s.context_window) : null
    this.note(session, { type: 'handoff', to, reason, text: reason === 'auto' && pct ? `Context was ${pct}% full, so this continues in a fresh chat.` : 'Continued in a fresh chat.' })
    this.note(to, { type: 'handoff_from', from: session, text: `Continues "${s.title ?? s.id}". The handoff note below came from the board.` })
    this.stop(session)
    b.touchSession(this.db, session, { state: 'done' })
    this.send(to, note)
    this.handoffListeners.forEach((l) => l({ from: session, to, reason }))
    return to
  }

  // Ends the chat's Claude session and its view (the conversation stays saved; opening the chat again resumes it).
  stop(session: string): void {
    this.agy.stop(session)
    const c = this.chats.get(session)
    if (!c) return
    this.chats.delete(session)
    this.release(c)
    this.keepCopy(session, c)
    this.markIdle(session)
    this.deps.host.stop(c.name)
    try {
      this.terms.close(c.terminal)
    } catch {
      // the terminal was already closed
    }
    this.emitStatus(session)
  }

  // Whether any app session has been quiet for at least this long: only then is top worth its cost (index.ts).
  anyQuietFor(ms: number, now: number): boolean {
    return [...this.chats.values()].some((c) => c.owned && !c.busy && now - Math.max(c.started, modified(c.transcript)) >= ms) ||
      this.agy.sessions().some((s) => !this.agy.busy(s) && now - this.agy.lastActive(s) >= ms)
  }

  // Idle sessions stop to free memory (SIGNOFF-42-IDLE); what counts as idle is in idle.ts.
  // rows: `ps` now (processes.ts), with footprints when read, for shell commands and bloated tools. viewing: the session open on screen, or null.
  // Returns the sessions it stopped.
  suspendIdle(rows: Row[], minutes: number, viewing: string | null, now: number): string[] {
    const pids = new Map(this.deps.host.panes().map((p) => [p.name, p.pid]))
    const stopped: string[] = []
    for (const [session, c] of [...this.chats]) {
      const pid = pids.get(c.name)
      const verdict = idleVerdict({
        owned: c.owned, busy: c.busy, queued: c.queue.length, menu: !!c.menu, shown: session === viewing,
        shells: pid ? runningShells(rows, pid) : 0, lastActive: Math.max(c.started, modified(c.transcript)),
        bloated: pid ? bloated(rows, pid) : false
      }, now, minutes)
      if (!verdict.suspend) continue
      try {
        // Text typed into its terminal but not sent would be lost.
        if (inputHasText(this.deps.host.screenWithoutDim(c.name))) continue
      } catch {
        continue // the session ended a moment ago; its view's exit removes the chat
      }
      const big = pid ? bloated(rows, pid) : false
      this.suspendNow(session, big
        ? `Suspended after ${Math.min(minutes, BLOATED_MINUTES)} min idle: one of its tools had grown past 1 GB. Send a message to resume it with fresh tools.`
        : `Suspended after ${minutes} min idle, to free memory. Send a message to resume it.`)
      stopped.push(session)
    }
    // Antigravity sessions: the same rules; their agy process stands where Claude's pane does.
    for (const session of this.agy.sessions()) {
      const pid = this.agy.pid(session)
      const verdict = idleVerdict({
        owned: true, busy: this.agy.busy(session), queued: 0, menu: false, shown: session === viewing,
        shells: pid ? runningShells(rows, pid) : 0, lastActive: this.agy.lastActive(session), bloated: pid ? bloated(rows, pid) : false
      }, now, minutes)
      if (!verdict.suspend) continue
      this.suspendNow(session, `Suspended after ${minutes} min idle, to free memory. Send a message to resume it.`)
      stopped.push(session)
    }
    return stopped
  }

  // Antigravity sessions' agy processes, as panes for the Background view (each listed as its session) (SIGNOFF-49).
  agyPanes(): { name: string; pid: number }[] {
    return this.agy.sessions().flatMap((s) => { const pid = this.agy.pid(s); return pid ? [{ name: s, pid }] : [] })
  }

  // Suspend from the Background view (SIGNOFF-42-IDLE/D6): only an app session with nothing running, so no work is lost.
  suspend(session: string): void {
    if (isAgy(this.db, session)) {
      if (!this.agy.running(session)) throw new b.BoardError('this session is not running in the app')
      if (this.agy.busy(session)) throw new b.BoardError('a turn is running; suspend it once it is done')
      return this.suspendNow(session, 'Suspended from the Background view, to free memory. Send a message to resume it.')
    }
    const c = this.chats.get(session)
    if (!c) throw new b.BoardError('this session is not running in the app')
    if (!c.owned) throw new b.BoardError('this session was started in a Terminal window; stop it there')
    if (c.busy || c.queue.length) throw new b.BoardError('a turn is running; suspend it once it is done')
    if (c.menu) throw new b.BoardError('its terminal shows a question; answer it first')
    this.suspendNow(session, 'Suspended from the Background view, to free memory. Send a message to resume it.')
  }

  private suspendNow(session: string, text: string): void {
    this.stop(session)
    this.note(session, { type: 'notice', text })
  }

  // Sessions it started end (Reset, and quitting by default); sessions started in a Terminal window keep running there.
  // - Each session stops on its own. One failure is logged and must not block the quit.
  stopAll(): void {
    this.closeAll(false)
  }

  // App quits. Settings keepSessionsOnQuit: the app's own sessions keep running in tmux too (only views, timers and
  // watches end); the next start attaches to them again (reattachKept). Else as stopAll.
  closeForQuit(): void {
    this.closeAll(this.deps.settings().keepSessionsOnQuit)
  }

  private closeAll(keepOwned: boolean): void {
    this.closing = true
    clearInterval(this.safetyTimer)
    this.offStore()
    this.agy.stopAll()
    for (const [s, c] of [...this.chats]) {
      try {
        if (c.owned && !keepOwned) this.stop(s)
        else this.forget(s, c)
      } catch (e) {
        console.error(`could not stop session ${s} while quitting:`, e)
      }
    }
  }

  // Leaves the session running in tmux; the app only closes its view. Forgotten first, so closing the view does not
  // attach again (onExit above).
  private forget(session: string, c: Chat): void {
    this.chats.delete(session)
    this.release(c)
    this.terms.close(c.terminal)
  }

  // App start with keepSessionsOnQuit: its own sessions still running on its tmux socket (tmux name = session id) are
  // attached again, so status, delivery and the watchdog work for them. Returns those sessions.
  reattachKept(): string[] {
    const live = new Set(this.deps.host.panes().map((p) => p.name))
    const own = this.db.prepare("SELECT id FROM sessions WHERE via = 'chat' AND archived = 0 AND tmux = id").all() as { id: string }[]
    const attached: string[] = []
    for (const { id } of own) {
      if (!live.has(id) || this.chats.has(id) || isAgy(this.db, id)) continue
      const c = this.start(id)
      // A turn may be running: the transcript is read from its end, so only the last hook status tells.
      c.busy = c.turnRunning = readSessionActivity(this.db, id)?.status === 'working'
      this.emitStatus(id)
      attached.push(id)
    }
    return attached
  }

  // Every session on the host now, for "Restart background sessions" (stale-sessions.ts).
  // - working: a turn is running (the last hook said so, or the app is typing to it).
  // - inTerminal: started from a Terminal window through the `claude` wrapper, not by the app.
  // - id null: a pane no session on the board points at; it can be stopped but not started again from here.
  hosted(): Hosted[] {
    const rows = this.db.prepare('SELECT id, title, ticket, tmux FROM sessions WHERE tmux IS NOT NULL AND archived = 0').all() as { id: string; title: string | null; ticket: string | null; tmux: string }[]
    return this.deps.host.panes().map((p) => {
      const s = rows.find((r) => r.tmux === p.name)
      if (!s) return { id: null, name: p.name, title: p.name, working: false, inTerminal: true }
      const c = this.chats.get(s.id)
      return { id: s.id, name: p.name, title: sessionLabel(s), working: !!c?.busy || readSessionActivity(this.db, s.id)?.status === 'working', inTerminal: p.name !== s.id }
    })
  }

  // Stops every session and the host's server, then starts each again with restart (claude --resume), so they run
  // under this app. Never called by the app itself: only from the user's click. One failure does not stop the rest.
  restartHosted(): { restarted: string[]; failed: { session: string; why: string }[] } {
    const hosted = this.hosted()
    for (const [s] of [...this.chats]) {
      try {
        this.stop(s)
      } catch (e) {
        console.error(`could not stop session ${s} before the restart:`, e) // the server is ended next, which ends it too
      }
    }
    this.deps.host.stopServer()
    const done = { restarted: [] as string[], failed: [] as { session: string; why: string }[] }
    for (const h of hosted) {
      try {
        if (!h.id) throw new b.BoardError('no session on the board points at it')
        this.restart(h.id)
        this.emitStatus(h.id)
        done.restarted.push(h.title)
      } catch (e) {
        done.failed.push({ session: h.title, why: (e as Error).message })
      }
    }
    return done
  }

  // Resume from the sidebar (watchdog): a crashed session starts again with --resume; a stuck one is stopped first.
  restart(session: string): void {
    if (isAgy(this.db, session)) throw new b.BoardError('an Antigravity session restarts by sending it a message')
    if (this.removed(session)) throw new b.BoardError('this session is removed; restore it to start it again')
    const c = this.chats.get(session)
    if (c && !c.owned) throw new b.BoardError('this session was started in a Terminal window; restart it there')
    this.stop(session)
    this.markIdle(session) // clears crashed: stop marks only running sessions
    this.start(session)
  }

  // Hung sessions (watchdog.ts), at the 1-min idle check. rows: `ps` now. Returns the sessions marked stuck.
  checkStuck(rows: Row[], now: number): string[] {
    if (!this.chats.size) return []
    const pids = new Map(this.deps.host.panes().map((p) => [p.name, p.pid]))
    const activity = new Map(readActivity(this.db).map((a) => [a.session_id, a]))
    const stuck: string[] = []
    for (const [session, c] of this.chats) {
      const pid = pids.get(c.name)
      if (!c.owned || !pid) continue
      const reason = stuckReason({
        activity: activity.get(session), lastActive: Math.max(c.started, modified(c.transcript)),
        cpu: rows.find((r) => r.pid === pid)?.cpu ?? null, shells: runningShells(rows, pid)
      }, now)
      if (!reason) continue
      recordActivity(this.db, session, { status: 'stuck', detail: reason }, now)
      stuck.push(session)
    }
    return stuck
  }

  // Whether `ps` is worth reading for checkStuck when idle suspending is off: an app session reported working, with
  // no hook since, for at least ms.
  anyWorkingFor(ms: number, now: number): boolean {
    if (!this.chats.size) return false
    const activity = new Map(readActivity(this.db).map((a) => [a.session_id, a]))
    return [...this.chats].some(([s, c]) => c.owned && activity.get(s)?.status === 'working' && now - activity.get(s)!.at_ms >= ms)
  }

  private start(session: string): Chat {
    // An open Terminals tab asks for its session again when the quit closes it; that would leave one running unseen.
    if (this.closing) throw new b.BoardError('Signoff AI is closing')
    const s = this.db.prepare('SELECT COALESCE(start_cwd, cwd) AS cwd, mode, model, transcript, title, tmux FROM sessions WHERE id = ?').get(session) as
      { cwd: string; mode: Mode | null; model: string | null; transcript: string | null; title: string | null; tmux: string | null } | undefined
    if (!s) throw new b.BoardError(`no chat ${session}`)
    // Resume when Claude Code has saved this conversation; otherwise start it under the chat's id.
    const saved = findTranscript(session, s.transcript)
    const launch = this.launch(s.cwd)
    const args = [
      ...launch.args,
      ...(saved ? ['--resume', session] : ['--session-id', session]),
      // Only the four normal modes (security-rules.ts); anything else stored for the session starts as default.
      '--permission-mode', s.mode && (MODES as readonly string[]).includes(s.mode) ? s.mode : 'default',
      ...(s.model ? ['--model', s.model] : [])
    ]
    checkClaudeArgs(args) // never a permission-skipping flag or mode (security-rules.ts)
    // A session already running in tmux (started in Terminal, or before a window reload) is attached to, not started twice.
    const live = s.tmux && this.deps.host.has(s.tmux) ? s.tmux : null
    const name = live ?? session
    let launchedAt: number | null = null
    if (!live && !this.deps.host.has(name)) {
      launchedAt = Date.now()
      needFolder(s.cwd) // tmux would start a missing folder in $HOME
      this.deps.host.start(name, {
        cwd: s.cwd, command: ['claude', ...args], env: { ...launch.env, DECISION_IDE_SESSION: session, DECISION_IDE_TMUX: name },
        unset: SESSION_VARS, cols: 100, rows: 30
      })
    }
    this.db.prepare('UPDATE sessions SET tmux = ? WHERE id = ?').run(name, session)
    const c: Chat = {
      name, owned: !live || live === session, terminal: '', busy: false, menu: null, transcript: saved, offset: saved ? endOfLines(saved) : 0,
      lastOutput: 0, modeReadAt: 0, trustReadAt: 0, started: Date.now(), queue: [], trustNoted: false, slowNoted: false, stand_in: null,
      launchedAt, turnRunning: false, typing: 0, undelivered: null, heldNoted: false, askedForAuto: !live && s.mode === 'auto',
      watcher: null, readTimer: null, settleTimer: null, quickTimer: null, slowTimer: null, activityAt: null, hookMode: null, submits: []
    }
    this.chats.set(session, c)
    this.attach(session, c)
    this.watchTranscript(session, c)
    // The slow-start notice needs a moment with no event at all: one check just after SLOW_START_MS.
    c.slowTimer = setTimeout(() => { c.slowTimer = null; if (this.chats.get(session) === c) this.flush(session, c) }, SLOW_START_MS + 100)
    return c
  }

  // The app's view of the session: the host's own, or a terminal running `tmux attach`.
  private attach(session: string, c: Chat): void {
    const view = this.deps.host.view?.(c.name)
    c.terminal = this.terms.spawn(view ? { process: view, command: 'claude', session } : { ...this.deps.host.attach(c.name), session, repaint: (pid) => this.deps.host.repaint(pid) }).id
    this.emitStatus(session)
  }

  // Whether Claude Code has started far enough to take a message (Claude Code runs hooks only after the folder is
  // trusted, and SessionStart first).
  // - A session whose hooks report (a session_activity row): a hook ran in this run. A row from an earlier run does
  //   not count: a resumed conversation may still be loading, and an Enter typed then is swallowed.
  // - No row ever, or a session the app attached to: the SessionStart hook has recorded the transcript path.
  private claudeReady(session: string, c: Chat): boolean {
    const a = readSessionActivity(this.db, session)
    // Strictly after: restart marks the old run idle in the same millisecond it launches the new one.
    if (a && c.launchedAt !== null) return a.at_ms > c.launchedAt
    return !!(this.db.prepare('SELECT transcript FROM sessions WHERE id = ?').get(session) as { transcript: string | null } | undefined)?.transcript
  }

  // Whether hooks report for this run, so a UserPromptSubmit hook can be waited for (a stale row does not count).
  private hooksReport(session: string, c: Chat): boolean {
    const a = readSessionActivity(this.db, session)
    return !!a && (c.launchedAt === null || a.at_ms > c.launchedAt)
  }

  // Types queued messages only once Claude Code is really ready (claudeReady) and the screen has gone quiet.
  // There is no "type anyway" timeout: typing into the trust question would answer it.
  private flush(session: string, c: Chat): void {
    if (!c.queue.length) return
    const now = Date.now()
    if (!this.claudeReady(session, c)) {
      // The screen is read only when it changed since the last look (store changes call this often).
      const look = !c.trustNoted && c.lastOutput > c.trustReadAt
      if (look) c.trustReadAt = Date.now()
      const screen = look ? this.deps.host.screen(c.name) : []
      if (look && TRUST_PROMPT.test(screen.join('\n'))) {
        c.trustNoted = true
        // Readable as a menu: its card in the chat asks it, once. Else a line says where to answer.
        const menu = terminalMenu(screen)
        if (menu) this.showMenu(session, c, menu)
        else this.note(session, { type: 'notice', text: 'Claude Code is asking whether to trust this folder. Answer it in the terminal (Terminal button); your message is sent after that.' })
      } else if (!c.slowNoted && !c.trustNoted && now - c.started > SLOW_START_MS) {
        c.slowNoted = true
        this.note(session, { type: 'notice', text: 'Claude Code has not finished starting. Open the terminal to see what it is waiting for; your message is sent once it is ready.' })
      }
      return
    }
    if (!this.quiet(c)) return
    // A choice on screen (a permission prompt left to the terminal, Claude's question): text typed there, and Enter
    // above all, would answer it. The message waits in the queue; the screen settling after the answer sends it.
    if (this.choiceOnScreen(session, c)) return
    for (const m of c.queue.splice(0)) {
      // Multi-line text is pasted (tmux.type), so line breaks do not send early; then Enter (submit).
      this.deps.host.type(c.name, m.text)
      c.typing++
      this.submit(session, c, m.text, m.text.length, 0, 0, (ok) => {
        if (ok && m.ids.length) b.markSubmitted(this.db, m.ids)
        this.typed(session, c, ok, () => {
          if (m.ids.length) b.markFailed(this.db, m.ids, 'typed into the terminal but not submitted')
          else this.notDelivered(session, c, m.text)
        })
      })
    }
  }

  // A typed message's delivery check ended. Taken in: its turn runs, so the chat shows "working".
  private typed(session: string, c: Chat, ok: boolean, failed: () => void): void {
    c.typing = Math.max(0, c.typing - 1)
    if (ok) c.turnRunning = true
    else failed()
    this.emitStatus(session)
  }

  // New transcript lines, passed to the window. Finds the transcript first if the startup hook has only now saved it.
  private readTranscript(session: string, c: Chat): void {
    if (!c.transcript) {
      const s = this.db.prepare('SELECT transcript FROM sessions WHERE id = ?').get(session) as { transcript: string | null } | undefined
      c.transcript = findTranscript(session, s?.transcript ?? null)
      if (!c.transcript) return
    }
    this.watchTranscript(session, c)
    const r = readNew(c.transcript, c.offset)
    c.offset = r.offset
    for (const line of toChatLines(r.lines)) this.onLine(session, c, line)
  }

  // fs.watch on the transcript; each burst of writes is read once. The file may not exist until the first message:
  // then the next store change, terminal quiet or safety check tries again.
  // - 'rename' (the file was replaced or moved): the watch is dropped and made again on the next read.
  // - a watch error: dropped too; the safety check keeps reading until a new watch works.
  // - Before the file exists, its folder is watched for it to appear (a folder watch reports new files, not writes).
  private watchTranscript(session: string, c: Chat): void {
    if (c.watcher || !c.transcript) return
    const file = c.transcript
    const exists = existsSync(file)
    if (!exists && !existsSync(dirname(file))) return
    const read = (): void => {
      if (c.readTimer) return
      c.readTimer = setTimeout(() => {
        c.readTimer = null
        if (this.chats.get(session) === c) this.readTranscript(session, c)
      }, TRANSCRIPT_DEBOUNCE_MS)
    }
    try {
      c.watcher = exists
        ? watch(file, (event) => {
          if (event === 'rename') this.unwatch(c)
          read()
        })
        : watch(dirname(file), (_event, name) => {
          if (String(name) !== basename(file) || !existsSync(file)) return
          this.unwatch(c) // the next read watches the file itself
          read()
        })
      c.watcher.on('error', () => this.unwatch(c))
    } catch (e) {
      console.error(`could not watch the transcript of ${session}; the safety check reads it:`, e)
    }
  }

  // An ended session may not have run its SessionEnd hook (tmux was killed): its last hook status would stay "working".
  private markIdle(session: string): void {
    recordActivity(this.db, session, { status: 'idle', detail: null }, Date.now())
  }

  // Its tmux session ended while the app had it running (its view exited, or checkEnded). Without a SessionEnd hook
  // that is a crash (watchdog.ts): marked crashed and said in the chat; else idle.
  // Its view is closed here too, so it is let go even while the window is closed.
  private ended(session: string, c: Chat): void {
    this.chats.delete(session)
    this.release(c)
    this.keepCopy(session, c)
    this.terms.close(c.terminal)
    const a = readSessionActivity(this.db, session)
    const crash = c.owned ? endedActivity(a) : null
    if (crash) {
      recordActivity(this.db, session, crash, Date.now())
      this.deps.failed?.('Claude Code ended unexpectedly')
      this.note(session, { type: 'notice', text: 'Claude Code ended unexpectedly. Resume it from the sidebar; the conversation is saved.' })
    } else if (a?.status !== 'crashed') this.markIdle(session)
    this.emitStatus(session)
  }

  // Every WATCHDOG_EVERY_POLLS safety polls: sessions whose tmux session is gone though their view did not say so.
  private checkEnded(): void {
    let live: Set<string>
    try {
      live = new Set(this.deps.host.panes().map((p) => p.name))
    } catch (e) {
      return void console.error('watchdog: could not list tmux sessions; the next poll tries again', e)
    }
    for (const [session, c] of [...this.chats]) {
      if (live.has(c.name)) continue
      this.ended(session, c)
    }
  }

  // Your message was typed but Claude Code did not take it in after every Enter: said in the chat with Press Enter
  // and Open terminal (undelivered: the note's actions), and the chat is no longer shown as busy with it.
  private notDelivered(session: string, c: Chat, text: string): void {
    c.undelivered = text
    this.deps.failed?.('Claude Code did not take a message in')
    this.note(session, { type: 'error', undelivered: true, text: 'Your message was typed into the terminal, but Claude Code did not take it in. Press Enter to send it, open the terminal, or send it again.' })
    if (this.chats.get(session) !== c || c.queue.length || c.typing || c.turnRunning) return
    c.busy = false
    this.emitStatus(session)
  }

  private unwatch(c: Chat): void {
    c.watcher?.close()
    c.watcher = null
  }

  // Everything a chat holds that could wake the app later.
  private release(c: Chat): void {
    this.unwatch(c)
    for (const t of [c.readTimer, c.settleTimer, c.quickTimer, c.slowTimer]) if (t) clearTimeout(t)
    c.readTimer = c.settleTimer = c.quickTimer = c.slowTimer = null
    for (const p of c.submits.splice(0)) {
      clearTimeout(p.timer)
      p.done(false)
    }
  }

  // Output came: once it has been quiet READY_QUIET_MS, the screen has settled (onSettled). One timer per chat,
  // re-armed only when it fires early, so a busy screen costs one wake-up per READY_QUIET_MS, an idle one none.
  private armSettle(session: string, c: Chat): void {
    if (c.settleTimer) return
    const fire = (): void => {
      c.settleTimer = null
      if (this.chats.get(session) !== c) return
      const wait = c.lastOutput + READY_QUIET_MS - Date.now()
      if (wait > 0) {
        // A choice on the card: read again although the screen is busy. Once it is answered, the approved command's
        // spinner can keep the screen moving for minutes, and the card would stay all that time.
        if (c.menu) this.readMode(session, c)
        c.settleTimer = setTimeout(fire, wait)
      }
      else this.onSettled(session, c)
    }
    c.settleTimer = setTimeout(fire, READY_QUIET_MS)
  }

  // On a host whose screen can be read at any time: a question shows and goes away on its card at once, also while a
  // command keeps the screen moving. One look per QUICK_LOOK_MS at most.
  private armQuickLook(session: string, c: Chat): void {
    if (c.quickTimer || !this.deps.host.screenNow) return
    c.quickTimer = setTimeout(() => {
      c.quickTimer = null
      if (this.chats.get(session) !== c) return
      const screen = this.deps.host.screenNow!(c.name)
      if (screen) this.showMenu(session, c, terminalMenu(screen))
    }, QUICK_LOOK_MS)
  }

  // The screen settled: type what waits, read the footer and any menu, deliver board messages.
  private onSettled(session: string, c: Chat): void {
    this.flush(session, c)
    this.readMode(session, c)
    this.deliver(session, c)
    this.readTranscript(session, c)
  }

  // The store changed (a hook, a board message, the app's own write). Only queries: no screen read unless a hook
  // just said the session waits on you (a question or menu may be on screen).
  private storeChanged(): void {
    if (!this.chats.size) return
    const activity = new Map(readActivity(this.db).map((a) => [a.session_id, a]))
    for (const [session, c] of [...this.chats]) {
      const a = activity.get(session)
      if (a) this.hookReported(session, c, a)
      this.flush(session, c)
      this.deliver(session, c)
      if (!c.watcher) this.readTranscript(session, c)
    }
  }

  // What a hook reported for a running chat: mode, a submitted prompt, and the end of a turn the transcript may not show.
  private hookReported(session: string, c: Chat, a: SessionActivity): void {
    if (a.prompt_key && a.prompt_at_ms !== null) this.confirmSubmits(c, a.prompt_key, a.prompt_at_ms)
    if (a.mode && a.mode !== c.hookMode) {
      c.hookMode = a.mode
      // Only the four normal modes are kept on the session (security-rules.ts); others leave it as it is.
      if ((MODES as readonly string[]).includes(a.mode)) this.db.prepare('UPDATE sessions SET mode = ? WHERE id = ? AND mode IS NOT ?').run(a.mode, session, a.mode)
    }
    if (a.updated_at === c.activityAt) return
    c.activityAt = a.updated_at
    if (a.status === 'waiting') {
      c.modeReadAt = 0
      this.readMode(session, c)
    }
    // StopFailure (an API error) or SessionEnd (/clear) write no turn end to the transcript: the turn is over.
    if ((a.status === 'error' || a.status === 'idle') && c.busy && !c.queue.length && !c.submits.length) {
      c.busy = c.turnRunning = false
      this.emitStatus(session)
      this.keepCopy(session, c)
    }
  }

  // Typed messages whose prompt has now arrived (key: promptKey; at: when, 0 when unknown): delivered.
  private confirmSubmits(c: Chat, key: string, at: number): void {
    for (const p of [...c.submits]) {
      if (p.key !== key || (at && at < p.after)) continue
      c.submits.splice(c.submits.indexOf(p), 1)
      clearTimeout(p.timer)
      p.done(true)
    }
  }

  // CHAT_SAFETY_POLL_MS: catches what the events above missed (see the constant). Every WATCHDOG_EVERY_POLLS it also
  // looks for sessions that ended unseen (checkEnded).
  private safetyCheck(): void {
    if (!this.chats.size) return
    this.ran()
    ensureStoreWatch(this.db)
    if (++this.polls % WATCHDOG_EVERY_POLLS === 0) this.checkEnded()
    const activity = new Map(readActivity(this.db).map((a) => [a.session_id, a]))
    for (const [session, c] of [...this.chats]) {
      const a = activity.get(session)
      if (a?.prompt_key && a.prompt_at_ms !== null) this.confirmSubmits(c, a.prompt_key, a.prompt_at_ms)
      this.flush(session, c)
      this.deliver(session, c)
      this.readTranscript(session, c)
    }
  }

  // Whether Claude Code shows a choice now, for a message about to be typed. The screen is read again only when it
  // changed (readMode). Said once per choice in the chat, so a held message is not a silent wait.
  private choiceOnScreen(session: string, c: Chat): boolean {
    this.readMode(session, c)
    if (!c.menu) {
      c.heldNoted = false
      return false
    }
    if (!c.heldNoted) {
      c.heldNoted = true
      this.note(session, { type: 'notice', text: 'Claude Code is asking a question in its terminal. Answer it first (its card here, or the Terminal button); your message is sent after that.' })
    }
    return true
  }

  // Just before an Enter: a fresh look, since the choice may have appeared after the text was typed.
  // The screen cannot be read (the session ended a moment ago): treated as a choice, so no Enter is pressed.
  private choiceBeforeEnter(c: Chat): boolean {
    try {
      return terminalMenu(this.deps.host.screen(c.name)) !== null
    } catch {
      return true
    }
  }

  // Claude Code takes a moment to take in a paste, and an Enter that arrives meanwhile is swallowed (a 40-line
  // comment stayed in the input box). So: wait longer for longer text (size), then press Enter.
  // - Delivered when the UserPromptSubmit hook reports a prompt starting like text after the first Enter, or the
  //   transcript shows that prompt (a prompt line read while it waits).
  // - No such hook within DELIVERY_HOOK_TIMEOUT_MS (or no hook status from this run: SCREEN_CHECK_MS): the
  //   screen decides. Input box empty: delivered. Text still there: Enter again, SUBMIT_TRIES at most.
  // done(ok): not ok when text is still there after the last Enter, or the session ended. Known limit of the screen
  // check: a dialog covering the input box reads as empty, so it counts as submitted.
  private submit(session: string, c: Chat, text: string, size: number, tries: number, after: number, done: (ok: boolean) => void): void {
    setTimeout(() => {
      if (this.chats.get(session) !== c || !this.deps.host.has(c.name)) return done(false)
      const first = tries === 0 ? Date.now() : after
      // Enter would confirm the highlighted option of a choice (often "Yes"): not pressed; reported as not submitted.
      if (this.choiceBeforeEnter(c)) return done(false)
      this.deps.host.key(c.name, 'Enter')
      const wait = this.hooksReport(session, c) ? this.deliveryHookMs : SCREEN_CHECK_MS
      const p: PendingSubmit = { key: promptKey(text), after: first, done, timer: setTimeout(() => {
        c.submits.splice(c.submits.indexOf(p), 1)
        this.screenSubmitCheck(session, c, text, tries, first, done)
      }, wait) }
      c.submits.push(p)
    }, Math.min(1500, 120 + Math.floor(size / 20)))
  }

  // The fallback: is the text still in Claude Code's input box (dimmed suggestions do not count)?
  private screenSubmitCheck(session: string, c: Chat, text: string, tries: number, after: number, done: (ok: boolean) => void): void {
    if (this.chats.get(session) !== c) return done(false)
    let stuck: boolean
    try {
      stuck = inputHasText(this.deps.host.screenWithoutDim(c.name))
    } catch {
      return done(false) // the session ended meanwhile
    }
    if (!stuck) return done(true)
    if (tries >= SUBMIT_TRIES - 1) return done(false)
    this.submit(session, c, text, 0, tries + 1, after, done)
  }

  // The screen has gone quiet after the last output: Claude Code is idle at its prompt.
  private quiet(c: Chat): boolean {
    return !!c.lastOutput && Date.now() - c.lastOutput >= READY_QUIET_MS
  }

  // Board messages (from you on the board, or a team member's `signoff done`) are typed into an idle, ready session:
  // its startup hook has run and the screen is quiet. They are taken off the board only then, so a message never
  // waits half-delivered in the app. A busy one gets them from its Stop hook; popping is atomic, so each arrives once.
  private deliver(session: string, c: Chat): void {
    if (c.busy || c.queue.length || !this.quiet(c)) return
    if (!this.claudeReady(session, c)) return
    const msgs = b.popMessages(this.db, session, 'terminal')
    if (!msgs.length) return
    c.queue.push({ text: msgs.map((m) => `Message from the decision board (${m.by}):\n${m.text}`).join('\n\n'), ids: msgs.map((m) => m.id) })
    c.busy = true
    this.emitStatus(session)
    this.flush(session, c)
  }

  // A board message is waiting for this session (an answer, a question): make sure it can arrive.
  // - running here: it is typed once the session is idle and ready (deliver, above);
  // - in tmux, or a chat the app made: started (resumed) here, then typed once ready;
  // - in a Terminal the app cannot type into, still running: it arrives at the end of its turn (Stop hook).
  wake(session: string): 'running' | 'started' | 'turn-end' {
    if (isAgy(this.db, session)) return this.removed(session) ? 'turn-end' : this.agy.wake(session)
    const running = this.chats.get(session)
    if (running) {
      this.deliver(session, running)
      return 'running'
    }
    const s = this.db.prepare('SELECT via, tmux, pid FROM sessions WHERE id = ?').get(session) as { via: string | null; tmux: string | null; pid: number | null } | undefined
    if (!s) throw new b.BoardError(`no session ${session}`)
    // Removed: not started; the message waits on the board and arrives if it is restored.
    if (this.removed(session)) return 'turn-end'
    const inTmux = !!s.tmux && this.deps.host.has(s.tmux)
    if (!inTmux && s.via !== 'chat' && s.pid && alive(s.pid)) return 'turn-end'
    this.start(session)
    return 'started'
  }

  // No mode in the footer (a dialog or Claude's question covers it): the last mode read stays.
  // Read when the screen settled after a change (a mode change redraws the footer) or a hook said it waits on you;
  // skipped when nothing changed since the last read: with tmux each read is a blocking call.
  private readMode(session: string, c: Chat): void {
    if (c.lastOutput <= c.modeReadAt) return
    c.modeReadAt = Date.now()
    let screen: string[]
    try {
      screen = this.deps.host.screen(c.name)
    } catch {
      return // the session ended a moment ago; its view's exit removes the chat
    }
    const mode = footerMode(screen)
    if (mode) {
      this.db.prepare('UPDATE sessions SET mode = ? WHERE id = ? AND mode IS NOT ?').run(mode, session, mode)
      if (c.askedForAuto && mode === 'default') this.note(session, { type: 'notice', text: 'Auto mode is not available for this model or plan, so this chat runs in Manual: Claude asks before each step.' })
      c.askedForAuto = false // only the first mode shown: a later change is yours
    }
    this.showMenu(session, c, terminalMenu(screen))
  }

  private showMenu(session: string, c: Chat, menu: TerminalMenu | null): void {
    if (JSON.stringify(menu) === JSON.stringify(c.menu)) return
    c.menu = menu
    this.emitStatus(session)
  }

  // Answer the menu Claude Code shows in the terminal, as if the arrow keys and Enter were pressed there.
  // seen: the menu the user clicked on; if the terminal now shows another one (or none), nothing is pressed and the card
  // is brought up to date.
  choose(session: string, seen: TerminalMenu, option: number): void {
    if (isAgy(this.db, session)) throw new b.BoardError('Antigravity asks through approval cards, not a terminal menu')
    const c = this.chats.get(session)
    if (!c) throw new b.BoardError('this session is not running')
    const menu = terminalMenu(this.deps.host.screen(c.name))
    if (!menu || !sameMenu(menu, seen)) {
      c.menu = menu
      this.emitStatus(session)
      throw new b.BoardError(menu ? 'Claude now asks something else. Nothing was answered; the card shows the new question.' : 'That question is already closed: it was answered or it timed out. Nothing was pressed.')
    }
    for (const key of keysToChoose(menu, option)) this.deps.host.key(c.name, key)
    // The card goes away at once. The keys redraw the screen, so it is read again and comes back if they did not land.
    c.menu = null
    c.modeReadAt = 0
    this.emitStatus(session)
  }

  private onLine(session: string, c: Chat, line: ChatLine): void {
    if (line.type === 'title') {
      const s = this.db.prepare('SELECT title FROM sessions WHERE id = ?').get(session) as { title: string | null }
      // Only over a title nobody chose: empty, "New chat" or the first-line stand-in. A rename always stays.
      if (!s.title || s.title === 'New chat' || s.title === c.stand_in) b.touchSession(this.db, session, { title: line.title.slice(0, 80) })
      c.stand_in = null
      return
    }
    if (line.type === 'turn_end') {
      c.busy = c.turnRunning = false
      this.emitStatus(session)
      this.keepCopy(session, c)
    }
    // The prompt in the transcript also proves delivery (the hook may come later, or not at all).
    if (line.type === 'prompt') this.confirmSubmits(c, promptKey(line.text), 0)
    if (line.type === 'prompt' && !c.turnRunning) {
      c.busy = c.turnRunning = true // taken in (or typed straight into the terminal)
      this.emitStatus(session)
    }
    if (line.type === 'assistant') {
      const used = contextUsed({ type: 'assistant', message: line.message })
      if (used !== null) setContext(this.db, session, { used })
    }
    this.index(session, line)
    this.emit(session, line)
  }

  // Memory search (feature G) indexes prompts and replies once each.
  private index(session: string, line: ChatLine): void {
    if (line.type !== 'prompt' && line.type !== 'assistant') return
    if (this.db.prepare("SELECT 1 FROM memory WHERE kind = 'chat' AND ref = ?").get(`${session}:${line.uuid}`)) return
    indexChatEvent(this.db, session, line.uuid, line.type === 'prompt' ? { type: 'prompt', text: line.text } : { type: 'assistant', message: line.message as never }, line.at)
  }

  private removed(session: string): boolean {
    return !!(this.db.prepare('SELECT archived FROM sessions WHERE id = ?').get(session) as { archived: number } | undefined)?.archived
  }

  private saveImage(i: ChatImage): string {
    const ext = IMAGE_EXT[i.mediaType]
    if (!ext) throw new b.BoardError(`images can be PNG, JPEG, GIF or WebP, not ${i.mediaType}`)
    if (i.data.length * 0.75 > MAX_IMAGE_BYTES) throw new b.BoardError('an image is over 5 MB')
    mkdirSync(this.deps.attachments, { recursive: true })
    const p = join(this.deps.attachments, `${randomUUID()}.${ext}`)
    writeFileSync(p, Buffer.from(i.data, 'base64'))
    return p
  }

  // The app's own notes in a chat (not part of Claude's conversation).
  private note(session: string, event: Record<string, unknown>): void {
    const next = (this.db.prepare('SELECT COALESCE(MAX(seq), 0) + 1 AS n FROM chat_events WHERE session_id = ?').get(session) as { n: number }).n
    const at = b.now()
    this.db.prepare('INSERT INTO chat_events (session_id, seq, event, created_at) VALUES (?, ?, ?, ?)').run(session, next, JSON.stringify(event), at)
    this.emit(session, { ...event, at })
  }

  private byTerminal(id: string): { session: string; chat: Chat } | null {
    for (const [session, chat] of this.chats) if (chat.terminal === id) return { session, chat }
    return null
  }

  private emitStatus(session: string): void {
    const s = this.status(session)
    this.statusListeners.forEach((l) => l(s))
  }

  private emit(session: string, event: Record<string, unknown>): void {
    this.eventListeners.forEach((l) => l({ session, event }))
  }
}
