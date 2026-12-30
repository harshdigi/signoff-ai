// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { keys, onMac } from './ide/platform'
import { press } from './ide/press'
import { menuMove } from './ide/menu-keys'
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Group, Panel, Separator } from 'react-resizable-panels'
import { useBoard } from './board/useBoard'
import ChatPanel, { type ChatHandle } from './chat/ChatPanel'
import BottomPanel from './ide/BottomPanel'
import Editor, { FileDiffView } from './ide/Editor'
import { ordered } from './ide/review-order'
import { useChanges, useFolderData, useScoped, useWorkspace } from './ide/hooks'
import Palette, { type Command } from './ide/Palette'
import Settings, { type SettingsStart } from './ide/Settings'
import TestsView from './ide/Tests'
import { StartTicket } from './ide/Ticket'
import { CostChip } from './ide/Cost'
import SearchView from './ide/Search'
import SetupScreen, { useSetup } from './ide/Setup'
import { AccessScreens } from './ide/Access'
import { useAccess } from './ide/use-access'
import { FeedbackScreens } from './ide/Feedback'
import { StandingOffer } from './ide/StandingOffer'
import IntegrationsView from './ide/Integrations'
import ShortcutsHelp from './ide/Shortcuts'
import { DecisionsSideView, SessionsView, SkillsView, type View } from './ide/Sidebar'
import ReviewList from './ide/Review'
import RunView from './ide/Run'
import SessionPage, { type SessionTab } from './ide/SessionPage'
import WorkflowsView from './ide/Workflows'
import ResumePicker from './ide/Resume'
import { RefsProvider, type Nav } from './board/Refs'
import Toolbar from './ide/Toolbar'
import FilesView from './ide/FilesView'
import { Icon } from './ide/icons'
import { TourOverlay, useTour } from './ide/Tour'
import { PLAIN, PlainWordsContext } from './ide/plain-words'
import NoticeStack from './ide/NoticeStack'
import type { NoticeTarget } from '../../shared/need-notice'
import { addonViewKey, MORE_LABEL, moreEntries, RAIL, SETTINGS_LABEL, type AddonView, type Layout } from './ide/simple-layout'
import { Menu } from './ide/Menu'
import { useDeveloperMode } from './ide/use-developer-mode'
import { useAddons } from './addons/use-addons'
import { waitingLine } from './addons/waiting'
import { addonRegistry } from './addons/window-addons'
import { applyFileIcons, type FileIconsChoice } from './ide/builtin-icons'
import { setFileTypes } from './ide/languages'
import type { FileTypes } from '../../shared/file-types'
import { addonEvents } from './addons/window-addons'
import { AddonSideView } from './addons/AddonParts'
import { ReviewCard } from './board/Cards'
import { onYou, reviewOnYou } from './board/types'
import { SignOffContext } from './board/sign-off-context'
import { reviewStamp } from './board/sign-off'
import { useLingering } from './board/use-lingering'
import { StampInk } from './board/SignParts'
import { Display } from './ide/EmptyState'
import { CHIP_ICON, sessionsHere, waitingBySession } from './ide/session-list'
import { tally, type TallyKind } from './ide/tally'
import { base, errText, itemKey, tabKey, type CatalogItem, type DiffMode, type EditorTab, type Pin, type Task, type Term, type Workflow, type ReviewView, type Scope } from './ide/types'

// The IDE window (IDE/D8, IDE/D20): toolbar, rail + sidebar, editor tabs with the session page, terminal panel, status bar.
// The rail (SIGNOFF-60): Sessions, Needs you, Files, Search, then More when Show advanced tools is on, and Settings.
const REVIEW_PROMPT = 'Review my uncommitted changes (git diff, including untracked files). Report bugs, risks and convention problems with file:line. Do not edit any files.'

export default function App(): React.JSX.Element {
  const { board, error, refresh } = useBoard()
  const { ws, setWs } = useWorkspace()
  const folder = ws?.current ?? null
  const trusted = !!folder && !!ws?.trusted.includes(folder)
  // The folder-wide change list (status bar, flow docs, worktree diffs) is always the whole branch; Review has its own scopes.
  const diffMode: DiffMode = 'branch'
  const { changes, error: changesError } = useChanges(folder, diffMode)
  const changedCount = changes?.groups.reduce((n, g) => n + g.files.length, 0) ?? 0
  const mainSet = changes?.groups.find((g) => g.main)
  // Flow docs whose anchors point at changed files (IDE/D16 G); empty when no docs folder is set.
  const [docs, setDocs] = useState<{ doc: string; headings: string[]; files: string[] }[]>([])
  useEffect(() => {
    if (folder) window.api.flows.touched().then(setDocs, () => setDocs([]))
  }, [folder, changes])
  const { tasks, catalog, reloadCatalog, reloadTasks } = useFolderData(folder)
  // Tell main whether the window is on screen: its background checks pause while it is not (SIGNOFF-38-PERF/D5).
  useEffect(() => {
    const report = (): void => window.api.visible(!document.hidden)
    report()
    document.addEventListener('visibilitychange', report)
    return () => document.removeEventListener('visibilitychange', report)
  }, [])
  const chat = useRef<ChatHandle>(null)

  const [view, setView] = useState<View | AddonView>('sessions')
  const [sidebar, setSidebar] = useState(true)
  const [tabs, setTabs] = useState<EditorTab[]>([{ kind: 'session' }, { kind: 'decisions' }])
  const [active, setActiveTab] = useState('session')
  // The page under opened files (a session, or all decisions): closing the file shown goes back to it.
  const [page, setPage] = useState<'session' | 'decisions'>('session')
  const setActive = useCallback((k: string): void => {
    if (k === 'session' || k === 'decisions') setPage(k)
    setActiveTab(k)
  }, [])
  // The file shown in the editor, revealed in the Files view.
  const shown = tabs.find((t) => tabKey(t) === active)
  const activeFile = useMemo(() => (shown && (shown.kind === 'file' || shown.kind === 'diff') ? { root: shown.root, path: shown.path } : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [shown?.kind, shown && 'root' in shown ? shown.root : null, shown && 'path' in shown ? shown.path : null])
  const [chatId, setChatId] = useState<string | null>(null)
  const [sessionTab, setSessionTab] = useState<SessionTab>('chat')
  // Review (Files changed): the scope picked, over the selected session's repos (or the open folder's repo).
  const [scope, setScope] = useState<{ scope: Scope; commit?: string | null }>({ scope: 'session' })
  const reviewView: ReviewView = { session: chatId, scope: chatId || scope.scope !== 'session' ? scope.scope : 'ticket', commit: scope.commit ?? null }
  // Only while the review list or a diff opened from it is on screen.
  const reviewing = (active === 'session' && sessionTab === 'files') || tabs.some((t) => t.kind === 'diff' && !!t.view && tabKey(t) === active)
  const { scoped, error: scopedError, reload: reloadScoped } = useScoped(folder ? reviewView : null, reviewing)
  const [terms, setTerms] = useState<Term[]>([])
  // The bottom panel has terminals that belong to no session (shells, tasks); a session's own are in its Terminals tab.
  const [activeTerm, setActiveTerm] = useState<string | null>(null)
  const [sessionTerm, setSessionTerm] = useState<string | null>(null)
  const [panel, setPanel] = useState(false)
  // The diff open inside Files changed (null: the list of changed files).
  const [fileDiff, setFileDiff] = useState<{ root: string; path: string; view: ReviewView } | null>(null)
  // Full screen: macOS hides its window buttons, so the top bar needs no space for them.
  const [fullScreen, setFullScreen] = useState(false)
  useEffect(() => {
    void window.api.window.isFullScreen().then(setFullScreen)
    return window.api.window.onFullScreen(setFullScreen)
  }, [])
  const [palette, setPalette] = useState(false)
  const [searchFocus, setSearchFocus] = useState(0)  // bumped to focus the Search tab's box (⌘K)
  const [resuming, setResuming] = useState(false)
  // Settings: null closed; else where it opens (a section, or Extensions & health).
  const [settings, setSettings] = useState<SettingsStart | null>(null)
  const [startingTicket, setStartingTicket] = useState(false)
  const [shortcutsHelp, setShortcutsHelp] = useState(false)
  // Pinned skills (top bar) and the one that runs when the app opens, from Settings.
  // confirmBeforeSignOff false until Settings is read: a click on an option answers, as it always has.
  const [prefs, setPrefs] = useState<{ pins: Pin[]; onOpen: string | null; customizeSession: string | null; confirmBeforeSignOff: boolean }>({ pins: [], onOpen: null, customizeSession: null, confirmBeforeSignOff: false })
  // A status picked on the status bar's tally: the Sessions list shows only those sessions (click it again to clear).
  const [sessionFilter, setSessionFilter] = useState<TallyKind | null>(null)
  // Simple or Pro (Settings and View → Show advanced tools: off = simple). null until read: the window waits rather than guess.
  const [layout, setLayout] = useState<Layout | null>(null)
  const loadPrefs = useCallback(() => {
    window.api.settings.get().then((s: { pins: Pin[]; onOpen: string | null; layout: Layout; customizeSession: string | null; confirmBeforeSignOff?: boolean; fileIcons: FileIconsChoice; fileTypes: FileTypes }) => { applyFileIcons(addonRegistry, s.fileIcons); setFileTypes(s.fileTypes); setPrefs({ pins: s.pins, onOpen: s.onOpen, customizeSession: s.customizeSession, confirmBeforeSignOff: s.confirmBeforeSignOff === true }); setLayout(s.layout) })
  }, [])
  useEffect(loadPrefs, [loadPrefs])
  useEffect(() => window.api.settings.onLayout(setLayout), [])
  const simple = layout === 'simple'
  // Developer mode (main enforces it): add-on views under More, Customize Signoff, Extensions & health.
  const developer = useDeveloperMode().on
  const [workflows, setWorkflows] = useState<Workflow[]>([])
  const loadWorkflows = useCallback(() => void window.api.workflows.list().then(setWorkflows), [])
  useEffect(loadWorkflows, [loadWorkflows])
  // A setup created from a chat's proposal card shows in Workflows at once.
  useEffect(() => {
    window.addEventListener('workflows-changed', loadWorkflows)
    return () => window.removeEventListener('workflows-changed', loadWorkflows)
  }, [loadWorkflows])
  // Setup opens by itself on start when Claude Code, sign-in or git is missing; dismissing hides it for this run.
  const setup = useSetup()
  const access = useAccess()
  const [setupOpen, setSetupOpen] = useState<boolean | null>(null)
  useEffect(() => {
    if (setup.state && setupOpen === null) setSetupOpen(!(setup.state.claude.ok && setup.state.auth.ok && setup.state.git.ok && setup.state.tmux.ok))
  }, [setup.state, setupOpen])
  const [notice, setNotice] = useState<string | null>(null)
  // No flow docs for this folder yet: offered once (docsOffer). Generate starts a session that asks which flows to write.
  const [docsOffer, setDocsOffer] = useState(false)
  // Flow docs are built in: with none set, the app looks near the open folder once and says what it picked.
  useEffect(() => {
    if (!folder) return
    void window.api.flows.detect().then((r) => {
      if (r.set) setNotice(`Flow docs: using ${r.set}. Every session checks them before writing code. Change it in Settings → Claude's toolbox.`)
      setDocsOffer(r.offer)
    })
  }, [folder])
  const [dark, setDark] = useState(matchMedia('(prefers-color-scheme: dark)').matches)

  useEffect(() => {
    const m = matchMedia('(prefers-color-scheme: dark)')
    const on = (): void => setDark(m.matches)
    m.addEventListener('change', on)
    return () => m.removeEventListener('change', on)
  }, [])

  // Terminals survive a window reload: list what main still has.
  // A session's terminal (its chat view, or Claude in a terminal) leaves its Terminals tab when it ends, and main lets
  // go of it, so they do not pile up: each suspended or resumed chat used to leave a "Chat (exited)" tab behind
  // (SIGNOFF-45-TERMS). Shells and tasks in the bottom panel stay, marked exited, so their last output can be read;
  // tests, tasks and installs only until main closes them, 10 min after they finish (terminals.ts closeAfterExit).
  useEffect(() => {
    const ended = (t: { exited: boolean; session: string | null }): boolean => t.exited && !!t.session
    window.api.terminal.list().then((ts: { id: string; command: string; exited: boolean; session: string | null }[]) => {
      for (const t of ts.filter(ended)) void window.api.terminal.close(t.id)
      setTerms(ts.filter((t) => !ended(t)).map((t) => ({ id: t.id, title: t.command === 'claude' ? 'Claude' : 'Shell', exited: t.exited, session: t.session })))
    })
    const offExit = window.api.terminal.onExit((e) => setTerms((ts) => {
      const t = ts.find((x) => x.id === e.id)
      if (t?.session) {
        void window.api.terminal.close(e.id)
        return ts.filter((x) => x.id !== e.id)
      }
      return ts.map((x) => (x.id === e.id ? { ...x, exited: true } : x))
    }))
    // Main let go of it (a finished job after its grace period): its tab goes too.
    const offClosed = window.api.terminal.onClosed((e) => setTerms((ts) => ts.filter((x) => x.id !== e.id)))
    return () => { offExit(); offClosed() }
  }, [])
  // Each chat is a Claude Code terminal the app starts: list it in its session's Terminals tab when it starts.
  useEffect(() => window.api.chat.onStatus((s) => {
    if (!s.terminal) return
    setTerms((ts) => (ts.some((t) => t.id === s.terminal) ? ts : [...ts, { id: s.terminal!, title: 'Chat', exited: false, session: s.session }]))
  }), [])

  const fail = (e: unknown): void => setNotice(errText(e))
  // Your add-ons (addons/): their commands, side views and keys; their notices use the notice line.
  const addons = useAddons(board, setNotice)
  // Add-ons that wait for your OK: one quiet line, never a dialog (addons/waiting.ts). Closed for this run by its ×.
  const addonsWaiting = waitingLine(addons.state)
  const [addonsWaitingClosed, setAddonsWaitingClosed] = useState(false)
  const addonView = view.startsWith('addon:') ? addons.sideViews.find((s) => addonViewKey({ addon: s.addon, id: s.view.id }) === view) ?? null : null
  const openSearch = (): void => { setView('search'); setSidebar(true); setSearchFocus((n) => n + 1) }
  const openTab = useCallback((t: EditorTab) => {
    if (t.kind === 'file') addonEvents.emit('fileOpened', { root: t.root, path: t.path })
    // A file already open from Search takes the new line; other tabs stay as they are.
    setTabs((ts) => (ts.some((x) => tabKey(x) === tabKey(t)) ? (t.kind === 'file' ? ts.map((x) => (tabKey(x) === tabKey(t) ? t : x)) : ts) : [...ts, t]))
    setActive(tabKey(t))
  }, [])
  // A code reference clicked anywhere (chat, decisions, reviews) opens that file at that line; a flow doc opens in a doc tab.
  useEffect(() => {
    const on = (e: Event): void => {
      const r = (e as CustomEvent<{ root: string; path: string; line: number }>).detail
      openTab({ kind: 'file', root: r.root, path: r.path, line: r.line, at: Date.now() })
    }
    window.addEventListener('open-code', on)
    const onDoc = (e: Event): void => openTab({ kind: 'doc', id: (e as CustomEvent<string>).detail })
    window.addEventListener('open-doc', onDoc)
    return () => {
      window.removeEventListener('open-code', on)
      window.removeEventListener('open-doc', onDoc)
    }
  }, [openTab])
  // Prev / Next in a diff: the next file takes the same tab instead of opening one more.
  // A breakpoint from the diff goes to that repo's "Attach debugger" terminal (rdbg): pause, set it, continue.
  const breakAt = (root: string, path: string, line: number): boolean => {
    const repo = base(root)
    const t = terms.find((x) => !x.exited && x.title === `${repo}: Attach debugger`)
    if (!t) {
      setNotice(`No debugger attached for ${repo}. Start the server, then Run → ${repo} → Attach debugger.`)
      return false
    }
    window.api.terminal.write(t.id, '\x03')
    setTimeout(() => window.api.terminal.write(t.id, `break ${root}/${path}:${line}\r`), 300)
    setTimeout(() => window.api.terminal.write(t.id, 'c\r'), 700)
    setActiveTerm(t.id)
    setPanel(true)
    return true
  }
  const replaceTab = (oldKey: string, t: EditorTab): void => {
    setTabs((ts) => {
      const at = ts.findIndex((x) => tabKey(x) === oldKey)
      const rest = ts.filter((x) => tabKey(x) !== tabKey(t))
      const i = rest.findIndex((x) => tabKey(x) === oldKey)
      return at < 0 || i < 0 ? [...rest, t] : [...rest.slice(0, i), t, ...rest.slice(i + 1)]
    })
    setActive(tabKey(t))
  }
  const closeTab = (k: string): void => {
    setTabs((ts) => ts.filter((t) => tabKey(t) !== k))
    if (active === k) setActive(page)
  }
  const openSession = (id: string | null, tab: SessionTab = 'chat'): void => {
    setChatId(id)
    setSessionTab(tab)
    setActive('session')
  }
  // Customize Signoff (main/customize-session.ts): opened, or made on first use; prefs pick up its id for the pin.
  const openCustomize = (): void => void window.api.addons.customize().then((id) => { openSession(id); loadPrefs() }, fail)
  const generateDocs = (): void => void window.api.flows.generate().then((id) => { setDocsOffer(false); openSession(id) }, (e: unknown) => setNotice(errText(e)))
  const skipDocs = (): void => void window.api.flows.dismissOffer().then(() => setDocsOffer(false))
  // "Go to session" on a decision or review card opens that session's chat (setters only, so no stale state).
  useEffect(() => {
    const on = (e: Event): void => {
      setChatId((e as CustomEvent<string>).detail)
      setSessionTab('chat')
      setActive('session')
    }
    window.addEventListener('open-session', on)
    return () => window.removeEventListener('open-session', on)
  }, [])
  // Where reference links go (board/Refs.tsx). The target is highlighted once the tab has rendered it.
  const flash = (selector: string): void => {
    setTimeout(() => {
      const el = document.querySelector(selector)
      el?.scrollIntoView({ block: 'center', behavior: 'smooth' })
      el?.classList.add('flash')
      setTimeout(() => el?.classList.remove('flash'), 1600)
    }, 150)
  }
  const navNow: Nav = {
    openDecision: (id) => {
      const d = board?.decisions.find((x) => x.id === id)
      if (d?.session && board?.sessions.some((s) => s.id === d.session)) openSession(d.session, 'decisions')
      else openTab({ kind: 'decisions' })
      flash(`[data-decision="${id}"]`)
    },
    openTicket: (key) => openTab({ kind: 'ticket', id: key }),
    gotoChat: (session, anchor) => {
      openSession(session, 'chat')
      setTimeout(() => window.dispatchEvent(new CustomEvent('chat:goto', { detail: { session, anchor } })), 150)
    }
  }
  // One object for the app's life, so the links' context changes only with the board (a new value re-renders every
  // link in the chat); each call goes to the newest functions.
  const navRef = useRef(navNow)
  useEffect(() => { navRef.current = navNow })
  const nav = useMemo<Nav>(() => ({
    openDecision: (id) => navRef.current.openDecision(id),
    openTicket: (key) => navRef.current.openTicket(key),
    gotoChat: (session, anchor) => navRef.current.gotoChat(session, anchor)
  }), [])
  const refs = useMemo(() => ({ board, nav }), [board, nav])
  // Open on a notice (in the app, or a clicked macOS notification): a decision's card, else its session's tab.
  // A review with no session has no session tab: the Decisions tab lists it.
  const openNotice = (t: NoticeTarget): void => {
    if ('restartSessions' in t) void window.api.sessions.restartHosted().catch(fail)
    else if ('decision' in t) nav.openDecision(t.decision)
    else if (t.session) openSession(t.session, t.tab)
    else openTab({ kind: 'decisions' })
  }
  const openNoticeRef = useRef(openNotice)
  useEffect(() => { openNoticeRef.current = openNotice })
  useEffect(() => window.api.notices.onOpen((t) => openNoticeRef.current(t)), [])
  // The selected session's Claude terminal, started if needed (the Terminals tab asks for it when it has none).
  const startSessionTerminal = useCallback((): void => {
    if (chatId) window.api.chat.terminal(chatId).then((id: string) => { setSessionTerm(id); setSessionTab('terminals') }, fail)
  }, [chatId, fail])
  const showSessionTerminal = (id: string): void => {
    setSessionTerm(id)
    setSessionTab('terminals')
    setActive('session')
  }
  // A terminal with a session goes to that session's Terminals tab; one without, to the bottom panel.
  const addTerm = (info: { id: string }, title: string, session: string | null = null): void => {
    setTerms((ts) => [...ts, { id: info.id, title, exited: false, session }])
    if (session) return setSessionTerm(info.id)
    setActiveTerm(info.id)
    setPanel(true)
  }
  const newShell = (): void => void window.api.terminal.spawnShell().then((i) => addTerm(i, 'Shell'), fail)
  const startWorkflow = (id: string): void => void window.api.chat.create(id).then((sid) => openSession(sid), fail)
  const current = board?.sessions.find((s) => s.id === chatId)
  const newSessionShell = (): void => {
    if (current) void window.api.terminal.spawnShell(current.cwd ?? undefined, current.id).then((i) => addTerm(i, 'Shell', current.id), fail)
  }
  // The app picks the session id, so it knows which terminal a session lives in and can type into it from the chat panel.
  const newClaude = (): void => {
    const sid = crypto.randomUUID()
    void window.api.terminal.spawnClaude(['--session-id', sid], sid).then((i) => { addTerm(i, 'Claude', sid); openSession(sid, 'terminals') }, fail)
  }
  const terminalFor = (sid: string): string | null => terms.find((t) => t.session === sid && !t.exited)?.id ?? null
  const closeTerm = (id: string): void => {
    void window.api.terminal.close(id)
    setTerms((ts) => ts.filter((t) => t.id !== id))
  }
  const runTask = (t: Task): void => void window.api.tasks.run(t.id).then((i: { id: string }) => addTerm(i, `${t.repo}: ${t.label}`), fail)
  // Skills that take arguments go into the input for the user to finish; agents too.
  const runSkill = (c: CatalogItem): void => chat.current?.prefill(c.invoke + (c.invoke.endsWith(' ') ? '' : ' '))
  const review = (): void => chat.current?.send(REVIEW_PROMPT)
  // A pinned skill is a routine: it runs straight away (agents still go to the input, they need a task).
  const runPinned = (c: CatalogItem): void => (c.kind === 'agent' ? runSkill(c) : chat.current?.send(c.invoke))
  const pinned = prefs.pins.flatMap((p) => {
    const item = catalog.find((c) => itemKey(c) === p.key)
    return item ? [{ label: p.label, item }] : []
  })
  const togglePin = (c: CatalogItem): void => {
    const key = itemKey(c)
    const pins = prefs.pins.some((p) => p.key === key) ? prefs.pins.filter((p) => p.key !== key) : [...prefs.pins, { key, label: c.name.replace(/[-_]/g, ' ').replace(/^./, (x) => x.toUpperCase()) }]
    window.api.settings.save({ pins, onOpen: pins.some((p) => p.key === prefs.onOpen) ? prefs.onOpen : null }).then(loadPrefs, fail)
  }
  // Your docs skill when you have one (e.g. update-product-docs); otherwise a plain prompt with the docs and files.
  const updateDocs = (): void => {
    const skill = catalog.find((c) => c.role === 'docs')
    if (skill) return chat.current?.prefill(skill.invoke + ' ')
    chat.current?.send(`These flow docs have anchors on files I changed:\n${docs.map((d) => `- ${d.doc} (anchors on ${d.files.join(', ')})`).join('\n')}\n\nCheck each against the code now and propose doc updates as a review. Keep every claim anchored to file:line, and fix anchors whose lines moved.`)
  }
  const pickFolder = (): void => void window.api.workspace.pick().then(setWs, fail)
  const openFolder = (p: string): void => void window.api.workspace.open(p).then(setWs, fail)
  // The walkthrough's tiny git repo in the app's data folder: made once, opened and trusted (the app wrote it).
  const openSample = (): void => void window.api.tour.sample().then(setWs, fail)
  const trust = (yes: boolean): void => {
    if (folder) void window.api.workspace.trust(folder, yes).then(setWs, fail)
  }

  // Opening a folder resumes its most recent chat, if it has one.
  const lastChat = board?.sessions.find((s) => s.via === 'chat' && s.cwd === folder && !s.archived)?.id ?? null
  const [chatFolder, setChatFolder] = useState<string | null>(null)
  useEffect(() => {
    if (!board || chatFolder === folder) return
    setChatFolder(folder)
    setChatId(lastChat)
  }, [board, folder, chatFolder, lastChat])

  // Run on open: once per app start, when setup is done, a trusted folder is open and the skill is known.
  const ranOnOpen = useRef(false)
  useEffect(() => {
    if (ranOnOpen.current || !prefs.onOpen || !trusted || !setup.state?.claude.ok || !setup.state.auth.ok) return
    const item = catalog.find((c) => itemKey(c) === prefs.onOpen)
    if (!item) return
    ranOnOpen.current = true
    openSession(null)
    setTimeout(() => runPinned(item), 300)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prefs.onOpen, trusted, setup.state, catalog])

  // signoff:// links from Shortcuts and Siri. Only pinned skills run straight away; the rest wait in the input.
  useEffect(() => window.api.onDeepLink((l) => {
    openSession(null)
    // A link from outside (a website, another app) only fills the chat box; you press Send. It never runs anything.
    if (l.action === 'ask') return void setTimeout(() => chat.current?.prefill(l.text), 300)
    const item = catalog.find((c) => c.name === l.skill)
    if (!item) return setNotice(`No skill called ${l.skill} here.`)
    setNotice(`A link asked to run ${item.name}. It is in the chat box: press Send to run it.`)
    setTimeout(() => runSkill(item), 300)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [catalog, prefs])

  // ⇧⌘J: the Needs you page, on the next card waiting there (after the one that has the keyboard; the last wraps to the
  // first). ⌘Enter then signs a question or an approval, as its button does.
  const nextNeedsYou = (): void => {
    openTab({ kind: 'decisions' })
    // Once the page has rendered.
    setTimeout(() => {
      const cards = [...document.querySelectorAll<HTMLElement>('[data-tour="decisions"] [data-needs-you]')]
      const to = menuMove('ArrowDown', cards.findIndex((c) => c.contains(document.activeElement)), cards.length)
      if (to === null) return
      cards[to].focus({ preventScroll: true })
      cards[to].scrollIntoView({ block: 'start', behavior: 'smooth' })
    }, 150)
  }

  // Keyboard: ⌘N new session, ⇧⌘J next card waiting on you, ⇧⌘P commands, ⌘K search (in both layouts), ⌘J terminal panel, ⌘B sidebar.
  useEffect(() => {
    const on = (e: KeyboardEvent): void => {
      if (!(e.metaKey || e.ctrlKey)) return
      const k = e.key.toLowerCase()
      if (k === 'p' && e.shiftKey) { e.preventDefault(); setPalette(true) }
      if (k === 'k') { e.preventDefault(); openSearch() }
      // Ctrl+N belongs to a shell in a terminal: ⌘N on a Mac, Ctrl+Shift+N elsewhere.
      if (k === 'n' && (onMac() ? e.metaKey && !e.shiftKey : e.shiftKey)) { e.preventDefault(); openSession(null) }
      if (k === 'j' && e.shiftKey && (e.metaKey || !onMac())) { e.preventDefault(); return nextNeedsYou() }
      if (k === 'j') { e.preventDefault(); setPanel((p) => !p) }
      if (k === 'b') { e.preventDefault(); setSidebar((s) => !s) }
    }
    window.addEventListener('keydown', on)
    return () => window.removeEventListener('keydown', on)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps -- openSearch, openSession and nextNeedsYou only call setters

  const showView = (v: View | AddonView): void => { setView(v); setSidebar(true) }
  const commands = useMemo<Command[]>(() => [
    { id: 'open', label: 'Open Folder…', run: pickFolder },
    { id: 'chat', label: 'New Session', detail: keys('⌘N'), run: () => openSession(null) },
    { id: 'search', label: 'Search code, files, questions and chats', detail: keys('⌘K'), run: () => openSearch() },
    { id: 'resume', label: 'Resume an earlier Claude conversation…', run: () => setResuming(true) },
    { id: 'shell', label: 'New Terminal', run: newShell },
    { id: 'claude', label: 'New Claude Terminal', detail: 'interactive claude as its own session', run: newClaude },
    { id: 'panel', label: 'Toggle Terminal Panel', detail: keys('⌘J'), run: () => setPanel((p) => !p) },
    { id: 'side', label: 'Toggle Sidebar', detail: keys('⌘B'), run: () => setSidebar((s) => !s) },
    { id: 'decisions', label: `Show ${PLAIN.needsYou}`, detail: 'everything waiting on you, plus history', run: () => openTab({ kind: 'decisions' }) },
    { id: 'next', label: 'Next waiting on you', detail: keys('⇧⌘J'), run: nextNeedsYou },
    { id: 'review', label: 'Review uncommitted changes', run: review },
    { id: 'ticket', label: 'Start Ticket…', detail: 'plan, subtasks, a branch per subtask', run: () => setStartingTicket(true) },
    { id: 'run', label: 'Show Run', detail: 'servers, consoles, tests', run: () => showView('run') },
    { id: 'teams', label: 'Show Teams', detail: 'several sessions working together', run: () => showView('workflows') },
    { id: 'skills', label: 'Show Skills', detail: 'browse, pin, create', run: () => showView('skills') },
    { id: 'integrations', label: 'Show Tools', detail: 'connect Slack, GitHub and others', run: () => showView('mcps') },
    ...(onMac() ? [{ id: 'shortcuts', label: 'Siri & Shortcuts', detail: 'voice commands through the Shortcuts app', run: () => setShortcutsHelp(true) }] : []),
    ...pinned.map((p) => ({ id: 'pin:' + p.item.name, label: `Run: ${p.label}`, detail: p.item.invoke, run: () => runPinned(p.item) })),
    { id: 'setup', label: 'Check setup', detail: 'Claude Code, sign-in, git, session engine', run: () => { setup.recheck(); setSetupOpen(true) } },
    { id: 'restart-sessions', label: 'Restart background sessions', detail: 'stops each running session and starts it again under this version', run: () => void window.api.sessions.restartHosted().catch(fail) },
    { id: 'settings', label: 'Settings', run: () => setSettings({}) },
    { id: 'updates', label: 'Check for updates', detail: 'opens the releases page in your browser', run: () => void window.api.updates.open().catch(fail) },
    { id: 'layout', label: simple ? `${PLAIN.advancedTools}: turn on` : `${PLAIN.advancedTools}: turn off`, detail: simple ? 'More on the left, every session tab' : 'back to the short rail and five tabs', run: () => void window.api.settings.save({ layout: simple ? 'pro' : 'simple' }).then(loadPrefs, fail) },
    // Developer mode only: the app's own extension tools.
    ...(developer ? [
      { id: 'customize', label: 'Customize Signoff', detail: 'ask Claude to change the app for you, as add-ons', run: openCustomize },
      { id: 'addons', label: 'Show Extensions & health', detail: 'add-ons, language servers, what the app runs', run: () => setSettings({ page: 'extensions' }) },
      { id: 'safe-mode', label: addons.state?.safeMode ? 'Restart normally (with add-ons)' : 'Restart in safe mode', detail: 'no add-ons load', run: () => void window.api.addons.restart(!addons.state?.safeMode) },
      ...addons.commands
    ] : []),
    ...(ws?.recent ?? []).map((p) => ({ id: 'recent:' + p, label: `Open Recent: ${base(p)}`, detail: p, run: () => openFolder(p) })),
    ...tasks.tasks.map((t) => ({ id: 'task:' + t.id, label: `Run: ${t.repo} · ${t.label}`, detail: t.command, run: () => runTask(t) })),
    ...catalog.map((c) => ({ id: 'cat:' + c.kind + c.name, label: `${c.kind === 'agent' ? 'Agent' : 'Skill'}: ${c.name}`, detail: c.description.slice(0, 80), run: () => runSkill(c) }))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  ], [ws, tasks, catalog, simple, developer, addons.commands, addons.state?.safeMode])

  // First-run walkthrough (ide/Tour.tsx). Leaving its Setup step closes Setup.
  const setupOk = setup.state ? setup.state.claude.ok && setup.state.auth.ok && setup.state.git.ok && setup.state.tmux.ok : null
  const tour = useTour({
    board, folder, chatId, setupOk, refresh, layout: layout ?? 'pro', openNewSession: () => openSession(null), prefill: (t) => chat.current?.prefill(t),
    showSessions: () => { setView('sessions'); setSidebar(true) }, openDecisions: () => openTab({ kind: 'decisions' })
  })
  const wasAtSetup = useRef(false)
  useEffect(() => {
    if (wasAtSetup.current && !tour.atSetup) setSetupOpen(false)
    wasAtSetup.current = tour.atSetup
  }, [tour.atSetup])

  // Simple's Changes: a change signed there stays a moment, stamped (board/sign-off.ts LINGER_MS).
  const openSessionReviews = board && simple && current ? board.reviews.filter((r) => r.session === current.id && r.status === 'open') : []
  const reviewsJustLeft = useLingering(openSessionReviews.map((r) => r.id))

  if (!board || !ws || !layout) return <p className="empty pad">{error ? `Could not read the board: ${error}` : 'Loading…'}</p>
  const waiting = board.decisions.filter(onYou).length + board.reviews.filter(reviewOnYou).length + board.approvals.length
  // More (Show advanced tools): the views off the rail; lit while one of them is in the sidebar.
  const more = moreEntries(layout, developer, addons.sideViews.map((x) => ({ addon: x.addon, id: x.view.id, title: x.view.title })))
  const inMore = !RAIL.some((e) => e.view === view)
  const sessionReviews = simple && current ? board.reviews.filter((r) => r.session === current.id && (r.status === 'open' || (reviewsJustLeft.includes(r.id) && !!reviewStamp(r)))) : []
  // The status bar's tally: this folder's sessions by status (ide/tally.ts).
  const pinnedSession = developer ? prefs.customizeSession : null
  const tallyItems = tally(sessionsHere(board.sessions, folder, pinnedSession), waitingBySession(board))
  const pickTally = (kind: TallyKind): void => { setSessionFilter((f) => (f === kind ? null : kind)); setView('sessions'); setSidebar(true) }
  const chatStatus = current
  const sessionTerms = chatId ? terms.filter((t) => t.session === chatId) : []
  const nameTerm = (t: Term): Term => {
    // Name a Claude terminal after its chat or session.
    const s = t.session ? board.sessions.find((x) => x.id === t.session) : undefined
    return s && t.title !== 'Shell' ? { ...t, title: `${s.via === 'chat' ? 'Chat' : 'Claude'}: ${(s.title || s.id.slice(0, 8)).slice(0, 28)}` } : t
  }

  // The editor with the session page.
  const editorPane = (
    <Editor folder={folder} tabs={tabs} page={page} active={active} setActive={setActive} close={closeTab} board={board} refresh={refresh} changes={changes} scoped={scoped} reloadScoped={reloadScoped} openTab={openTab} replaceTab={replaceTab} dark={dark} mode={diffMode} breakAt={breakAt} commentSession={reviewView.session ?? chatId}
      openChat={(id) => openSession(id)} ask={(t) => chat.current?.send(t)}
      sessionTitle={current?.title || (chatId ? chatId.slice(0, 8) : 'New session')}
      sessionPage={
        <SessionPage layout={layout} folder={folder} ask={(t) => chat.current?.send(t)} session={current ?? null} workflow={workflows.find((w) => w.id === current?.workflow) ?? null} board={board} refresh={refresh} tab={sessionTab} setTab={setSessionTab} open={(id) => openSession(id)}
          startTerminal={startSessionTerminal} showTerminal={(id, title) => addTerm({ id }, title)}
          terms={sessionTerms.map(nameTerm)} term={sessionTerm} setTerm={setSessionTerm} newShell={newSessionShell} closeTerm={closeTerm}
          chat={
            <ChatPanel ref={chat} board={board} refresh={refresh} folder={folder} trusted={trusted} session={chatId} setSession={setChatId} catalog={catalog}
              terminalFor={terminalFor} showTerminal={showSessionTerminal} />
          }
          files={
            <div className="files-tab">
              {changesError && <div className="err">{changesError}</div>}
              {/* Simple's Changes: this session's proposed changes first, as cards you can accept or reject. */}
              {!fileDiff && sessionReviews.map((r) => <ReviewCard key={r.id} r={r} b={board} refresh={refresh} />)}
              {/* A file's diff opens right here, in Files changed; ← goes back to the list. */}
              {fileDiff ? (
                <div className="files-diff">
                  <div className="files-back"><button className="link" onClick={() => setFileDiff(null)}>← All changed files</button></div>
                  <FileDiffView key={`${fileDiff.root}::${fileDiff.path}`} set={scoped?.groups.find((g) => g.root === fileDiff.root) ?? null} path={fileDiff.path} view={fileDiff.view} mode={diffMode} dark={dark}
                    ask={(t) => chat.current?.send(t)} openTab={openTab} entries={ordered(scoped)} reload={reloadScoped} breakAt={breakAt} board={board} commentSession={reviewView.session ?? chatId}
                    openChat={(id) => openSession(id)} go={(e) => setFileDiff({ root: e.set.root, path: e.file.path, view: fileDiff.view })} />
                </div>
              ) : (
              <ReviewList board={board} view={reviewView} setView={(v) => setScope({ scope: v.scope, commit: v.commit })} scoped={scoped} error={scopedError} retry={reloadScoped} active={active}
                openTab={(t) => (t.kind === 'diff' && t.view ? setFileDiff({ root: t.root, path: t.path, view: t.view }) : openTab(t))} docs={docs} updateDocs={updateDocs} />
              )}
              {!fileDiff && <details className="rv-kind rv-run">
              <summary>Run specs</summary>
              <TestsView changes={scoped ? { git: true, groups: scoped.groups } : null} trusted={trusted} analyse={(t) => { openSession(chatId); chat.current?.send(t) }} showTerminal={(id, title) => addTerm({ id }, title)} />
              </details>}
            </div>
          } />
      } />
  )

  return (
    <RefsProvider value={refs}>
    <PlainWordsContext.Provider value={simple ? PLAIN : null}>
    <SignOffContext.Provider value={prefs.confirmBeforeSignOff}>
    <div className="ide">
      <Toolbar fullScreen={fullScreen} sessionName={sidebar ? null : current?.title || null} ws={ws} branch={mainSet?.branch ?? null} tasks={tasks.tasks} catalog={catalog} trusted={trusted} pickFolder={pickFolder} openFolder={openFolder}
        runTask={runTask} runSkill={runSkill} review={review} palette={() => setPalette(true)} search={() => openSearch()} startTicket={() => setStartingTicket(true)}
        pinned={pinned} runPinned={runPinned} browseSkills={() => showView('skills')} />
      <AccessScreens view={access} />
      <FeedbackScreens view={access} />
      <StandingOffer />
      {folder && !trusted && (
        <div className="trust">
          <b>Do you trust the files in {base(folder)}?</b> Claude and tasks run code from this folder, including its Claude Code hooks and connected tools.
          <button className="primary" onClick={() => trust(true)}>Trust folder</button>
          <span className="meta">Until then nothing from this folder runs: no chat, no tasks and no git, so changes, files and search stay empty. You can take it back in Settings → Safety.</span>
        </div>
      )}
      {developer && addons.state?.safeMode && <div className="notice" {...press(() => setSettings({ page: 'extensions' }))}>Safe mode: no add-ons are loaded this run. <span className="meta">(click for Extensions &amp; health)</span></div>}
      {developer && addonsWaiting && !addonsWaitingClosed && (
        <div className="notice quiet" role="status">
          <span>{addonsWaiting}</span><span className="meta">·</span>
          <button className="link" onClick={() => setSettings({ page: 'extensions' })}>Review</button>
          <span className="grow" />
          <button className="link" title="Hide until the app is opened again" aria-label="Hide this notice" onClick={() => setAddonsWaitingClosed(true)}>×</button>
        </div>
      )}
      {notice && <div className="notice" {...press(() => setNotice(null))}>{notice} <span className="meta">(click to dismiss)</span></div>}
      {docsOffer && (
        <div className="notice docs-offer">
          <b>No flow docs for this folder yet.</b> Claude can write them from your code: it explores the repos, lists the business flows, and you pick which to document before anything is written. Every session then reads them before changing code.
          <span className="bar"><button className="primary" disabled={!trusted} title={trusted ? '' : 'Trust the folder first'} onClick={generateDocs}>Generate flow docs</button><button onClick={skipDocs}>Not now</button></span>
        </div>
      )}
      <div className="ide-main">
        <nav className="activity" aria-label="Main">
          {/* The places used daily, each with its word. */}
          {RAIL.map((e) => (
            <button key={e.view} className={view === e.view && sidebar ? 'on' : ''} title={keys(e.title)} onClick={() => (view === e.view ? setSidebar(!sidebar) : showView(e.view))}>
              <Icon name={e.icon} /><span className="rail-label">{e.label}</span>{e.view === 'decisions' && waiting > 0 ? <span className="badge warn">{waiting}</span> : null}
            </button>
          ))}
          {/* Show advanced tools: everything else is one flyout. Add-on views are listed in it (developer mode), never on the rail. */}
          {more && (
            <Menu className="rail-more" panelClass="rail-flyout" trigger={({ toggle }) => (
              <button className={inMore && sidebar ? 'on' : ''} title="More tools: Run, Teams, Skills, Tools" onClick={toggle}>
                <Icon name="more" /><span className="rail-label">{MORE_LABEL}</span>
              </button>
            )}>
              {more.map((m, i) => (
                <Fragment key={m.view}>
                  {!m.icon && more[i - 1]?.icon && <div className="dd-head">Add-on views</div>}
                  <div className={view === m.view ? 'on' : ''} title={keys(m.title)} onClick={() => showView(m.view)}>
                    <Icon name={m.icon ?? 'puzzle'} />{m.label}
                  </div>
                </Fragment>
              ))}
            </Menu>
          )}
          <span className="grow" />
          <button title="Settings" onClick={() => setSettings({})}><Icon name="gear" /><span className="rail-label">{SETTINGS_LABEL}</span></button>
        </nav>
        <Group orientation="horizontal" className="ide-panels">
          {sidebar && (
            <>
              <Panel id="side" defaultSize="18" minSize={180}>
                <div className="sidebar">
                  {/* The other views draw their own title row, with their icon buttons (ide/SideHead). */}
                  {(view === 'search' || view === 'run') && <div className="side-title">{view === 'search' ? 'SEARCH' : 'RUN'}</div>}
                  {/* The one way to start a session from here, in both layouts (the list's header keeps only History). */}
                  {folder && view === 'sessions' && <button className="primary wide new-session-btn" data-tour="new-session" title={keys('New session (⌘N)')} onClick={() => openSession(null)}><Icon name="plus" />New session</button>}
                  {!folder && view === 'sessions' ? (
                    <div className="side-body"><button className="primary wide" onClick={pickFolder}>Open Folder…</button></div>
                  ) : view === 'decisions' ? <DecisionsSideView board={board} openSession={(id) => openSession(id, 'decisions')} openAll={() => openTab({ kind: 'decisions' })} />
                    : view === 'sessions' ? <SessionsView board={board} folder={folder} current={chatId} pinned={pinnedSession} openSession={openSession} newSession={() => openSession(null)} resume={() => setResuming(true)} openTab={openTab} filter={sessionFilter} clearFilter={() => setSessionFilter(null)} />
                    : view === 'files' ? <FilesView key={folder ?? ''} folder={folder} active={activeFile} openTab={openTab} />
                    : view === 'search' ? <SearchView focus={searchFocus} openTab={openTab} openChat={(id) => openSession(id)} />
                    : view === 'run' ? <RunView tasks={tasks.tasks} trusted={trusted} run={runTask} reload={reloadTasks}
                        session={chatId} openChat={() => openSession(chatId)} ask={(text) => chat.current?.send(text)} />
                    : view === 'mcps' ? <IntegrationsView trusted={trusted} showTerminal={(id, title) => addTerm({ id }, title)} />
                    : addonView ? <AddonSideView addon={addonView.addon} view={addonView.view} />
                    : view.startsWith('addon:') ? <div className="side-body"><p className="empty">This add-on view is gone (its add-on was switched off or changed).</p></div>
                    : view === 'workflows' ? <WorkflowsView workflows={workflows} reload={loadWorkflows} trusted={trusted} start={startWorkflow} openSession={(id) => openSession(id)} routines={pinned} run={runPinned} />
                    : <SkillsView catalog={catalog} run={runSkill} pins={prefs.pins} togglePin={togglePin} created={reloadCatalog} />}
                </div>
              </Panel>
              <Separator className="sep v" />
            </>
          )}
          <Panel id="center" minSize={320}>
            <Group orientation="vertical">
              <Panel id="editor" minSize={120}>
                {folder ? (
                  editorPane
                ) : (
                  <Welcome recent={ws.recent} pick={pickFolder} open={openFolder} sample={openSample} />
                )}
              </Panel>
              {panel && (
                <>
                  <Separator className="sep h" />
                  <Panel id="panel" defaultSize="32" minSize={100}>
                    <BottomPanel terms={terms.filter((t) => !t.session)} active={activeTerm} setActive={setActiveTerm} close={closeTerm} newShell={newShell} newClaude={newClaude} hide={() => setPanel(false)}
                      title="TERMINAL" empty="No terminal. Start a shell, or run a task from the toolbar. A session's own terminals are in its Terminals tab." />
                  </Panel>
                </>
              )}
            </Group>
          </Panel>
        </Group>
      </div>
      <footer className="status">
        {/* The tally, both layouts: this folder's sessions by status, each an icon and its words. A click lists them. */}
        {tallyItems.length > 0 && (
          <span className="tally" role="group" aria-label="Sessions by status">
            {tallyItems.map((t) => (
              <button key={t.kind} className={`tally-item ${t.kind}${sessionFilter === t.kind ? ' on' : ''}`} aria-pressed={sessionFilter === t.kind}
                title={sessionFilter === t.kind ? 'Show every session again' : `Show the ${t.n} session${t.n === 1 ? '' : 's'}: ${t.words}`} onClick={() => pickTally(t.kind)}>
                <Icon name={CHIP_ICON[t.kind]} />{t.n} {t.words}
              </button>
            ))}
          </span>
        )}
        {tallyItems.length > 0 && <span className="status-div" aria-hidden="true" />}
        <span>{folder ? base(folder) : 'No folder'}</span>
        {mainSet?.branch && <span className="status-item"><Icon name="branch" />{mainSet.branch}</span>}
        {changes?.git && <span>{changedCount} changed{changes.groups.length > 1 ? ` in ${changes.groups.length} worktrees` : ''}</span>}
        <span className="grow" />
        <CostChip session={chatId} />
        {chatStatus?.via === 'chat' && <span>{chatStatus.mode === 'acceptEdits' ? 'Accept edits' : chatStatus.mode === 'plan' ? 'Plan' : chatStatus.mode === 'auto' ? 'Auto' : 'Manual'} · {chatStatus.model || 'default model'}</span>}
        {!panel && <button className="status-link" onClick={() => setPanel(true)}><Icon name="terminal" />Terminal {keys('⌘J')}</button>}
      </footer>
      {palette && <Palette commands={commands} close={() => setPalette(false)} />}
      {resuming && <ResumePicker close={() => setResuming(false)} opened={(id) => openSession(id)} />}
      {settings && <Settings start={settings} close={() => { setSettings(null); loadPrefs() }} changed={loadPrefs} catalog={catalog} addons={addons} setWs={setWs}
        customize={openCustomize} openShortcuts={() => setShortcutsHelp(true)} openView={showView} openSession={(id) => openSession(id)}
        showTerminal={(id, title) => { addTerm({ id }, title); setPanel(true) }} />}
      {shortcutsHelp && <ShortcutsHelp close={() => setShortcutsHelp(false)} pinned={pinned.map((p) => p.item.name)} />}
      {(setupOpen || tour.atSetup) && <SetupScreen state={setup.state} recheck={setup.recheck} showTerminal={(id, title) => addTerm({ id }, title)}
        tour={tour.atSetup ? { skip: () => tour.press('skip') } : undefined} close={() => { setSetupOpen(false); if (tour.atSetup) tour.press('next') }} />}
      <TourOverlay tour={tour} />
      <NoticeStack open={openNotice} />
      <StampInk />
      {startingTicket && <StartTicket close={() => setStartingTicket(false)} started={(key, session) => { openTab({ kind: 'ticket', id: key }); setChatId(session) }} openTicket={(key) => openTab({ kind: 'ticket', id: key })} />}
    </div>
    </SignOffContext.Provider>
    </PlainWordsContext.Provider>
    </RefsProvider>
  )
}

function Welcome({ recent, pick, open, sample }: { recent: string[]; pick: () => void; open: (p: string) => void; sample: () => void }): React.JSX.Element {
  return (
    <div className="welcome" data-tour="pick-project">
      <h1 className="display"><Display text="Signoff AI" mark="Signoff" /></h1>
      <p>Claude Code, with every decision, review and approval in one place.</p>
      <span className="bar"><button className="primary" onClick={pick}>Open Folder…</button><button onClick={sample} title="A tiny git repo in the app's data folder, made for trying things out">Use sample project instead</button></span>
      {recent.length > 0 && <><h3>Recent</h3>{recent.map((p) => <div key={p} className="link" {...press(() => open(p))}>{base(p)} <span className="meta">{p}</span></div>)}</>}
    </div>
  )
}
