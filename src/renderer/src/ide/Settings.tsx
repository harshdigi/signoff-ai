// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { PermissionList } from './Permissions'
import { keys, onMac, onWindows } from './platform'
import { AccountSettings } from './Access'
import { StandingSettings } from './StandingOffer'
import type { Standing } from '../../../shared/standing'
import { FeedbackSettings } from './Feedback'
import { useAccess } from './use-access'
import { useCallback, useEffect, useRef, useState } from 'react'
import { PLAIN } from '../../../shared/plain-words'
import { CustomizeAsks } from '../chat/AutonomyEditor'
import { resolve, type Autonomy, type Catalog, type Choice } from '../chat/autonomy-choice'
import { AskChoices, AutoModeNote } from '../chat/ClaudeAsks'
import { AUTO_QUESTION, autoModeState } from '../chat/claude-asks'
import { MODES, type Mode } from '../chat/modes'
import { CodePre } from './CodeBlock'
import ExtensionsHealth, { AppHealthLine, type AddonsHandle } from './ExtensionsHealth'
import { MemoryTool } from './MemoryTool'
import { LookSettings } from '../looks/LookSettings'
import { rowsIn, searchRows, SECTIONS, sectionsFor, type RowId, type SectionId, type SettingsRow } from './settings-sections'
import type { Layout, View } from './simple-layout'
import { base, errText, itemKey, type CatalogItem, type Pin, type Workspace } from './types'
import type { DeveloperState } from '../../../shared/developer-state'
import { COPY_DAYS, copyDaysLabel, KEEP_FOREVER } from '../../../shared/copy-retention'
import { developerChanged, useDeveloperMode } from './use-developer-mode'
import LanguagesPage from './LanguagesPage'
import type { FileTypes } from '../../../shared/file-types'
import { IntakeSettings } from './Intake'
import { NOT_YOUR_BILL } from '../../../shared/session-usage'

// Settings (SIGNOFF-60): seven sections with a left list and a search box (settings-sections.ts).
// - Every change is saved as it is made; a row shows "Saved", or why it was not saved. There is no Save button.
// - Typing is saved once the keys stop. Closing (Done, Esc, a click outside) saves what is still waiting first,
//   and stays open when that fails, so an edit is never dropped.
// - Most values apply to sessions started afterwards (the system prompt is set at start); those rows say so.
type S = { systemNotices: 'ask' | 'yes' | 'no'; standing: Standing[]; sendFailures: boolean; sendDailyCounts: boolean; profile: 'developer' | 'product'; preferences: string; autoHandoff: boolean; handoffAt: number; branching: 'main' | 'stacked'; branchTemplate: string; flowDocs: string; nearbySkills: boolean; pins: Pin[]; onOpen: string | null; askTicket: boolean; defaultMode: Mode; tidyDecisions: boolean; confirmBeforeSignOff: boolean; speechLocale: string; speechAutoSend: boolean; autonomy: Autonomy; discuss: boolean; idleSuspendMinutes: number; betaGodMode: boolean; keepSessionsOnQuit: boolean; sessionHost: 'tmux' | 'own'; layout: Layout; showNeedNotices: boolean; keepTranscriptCopies: boolean; transcriptCopyDays: number | null; removeDoneWorktrees: boolean; coreSource: string; coreBaseRef: string; defaultEngine: 'claude' | 'antigravity'; sensitiveRules: SRules; fileIcons: 'seti' | 'none'; fileTypes: FileTypes; recordClaudeUsage: boolean }
type Patch = Partial<S>

// Where Settings opens: a section, the Extensions & health page inside Advanced, or the Languages page inside General.
export type SettingsStart = { section?: SectionId; page?: 'extensions' | 'languages' }

// ---- saving as you go -------------------------------------------------------------------------------------------
type Mark = { state: 'saving' | 'saved' } | { state: 'error'; text: string }
type Saver = {
  put: (row: RowId, patch: Patch) => void       // save now (a tick, a pick)
  putSoon: (row: RowId, patch: Patch) => void   // save once typing stops
  flush: () => Promise<boolean>                 // save what is waiting; false when a save failed
  marks: Partial<Record<RowId, Mark>>
}
const TYPING_PAUSE_MS = 600
const SAVED_TICK_MS = 2000

function useSaver(setS: React.Dispatch<React.SetStateAction<S | null>>, changed: () => void): Saver {
  const [marks, setMarks] = useState<Partial<Record<RowId, Mark>>>({})
  const waiting = useRef(new Map<RowId, { patch: Patch; timer: ReturnType<typeof setTimeout> }>())
  const ticks = useRef(new Map<RowId, ReturnType<typeof setTimeout>>())
  const send = useCallback((row: RowId, patch: Patch): Promise<boolean> => {
    setMarks((all) => ({ ...all, [row]: { state: 'saving' } }))
    return window.api.settings.save(patch).then(() => {
      setMarks((all) => ({ ...all, [row]: { state: 'saved' } }))
      clearTimeout(ticks.current.get(row))
      ticks.current.set(row, setTimeout(() => setMarks((all) => (all[row]?.state === 'saved' ? { ...all, [row]: undefined } : all)), SAVED_TICK_MS))
      window.dispatchEvent(new Event('settings-saved'))
      changed()
      return true
    }, (e: unknown) => {
      setMarks((all) => ({ ...all, [row]: { state: 'error', text: errText(e) } }))
      return false
    })
  }, [changed])
  // What the row still has waiting goes along, so two saves of one row never cross.
  const take = (row: RowId): Patch => {
    const w = waiting.current.get(row)
    if (w) clearTimeout(w.timer)
    waiting.current.delete(row)
    return w?.patch ?? {}
  }
  const put = (row: RowId, patch: Patch): void => {
    setS((s) => s && { ...s, ...patch })
    void send(row, { ...take(row), ...patch })
  }
  const putSoon = (row: RowId, patch: Patch): void => {
    setS((s) => s && { ...s, ...patch })
    const merged = { ...take(row), ...patch }
    waiting.current.set(row, { patch: merged, timer: setTimeout(() => { waiting.current.delete(row); void send(row, merged) }, TYPING_PAUSE_MS) })
  }
  const flush = async (): Promise<boolean> => {
    const rows = [...waiting.current.keys()]
    const done = await Promise.all(rows.map((row) => send(row, take(row))))
    return done.every(Boolean)
  }
  // The dialog went away with something still waiting (it closes through flush, so this is rare): save it anyway.
  // A failure here cannot be shown any more, so it is logged.
  useEffect(() => {
    const w = waiting.current
    const t = ticks.current
    return () => {
      for (const { patch, timer } of w.values()) { clearTimeout(timer); window.api.settings.save(patch).catch((e: unknown) => console.error('settings: a late save failed', e)) }
      for (const timer of t.values()) clearTimeout(timer)
    }
  }, [])
  return { put, putSoon, flush, marks }
}

function SaveMark({ mark }: { mark: Mark | undefined }): React.JSX.Element | null {
  if (!mark || mark.state === 'error') return null
  return <span className={'saved-tick ' + mark.state} role="status">{mark.state === 'saved' ? '✓ Saved' : 'Saving…'}</span>
}

// Rows whose value is read when a session starts.
const NEW_SESSIONS_ONLY: readonly RowId[] = ['profile', 'asks', 'instructions', 'assistant']

type Props = {
  close: () => void
  changed: () => void // after each save: the window reads its settings again
  start?: SettingsStart
  catalog: CatalogItem[]
  addons: AddonsHandle
  customize: () => void; openShortcuts: () => void
  openView: (v: View) => void; openSession: (id: string) => void
  showTerminal: (id: string, title: string) => void
  setWs: (w: Workspace) => void
}

export default function Settings({ close, changed, start, catalog, addons, customize, openShortcuts, openView, openSession, showTerminal, setWs }: Props): React.JSX.Element {
  const [s, setS] = useState<S | null>(null)
  const access = useAccess()
  const [autoCat, setAutoCat] = useState<Catalog | null>(null) // the autonomy checklist, for the default
  const [loadErr, setLoadErr] = useState<string | null>(null)
  useEffect(() => {
    window.api.settings.get().then(setS, (e: unknown) => setLoadErr(errText(e)))
    window.api.autonomy.catalog().then(setAutoCat, (e: unknown) => setLoadErr(errText(e)))
  }, [])
  const saver = useSaver(setS, changed)
  const dev = useDeveloperMode()
  const developer = dev.on
  const show = { developer, mac: onMac(), windows: onWindows() }
  const sections = sectionsFor(show)
  const [picked, setSection] = useState<SectionId>(start?.section ?? (start?.page === 'extensions' ? 'advanced' : 'general'))
  const section = sections.some((x) => x.id === picked) ? picked : 'general'
  const [page, setPage] = useState<'rows' | 'extensions' | 'languages'>(start?.page ?? 'rows')
  const [q, setQ] = useState('')
  const found = searchRows(q, show)
  const extensions = page === 'extensions' && developer && !q.trim()
  const languages = page === 'languages' && !q.trim()

  // Leaving saves what is waiting first; a failed save keeps the dialog open with the reason on its row.
  const leave = (then?: () => void): void => void saver.flush().then((ok) => { if (ok) { close(); then?.() } })
  const leaveRef = useRef(leave)
  useEffect(() => { leaveRef.current = leave })
  useEffect(() => {
    const esc = (e: KeyboardEvent): void => { if (e.key === 'Escape' && !e.defaultPrevented && !document.querySelector('.asks-overlay')) leaveRef.current() }
    document.addEventListener('keydown', esc)
    return () => document.removeEventListener('keydown', esc)
  }, [])
  const go = (id: SectionId): void => { setQ(''); setPage('rows'); setSection(id) }

  const body = (s: S): Record<RowId, () => React.JSX.Element> => ({
    advancedTools: () => (
      <>
        <label className="inline"><input type="checkbox" checked={s.layout === 'pro'} onChange={(e) => saver.put('advancedTools', { layout: e.target.checked ? 'pro' : 'simple' })} /> {PLAIN.advancedTools}</label>
        <div className="meta">Off: Sessions, {PLAIN.needsYou}, Files and Search on the left, and five tabs per session with the rest under More ▸. On: adds More on the left (Run, Teams, Skills, Tools) and shows every session tab. Also in the View menu.</div>
      </>
    ),
    notifications: () => (
      <>
        <label className="inline"><input type="checkbox" checked={s.showNeedNotices} onChange={(e) => saver.put('notifications', { showNeedNotices: e.target.checked })} /> Tell me when something needs me</label>
        <div className="meta">A question, a change to review, a permission request, or a session waiting, stuck or ended. In the app while it is in front, else a system notification.</div>
        {window.api.platform === 'darwin' && s.systemNotices !== 'yes' && <div className="meta">System notifications are off. <button className="link" onClick={() => void window.api.permissions.answer('notifications', true).then(() => saver.put('notifications', { systemNotices: 'yes' }))}>Turn on</button> (macOS asks you to confirm once)</div>}
      </>
    ),
    permissions: () => <PermissionList />,
    voice: () => <VoiceTyping s={s} saver={saver} />,
    quit: () => (
      <>
        <label className="inline"><input type="checkbox" checked={s.keepSessionsOnQuit} onChange={(e) => saver.put('quit', { keepSessionsOnQuit: e.target.checked })} /> Keep sessions running when I quit</label>
        <div className="meta">Off: they stop. On: the app attaches to them again when it opens. Kept sessions use battery and memory while the app is closed.</div>
      </>
    ),
    sessionHost: () => (
      <>
        <label className="inline"><input type="radio" name="session-host" checked={s.sessionHost === 'own'} onChange={() => saver.put('sessionHost', { sessionHost: 'own' })} /> Signoff&apos;s own host</label>
        <label className="inline"><input type="radio" name="session-host" checked={s.sessionHost === 'tmux'} onChange={() => saver.put('sessionHost', { sessionHost: 'tmux' })} /> tmux</label>
        <div className="meta">For new sessions; running ones stay where they are. The own host is faster, needs nothing installed, and a session opened in Terminal scrolls and copies as usual there. Pick tmux if a session gives you trouble; it has to be installed. If you start claude in your own terminal, open a new terminal window after changing this.</div>
      </>
    ),
    account: () => <AccountSettings sendFailures={s.sendFailures} setSendFailures={(on) => saver.put('account', { sendFailures: on })} sendCounts={s.sendDailyCounts} setSendCounts={(on) => saver.put('account', { sendDailyCounts: on })} />,
    feedback: () => <FeedbackSettings view={access} />,
    health: () => (
      <>
        <AppHealthLine />
        {developer && <button className="link" onClick={() => { setQ(''); setSection('advanced'); setPage('extensions') }}>Details: Extensions &amp; health</button>}
      </>
    ),
    languages: () => (
      <>
        <div className="meta">Go to definition, hover and error marks for each language whose language server is installed on this computer, and which language a file type opens as.</div>
        <button onClick={() => { setQ(''); setSection('general'); setPage('languages') }}>Open Languages</button>
      </>
    ),
    developerMode: () => <DeveloperTools dev={dev} />,

    look: () => <LookSettings />,
    fileIcons: () => (
      <>
        <label className="inline"><input type="checkbox" checked={s.fileIcons === 'seti'} onChange={(e) => saver.put('fileIcons', { fileIcons: e.target.checked ? 'seti' : 'none' })} /> Show a file icon for each file type</label>
        <div className="meta">In Files, tabs, Changes and search. The icons are VS Code&apos;s Seti set and ship with the app.</div>
      </>
    ),

    standing: () => <StandingSettings standing={s.standing} save={(standing) => saver.put('standing', { standing })} />,
    profile: () => (
      <>
        {([['developer', 'I read code', 'Claude asks about design choices too, and you review diffs.'],
          ['product', 'I don\'t read code', 'Claude asks only about behaviour, in plain words. It settles code-level choices itself and tells you, with evidence.']] as const).map(([v, l, d]) => (
          <label key={v} className={'choice' + (s.profile === v ? ' on' : '')}>
            <input type="radio" name="profile" checked={s.profile === v} onChange={() => saver.put('profile', { profile: v })} />
            <b>{l}</b><span>{d}</span>
          </label>
        ))}
      </>
    ),
    asks: () => (autoCat ? <AsksDefault s={s} saver={saver} catalog={autoCat} /> : <div className="meta">Loading…</div>),
    instructions: () => (
      <textarea value={s.preferences} onChange={(e) => saver.putSoon('instructions', { preferences: e.target.value })}
        placeholder="How Claude should write and work for you, e.g. 'Short sentences. Always cite file:line. Ask before adding dependencies.'" />
    ),
    assistant: () => <Assistant s={s} saver={saver} showTerminal={(id, title) => leave(() => showTerminal(id, title))} />,
    longChats: () => (
      <>
        <label className="inline"><input type="checkbox" checked={s.autoHandoff} onChange={(e) => saver.put('longChats', { autoHandoff: e.target.checked })} /> When a chat gets full, continue in a fresh chat by itself, with a handoff note</label>
        <label className="inline">at <input type="number" min={40} max={95} value={s.handoffAt} disabled={!s.autoHandoff} onChange={(e) => saver.putSoon('longChats', { handoffAt: Number(e.target.value) })} /> % full</label>
      </>
    ),
    idle: () => (
      <>
        <label className="inline">Pause a session after <input type="number" min={0} max={240} value={s.idleSuspendMinutes} onChange={(e) => saver.putSoon('idle', { idleSuspendMinutes: Number(e.target.value) })} /> minutes with nothing to do (0 = never)</label>
        <div className="meta">Stops Claude and its tools to free memory; the conversation stays. Sending a message, answering one of its questions or opening its terminal resumes it. Never while a turn or shell command runs, or while it is open on screen.</div>
      </>
    ),
    tidy: () => (
      <>
        <label className="inline"><input type="checkbox" checked={s.tidyDecisions} onChange={(e) => saver.put('tidy', { tidyDecisions: e.target.checked })} /> When a turn ends, ask the session once to close questions you answered in the chat instead of on the card</label>
        <div className="meta">Costs one short extra turn when there are any. Off: sessions still close them when they notice, without being asked.</div>
      </>
    ),
    signOff: () => (
      <>
        <label className="inline"><input type="checkbox" checked={s.confirmBeforeSignOff} onChange={(e) => saver.put('signOff', { confirmBeforeSignOff: e.target.checked })} /> Pick an option first, then press Approve</label>
        <div className="meta">Off: a click on an option answers the question at once. On: a click selects it (Claude&apos;s suggestion starts selected) and Approve, or {keys('⌘⏎')}, signs it off. ↑ ↓ move between options either way.</div>
      </>
    ),
    costRecording: () => (
      <>
        <label className="inline"><input type="checkbox" checked={s.recordClaudeUsage} onChange={(e) => saver.put('costRecording', { recordClaudeUsage: e.target.checked })} /> Record cost and plan use from Claude Code</label>
        <div className="meta">On: each session Signoff starts gets a status line command that records what Claude Code itself reports: its cost estimate, and how much of your plan&apos;s 5-hour and weekly limit is used. Your own Claude Code settings are not changed. A status line you set in ~/.claude/settings.json is still shown; one set in a project&apos;s files is not run. Off: sessions start without it and their cost reads &quot;not recorded&quot;. Applies to sessions started after the change. Sessions you start in your own terminal are never recorded.</div>
        <div className="meta">{NOT_YOUR_BILL}</div>
      </>
    ),

    ticketAsk: () => (
      <label className="inline"><input type="checkbox" checked={s.askTicket} onChange={(e) => saver.put('ticketAsk', { askTicket: e.target.checked })} /> When a task starts without a ticket, Claude asks whether to create one, use an existing one, or go without</label>
    ),
    branching: () => (
      <>
        <label className="inline"><input type="radio" name="branching" checked={s.branching === 'main'} onChange={() => saver.put('branching', { branching: 'main' })} /> Each subtask from the base branch (independent pull requests)</label>
        <label className="inline"><input type="radio" name="branching" checked={s.branching === 'stacked'} onChange={() => saver.put('branching', { branching: 'stacked' })} /> Stacked: each subtask on top of the previous one</label>
        <label className="inline">Branch name <input value={s.branchTemplate} onChange={(e) => saver.putSoon('branching', { branchTemplate: e.target.value })} /></label>
        <div className="meta">{'{KEY}'} = the subtask&apos;s ticket key (else the ticket&apos;s), {'{TICKET}'}, {'{n}'}, {'{slug}'} from the title.</div>
      </>
    ),

    issueIntake: () => <IntakeSettings />,

    trusted: () => <TrustedFolders setWs={setWs} />,
    protected: () => <ProtectedAreas s={s} saver={saver} />,
    savedChats: () => <SavedConversations s={s} saver={saver} />,
    doneWorkFolders: () => (
      <>
        <label className="inline"><input type="checkbox" checked={s.removeDoneWorktrees} onChange={(e) => saver.put('doneWorkFolders', { removeDoneWorktrees: e.target.checked })} /> Remove a session&apos;s work folder when its pull request is merged or closed</label>
        <div className="meta">Off: work folders (git worktrees) the app made stay until you remove their session. On: checked every 6 hours, and a folder goes only when nothing would be lost: no uncommitted files, no unpushed commits, no files git ignores such as .env. Its branch stays.</div>
      </>
    ),
    reset: () => <ResetApp />,

    toolboxViews: () => (
      <>
        {([['mcps', 'Connections…', 'Connect Slack, GitHub and other tools Claude can use.'],
          ['skills', 'Skills…', 'Browse, pin and create skills and agents.'],
          ['workflows', 'Teams…', 'Set up several sessions that work together.']] as const).map(([v, l, d]) => (
          <div key={v} className="inline"><button onClick={() => leave(() => openView(v))}>{l}</button><span className="meta">{d}</span></div>
        ))}
        <div className="meta">Each opens in the panel on the left.</div>
      </>
    ),
    pins: () => (
      <>
        {s.pins.length === 0 && <div className="meta">Nothing pinned yet. Open Skills above and press Pin on a skill: it then shows in the top bar&apos;s skills menu.</div>}
        {s.pins.map((p, i) => (
          <div key={p.key} className="inline pin-row">
            <input value={p.label} onChange={(e) => saver.putSoon('pins', { pins: s.pins.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)) })} />
            <span className="meta">{catalog.find((c) => itemKey(c) === p.key)?.invoke ?? p.key}</span>
            <label className="inline"><input type="radio" name="onopen" checked={s.onOpen === p.key} onChange={() => saver.put('pins', { onOpen: p.key })} /> run when the app opens</label>
            <button onClick={() => saver.put('pins', { pins: s.pins.filter((_, j) => j !== i), onOpen: s.onOpen === p.key ? null : s.onOpen })}>Unpin</button>
          </div>
        ))}
        {s.pins.length > 0 && <label className="inline"><input type="radio" name="onopen" checked={!s.onOpen} onChange={() => saver.put('pins', { onOpen: null })} /> Run nothing when the app opens</label>}
      </>
    ),
    nearbySkills: () => (
      <>
        <label className="inline"><input type="checkbox" checked={s.nearbySkills} onChange={(e) => saver.put('nearbySkills', { nearbySkills: e.target.checked })} /> Load skills, commands and agents from parent and child folders in every Claude session</label>
        <div className="meta">This also lets Claude read and edit files in those folders. A folder with the same skills as one already added is skipped.</div>
      </>
    ),
    memoryTool: () => <MemoryTool showTerminal={(id, title) => leave(() => showTerminal(id, title))} />,
    ownTerminal: () => <OwnTerminal />,
    voiceCommands: () => <button onClick={() => leave(openShortcuts)}>Set up voice commands…</button>,
    codeGraph: () => <CodeGraph showTerminal={(id, title) => leave(() => showTerminal(id, title))} />,
    flowDocs: () => (
      <>
        <label className="inline"><input value={s.flowDocs} onChange={(e) => saver.putSoon('flowDocs', { flowDocs: e.target.value })} placeholder="None: flow features stay off" />
          <button onClick={() => window.api.workspace.pickDir().then((d) => d && saver.put('flowDocs', { flowDocs: d }))}>Choose…</button></label>
        <div className="meta">A folder of Markdown docs with `path:line` links into the code. Sessions read them before changing code, and reviews list the docs a change touches.</div>
        <DocsTools />
      </>
    ),
    projectMap: () => (
      <>
        <label className="inline"><input type="checkbox" checked={s.betaGodMode} onChange={(e) => saver.put('projectMap', { betaGodMode: e.target.checked })} /> Show a project map in sessions</label>
        <div className="meta">Adds a Map β tab to sessions: a map of the code each session read or changed. Switch it off for one session on its tab bar.</div>
      </>
    ),

    customize: () => (
      <>
        <div className="meta">Ask Claude to change this app for you: icons, views, shortcuts, themes. Changes are add-ons on this computer only.</div>
        <button onClick={() => leave(customize)}>Open Customize Signoff</button>
        {!onMac() && <div className="meta">Building your own copy of the app works on a Mac only. Add-ons work here.</div>}
        {onMac() && <><label className="inline">Source of your copy of the app: <input value={s.coreSource} onChange={(e) => saver.putSoon('customize', { coreSource: e.target.value })} />
          <button onClick={() => window.api.workspace.pickDir().then((d) => d && saver.put('customize', { coreSource: d }))}>Choose…</button></label>
        <label className="inline">Core base ref: <input value={s.coreBaseRef} onChange={(e) => saver.putSoon('customize', { coreBaseRef: e.target.value.trim() })} placeholder="Empty: the commit this app was built from" /></label>
        <div className="meta">When an add-on cannot do a change, Customize Signoff changes a private copy of the app instead, cloned from here once (a git URL or a folder). Nothing in it is ever pushed. Core base ref: a branch or commit in that source to start from and follow instead, for example when this app was built from uncommitted work you have since committed on a branch.</div></>}
      </>
    ),
    extensions: () => (
      <>
        <div className="meta">Add-ons, what the app is running, and finished work folders that were kept.</div>
        <button onClick={() => setPage('extensions')}>Open Extensions &amp; health</button>
      </>
    )
  })

  const row = (r: SettingsRow, views: Record<RowId, () => React.JSX.Element>, where: boolean): React.JSX.Element => {
    const mark = saver.marks[r.id]
    return (
      <div key={r.id} className="field" data-row={r.id}>
        <div className="label">{r.title}<SaveMark mark={mark} />{where && <span className="meta set-where">{SECTIONS.find((x) => x.id === r.section)!.title}</span>}</div>
        {views[r.id]()}
        {NEW_SESSIONS_ONLY.includes(r.id) && <div className="meta set-applies">Applies to sessions started from now on.</div>}
        {mark?.state === 'error' && <div className="err" role="alert">Not saved: {mark.text}</div>}
      </div>
    )
  }
  const title = extensions ? 'Advanced' : languages ? 'General' : q.trim() ? `Search: ${q.trim()}` : SECTIONS.find((x) => x.id === section)!.title
  const views = s ? body(s) : null
  return (
    <div className="overlay" onMouseDown={() => leave()}>
      <div className="dialog settings" role="dialog" aria-label="Settings" onMouseDown={(e) => e.stopPropagation()}>
        <nav className="set-nav">
          <h3>Settings</h3>
          <input className="set-search" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search settings" aria-label="Search settings" autoFocus />
          {sections.map((x) => (
            <button key={x.id} className={'set-nav-item' + (!q.trim() && section === x.id ? ' on' : '')} onClick={() => go(x.id)}>{x.title}</button>
          ))}
          <span className="grow" />
          <p className="meta about">Signoff AI · written by <a href="https://github.com/harshdigi" target="_blank" rel="noreferrer">harshdigi</a></p>
        </nav>
        <div className="set-pane">
          <div className="set-head"><h3>{title}</h3><span className="meta">Changes are saved as you make them.</span><span className="grow" /><button className="sm" onClick={() => leave()}>Done</button></div>
          <div className="set-body">
            {loadErr && <div className="err">{loadErr}</div>}
            {!views ? <p className="meta">Loading…</p>
              : extensions ? <ExtensionsHealth addons={addons} customize={() => leave(customize)} openSession={(id) => leave(() => openSession(id))} back={() => setPage('rows')} />
              : languages ? <LanguagesPage back={() => setPage('rows')} fileTypes={s!.fileTypes} saveFileTypes={(next) => saver.put('languages', { fileTypes: next })} saveError={saver.marks.languages?.state === 'error' ? saver.marks.languages.text : null} />
              : q.trim() ? (found.length ? found.map((r) => row(r, views, true)) : <p className="meta">Nothing in Settings matches “{q.trim()}”.</p>)
              : rowsIn(section, show).map((r) => row(r, views, false))}
          </div>
        </div>
      </div>
    </div>
  )
}

// ---- Working with Claude ----------------------------------------------------------------------------------------
// The default for new sessions: the same three choices as a session's Claude asks chip, Customize…, the Claude Code
// permission mode new chats start in, and whether they start with "Just talk for now".
function AsksDefault({ s, saver, catalog }: { s: S; saver: Saver; catalog: Catalog }): React.JSX.Element {
  const [customizing, setCustomizing] = useState(false)
  const [declined, setDeclined] = useState(false)
  const choose = (c: Choice): void => { setDeclined(false); saver.put('asks', { autonomy: resolve(catalog, c) }) }
  const a = s.autonomy
  return (
    <>
      <AskChoices name="asks-default" mode={a.mode} pick={(k) => choose({ mode: k })} />
      {a.mode === 'custom' && (
        <label className="choice on">
          <input type="radio" checked readOnly />
          <b>{PLAIN.asks.custom}</b><span>Your own mix from Customize: Claude decides {a.items.length} kinds of thing on its own{a.plan ? ', after you approve the plan' : ''}.</span>
        </label>
      )}
      <AutoModeNote state={autoModeState(a, s.defaultMode, declined)} question={AUTO_QUESTION.newChats} toAuto={() => saver.put('asks', { defaultMode: 'auto' })} notNow={() => setDeclined(true)} />
      <div className="bar"><button className="sm" onClick={() => setCustomizing(true)}>Customize…</button><span className="meta">Change it for one session on its “{PLAIN.asks.chip}” chip.</span></div>
      <label className="inline">New chats start in{' '}
        <select value={s.defaultMode} onChange={(e) => saver.put('asks', { defaultMode: e.target.value as Mode })}>
          {MODES.map(([v, label]) => <option key={v} value={v}>{label}</option>)}
        </select>{' '}permission mode
      </label>
      <div className="meta">Claude Code&apos;s own permission mode, for new, resumed and team chats. For one chat, press ⇧Tab in that chat.</div>
      <label className="inline"><input type="checkbox" checked={s.discuss} onChange={(e) => saver.put('asks', { discuss: e.target.checked })} /> Start new sessions with “{PLAIN.justTalk}”</label>
      <div className="meta">Claude talks it through first. It changes no files and asks no questions until you switch that off above the chat box.</div>
      {customizing && <CustomizeAsks catalog={catalog} value={a} change={choose} scope="new sessions" close={() => setCustomizing(false)} />}
    </>
  )
}

// Which assistant new sessions run on (SIGNOFF-49), and Antigravity's install and sign-in state. A session can still
// pick its own in the chat box before its conversation starts.
function Assistant({ s, saver, showTerminal }: { s: S; saver: Saver; showTerminal: (id: string, title: string) => void }): React.JSX.Element {
  const [agy, setAgy] = useState<{ installed: boolean; signedIn: boolean; detail: string } | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const load = (): void => {
    window.api.agent.state().then((st) => { setAgy(st.agy); setErr(null) }, (e: unknown) => setErr(errText(e)))
  }
  useEffect(load, [])
  return (
    <>
      <label className="inline">New sessions run on{' '}
        <select value={s.defaultEngine} onChange={(e) => saver.put('assistant', { defaultEngine: e.target.value as S['defaultEngine'] })}>
          <option value="claude">Claude Code</option>
          <option value="antigravity" disabled={!agy?.installed}>Antigravity</option>
        </select>
      </label>
      <div className="meta">Each session can pick its own in the chat box, until its conversation starts. Both work the same way here: questions, changes to review and approvals.</div>
      {agy && (
        <div className="bar">
          <span className="meta">Antigravity: {!agy.installed ? 'not installed (install the Antigravity app, which adds agy)' : agy.signedIn ? `signed in · ${agy.detail}` : `not signed in (${agy.detail})`}</span>
          {agy.installed && !agy.signedIn && <button className="sm" onClick={() => window.api.agent.signIn().then((t) => showTerminal(t.id, t.title), (e: unknown) => setErr(errText(e)))}>Sign in</button>}
          <button className="sm" onClick={load}>Check again</button>
        </div>
      )}
      {!agy && !err && <div className="meta">Checking Antigravity…</div>}
      {err && <div className="err">{err}</div>}
    </>
  )
}

// ---- General ----------------------------------------------------------------------------------------------------
// Developer tools (main/developer-mode.ts): add-ons (and the language servers they name), Customize Signoff and your own builds.
// - The switch only asks: the main process shows a macOS dialog, and nothing changes until you agree there.
// - Not saved with the other settings, so it has no "Saved" tick; the window reads the state again afterwards.
function DeveloperTools({ dev }: { dev: DeveloperState }): React.JSX.Element {
  const [err, setErr] = useState<string | null>(null)
  const ask = (on: boolean): void => {
    setErr(null)
    window.api.developer.ask(on).then(developerChanged, (e: unknown) => setErr(errText(e)))
  }
  return (
    <>
      <label className="inline"><input type="checkbox" checked={dev.on} onChange={(e) => ask(e.target.checked)} /> Turn on add-ons and your own builds of the app</label>
      <div className="meta">Warning: these run code with everything this app can do. Leave it off unless you wrote or read that code. {dev.on ? `On: the Advanced section is in the list on the left.${dev.migrated ? ' It is on because this computer already had add-ons.' : ''}` : 'You confirm in a system dialog.'}</div>
      {err && <div className="err">{err}</div>}
    </>
  )
}

// Voice typing (🎤 in the chat): the language, and whether it sends when you stop. Only languages this computer can
// recognise offline can be picked; the others need their model downloaded in System Settings first.
function VoiceTyping({ s, saver }: { s: S; saver: Saver }): React.JSX.Element {
  const [langs, setLangs] = useState<{ id: string; onDevice: boolean }[] | null>(null)
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => {
    window.api.speech.languages().then(setLangs, (e: unknown) => setErr(errText(e)))
  }, [])
  const name = (id: string): string => new Intl.DisplayNames(undefined, { type: 'language' }).of(id.replace('_', '-')) ?? id
  return (
    <>
      <label className="inline">Language{' '}
        <select value={s.speechLocale} onChange={(e) => saver.put('voice', { speechLocale: e.target.value })}>
          <option value="">The system language</option>
          {(langs ?? []).map((l) => <option key={l.id} value={l.id} disabled={!l.onDevice}>{name(l.id)} ({l.id}){l.onDevice ? '' : ': download first'}</option>)}
        </select>
      </label>
      <label className="inline"><input type="checkbox" checked={s.speechAutoSend} onChange={(e) => saver.put('voice', { speechAutoSend: e.target.checked })} /> Send the message when I stop talking</label>
      <div className="meta">Hold 🎤 in the chat (slide up to lock) or hold ⌥Space. Recognition runs on this computer only; audio is never sent anywhere. More languages: System Settings → Keyboard → Dictation.</div>
      {err && <div className="err">{err}</div>}
    </>
  )
}

// ---- Safety -----------------------------------------------------------------------------------------------------
// Trusted folders: where Claude and tasks may run. Remove takes the trust back; the folder asks again when opened.
function TrustedFolders({ setWs }: { setWs: (w: Workspace) => void }): React.JSX.Element {
  const [ws, setLocal] = useState<Workspace | null>(null)
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => {
    window.api.workspace.get().then(setLocal, (e: unknown) => setErr(errText(e)))
  }, [])
  const untrust = (path: string): void => {
    setErr(null)
    window.api.workspace.trust(path, false).then((w: Workspace) => { setLocal(w); setWs(w) }, (e: unknown) => setErr(errText(e)))
  }
  return (
    <>
      <div className="meta">Claude and tasks run code from a trusted folder, including its Claude Code hooks and connected tools. In a folder you have not trusted nothing from it runs: no chat, no tasks and no git, so changes, files and search stay empty.</div>
      {!ws ? <div className="meta">{err ? '' : 'Loading…'}</div> : ws.trusted.length === 0 ? <div className="meta">No folder is trusted yet.</div> : ws.trusted.map((p) => (
        <div key={p} className="inline trusted-row" title={p}>
          <b>{base(p)}</b><span className="meta trusted-path">{p}{p === ws.current ? ' · open now' : ''}</span>
          <button className="sm" title={p === ws.current ? 'Chat and tasks stop here until you trust it again' : 'It asks again the next time you open it'} onClick={() => untrust(p)}>Stop trusting</button>
        </div>
      ))}
      {err && <div className="err">{err}</div>}
    </>
  )
}

// Protected areas (SIGNOFF-44-REVIEW/D1, "sensitive areas" in the data): what makes a change sensitive, per folder.
// A folder without its own list uses "All folders".
type SRule = { area: string; paths: string[]; words: string[] }
type SRules = { default: SRule[]; folders: Record<string, SRule[]> }
const ALL = ''
function ProtectedAreas({ s, saver }: { s: S; saver: Saver }): React.JSX.Element {
  const rules = s.sensitiveRules
  const [suggested, setSuggested] = useState<{ suggested: SRule[]; names: Record<string, string> } | null>(null)
  const [folder, setFolder] = useState(ALL)
  const [adding, setAdding] = useState('')
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => {
    window.api.settings.sensitiveSuggested().then(setSuggested, (e: unknown) => setErr(errText(e)))
  }, [])
  if (!suggested) return <div className="meta">{err ?? 'Loading…'}</div>
  const list = folder === ALL ? rules.default : rules.folders[folder]
  const next = (l: SRule[]): SRules => (folder === ALL ? { ...rules, default: l } : { ...rules, folders: { ...rules.folders, [folder]: l } })
  const edit = (i: number, key: 'paths' | 'words', text: string): void =>
    saver.putSoon('protected', { sensitiveRules: next(list.map((r, j) => (j === i ? { ...r, [key]: text.split('\n').map((x) => x.trim()).filter(Boolean) } : r))) })
  const addFolder = (): void => {
    const f = adding.trim().replace(/\/+$/, '')
    if (!f) return
    saver.put('protected', { sensitiveRules: { ...rules, folders: { ...rules.folders, [f]: rules.default } } })
    setFolder(f)
    setAdding('')
  }
  const removeFolder = (): void => {
    saver.put('protected', { sensitiveRules: { ...rules, folders: Object.fromEntries(Object.entries(rules.folders).filter(([f]) => f !== folder)) } })
    setFolder(ALL)
  }
  return (
    <>
      <div className="meta">Claude never accepts a change that touches one of these on its own: you accept it yourself. Paths are file patterns (** means any depth); words are patterns matched on added lines. Applies from the next change proposed.</div>
      <div className="row">
        <select value={folder} onChange={(e) => setFolder(e.target.value)}>
          <option value={ALL}>All folders (default)</option>
          {Object.keys(rules.folders).map((f) => <option key={f} value={f}>{f}</option>)}
        </select>
        <input value={adding} onChange={(e) => setAdding(e.target.value)} placeholder="Add a folder with its own rules: /path/to/repo" />
        <button className="sm" disabled={!adding.trim()} onClick={addFolder}>Add</button>
        {folder !== ALL && <button className="sm" onClick={removeFolder}>Remove folder</button>}
      </div>
      {list.map((r, i) => (
        <div key={r.area} className="sens-area">
          <b>{suggested.names[r.area] ?? r.area}</b>
          <div className="row sens-cols meta"><span>Files (paths)</span><span>Words in added lines</span></div>
          <div className="row">
            <ListBox lines={r.paths} save={(text) => edit(i, 'paths', text)} placeholder="Paths, one per line" />
            <ListBox lines={r.words} save={(text) => edit(i, 'words', text)} placeholder="Words, one per line" />
          </div>
        </div>
      ))}
      <div className="bar"><button className="sm" onClick={() => saver.put('protected', { sensitiveRules: next(suggested.suggested) })}>Reset {folder === ALL ? 'all folders' : 'this folder'} to suggested</button></div>
    </>
  )
}

// A list edited one entry per line. It keeps its own text while it has the cursor, so an empty line being typed is
// not removed under it; from outside (a reset, another folder) it follows the saved list.
function ListBox({ lines, save, placeholder }: { lines: string[]; save: (text: string) => void; placeholder: string }): React.JSX.Element {
  const [text, setText] = useState<string | null>(null)
  return <textarea rows={3} value={text ?? lines.join('\n')} placeholder={placeholder} onChange={(e) => { setText(e.target.value); save(e.target.value) }} onBlur={() => setText(null)} />
}

// Signoff's copies of conversations (main/transcript-copies.ts): the switch, their size, and Delete copies.
function SavedConversations({ s, saver }: { s: S; saver: Saver }): React.JSX.Element {
  const [size, setSize] = useState<number | null>(null)
  const [confirm, setConfirm] = useState(false) // Delete copies asks for a second click
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => { window.api.settings.copiesSize().then(setSize, (e: unknown) => setErr(errText(e))) }, [])
  const used = size === null ? '…' : `${(size / 1024 / 1024).toFixed(1)} MB`
  return (
    <>
      <label className="inline"><input type="checkbox" checked={s.keepTranscriptCopies} onChange={(e) => saver.put('savedChats', { keepTranscriptCopies: e.target.checked })} /> Keep a copy of each conversation</label>
      <div className="meta">Claude Code deletes chats that were not touched for a while; Signoff&apos;s copy keeps them readable here. Copies now use {used}.</div>
      <label className="inline">Keep each copy{' '}
        <select value={s.transcriptCopyDays ?? KEEP_FOREVER} onChange={(e) => saver.put('savedChats', { transcriptCopyDays: Number(e.target.value) })}>
          {COPY_DAYS.map((d) => <option key={d} value={d}>{copyDaysLabel(d)}</option>)}
        </select>
      </label>
      <div className="meta">A copy is deleted when its conversation has not changed for that long. Checked each time the app starts.</div>
      {!confirm && <div className="bar"><button disabled={!size} onClick={() => setConfirm(true)}>Delete copies</button></div>}
      {confirm && (
        <div className="bar">
          <button className="danger" onClick={() => { setConfirm(false); window.api.settings.clearCopies().then(() => setSize(0), (e: unknown) => setErr(errText(e))) }}>Yes, delete copies</button>
          <button onClick={() => setConfirm(false)}>Keep</button>
        </div>
      )}
      {err && <div className="err">{err}</div>}
    </>
  )
}

// Reset: two clicks, with what goes and what stays spelled out. The app restarts empty.
function ResetApp(): React.JSX.Element {
  const [sure, setSure] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  return (
    <>
      {!sure ? <button className="danger" onClick={() => setSure(true)}>Reset app…</button> : (
        <>
          <div className="meta">Deletes: all questions, reviews and approvals; tickets; the sessions list, chat notes and search history; settings, pins and team setups; recent and trusted folders; pasted images. Sessions the app started are stopped.</div>
          <div className="meta">Keeps: your code; Claude Code&apos;s own saved conversations (you can resume them); the link to your own terminal (it has its own Undo); a backup copy of the old data in the app&apos;s data folder.</div>
          <div className="bar"><button className="danger" onClick={() => window.api.reset().catch((e: unknown) => setErr(errText(e)))}>Delete everything and restart</button><button onClick={() => setSure(false)}>Cancel</button></div>
        </>
      )}
      {err && <div className="err">{err}</div>}
    </>
  )
}

// ---- Claude's toolbox -------------------------------------------------------------------------------------------
type Plan = { on: boolean; settingsPath: string; launcher: string; before: string; after: string; removed: string[]; added: string[]; prototypeBoard: string | null; shellFile: string | null; shellBlock: string }

// Use Signoff from your own terminal (IDE/D19). It changes your Claude Code settings file, so it shows the change first.
function OwnTerminal(): React.JSX.Element {
  const [plan, setPlan] = useState<Plan | null>(null)
  const [done, setDone] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => {
    window.api.integration.plan().then(setPlan, (e: unknown) => setErr(errText(e)))
  }, [])
  const enable = (): void => {
    window.api.integration.enable().then((r: { plan: Plan; copied: Record<string, number> | null }) => {
      setPlan(r.plan)
      setDone(r.copied ? `On. Copied from the earlier board: ${Object.entries(r.copied).map(([k, n]) => `${n} ${k}`).join(', ') || 'nothing new'}.` : 'On.')
    }, (e: unknown) => setErr(errText(e)))
  }
  const undo = (): void => {
    window.api.integration.disable().then((p: Plan) => { setPlan(p); setDone('Off. Your settings are back as they were.') }, (e: unknown) => setErr(errText(e)))
  }
  return (
    <>
      {!plan ? <div className="meta">{err ? '' : 'Loading…'}</div> : (
        <>
          <div className="meta">
            {plan.on
              ? 'On: Claude sessions you start in any terminal show up here, with their questions and changes to review.'
              : 'Off: only sessions started in this app show up here. Turning it on changes your Claude Code settings as shown; Undo puts them back.'}
          </div>
          {!plan.on && (
            <>
              <ul className="meta">
                {plan.added.map((l) => <li key={l}>Adds hook: {l}</li>)}
                {plan.removed.map((l) => <li key={l}>Removes hook: {l}</li>)}
                <li>Installs {plan.launcher}</li>
                <li>{plan.shellFile ? `Adds a claude wrapper to ${plan.shellFile}: claude runs in a shared session you can also use from this app` : 'Your shell is not zsh or bash: no claude wrapper, so sessions from your terminal are listed but not shared'}</li>
                {plan.prototypeBoard && <li>Copies sessions, questions and reviews from {plan.prototypeBoard}</li>}
              </ul>
              <details><summary>Show {plan.settingsPath} before and after</summary>
                <div className="before-after"><CodePre code={plan.before} language="json" /><CodePre code={plan.after} language="json" /></div>
              </details>
              {plan.shellFile && <details><summary>Show the block added to {plan.shellFile}</summary><CodePre className="cmd" code={plan.shellBlock} language="shell" /></details>}
            </>
          )}
          <div className="bar">{plan.on ? <button onClick={undo}>Undo</button> : <button className="primary" onClick={enable}>Turn on</button>}</div>
        </>
      )}
      {done && <div className="meta">{done}</div>}
      {err && <div className="err">{err}</div>}
    </>
  )
}

// Generate (or add to) the flow docs from the open folder's code, and check their links into the code.
function DocsTools(): React.JSX.Element {
  const [msg, setMsg] = useState<string | null>(null)
  const [broken, setBroken] = useState<{ doc: string; docLine: number; anchor: string; problem: string }[] | null>(null)
  const generate = (): void => void window.api.flows.generate().then(() => setMsg('Started in the background, into Claude Docs in the open project. The strip at the top of the window shows how far it is and asks which flows to write.'), (e: unknown) => setMsg(errText(e)))
  const verify = (): void => void window.api.flows.verify().then((v) => {
    setBroken(v.broken)
    setMsg(`${v.checked} links checked, ${v.broken.length} broken${v.skipped ? `, ${v.skipped} not checked (outside docs-meta.json prefixes)` : ''}.`)
  }, (e: unknown) => setMsg(errText(e)))
  return (
    <div className="docs-tools">
      <div className="bar"><button onClick={generate}>Write flow docs…</button><button onClick={verify}>Check links</button></div>
      {msg && <div className="meta">{msg}</div>}
      {broken && broken.length > 0 && <ul className="err">{broken.slice(0, 20).map((x) => <li key={`${x.doc}:${x.docLine}:${x.anchor}`}>{x.doc}:{x.docLine} · {x.anchor} · {x.problem}</li>)}{broken.length > 20 && <li>…and {broken.length - 20} more</li>}</ul>}
    </div>
  )
}

// Code graph (SIGNOFF-46-GRAPH): Graphify, installed and built in a terminal you can watch; code-only and local.
function CodeGraph({ showTerminal }: { showTerminal: (id: string, title: string) => void }): React.JSX.Element {
  const [st, setSt] = useState<{ installed: boolean; repo: string | null; built: string | null } | null>(null)
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => {
    window.api.graph.state().then(setSt, (e: unknown) => setErr(errText(e)))
  }, [])
  const open = (p: Promise<{ id: string; title: string }>): void => {
    p.then((t) => showTerminal(t.id, t.title), (e: unknown) => setErr(errText(e)))
  }
  return (
    <>
      <div className="meta">Maps which code calls and imports which, so reviews list what else a change touches and sessions can ask instead of searching. Code only and local: nothing leaves this computer, and no file in your repo is changed.</div>
      {!st ? <div className="meta">{err ?? 'Checking…'}</div> : !st.installed ? (
        <div className="bar"><span className="meta">Not installed.</span><button className="sm" onClick={() => open(window.api.graph.install())}>Install…</button><span className="meta">Runs in a terminal you can watch: {onMac() ? <>Homebrew&apos;s uv, then Graphify</> : 'uv installs Graphify, so install uv first'}.</span></div>
      ) : !st.repo ? (
        <div className="meta">Installed. Open a git repo to build its graph.</div>
      ) : (
        <div className="bar">
          <span className="meta">{st.repo}: {st.built ? `built ${new Date(st.built).toLocaleString()}` : 'no graph yet'}</span>
          <button className="sm" onClick={() => open(window.api.graph.build())}>{st.built ? 'Rebuild graph' : 'Build graph'}</button>
        </div>
      )}
      {err && st && <div className="err">{err}</div>}
    </>
  )
}
