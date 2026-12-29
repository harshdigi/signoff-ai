// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { onMac } from '../ide/platform'
import { Children, forwardRef, memo, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react'
import Markdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { DecisionCard, ReviewCard } from '../board/Cards'
import { Linked } from '../board/Refs'
import CodeRef from '../ide/CodeRef'
import { looksLikeRef } from '../ide/code-ref'
import { time, type BoardState } from '../board/types'
import { errText, type CatalogItem, type ChatStatus } from '../ide/types'
import ApprovalCard from './ApprovalCard'
import { foldTurns, latestTodos, stepsSummary, toRows, toolSummary, waitingInTerminal, type StepsRow, type ToolRow } from './transcript'
import { MODES, modeStandsOut } from './modes'
import { usePlainWords } from '../ide/plain-words'
import { appendEvents, earlierCount, EMPTY_CHAT, KEEP_EVENTS, loadedEvents, type ChatEvents } from './chat-events'
import { NEW_CHAT_DRAFT, swapDraft, type ChatDraft } from './chat-drafts'
import { useVoice } from './use-voice'
import { MicButton } from './MicButton'
import JustTalkToggle from './JustTalkToggle'
import { Redacted } from './Redacted'
import { MdCode } from '../ide/CodeBlock'
import { MD_PARTS } from '../ide/md-parts'
import { hasVisual, interactiveAsk, visualizeAsk } from '../../../shared/visual-kinds'
import { CHAT_PREFILL, prefillChat, ReviewFilesContext, VisualCommentsContext, VisualScopeContext, type ReviewFiles } from '../visuals/scope'
import { VISUAL_ROOT } from '../../../shared/visual-comments'
import { Chev, Icon } from '../ide/icons'
import { EmptyState } from '../ide/EmptyState'
import { Flag } from '../board/SignParts'
import { decisionStamp, reviewStamp } from '../board/sign-off'
import { useLingering } from '../board/use-lingering'
import { elapsed, runningNow, workingSince } from './working'

// The right-hand chat (IDE/D9). Everything waiting on the user for this chat sits above the input:
// permission prompts, Claude's questions, decisions, reviews and actions.
// A session running in a terminal can be picked too. If the app owns that terminal, the message is typed into it,
// exactly as if you typed there (Claude Code queues it if busy). A session in an outside terminal gets a board message instead.

const MODELS = [['opus', 'Opus'], ['sonnet', 'Sonnet'], ['haiku', 'Haiku'], ['fable', 'Fable']] as const
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'] as const

// Claude Code's own commands that work in a chat (checked live or documented for headless use), shown in the / menu
// next to your skills. /clear, /plan and /rename are handled by the app; the rest go to Claude Code as typed.
const BUILTINS: { name: string; desc: string }[] = [
  { name: 'compact', desc: 'Free up context by summarising the conversation so far (add focus instructions after it)' },
  { name: 'context', desc: 'Show how the context window is used' },
  { name: 'usage', desc: 'Session cost and your plan limits' },
  { name: 'model', desc: 'Switch model for this chat, e.g. /model sonnet' },
  { name: 'effort', desc: 'Set effort: low, medium, high, xhigh, max' },
  { name: 'plan', desc: 'Plan mode, optionally with a task: /plan fix the login bug' },
  { name: 'rewind', desc: 'Go back to an earlier point (opens in the terminal)' },
  { name: 'memory', desc: 'Edit CLAUDE.md memory (opens in the terminal)' },
  { name: 'review', desc: 'Review the current changes' },
  { name: 'init', desc: 'Create a CLAUDE.md guide for this project' },
  { name: 'mcp', desc: 'Status of your MCP servers' },
  { name: 'rename', desc: 'Rename this chat: /rename my name' },
  { name: 'clear', desc: 'Start a new chat' },
  { name: 'config', desc: 'Change a setting: /config key=value' }
]
type Img = { mediaType: 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp'; data: string; name: string }
type Attached = { path: string; name: string }
type MenuItem = { key: string; label: string; desc: string; source: string; insert: string }

// One Claude message. Markdown parsing is the costly part of a long chat, so a message re-renders only when its own
// text (or the link setup) changes, not on every change elsewhere in the window.
// - streaming: the text is still arriving (a visual block whose fence is open is not drawn yet).
// - newest: Claude's latest reply; an older one is quoted when you ask to visualize it.
// Visualize (SIGNOFF-61/D3): puts a short request in the chat box; you send it. Left out on short replies and on
// replies that already hold a visual. Make it interactive: the same, for a live visual, which costs Claude far more.
const VISUALIZE_FROM = 160 // characters
const MessageText = memo(function MessageText({ text, md, session, streaming = false, newest = false }: { text: string; md: Components; session: string | null; streaming?: boolean; newest?: boolean }): React.JSX.Element {
  const scope = useMemo(() => ({ session, source: text, streaming, place: 'your reply above' }), [session, text, streaming])
  const visualize = !streaming && text.length >= VISUALIZE_FROM && !hasVisual(text)
  // The small spark marks Claude's side; the text itself stays plain. A run of messages shows the mark once (ide.css).
  return (
    <div className="msg-claude">
      <span className="claude-mark" aria-hidden="true"><Icon name="spark" /></span>
      <div className="bubble claude md"><VisualScopeContext.Provider value={scope}><Markdown remarkPlugins={[remarkGfm]} components={md}>{text}</Markdown></VisualScopeContext.Provider></div>
      {visualize && (
        <div className="msg-acts">
          <button type="button" className="sm" title="Asks Claude to show this reply as a flow, comparison or chart, drawn by the app. It goes in the chat box; you send it." onClick={() => prefillChat(visualizeAsk(text, newest), session)}><Icon name="spark" />Visualize</button>
          <button type="button" className="sm" title="Asks Claude to write a live, clickable page for this reply. That takes Claude much longer and costs more than Visualize." onClick={() => prefillChat(interactiveAsk(text, newest), session)}>Make it interactive <span className="meta">slower</span></button>
        </div>
      )}
    </div>
  )
})

export type ChatHandle = { prefill: (text: string) => void; send: (text: string) => void }

type Props = {
  board: BoardState; refresh: () => void; folder: string | null; trusted: boolean
  session: string | null; setSession: (id: string | null) => void; catalog: CatalogItem[]
  terminalFor: (session: string) => string | null; showTerminal: (id: string) => void
}

const storedFold = (session: string): boolean => {
  try {
    return localStorage.getItem(`waiting-folded:${session}`) === '1'
  } catch {
    return false // storage unavailable: shown open, as by default
  }
}

const ChatPanel = forwardRef<ChatHandle, Props>(function ChatPanel({ board, refresh, folder, trusted, session, setSession, catalog, terminalFor, showTerminal }, ref) {
  // The chat's last events, bounded (chat-events.ts); more: older ones exist (Load earlier).
  const [chatEvents, setChatEvents] = useState<ChatEvents>(EMPTY_CHAT)
  // copy: shown from Signoff's saved copy; gone: Claude Code deleted it and there is no copy (main/transcript-copies.ts).
  const [saved, setSaved] = useState<'copy' | 'gone' | null>(null)
  const events = chatEvents.events
  const [live, setLive] = useState('')
  const [status, setStatus] = useState<ChatStatus | null>(null)
  const [input, setInput] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const [menuIndex, setMenuIndex] = useState(0)
  const [images, setImages] = useState<Img[]>([])
  const [attached, setAttached] = useState<Attached[]>([])
  const picker = useRef<HTMLInputElement>(null)
  // "Waiting on you" can be folded per session; remembered on this computer only (storage can fail: then it shows open).
  const [folded, setFolded] = useState<Record<string, boolean>>({})
  const waitingFolded = session ? folded[session] ?? storedFold(session) : false
  const toggleWaiting = (): void => {
    if (!session) return
    setFolded({ ...folded, [session]: !waitingFolded })
    try {
      if (waitingFolded) localStorage.removeItem(`waiting-folded:${session}`)
      else localStorage.setItem(`waiting-folded:${session}`, '1')
    } catch { /* not remembered; it still folds for now */ }
  }
  // A message naming another ticket waits here until you choose where it goes (main/context.ts route).
  type Choice = 'here' | 'existing' | 'new'
  const [routing, setRouting] = useState<{ key: string; current: string | null; existing: string | null; text: string; images: Img[]; files: Attached[] } | null>(null)
  const [files, setFiles] = useState<string[] | null>(null)
  const box = useRef<HTMLTextAreaElement>(null)
  const scroller = useRef<HTMLDivElement>(null)
  // Claude's text gets the same reference links as decision cards (D-ids, "step 7", older "point 7").
  // Depends on the session and its ticket only: a board refresh must not make every message re-render.
  const ticket = board.sessions.find((x) => x.id === session)?.ticket ?? null
  const md = useMemo<Components>(() => {
    const link = (kids: React.ReactNode): React.ReactNode => Children.map(kids, (k) => (typeof k === 'string' ? <Linked text={k} ticket={ticket} session={session} /> : k))
    // Inline code naming a file or definition: a link with a hover preview. Fenced blocks are coloured (ide/CodeBlock).
    const code: Components['code'] = ({ className, children, node }) => {
      const t = String(children)
      return !className && !t.includes('\n') && looksLikeRef(t) ? <CodeRef text={t} session={session} /> : <MdCode className={className} node={node}>{children}</MdCode>
    }
    return { ...MD_PARTS, p: ({ children }) => <p>{link(children)}</p>, li: ({ children }) => <li>{link(children)}</li>, code }
  }, [ticket, session])
  // A "point 7" link elsewhere: scroll to the newest message that describes it, and highlight it.
  useEffect(() => {
    const on = (e: Event): void => {
      const { session: s, anchor } = (e as CustomEvent<{ session: string; anchor: string }>).detail
      if (s !== session || !scroller.current) return
      const hit = [...scroller.current.querySelectorAll('.bubble.claude')].reverse().find((el) => el.textContent?.includes(anchor))
      hit?.scrollIntoView({ block: 'start', behavior: 'smooth' })
      hit?.classList.add('flash')
      setTimeout(() => hit?.classList.remove('flash'), 1600)
    }
    window.addEventListener('chat:goto', on)
    return () => window.removeEventListener('chat:goto', on)
  }, [session])

  // Shared sessions (started here, or from Terminal through the wrapper) work the same: the chat types into them.
  const shared = (s: { via: string | null; tmux: string | null }): boolean => s.via === 'chat' || !!s.tmux
  const current = board.sessions.find((s) => s.id === session)
  // The agent (SIGNOFF-49): a session's own; for a new chat, the one picked here, starting from Settings' default.
  const [nextEngine, setNextEngine] = useState<'claude' | 'antigravity'>('claude')
  useEffect(() => {
    void window.api.settings.get().then((x: { defaultEngine?: 'claude' | 'antigravity' }) => setNextEngine(x.defaultEngine ?? 'claude'))
  }, [])
  const engine = (current ? (current.engine === 'antigravity' ? 'antigravity' : 'claude') : nextEngine) as 'claude' | 'antigravity'
  const agentName = engine === 'antigravity' ? 'Antigravity' : 'Claude'
  const pickEngine = (e: 'claude' | 'antigravity'): void => {
    if (!session) return setNextEngine(e)
    void window.api.chat.setEngine(session, e).then(refresh, (x: unknown) => setErr(errText(x)))
  }
  // Picked session that runs in a terminal the app cannot reach: messages are queued on the board, not typed.
  const queued = !!current && !shared(current)
  const sent = board.messages.filter((m) => m.session === session)
  const term = queued ? terminalFor(session!) : null

  // Each session keeps its own unsent text and attachments (chat-drafts.ts). This runs in the render where the session
  // changed, so input/images/attached still hold the box of the session just left.
  const drafts = useRef(new Map<string, ChatDraft<Img, Attached>>())
  const draftKey = session ?? NEW_CHAT_DRAFT
  const shownDraft = useRef(draftKey)
  useEffect(() => {
    if (shownDraft.current === draftKey) return
    const next = swapDraft(drafts.current, shownDraft.current, draftKey, { input, images, attached })
    shownDraft.current = draftKey
    setInput(next.input)
    setImages(next.images)
    setAttached(next.attached)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only on a session switch; the box values are read, not watched
  }, [draftKey])

  useEffect(() => {
    setChatEvents(EMPTY_CHAT)
    setSaved(null)
    setLive('')
    if (!session || queued) return setStatus(null)
    let alive = true
    // The chat's end only (SIGNOFF-38-PERF/D1); Load earlier asks for more.
    window.api.chat.tail(session, KEEP_EVENTS).then((h: { events: Record<string, unknown>[]; more: boolean; copy?: true; gone?: 'deleted' }) => {
      if (!alive) return
      setChatEvents(loadedEvents(h.events, h.more, KEEP_EVENTS))
      setSaved(h.gone ? 'gone' : h.copy ? 'copy' : null)
    })
    // Events that arrive in the same task are added with one copy.
    let arriving: Record<string, unknown>[] = []
    const flush = (): void => {
      const batch = arriving
      arriving = []
      if (alive) setChatEvents((c) => appendEvents(c, batch))
    }
    window.api.chat.status(session).then((s: ChatStatus) => alive && setStatus(s))
    const offEvent = window.api.chat.onEvent(({ session: s, event }) => {
      if (s !== session) return
      if (event.type === 'stream_event') {
        const ev = event.event as { type?: string; delta?: { type?: string; text?: string } }
        if (ev?.type === 'message_start') setLive('')
        if (ev?.delta?.type === 'text_delta') setLive((t) => t + (ev.delta!.text ?? ''))
        return
      }
      if (event.type === 'assistant' || event.type === 'result') setLive('')
      if (!arriving.length) queueMicrotask(flush)
      arriving.push(event)
    })
    const offStatus = window.api.chat.onStatus((st) => st.session === session && setStatus(st))
    const offHandoff = window.api.chat.onHandoff((h) => h.from === session && setSession(h.to))
    return () => {
      alive = false
      offEvent()
      offStatus()
      offHandoff()
    }
  }, [session, queued])

  // A change map may read its files from this session's newest open review (a closed review's diffs are not on the board).
  const reviewFiles = useMemo((): ReviewFiles | null => {
    const r = board.reviews.filter((x) => x.session === session && x.status === 'open').sort((a, b) => b.created_at.localeCompare(a.created_at))[0]
    const changes = r?.changes.flatMap((c) => (c.diff === null ? [] : [{ file: c.file, diff: c.diff }]))
    return r && changes && changes.length === r.changes.length ? { title: r.title, changes } : null
  }, [board.reviews, session])
  // This session's comments on visual blocks: each block picks its own (visuals/BlockBody.tsx).
  const visualComments = useMemo(() => board.comments.filter((c) => c.session_id === session && c.root === VISUAL_ROOT), [board.comments, session])
  const rows = useMemo(() => toRows(events as never[]), [events])
  // One steps row per turn, under your message (all its tool calls); what Claude writes shows below as it comes.
  const shown = useMemo(() => foldTurns(rows), [rows])
  const newestText = useMemo(() => shown.reduce((at, r, i) => (r.kind === 'text' ? i : at), -1), [shown])
  useEffect(() => {
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight })
  }, [rows.length, live, sent.length])

  const send = async (text: string): Promise<void> => {
    if (!text.trim() && !images.length && !attached.length) return
    setErr(null)
    // /clear and /rename are handled by the app (a new chat, the chat's name); everything else goes to Claude Code.
    const cmd = /^\/(clear|rename)(?:\s+([\s\S]*))?$/.exec(text.trim())
    if (cmd && !queued) {
      const arg = (cmd[2] ?? '').trim()
      setInput('')
      if (cmd[1] === 'clear') return setSession(null)
      if (session && arg) await window.api.sessions.rename(session, arg).catch((e: unknown) => setErr(errText(e)))
      return refresh()
    }
    try {
      if (queued && term) {
        // Like typing in that terminal: multi-line text as a bracketed paste, then Enter.
        window.api.terminal.write(term, text.includes('\n') ? `\x1b[200~${text}\x1b[201~` : text)
        setTimeout(() => window.api.terminal.write(term, '\r'), 60)
        await window.api.board.typed(session!, text)
        showTerminal(term)
        setInput('')
        return refresh()
      }
      if (queued) {
        await window.api.board.message(session!, text)
        setInput('')
        return refresh()
      }
      // Same ticket, or none: sent here. Another ticket: you choose first (routing), then sendTo sends it.
      const r = await window.api.chat.send(session, text, images.map(({ mediaType, data }) => ({ mediaType, data })), undefined, attached.map((f) => f.path), session ? undefined : nextEngine)
      if (r.ask) return setRouting({ ...r.ask, text, images, files: attached })
      if (r.session !== session) setSession(r.session)
      setInput('')
      setImages([])
      setAttached([])
      refresh()
    } catch (e) {
      setErr(errText(e))
    }
  }
  // Voice input: hold 🎤 (slide up to lock) or hold ⌥Space. Words are added to the box live. macOS only.
  // Send or Enter while it listens stops the mic first, so the last words are sent too.
  const voice = useVoice({ text: () => input, setText: setInput, send: (t) => void send(t), error: setErr })
  const sendTo = async (choice: Choice): Promise<void> => {
    if (!routing) return
    try {
      const r = await window.api.chat.send(session, routing.text, routing.images.map(({ mediaType, data }) => ({ mediaType, data })), choice, routing.files.map((f) => f.path), nextEngine)
      setRouting(null)
      if (r.session !== session) setSession(r.session)
      setInput('')
      setImages([])
      setAttached([])
      refresh()
    } catch (e) {
      setErr(errText(e))
    }
  }
  // Visualize on a reply, "Ask Claude to fix" on a block: the request is added to the box, after what is there.
  useEffect(() => {
    const on = (e: Event): void => {
      const { text, session: s } = (e as CustomEvent<{ text: string; session: string | null }>).detail
      if (s && s !== session) return
      setInput((now) => (now.trim() ? `${now.replace(/\s+$/, '')}\n${text}` : text))
      setTimeout(() => box.current?.focus(), 0)
    }
    window.addEventListener(CHAT_PREFILL, on)
    return () => window.removeEventListener(CHAT_PREFILL, on)
  }, [session])
  useImperativeHandle(ref, () => ({
    prefill: (text) => {
      setInput(text)
      setTimeout(() => box.current?.focus(), 0)
    },
    send: (text) => void send(text)
  }))

  // "/" at the start: Claude Code commands and your skills. "@" before a word: files in the chat's folder.
  const slash = queued ? null : /^\/(\S*)$/.exec(input)
  const at = queued ? null : /(?:^|\s)@(\S*)$/.exec(input)
  useEffect(() => {
    if (at && files === null) window.api.chat.files(session).then(setFiles)
  }, [at !== null, files, session])
  useEffect(() => { setFiles(null); setRouting(null) }, [session])
  const menu: MenuItem[] = slash
    ? [...BUILTINS.map((b) => ({ key: 'b:' + b.name, label: '/' + b.name, desc: b.desc, source: 'Claude Code', insert: '/' + b.name + ' ' })),
       ...catalog.filter((c) => c.kind !== 'agent').map((c) => ({ key: c.kind + c.name, label: c.invoke, desc: c.description, source: c.source, insert: c.invoke + ' ' }))]
        .filter((m) => m.label.toLowerCase().includes('/' + slash[1].toLowerCase())).slice(0, 10)
    : at
      ? (files ?? []).filter((f) => f.toLowerCase().includes(at[1].toLowerCase())).slice(0, 10)
          .map((f) => ({ key: 'f:' + f, label: f, desc: '', source: 'file', insert: input.slice(0, input.length - at[1].length) + f + ' ' }))
      : []
  const pick = (m: MenuItem): void => {
    setInput(m.insert)
    setMenuIndex(0)
  }
  const simple = usePlainWords() !== null
  // Shift+Tab goes to the chat's terminal, so Claude Code cycles its own modes; the chip shows where it landed.
  const cycleMode = (): void => {
    if (!session || queued) return
    void window.api.chat.cycleMode(session)
  }
  const showChatTerminal = (): void => {
    if (session && !queued) void window.api.chat.terminal(session).then(showTerminal)
  }
  const command = (line: string): void => {
    if (session) window.api.chat.command(session, line).catch((e: unknown) => setErr(errText(e)))
  }
  // Attached files go to Claude with the next message:
  // - a file on disk (any type) as its path
  // - a pasted image with no file (a screenshot) as a saved copy: PNG, JPEG, GIF, WebP, up to 5 MB
  const addFiles = (list: FileList | File[]): void => {
    for (const f of Array.from(list)) {
      const path = window.api.chat.pathOf(f)
      if (path) {
        setAttached((xs) => xs.some((x) => x.path === path) ? xs : [...xs, { path, name: f.name }])
        continue
      }
      if (!['image/png', 'image/jpeg', 'image/gif', 'image/webp'].includes(f.type)) { setErr(`${f.name || 'This item'} is not a file on disk; only pasted images can be sent without one`); continue }
      if (f.size > 5 * 1024 * 1024) { setErr(`${f.name || 'image'} is over 5 MB`); continue }
      const r = new FileReader()
      r.onload = () => setImages((xs) => [...xs, { mediaType: f.type as Img['mediaType'], data: String(r.result).split(',')[1], name: f.name || 'pasted image' }])
      r.readAsDataURL(f)
    }
  }
  const onKey = (e: React.KeyboardEvent): void => {
    if (e.key === ' ' && e.altKey && onMac()) {
      e.preventDefault()
      if (!e.repeat) voice.press()
      return
    }
    if (e.key === 'Tab' && e.shiftKey) {
      e.preventDefault()
      return cycleMode()
    }
    if (e.key === 'Escape') {
      if (menu.length) return setInput(input + ' ')
      if (working && session) return void window.api.chat.interrupt(session)
    }
    if (menu.length && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      e.preventDefault()
      setMenuIndex((i) => (i + (e.key === 'ArrowDown' ? 1 : menu.length - 1)) % menu.length)
    } else if (menu.length && (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey))) {
      e.preventDefault()
      pick(menu[Math.min(menuIndex, menu.length - 1)])
    } else if (e.key === 'Enter' && !e.shiftKey && voice.stopAndSend()) {
      e.preventDefault()
    } else if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      void send(input)
    }
  }

  const approvals = board.approvals.filter((a) => a.session_id === session)
  const informed = board.decisions.filter((d) => d.session === session && d.level === 'inform' && d.status !== 'open').slice(-5).reverse()
  const openDecisions = board.decisions.filter((d) => d.session === session && d.status === 'open' && !d.later_at) // set aside: in Decisions → Later
  const openReviews = board.reviews.filter((r) => r.session === session && r.status === 'open')
  // A card signed here stays a moment, stamped, before it leaves the dock (board/sign-off.ts LINGER_MS).
  const justLeft = useLingering([...openDecisions.map((d) => d.id), ...openReviews.map((r) => r.id)])
  const decisions = board.decisions.filter((d) => d.session === session && (openDecisions.includes(d) || (justLeft.includes(d.id) && !!decisionStamp(d))))
  const reviews = board.reviews.filter((r) => r.session === session && (openReviews.includes(r) || (justLeft.includes(r.id) && !!reviewStamp(r))))
  // A menu in the terminal means Claude is waiting for you, not working.
  const termMenu = status?.menu ?? null
  const busy = !!status?.busy && !termMenu
  // Your message is still on its way in: Claude is not working on it yet.
  const sending = !!status?.sending
  const working = busy && !sending
  // The model of Claude's latest reply (opus, sonnet, haiku or fable), so the picker shows what is really answering.
  const replyModel = useMemo(() => {
    for (let i = events.length - 1; i >= 0; i--) {
      const m = (events[i] as { type?: string; message?: { model?: string } }).type === 'assistant' ? (events[i] as { message?: { model?: string } }).message?.model : undefined
      const fam = m && /(opus|sonnet|haiku|fable)/.exec(m)?.[1]
      if (fam) return fam
    }
    return null
  }, [events])
  const [choosing, setChoosing] = useState(false)
  const choose = (i: number): void => {
    if (!session || !termMenu) return
    setChoosing(true)
    window.api.chat.choose(session, termMenu, i).catch((e: unknown) => setErr(errText(e))).finally(() => setChoosing(false))
  }
  const todos = useMemo(() => latestTodos(events as never[]), [events])
  // The turn's newest tool step, in the steps row's words: what the working strip names when the hooks say nothing.
  const lastStep = useMemo(() => {
    const row = [...shown].reverse().find((r): r is StepsRow => r.kind === 'steps' && r.live)
    const step = row?.steps[row.steps.length - 1]
    return step ? `${step.name} ${toolSummary(step.name, step.input)}`.trim() : null
  }, [shown])

  const waiting = useMemo(() => (queued ? null : waitingInTerminal(events as never[])), [events, queued])

  // Visual blocks in the replies and in a plan card read the session's review and its comments from here.
  return (
    <ReviewFilesContext.Provider value={reviewFiles}><VisualCommentsContext.Provider value={visualComments}>
    <div className="chat">
      {/* No header row: pick, start, rename and remove sessions in the Sessions list; the terminal is in its Terminals tab. */}
      {current?.via === 'chat' && current.context_used ? <ContextMeter used={current.context_used} window={current.context_window} busy={busy} handoff={async () => {
        try {
          setSession(await window.api.chat.handoff(current.id))
        } catch (e) {
          setErr(errText(e))
        }
      }} /> : null}
      <div className="chat-log" ref={scroller}>
        {session && chatEvents.more && (
          <button className="link chat-earlier" onClick={() => {
            const n = earlierCount(chatEvents)
            void window.api.chat.tail(session, n).then((h: { events: Record<string, unknown>[]; more: boolean }) => setChatEvents(loadedEvents(h.events, h.more, n)))
          }}>
            Load earlier
          </button>
        )}
        {!session && (
          <div className="chat-empty">
            <EmptyState art="start" title="Start something worth signing." mark="worth signing.">
              {agentName} works in <code>{folder ?? 'no folder'}</code>. Its questions, changes and permission prompts show up here for you to sign off.
              <span className="meta">Type <code>/</code> for your skills and commands.</span>
            </EmptyState>
          </div>
        )}
        {queued && (
          <div className="queued-note">
            {term
              ? <><b>{current!.title || current!.ticket || 'This session'}</b> runs in a terminal tab here. What you send is typed into it, as if you typed it there. <button className="link" onClick={() => showTerminal(term)}>Show terminal</button></>
              : <><b>{current!.title || current!.ticket || 'This session'}</b> runs in a terminal outside the app, which the app cannot type into. Messages are queued and delivered when it next checks the board: when it finishes a turn, or while it waits on a decision.</>}
            {current!.description && <div className="meta">{current!.description}</div>}
          </div>
        )}
        {saved === 'gone' && <div className="queued-note">This conversation is gone: Claude Code deletes chats that were not touched for a while (its cleanupPeriodDays setting). Signoff keeps copies from now on.</div>}
        {saved === 'copy' && <div className="meta">Showing Signoff&apos;s saved copy (the original was deleted)</div>}
        {queued && sent.map((m) => (
          <div key={m.id} className="bubble you">
            {m.text}
            <div className="bubble-meta">{m.by === 'typed' ? `Typed into its terminal ${time(m.created_at)}` : m.delivered_at ? `Delivered ${time(m.delivered_at)}` : `Queued ${time(m.created_at)}`}</div>
          </div>
        ))}
        {shown.map((r, i) =>
          r.kind === 'steps' ? <Steps key={i} r={r} live={busy && r.live} />
          : r.kind === 'prompt' ? <div key={i} className="bubble you">{r.text}{r.images ? <div className="bubble-meta">{r.images} image{r.images > 1 ? 's' : ''} attached</div> : null}</div>
          : r.kind === 'text' ? <MessageText key={i} text={r.text} md={md} session={session} newest={i === newestText} />
          : r.kind === 'tool' ? <ToolLine key={i} t={r} />
          : r.kind === 'handoff-note' ? <details key={i} className="handoff-note"><summary>Handoff note sent to Claude</summary><pre>{r.text}</pre></details>
          : r.kind === 'notice' ? <div key={i} className="notice-row">{r.text}{r.link && <> <button className="link" onClick={() => setSession(r.link!.to)}>{r.link.label}</button></>}</div>
          : r.kind === 'result' ? <div key={i} className={'turn-end' + (r.isError ? ' bad' : '')}>{r.text}</div>
          : r.undelivered ? <div key={i} className="err">{r.text} <button className="link" onClick={() => session && window.api.chat.pressEnter(session).catch((e: unknown) => setErr(errText(e)))}>Press Enter</button> <button className="link" onClick={showChatTerminal}>Open terminal</button></div>
          : <div key={i} className="err">{r.text}</div>
        )}
        {live && <MessageText text={live} md={md} session={session} streaming />}
        {sending && <div className="working-strip quiet" role="status"><Icon name="send" /><b>Sending your message…</b></div>}
        {working && !live && approvals.length === 0 && <WorkingStrip agent={agentName} running={runningNow(current?.activity, lastStep)} since={workingSince(current?.activity)} />}
      </div>
      {informed.length > 0 && (
        <details className="informed">
          <summary>Claude decided {informed.length === 5 ? 'the last 5' : informed.length} for you · the code already settles these</summary>
          {informed.map((d) => <DecisionCard key={d.id} d={d} b={board} refresh={refresh} />)}
        </details>
      )}
      {todos.length > 0 && (
        <details className="todos" open={todos.some((t) => t.status !== 'completed')}>
          <summary>Claude's tasks · {todos.filter((t) => t.status === 'completed').length}/{todos.length} done</summary>
          {todos.map((t, i) => <div key={i} className={'todo ' + t.status}>{t.status === 'completed' ? '✓' : t.status === 'in_progress' ? '▸' : '○'} {t.status === 'in_progress' && t.activeForm ? t.activeForm : t.content}</div>)}
        </details>
      )}
      {termMenu && (
        <details className="ccard warn in-terminal fold" open>
          <summary title="Click to fold or open"><Flag>In the terminal</Flag><b>Claude is waiting for you in the terminal</b></summary>
          {waiting && <div className="meta">{waiting.kind === 'plan' ? waiting.text.slice(0, 400) : waiting.text}</div>}
          {termMenu.detail.length > 0 && <pre className="cmd">{termMenu.detail.join('\n')}</pre>}
          <div className="term-q">{termMenu.question}</div>
          <div className="term-options">
            {termMenu.options.map((o, i) => <button key={i} disabled={choosing} className={i === termMenu.selected ? 'primary' : ''} onClick={() => choose(i)}>{o}</button>)}
          </div>
          <div className="bar"><button className="link" onClick={showChatTerminal}>Answer in terminal instead</button></div>
        </details>
      )}
      {waiting && !termMenu && (
        <details className="ccard warn in-terminal fold" open>
          <summary title="Click to fold or open"><Flag>In the terminal</Flag><b>{waiting.kind === 'plan' ? "Claude's plan is waiting for you in the terminal" : 'Claude is asking you in the terminal'}</b></summary>
          <div className="meta">{waiting.kind === 'plan' ? waiting.text.slice(0, 400) : waiting.text}</div>
          <div className="bar"><button className="primary" onClick={showChatTerminal}>Answer in terminal</button></div>
        </details>
      )}
      {(approvals.length > 0 || decisions.length > 0 || reviews.length > 0) && (
        <div className="chat-waiting">
          <button className="waiting-title" onClick={toggleWaiting} title={waitingFolded ? 'Show what is waiting' : 'Fold this away; the count stays'}>
            <Chev open={!waitingFolded} /> Waiting on you ({approvals.length + openDecisions.length + openReviews.length})
          </button>
          {!waitingFolded && <>
            {approvals.map((a) => <ApprovalCard key={a.id} a={a} toTerminal={showChatTerminal} who={current?.title ?? null} folder={folder} />)}
            {decisions.map((d) => <DecisionCard key={d.id} d={d} b={board} refresh={refresh} />)}
            {reviews.map((r) => <ReviewCard key={r.id} r={r} b={board} refresh={refresh} />)}
          </>}
        </div>
      )}
      <div className="composer" data-tour="composer">
        {menu.length > 0 && (
          <div className="slash-menu">
            {menu.map((m, i) => (
              <div key={m.key} className={i === menuIndex ? 'on' : ''} onMouseDown={(e) => { e.preventDefault(); pick(m) }}>
                <b>{m.label}</b><span>{m.desc}</span><em>{m.source}</em>
              </div>
            ))}
          </div>
        )}
        {(images.length > 0 || attached.length > 0) && (
          <div className="img-chips">
            {attached.map((f, i) => (
              <span key={f.path} className="img-chip" title={f.path}>
                <Icon name="clip" />{f.name}
                <button className="row-act" onClick={() => setAttached(attached.filter((_, j) => j !== i))}>×</button>
              </span>
            ))}
            {images.map((im, i) => (
              <span key={i} className="img-chip">
                <img src={`data:${im.mediaType};base64,${im.data}`} alt="" />{im.name}
                <button className="row-act" onClick={() => setImages(images.filter((_, j) => j !== i))}>×</button>
              </span>
            ))}
          </div>
        )}
        {/* One box: the text, then one row of controls (agent, mode, model, effort, Just talk) and the buttons; the ring shows when the text has the keyboard. */}
        <div className="composer-box">
        <textarea ref={box} value={input} disabled={!queued && (!trusted || !folder)} onChange={(e) => { setInput(e.target.value); setMenuIndex(0) }} onKeyDown={onKey}
          onKeyUp={(e) => { if (e.key === ' ' || e.key === 'Alt') voice.release() }}
          onPaste={(e) => { if (e.clipboardData.files.length) { e.preventDefault(); addFiles(e.clipboardData.files) } }}
          onDragOver={(e) => e.preventDefault()} onDrop={(e) => { if (e.dataTransfer.files.length) { e.preventDefault(); addFiles(e.dataTransfer.files) } }}
          placeholder={queued ? (term ? 'Type to this session (sent to its terminal)' : 'Message this session (queued until it checks the board)') : !folder ? 'Open a folder to start' : !trusted ? 'Trust this folder to chat' : busy ? `${agentName} is working. You can queue a message. Esc stops.` : `Ask ${agentName} · / commands and skills · @ files · drop or paste files · ⇧Tab mode`} />
        <div className="composer-bar">
          {/* What is set now: the mode from Claude Code's footer, the model of its latest reply, the effort last chosen here. */}
          {!queued && <select className="engine-pick" value={engine} title="The agent this session runs on. A session keeps its agent once its conversation starts."
            onChange={(e) => pickEngine(e.target.value as 'claude' | 'antigravity')}>
            <option value="claude">Claude</option>
            <option value="antigravity">Antigravity</option>
          </select>}
          {/* Simple: the mode is in the Claude asks menu, and here only when it stands out. */}
          {!queued && <>{(!simple || modeStandsOut(current?.mode)) && <select className="mode-pick" value={current?.mode || 'default'} disabled={!session} title="Claude Code permission mode (⇧Tab cycles it)"
            onChange={(e) => session && void window.api.chat.setMode(session, e.target.value).catch((x: unknown) => setErr(errText(x)))}>
            {MODES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>}
          {engine === 'claude' && <><select value={replyModel ?? current?.model ?? ''} disabled={!session} onChange={(e) => e.target.value && command(`/model ${e.target.value}`)} title="Model (sends /model)">
            {!(replyModel ?? current?.model) && <option value="">Default model</option>}
            {MODELS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
          <select value={current?.effort ?? ''} disabled={!session} onChange={(e) => e.target.value && command(`/effort ${e.target.value}`)} title="Effort (sends /effort)">
            {!current?.effort && <option value="">Default effort</option>}
            {EFFORTS.map((x) => <option key={x} value={x}>{x[0].toUpperCase() + x.slice(1)} effort</option>)}
          </select></>}</>}
          {!queued && <JustTalkToggle session={session} />}
          <span className="grow" />
          {working && <button onClick={() => session && window.api.chat.interrupt(session)}>Stop</button>}
          {!queued && <button className="attach" disabled={!trusted || !folder} title="Attach files (or drop or paste them in the box)" onClick={() => picker.current?.click()}><Icon name="clip" /></button>}
          <input ref={picker} type="file" multiple hidden onChange={(e) => { if (e.target.files) addFiles(e.target.files); e.target.value = '' }} />
          {onMac() && <MicButton voice={voice} disabled={!queued && (!trusted || !folder)} />}
          <button className="primary send" disabled={(!input.trim() && !images.length && !attached.length && voice.state === 'off') || (!queued && !trusted)} onClick={() => { if (!voice.stopAndSend()) void send(input) }}><Icon name="send" />{queued && !term ? 'Queue' : 'Send'}</button>
        </div>
        </div>
        {routing && (
          <div className="route-ask">
            <div>This mentions <b>{routing.key}</b>{routing.current ? <>, but this chat is on <b>{routing.current}</b></> : ''}. Where should it go?</div>
            <div className="bar">
              {routing.current && <button className="primary" onClick={() => void sendTo('here')}>Keep in this chat</button>}
              {routing.existing && <button className={routing.current ? '' : 'primary'} onClick={() => void sendTo('existing')}>Go to the {routing.key} chat</button>}
              <button onClick={() => void sendTo('new')}>New chat for {routing.key}</button>
              <button className="link" onClick={() => setRouting(null)}>Cancel</button>
            </div>
          </div>
        )}
        {err && <div className="err">{err}</div>}
      </div>
    </div>
    </VisualCommentsContext.Provider></ReviewFilesContext.Provider>
  )
})
export default ChatPanel

// How full this chat's context is. Past the handoff point the chat continues in a fresh one by itself (Settings).
function ContextMeter({ used, window: win, busy, handoff }: { used: number; window: number | null; busy: boolean; handoff: () => void }): React.JSX.Element {
  const pct = win ? Math.min(100, Math.round((100 * used) / win)) : null
  const k = (n: number): string => (n >= 1000 ? `${Math.round(n / 1000)}k` : String(n))
  return (
    <div className="ctx">
      <div className="ctx-bar"><div className={'ctx-fill' + (pct !== null && pct >= 70 ? ' hot' : '')} style={{ width: `${pct ?? 0}%` }} /></div>
      <span className="meta">{pct !== null ? `Context ${pct}%` : 'Context'} · {k(used)}{win ? ` / ${k(win)}` : ''}</span>
      <button className="link" disabled={busy} onClick={handoff} title="Start a fresh chat with a handoff note from the board">Fresh chat ⇢</button>
    </div>
  )
}

// The blue strip while Claude works: what runs now, and for how long. Its clock ticks here, not in the chat.
// since null (the hooks gave no start): it counts from when the strip appeared.
function WorkingStrip({ agent, running, since }: { agent: string; running: string | null; since: number | null }): React.JSX.Element {
  const [shownAt] = useState(() => Date.now())
  const [now, setNow] = useState(shownAt)
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [])
  return (
    <div className="working-strip" role="status" aria-label={`${agent} is working${running ? `: ${running}` : ''}`}>
      <Icon name="more" /><b>Working</b>
      <span className="working-now">{running ?? `${agent} is working…`}</span>
      <span className="working-time" aria-hidden="true">{elapsed(since ?? shownAt, now)}</span>
    </div>
  )
}

// A turn's tool calls as one line: how many of each, and while it runs, the one it is on. Expand to see each.
function Steps({ r, live }: { r: StepsRow; live: boolean }): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const last = r.steps[r.steps.length - 1]
  const now = last ? `${last.name} ${toolSummary(last.name, last.input)}` : ''
  const failed = r.steps.some((s) => s.isError)
  return (
    <div className={'steps' + (live ? ' live' : '') + (open ? ' open' : '')}>
      <button className="steps-head" aria-expanded={open} onClick={() => setOpen(!open)} title={open ? 'Hide the steps' : 'Show every step: commands, files read and edited, notes'}>
        {/* Done: a tick (a warning mark if a step failed). Running: the blue dots. Always with the words beside it. */}
        <span className={'steps-mark' + (live ? ' live' : failed ? ' failed' : '')} aria-hidden="true"><Icon name={live ? 'more' : failed ? 'alert' : 'check'} /></span>
        <span className="steps-sum">{stepsSummary(r.steps)}</span>
        {live && <span className="steps-now">{now}</span>}
        <Chev open={open} />
      </button>
      {open && (
        <div className="steps-body">
          {r.steps.map((s, i) => <ToolLine key={i} t={s} />)}
        </div>
      )}
    </div>
  )
}

function ToolLine({ t }: { t: ToolRow }): React.JSX.Element {
  const state = t.result === undefined ? 'running' : t.isError ? 'failed' : 'done'
  return (
    <details className={'tool ' + state}>
      <summary><span className="tool-name">{t.name}</span> <span className="tool-arg"><Redacted text={toolSummary(t.name, t.input)} /></span></summary>
      {t.result !== undefined && <pre><Redacted text={t.result.slice(0, 4000)} />{t.result.length > 4000 ? '\n…' : ''}</pre>}
    </details>
  )
}

