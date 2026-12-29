// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { press } from './press'
import { lazy, useEffect, useRef, useState } from 'react'
import { SessionView } from '../board/Views'
import { label, waitingOn, type BoardState, type Session } from '../board/types'
import BottomPanel from './BottomPanel'
import TestPlan from './TestPlan'
import Result from './Result'
import ReviewLoop from './ReviewLoop'
import { loopInputs } from './review-loop'
import JobChip from './JobChip'
import Ship from './Ship'
import MonitorPanel from './MonitorPanel'
import Story from './Story'
import ClaudeAsks from '../chat/ClaudeAsks'
import GodModeSwitch from './GodModeSwitch'
import { useGodMode } from './use-god-mode'
import { toRows, toolSummary, type ToolRow } from '../chat/transcript'
import { errText, type Term, type Workflow } from './types'
import { Icon } from './icons'
import SimpleTabs from './SimpleTabs'
import type { Layout } from './simple-layout'
import { LazyPart } from '../components/LazyPart'

// The map (React Flow, its layout) is its own chunk, loaded when a session first shows Map β.
const ProjectMap = lazy(() => import('./ProjectMap'))

// One session, in tabs (IDE/D20): Chat, Files changed, Decisions, Agents, Terminals; Map β with God mode on (SIGNOFF-51).
// - Chat and Files changed are passed in, so the chat stays mounted (the toolbar sends to it) on any tab.
import type { SessionTab } from './simple-layout'
export type { SessionTab }

type Props = {
  session: Session | null; workflow: Workflow | null; board: BoardState; refresh: () => void
  tab: SessionTab; setTab: (t: SessionTab) => void
  chat: React.ReactNode; files: React.ReactNode
  terms: Term[]; term: string | null; setTerm: (id: string) => void; newShell: () => void; closeTerm: (id: string) => void
  open: (session: string) => void
  ask: (text: string) => void  // send to this session's chat
  startTerminal: () => void // start (or attach) this session's Claude terminal
  showTerminal: (id: string, title: string) => void // show a terminal the app started (Map β: build the code graph)
  folder: string | null // the open folder (permission prompts on the Questions tab)
  layout: Layout // simple: five tabs and More ▸ (SimpleTabs)
}

export default function SessionPage({ session: s, board, refresh, tab, setTab, chat, files, terms, term, setTerm, newShell, closeTerm, open, ask, startTerminal, showTerminal, layout, folder }: Props): React.JSX.Element {
  const waiting = s ? waitingOn(board, s.id) : 0
  const children = s ? board.sessions.filter((c) => c.parent_id === s.id && !c.archived) : []
  const plan = s ? board.tests.filter((t) => t.plan === (s.ticket ?? s.id)) : []
  const running = terms.filter((t) => !t.exited).length
  const [err, setErr] = useState<string | null>(null)
  const god = useGodMode(s?.id ?? null)
  // The tab row: the job chip measures it, to shorten before the row takes another line.
  const tabRow = useRef<HTMLDivElement>(null)
  // Map β closes with God mode: the page goes back to Chat.
  const mapGone = tab === 'map' && !!god.mode && !(god.mode.beta && god.mode.on)
  useEffect(() => { if (mapGone) setTab('chat') }, [mapGone, setTab])
  // Map β stays mounted once opened (hidden on other tabs), so its view, zoom and picks survive a tab switch.
  // It is unmounted when God mode goes off or another session opens.
  const godOn = !!god.mode && god.mode.beta && god.mode.on
  const [mapFor, setMapFor] = useState<string | null>(null)
  const mapWanted = !godOn ? null : tab === 'map' && s ? s.id : mapFor
  if (mapWanted !== mapFor) setMapFor(mapWanted) // adjusted while rendering (React's pattern for state derived from props)
  // Opening Terminals starts the session's Claude terminal when it has none yet (a session the chat can type into).
  const hasClaudeTerm = !!s && terms.some((t) => t.session === s.id && !t.exited)
  // Once per session until its terminal shows up, so a slow start is not asked for twice.
  const asked = useRef<string | null>(null)
  useEffect(() => { if (hasClaudeTerm) asked.current = null }, [hasClaudeTerm])
  // The open session is never suspended for being idle (SIGNOFF-42-IDLE).
  const shownId = s?.id ?? null
  useEffect(() => {
    window.api.viewing(shownId)
    return () => window.api.viewing(null)
  }, [shownId])
  useEffect(() => {
    if (tab !== 'terminals' || !s || !(s.via === 'chat' || s.tmux) || hasClaudeTerm || asked.current === s.id) return
    asked.current = s.id
    startTerminal()
  }, [tab, s, hasClaudeTerm, startTerminal])
  const tabs: [SessionTab, string, number | null][] = [
    ['chat', 'Chat', null], ['files', 'Files changed', null], ['tests', 'Test plan', plan.length ? plan.filter((t) => t.status === 'pass').length : null], ['result', 'Result', null], ['ship', 'Ship', null], ['monitor', 'Monitor', null], ['story', 'Story', null], ['decisions', 'Decisions', waiting || null],
    ['agents', 'Agents', children.length || null], ['terminals', 'Terminals', running || null],
    ...(god.mode?.beta && god.mode.on ? [['map', 'Map β', null] as [SessionTab, string, null]] : [])
  ]
  return (
    <div className="session-page">
      <div className="subtabs session-tabs" ref={tabRow}>
        {layout === 'simple' ? <SimpleTabs tab={tab} setTab={setTab} tabs={tabs} /> : tabs.map(([k, name, n]) => (
          <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{name}{n !== null && <span className={k === 'decisions' ? 'count' : 'n'}>{n}</span>}</button>
        ))}
        {/* Both layouts: the ticket's factory job (when it has one), the project map switch (beta only) and how much Claude asks. */}
        <span className="tabs-right">{s && <JobChip s={s} b={board} open={open} openDecisions={() => setTab('decisions')} row={tabRow} />}<GodModeSwitch {...god} /><ClaudeAsks session={s?.id ?? null} claudeMode={s?.mode ?? null} /></span>
        {err && <span className="err">{err}</span>}
      </div>
      <div className="session-body">
        <div className="session-pane" hidden={tab !== 'chat'}>{chat}</div>
        <div className="session-pane" hidden={tab !== 'files'}>{files}</div>
        {tab === 'decisions' && (s ? <SessionView s={s} b={board} refresh={refresh} terminal={null} folder={folder} /> : <p className="empty pad">Questions show here once the chat has started.</p>)}
        {tab === 'tests' && (s ? <TestPlan s={s} b={board} ask={ask} openChat={() => setTab('chat')} /> : <p className="empty pad">The test plan starts once the chat has.</p>)}
        {tab === 'result' && (s ? <Result s={s} b={board} openDecisions={() => setTab('decisions')} /> : <p className="empty pad">The result starts once the chat has.</p>)}
        {tab === 'ship' && (s ? <Ship s={s} b={board} ask={ask} openChat={() => setTab('chat')} /> : <p className="empty pad">Nothing to ship yet.</p>)}
        {tab === 'monitor' && (s ? <div className="view"><MonitorPanel key={s.id} session={s.id} /></div> : <p className="empty pad">No session.</p>)}
        {tab === 'story' && (s ? <Story session={s.id} /> : <p className="empty pad">The story starts once the chat has.</p>)}
        {s && godOn && mapFor === s.id && <div className="session-pane" hidden={tab !== 'map'}><LazyPart key={s.id} name="The map"><ProjectMap session={s.id} visible={tab === 'map'} ask={ask} openChat={() => setTab('chat')} showTerminal={showTerminal} /></LazyPart></div>}
        {tab === 'agents' && <AgentsTab s={s} subs={children} open={open} loop={loopInputs(children, board.decisions)} />}
        {/* The session's Claude terminal plus shells opened for it; several can run at once. */}
        {tab === 'terminals' && <BottomPanel terms={terms} active={term} setActive={setTerm} close={closeTerm} newShell={s ? newShell : undefined}
          empty={s ? 'Starting this session\'s terminal…' : 'No terminal yet. It starts with the first message.'}
          actions={s?.tmux && <button className="row-act" title="Open this session in a Terminal window too; both stay live" onClick={() => void window.api.chat.openInTerminal(s.id).then(() => setErr(null), (e: unknown) => setErr(errText(e)))}><Icon name="external" /></button>} />}
      </div>
    </div>
  )
}

// A chat line that starts a helper agent or carries a tool result (maybe an agent's): the Agents tab reloads for these.
const touchesAgent = (e: { type?: string; message?: { content?: unknown } }): boolean =>
  Array.isArray(e.message?.content) && (e.message!.content as { type: string; name?: string }[]).some((b) =>
    (b.type === 'tool_use' && (b.name === 'Agent' || b.name === 'Task')) || (e.type === 'user' && b.type === 'tool_result'))

// Agents: helper agents Claude starts inside this session (Agent / Task tool calls), and child sessions.
function AgentsTab({ s, subs, open, loop }: { s: Session | null; subs: Session[]; open: (id: string) => void; loop: string }): React.JSX.Element {
  const [loaded, setAgents] = useState<{ session: string; rows: ToolRow[] } | null>(null)
  // Rows loaded for another session are not shown.
  const agents = s && loaded?.session === s.id ? loaded.rows : []
  useEffect(() => {
    if (!s) return
    const load = (): void => void window.api.chat.agents(s.id).then((ev: never[]) =>
      setAgents({ session: s.id, rows: toRows(ev).filter((r): r is ToolRow => r.kind === 'tool' && (r.name === 'Agent' || r.name === 'Task')) }))
    load()
    // Reloaded only when a helper agent starts or returns, not on every chat line (SIGNOFF-38-PERF/D1).
    return window.api.chat.onEvent((e: { session: string; event: { type?: string; message?: { content?: unknown } } }) => e.session === s.id && touchesAgent(e.event) && load())
  }, [s])
  return (
    <div className="view">
      <h2>Child sessions ({subs.length})</h2>
      {subs.length ? subs.map((c) => (
        <div key={c.id} className="side-item" {...press(() => open(c.id))}>
          <span className={'pill ' + c.state}>{c.state}</span>{c.role && <span className="pill">{c.role}</span>}<span className="name">{label(c)}</span><span className="dir">{c.description || c.note || ''}</span>
        </div>
      )) : <p className="empty">None. Sessions this one hands work to show here.</p>}
      {s && subs.some((c) => c.role) && <ReviewLoop lead={s.id} inputs={loop} open={open} />}
      <h2>Helper agents in this chat ({agents.length})</h2>
      {agents.length ? [...agents].reverse().map((a) => (
        <div key={a.id} className="side-item">
          <span className={'pill ' + (a.result === undefined ? 'working' : a.isError ? 'failed' : 'done')}>{a.result === undefined ? 'running' : a.isError ? 'failed' : 'done'}</span>
          <span className="name">{toolSummary(a.name, a.input)}</span>
        </div>
      )) : <p className="empty">None yet. Claude starts these for searches and side tasks.</p>}
    </div>
  )
}
