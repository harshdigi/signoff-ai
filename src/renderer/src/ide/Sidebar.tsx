// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { press } from './press'
import { Fragment, memo, useEffect, useMemo, useRef, useState } from 'react'
import { activityLine, forLater, forProduct, waitingOn, type BoardState } from '../board/types'
import { base, errText, itemKey, type CatalogItem, type EditorTab, type Pin } from './types'
import { SideHead } from './SideHead'
import { Chev, Icon } from './icons'
import { Menu } from './Menu'
import { matchesName, nestingOf, removedHere, sameRow, sessionsHere, statusChip, subtasksDone, ticketsWithoutSession, tidyable, TIDY_DAYS, waitingBySession } from './session-list'
import { readFolded, readTicketsOpen, saveFolded, saveTicketsOpen } from './folded-sessions'
import { StatusChip } from './StatusChip'
import { EmptyState } from './EmptyState'
import { tallyPick, type TallyKind } from './tally'
import { worktreeLabel } from '../../../shared/worktree-place'
import { PLAIN } from '../../../shared/plain-words'

import type { View } from './simple-layout'
import { ConfirmAct } from '../components/ConfirmAct'
export type { View }


// Needs you (IDE/D20): open items per session. Click one to go to that session's tab; the list button opens the overview.
export function DecisionsSideView({ board, openSession, openAll }: { board: BoardState; openSession: (id: string) => void; openAll: () => void }): React.JSX.Element {
  const live = board.sessions.filter((s) => !s.archived)
  const count = (sid: string): number => waitingOn(board, sid)
  const waiting = live.filter((s) => count(s.id) > 0)
  const product = board.decisions.filter(forProduct)
  const later = board.decisions.filter(forLater)
  return (
    <div className="side-body">
      <SideHead title={PLAIN.needsYou.toUpperCase()} actions={[{ icon: 'list', label: 'Show all', title: 'Show all: everything waiting on you, plus history', onClick: openAll }]} />
      <div className="side-group">Waiting on you</div>
      {waiting.length === 0 && <EmptyState art="signed" title="Nothing needs your sign-off" mark="sign-off" compact>Claude flags you here when it needs a choice.</EmptyState>}
      {waiting.map((s) => (
        <div key={s.id} className="side-item needs-row" {...press(() => openSession(s.id))}>
          <span className="name">{s.title || s.ticket || s.id.slice(0, 8)}</span><StatusChip chip={statusChip('waiting')} count={count(s.id)} />
        </div>
      ))}
      {product.length > 0 && (
        <>
          <div className="side-group">Waiting on product</div>
          {product.map((d) => (
            <div key={d.id} className="side-item" {...press(openAll)} title={d.product_note ?? ''}><span className="st pending">P</span><span className="name">{d.id}</span><span className="dir">{d.question}</span></div>
          ))}
        </>
      )}
      {later.length > 0 && (
        <>
          <div className="side-group">Later</div>
          {later.map((d) => (
            <div key={d.id} className="side-item" {...press(openAll)}><span className="st">L</span><span className="name">{d.id}</span><span className="dir">{d.question}</span></div>
          ))}
        </>
      )}
    </div>
  )
}

// Sessions (IDE/D20): tickets, then every Claude session in this folder (and its worktrees), wherever it was started.
// Sessions started in a Terminal window carry a tag. Each has Rename and Remove; removed ones are hidden, not deleted.
// Where a session runs, when that is not the open folder itself: "api-service". Claude Code loads MCPs and
// settings from that folder, so it can differ from a session started here.
const subfolder = (cwd: string | null, folder: string | null): string | null => (cwd && folder && cwd !== folder && cwd.startsWith(folder + '/') ? cwd.slice(folder.length + 1) : null)
// A worktree the app made (worktree-place.ts) shows as "api-service ⎇ worktree", also when it sits outside the folder;
// the full path is in the tooltip.
// pinned: the Customize Signoff session, shown first in every folder.
// filter: a status picked on the status bar's tally (tally.ts); the list then shows only those sessions, each still
// under the session it belongs to.
export function SessionsView({ board, folder, current, pinned, openSession, newSession, resume, openTab, filter, clearFilter }: {
  board: BoardState; folder: string | null; current: string | null; pinned: string | null; openSession: (id: string) => void; newSession: () => void; resume: () => void; openTab: (t: EditorTab) => void
  filter: TallyKind | null; clearFilter: () => void
}): React.JSX.Element {
  const [showRemoved, setShowRemoved] = useState(false)
  const here = sessionsHere(board.sessions, folder, pinned)
  const removed = removedHere(board.sessions, folder)
  const waiting = waitingBySession(board)
  const removeIt = (id: string, o: { worktree: boolean; anyway: boolean }): void => {
    setMoveErr(null)
    window.api.sessions.remove(id, o).then((r) => { if (r.kept) setMoveErr(`Removed the session; ${r.kept}.`) }, (e: unknown) => setMoveErr(errText(e)))
    if (current === id) newSession()
  }
  // Always grouped: a session started by another (a team's members, a ticket's subtask sessions, a handoff) sits
  // under it, collapsible. There is no one-per-line view.
  // A tally pick narrows the same tree to the picked sessions and the ones they sit under; folds are opened for it.
  // A typed name narrows it the same way, on its own or together with a tally pick.
  const [query, setQuery] = useState('')
  const typed = query.trim()
  const pick = filter || typed ? tallyPick(here, waiting, filter, typed) : null
  // The one-per-line view is gone, and so is its remembered choice: the key an older build stored is cleared once.
  useEffect(() => {
    try { localStorage.removeItem('sessions-view') } catch { /* storage unavailable: nothing was stored to clear */ }
  }, [])
  const place = (cwd: string | null): string | null => (cwd && cwd !== folder ? worktreeLabel(cwd) : null) ?? subfolder(cwd, folder)
  const [folded, setFoldedState] = useState<Set<string>>(() => readFolded(localStorage))
  const setFolded = (f: Set<string>): void => {
    setFoldedState(f)
    saveFolded(localStorage, f, new Set(board.sessions.map((s) => s.id)))
  }
  const byId = new Map(here.map((s) => [s.id, s]))
  const { roots, kids, under, parentsFor } = nestingOf(here)
  const nameOf = (x: (typeof here)[number]): string => x.title || x.ticket || x.id.slice(0, 8)
  // Drag and drop: drop a session on another to nest it under that one, or on the top strip to un-nest it.
  const [dragging, setDragging] = useState<string | null>(null)
  const [over, setOver] = useState<string | null>(null)
  const [moveErr, setMoveErr] = useState<string | null>(null)
  const move = (id: string, parent: string | null): void => {
    setMoveErr(null)
    window.api.sessions.setParent(id, parent).catch((e: unknown) => setMoveErr(errText(e)))
  }
  const canDrop = (target: string | null): boolean => {
    if (!dragging) return false
    const d = byId.get(dragging)
    if (target === null) return !!d?.parent_id
    return target !== dragging && d?.parent_id !== target && !under(dragging).has(target)
  }
  const dropProps = (target: string | null): Pick<React.HTMLAttributes<HTMLDivElement>, 'onDragOver' | 'onDragLeave' | 'onDrop'> => ({
    onDragOver: (e: React.DragEvent): void => { if (canDrop(target)) { e.preventDefault(); setOver(target ?? 'top') } },
    onDragLeave: (): void => setOver((o) => (o === (target ?? 'top') ? null : o)),
    onDrop: (e: React.DragEvent): void => { e.preventDefault(); if (dragging && canDrop(target)) move(dragging, target); setDragging(null); setOver(null) }
  })
  // Tickets from Start ticket show on their plan session: key, and subtasks done of all (click: the ticket's page).
  const tickets = board.tickets.filter((t) => t.folder === folder && !t.closed_at)
  const closed = board.tickets.filter((t) => t.folder === folder && t.closed_at)
  const plans = new Map(tickets.filter((t) => t.plan_session).map((t) => [t.plan_session!, { key: t.key, done: t.subtasks.filter((x) => x.status === 'done').length, total: t.subtasks.length }]))
  // The other open tickets: one line under the sessions however many there are; the name filter opens it on its matches.
  const [ticketsOpen, setTicketsOpen] = useState(() => readTicketsOpen(localStorage))
  const loose = ticketsWithoutSession(tickets, new Set(byId.keys()))
  const looseShown = typed ? loose.filter((t) => matchesName({ title: t.title, ticket: t.key }, typed)) : loose
  const toggleTickets = (): void => { setTicketsOpen(!ticketsOpen); saveTicketsOpen(localStorage, !ticketsOpen) }
  // Removed: the newest few first; the name filter narrows them too.
  const [allRemoved, setAllRemoved] = useState(false)
  const removedShown = typed ? removed.filter((s) => matchesName(s, typed)) : removed
  const closedShown = typed ? closed.filter((t) => matchesName({ title: t.title, ticket: t.key }, typed)) : closed
  const removedCount = removedShown.length + closedShown.length
  // Tidy up: old idle sessions, moved to removed in one go. Their folders and branches stay; Restore brings one back.
  const [openedAt] = useState(() => Date.now())
  const old = tidyable(here, waiting, new Set([current, pinned, ...plans.keys()].filter((id): id is string => !!id)), openedAt)
  const tidy = async (): Promise<void> => { for (const s of old) await window.api.sessions.remove(s.id) }
  // Its worktree can be added again from its parent's folder (main checks that folder is a git repo).
  const restorable = (s: (typeof here)[number]): boolean => {
    const parent = s.folderMissing ? board.sessions.find((x) => x.id === s.parent_id) : undefined
    return s.folderMissing && !!s.branch && !!parent?.cwd && !parent.folderMissing
  }
  // Row +: start a chat under this session, unfold it so the new row shows, and open the new chat.
  const addChild = (parent: string): void => {
    setMoveErr(null)
    window.api.chat.createChild(parent).then((id) => {
      const open = new Set(folded)
      open.delete(parent)
      setFolded(open)
      openSession(id)
    }, (e: unknown) => setMoveErr(errText(e)))
  }
  // The rows' handlers: one object for the list's life, so a board update re-renders only the rows whose own data
  // changed (SessionRow is memoised); each call goes to the newest functions.
  const rowNow: RowActions = {
    open: openSession, remove: removeIt, addChild, move, openTicket: (key) => openTab({ kind: 'ticket', id: key }),
    moveTargets: (id) => parentsFor(id).map((x) => ({ id: x.id, name: nameOf(x) }))
  }
  const rowRef = useRef(rowNow)
  useEffect(() => { rowRef.current = rowNow })
  const rowActions = useMemo<RowActions>(() => ({
    open: (id) => rowRef.current.open(id), remove: (id, o) => rowRef.current.remove(id, o), addChild: (id) => rowRef.current.addChild(id),
    move: (id, parent) => rowRef.current.move(id, parent), openTicket: (key) => rowRef.current.openTicket(key), moveTargets: (id) => rowRef.current.moveTargets(id)
  }), [])
  const tree = (s: (typeof here)[number], depth: number): React.JSX.Element => {
    const children = pick ? kids(s.id).filter((c) => pick.ids.has(c.id)) : kids(s.id)
    const shut = !pick && folded.has(s.id)
    const fold = (): void => { const n = new Set(folded); if (n.has(s.id)) n.delete(s.id); else n.add(s.id); setFolded(n) }
    return (
      <Fragment key={s.id}>
        <div className={'sess-tree' + (over === s.id ? ' drop-ok' : '') + (dragging === s.id ? ' dragging' : '')} style={{ paddingLeft: depth * 14 }}
          draggable title="Drag onto another session to nest it under that one"
          // The top-level strip appears once the drag is under way: added inside dragstart, it shifts the rows and
          // Chromium cancels the drag, so a nested session could never be dropped there.
          onDragStart={(e) => { e.dataTransfer.setData('text/plain', s.id); e.dataTransfer.effectAllowed = 'move'; setTimeout(() => setDragging(s.id), 0) }}
          onDragEnd={() => { setDragging(null); setOver(null) }} {...dropProps(s.id)}>
          {children.length > 0
            ? <button className="row-act fold" title={shut ? `Show ${children.length}` : 'Collapse'} onClick={fold}><Chev open={!shut} /></button>
            : <span className="fold-gap" /> /* same slot on every row, so names line up */}
          <SessionRow s={s} label={nameOf(s)} where={place(s.cwd)} restorable={restorable(s)} active={current === s.id} count={waiting.get(s.id) ?? 0}
            plan={plans.get(s.id)} showKey={byId.get(s.parent_id ?? '')?.ticket !== s.ticket}
            nested={!!s.parent_id} canMoveUnder={here.length - 1 - under(s.id).size > 0} actions={rowActions} />
          {shut && <span className="kids" title={`${children.length} session${children.length === 1 ? '' : 's'} under this one (folded)`}>{children.length}</span>}
        </div>
        {!shut && children.map((c) => tree(c, depth + 1))}
      </Fragment>
    )
  }
  return (
    <div className="side-body">
      {/* One action here, with its word: History. New session is the big button above the list (App.tsx). */}
      <SideHead title="SESSIONS" actions={[{ icon: 'clock', text: 'History', title: 'History: resume an earlier conversation in this folder', onClick: resume }]} />
      {(here.length + loose.length > FILTER_FROM || query) && (
        <input className="sess-find" value={query} placeholder="Filter by name, ticket or branch" aria-label="Filter sessions" onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Escape' && query) { e.preventDefault(); setQuery('') } }} />
      )}
      {typed && pick?.picked === 0 && looseShown.length === 0 && <p className="empty">Nothing here matches &quot;{typed}&quot;{filter ? ' with this status' : ''}.</p>}
      {moveErr && <div className="err">{moveErr}</div>}
      {dragging && byId.get(dragging)?.parent_id && <div className={'drop-top' + (over === 'top' ? ' drop-ok' : '')} {...dropProps(null)}>Drop here to move to the top level</div>}
      {filter && (
        <div className="sess-filter" role="status">
          <StatusChip chip={FILTER_CHIP[filter]} /><span className="meta" title={`${pick?.picked ?? 0} of ${here.length} sessions; the others shown are the ones they sit under`}>{pick?.picked ?? 0} of {here.length}</span>
          <span className="grow" /><button className="sm ghost" onClick={clearFilter} title="Show every session again">Show all</button>
        </div>
      )}
      {here.length === 0 && tickets.length === 0 && <EmptyState art="start" title="No sessions yet" mark="yet" compact>Press New session above to start one. Claude works, you sign off the choices.</EmptyState>}
      {(pick ? roots.filter((s) => pick.ids.has(s.id)) : roots).map((s) => tree(s, 0))}
      {/* The quiet end of the list: what is old, without a session, or removed. One line each, however much is in it. */}
      {(looseShown.length > 0 || removedCount > 0 || (!pick && old.length > 0)) && (
        <div className="sess-foot">
          {!pick && old.length > 0 && (
            <div className="sess-tidy" title={old.map(nameOf).join('\n')}>
              <span className="meta">{old.length} idle for over {TIDY_DAYS} days</span>
              <ConfirmAct label="Tidy up" title="Moves them to Removed, below. Folders and branches stay, and Restore brings one back" ask={`Move ${old.length} to removed?`} yes="Move" no="Keep" className="row-act" run={tidy} />
            </div>
          )}
          {looseShown.length > 0 && <FootFold label="Tickets without a session" count={looseShown.length} open={ticketsOpen || !!typed} locked={!!typed} title="Open tickets whose planning session is not in this list" toggle={toggleTickets} />}
          {(ticketsOpen || typed) && looseShown.map((t) => (
            <div key={t.key} className="side-item" title={t.title ?? t.key} {...press(() => openTab({ kind: 'ticket', id: t.key }))}>
              <span className="pill key-pill">{t.key}</span><span className="name">{t.title}</span>
              <span className="dir">{subtasksDone(t.subtasks)}</span>
            </div>
          ))}
          {removedCount > 0 && <FootFold label="Removed" count={removedCount} open={showRemoved} title="Removed sessions and closed tickets: bring one back, or delete it for good" toggle={() => { setShowRemoved(!showRemoved); setAllRemoved(false) }} />}
          {showRemoved && closedShown.map((t) => (
            <div key={t.key} className="side-item removed">
              <span className="pill key-pill">{t.key}</span><span className="name">{t.title ?? 'Closed ticket'}</span>
              <button className="row-act" onClick={() => void window.api.tickets.reopen(t.key)}>Reopen</button>
            </div>
          ))}
          {showRemoved && (allRemoved ? removedShown : removedShown.slice(0, REMOVED_FIRST)).map((s) => (
            <div key={s.id} className="side-item removed">
              <span className="name" title={nameOf(s)}>{nameOf(s)}</span>
              <button className="row-act" onClick={() => void window.api.sessions.restore(s.id)}>Restore</button>
              <ConfirmAct label="Delete" title={DELETE_FOR_GOOD} ask="For good?" yes="Delete" no="Keep" className="row-act" labelClass="danger-text" run={() => window.api.sessions.delete([s.id])} />
            </div>
          ))}
          {showRemoved && (
            <div className="foot-acts">
              {!allRemoved && removedShown.length > REMOVED_FIRST && <button className="row-act" onClick={() => setAllRemoved(true)}>Show all {removedShown.length}</button>}
              {/* Not while a name is typed: it deletes every removed session, not only the ones shown. */}
              {!typed && removed.length > 1 && <ConfirmAct label={`Delete all ${removed.length}`} title={DELETE_FOR_GOOD} ask={`Delete all ${removed.length} for good?`} yes="Delete" no="Keep" className="row-act" labelClass="danger-text" run={() => window.api.sessions.delete(removed.map((s) => s.id))} />}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

// One folded line at the end of the Sessions list. locked: opened by the name filter, so it cannot be folded now.
function FootFold({ label, count, open, locked = false, title, toggle }: { label: string; count: number; open: boolean; locked?: boolean; title: string; toggle: () => void }): React.JSX.Element {
  return <button className="foot-fold" aria-expanded={open} disabled={locked} title={title} onClick={toggle}><Chev open={open} /><span className="grow">{label}</span><span className="n">{count}</span></button>
}

// Delete permanently (SIGNOFF-28/D3): asks once inline (ConfirmAct). The session, its chat and the decisions and
// reviews it posted go; Claude Code's transcript stays.
const DELETE_FOR_GOOD = 'Deletes the session, its chat and the decisions and reviews it posted. Cannot be undone.'

// A session whose folder is gone cannot start. Restore adds its worktree again (asks first: it runs git);
// Pick folder moves it to another folder, as signoff register --cwd does.
function FolderFix({ s, restorable, onError }: { s: BoardState['sessions'][number]; restorable: boolean; onError: (e: string | null) => void }): React.JSX.Element {
  const [sure, setSure] = useState(false)
  const act = (p: Promise<unknown>): void => { onError(null); p.catch((e: unknown) => onError(errText(e))) }
  if (sure) return (
    <span className="row-confirm" onClick={(e) => e.stopPropagation()} title={`git worktree add ${s.cwd} ${s.branch}`}>
      <button className="row-act" onClick={() => { setSure(false); act(window.api.sessions.restoreFolder(s.id)) }}>Restore</button>
      <button className="row-act" onClick={() => setSure(false)}>Keep</button>
    </span>
  )
  return (
    <>
      {restorable && <button className="row-act plan" title={`Add the worktree again at ${s.cwd} on ${s.branch}`} onClick={(e) => { e.stopPropagation(); setSure(true) }}>Restore</button>}
      <button className="row-act plan" title={`${s.cwd} is gone. Move this session to another folder`} onClick={(e) => { e.stopPropagation(); act(window.api.sessions.pickFolder(s.id)) }}>Pick folder</button>
    </>
  )
}

// Re-renders a waiting row so its "waiting 3 min" stays current. Only while it waits; minutes need no faster tick.
const WAIT_TICK_MS = 30_000
function useWaitClock(waiting: boolean): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!waiting) return
    const t = setInterval(() => setNow(Date.now()), WAIT_TICK_MS)
    return () => clearInterval(t)
  }, [waiting])
  return now
}

// The name filter shows once the list is longer than this.
const FILTER_FROM = 5
// Removed sessions shown before Show all.
const REMOVED_FIRST = 10
// What the filter line shows for each tally pick: the same chip its sessions carry.
const FILTER_CHIP = { 'needs-you': statusChip('waiting'), working: statusChip('working'), done: statusChip('done'), stuck: statusChip('stuck') } as const
// What a row can do, by session id.
type RowActions = {
  open: (id: string) => void; remove: (id: string, o: { worktree: boolean; anyway: boolean }) => void
  addChild: (parent: string) => void // + : a new chat nested under this session
  move: (id: string, parent: string | null) => void; openTicket: (key: string) => void
  moveTargets: (id: string) => { id: string; name: string }[] // "Move under…": worked out when its menu opens
}

// The "Move under…" menu's rows. Rendered only while the menu is open, so the list of targets is not built per row.
function MoveTargets({ id, nested, actions }: { id: string; nested: boolean; actions: RowActions }): React.JSX.Element {
  const targets = actions.moveTargets(id)
  return (
    <>
      {/* First, not below a long list of sessions where it was easy to miss. */}
      {nested && <div onClick={() => actions.move(id, null)}>Move to top level</div>}
      {targets.length > 0 && <div className="dd-head">Move under…</div>}
      {targets.map((o) => <div key={o.id} onClick={() => actions.move(id, o.id)}>{o.name}</div>)}
    </>
  )
}

// One row: click to open; ✎ renames in place (Enter saves, Esc cancels); × asks once, then removes.
// plan: this session plans a ticket (Start ticket): its subtasks' progress, and a link to the ticket's page.
// Memoised (sameRow): a board update re-renders a row only when its own values changed.
export const SessionRow = memo(function SessionRow({ s, label, where, restorable, active, count, plan, showKey, nested, canMoveUnder, actions }: {
  s: BoardState['sessions'][number]; label: string; where: string | null; restorable: boolean; active: boolean; count: number
  plan?: { key: string; done: number; total: number }
  showKey: boolean // false under a parent on the same ticket: the key is already shown there
  nested: boolean; canMoveUnder: boolean // it has a parent; another session here could be its parent
  actions: RowActions
}): React.JSX.Element {
  // Live status from the hooks: the chip follows it, and its line leads the grey line. Waiting time ticks each WAIT_TICK_MS.
  const now = useWaitClock(s.activity?.status === 'waiting')
  const live = activityLine(s.activity, now)
  // What waits on you shows inside the Needs you chip; under any other status it keeps its own count.
  const chip = statusChip(s.activity?.status ?? s.state)
  const inChip = chip.kind === 'needs-you' && count > 0
  // The watchdog found it crashed or stuck: Resume starts it again with --resume (a stuck one is stopped first).
  const broken = s.activity?.status === 'crashed' || s.activity?.status === 'stuck'
  const [rowErr, setRowErr] = useState<string | null>(null)
  const resume = (): void => {
    setRowErr(null)
    window.api.chat.restart(s.id).catch((e: unknown) => setRowErr(errText(e)))
  }
  // The issue key (from Start ticket, its branch, or a ticket link in its first message), the folder, the team role.
  const meta = [rowErr, s.folderMissing ? 'Folder missing' : null, live === chip.word ? null : live, showKey && s.ticket && !label.startsWith(s.ticket) ? s.ticket : null, where, s.role && s.role !== label ? s.role : null].filter((x): x is string => !!x)
  const [editing, setEditing] = useState(false)
  const [name, setName] = useState(label)
  const [confirm, setConfirm] = useState(false)
  // Its worktree, when removing the session may remove it too (the app made it, no other session uses it).
  // Ticked by default when nothing would be lost; unticked when it has unsaved work, which ticking would lose.
  const [worktree, setWorktree] = useState<{ path: string; unsaved: string } | null>(null)
  const [dropTree, setDropTree] = useState(true)
  const askRemove = (): void => {
    setConfirm(true)
    setWorktree(null)
    window.api.sessions.removeCheck(s.id).then((w) => { setWorktree(w); setDropTree(!w?.unsaved) }, () => setWorktree(null))
  }
  const [err, setErr] = useState<string | null>(null)
  const save = (): void => {
    window.api.sessions.rename(s.id, name).then(() => { setEditing(false); setErr(null) }, (e: unknown) => setErr(errText(e)))
  }
  if (editing) return (
    <div className="side-item editing">
      <input autoFocus value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') save(); if (e.key === 'Escape') setEditing(false) }} onBlur={save} />
      {err && <div className="err">{err}</div>}
    </div>
  )
  return (
    <div className={'side-item session-row' + (active ? ' on' : '')} {...press(() => actions.open(s.id))} title={s.description || ''} data-tour={active ? 'active-session' : undefined}>
      {/* Two quiet lines: the name, then one grey line with the issue key, where it runs and its team role. */}
      <span className="sess-text">
        <span className="name">{label}</span>
        {meta.length > 0 && <span className="sess-meta" title={where ? `Runs in ${s.cwd}: its MCPs and settings come from there` : undefined}>{meta.join(' · ')}</span>}
      </span>
      {s.via !== 'chat' && <span className="sess-term" title={s.tmux ? 'Started in a Terminal window; shared, so you can use it here too' : 'Started in a Terminal window without the shared wrapper; the app can only leave it messages'}>›_</span>}
      {s.folderMissing && <FolderFix s={s} restorable={restorable} onError={setRowErr} />}
      {broken && !s.folderMissing && <button className="row-act plan" title={s.activity?.detail ?? 'Start it again; the conversation is saved'} onClick={(e) => { e.stopPropagation(); resume() }}>Resume</button>}
      {plan && <button className="row-act plan" title={`${plan.key}: ${plan.done} of ${plan.total} subtasks done. Open the ticket`} onClick={(e) => { e.stopPropagation(); actions.openTicket(plan.key) }}>{plan.done}/{plan.total}</button>}
      <StatusChip chip={chip} count={count} />
      {count > 0 && !inChip && <span className="count">{count}</span>}
      {confirm ? (
        <span className="row-confirm" onClick={(e) => e.stopPropagation()}>
          {worktree && (
            <label className="row-check" title={worktree.path}>
              <input type="checkbox" checked={dropTree} onChange={(e) => setDropTree(e.target.checked)} />
              {worktree.unsaved ? <span>Also remove its worktree: <b>loses {worktree.unsaved}</b></span> : 'Also remove its worktree (branch kept)'}
            </label>
          )}
          <button className="danger row-act" onClick={() => { setConfirm(false); actions.remove(s.id, { worktree: !!worktree && dropTree, anyway: !!worktree?.unsaved && dropTree }) }}>Remove</button>
          <button className="row-act" onClick={() => setConfirm(false)}>Keep</button>
        </span>
      ) : (
        <span className="row-acts" onClick={(e) => e.stopPropagation()}>
          {!s.folderMissing && <button className="row-act" title="New session under this one (same folder and ticket)" onClick={() => actions.addChild(s.id)}><Icon name="plus" /></button>}
          <button className="row-act" title="Rename" onClick={() => { setName(label); setEditing(true) }}>✎</button>
          {(canMoveUnder || nested) && (
            <Menu className="more-wrap" align="right" trigger={({ toggle }) => <button className="row-act" title={nested ? 'Move to the top level, or under another session' : 'Move under another session'} onClick={toggle}>⤷</button>}>
              <MoveTargets id={s.id} nested={nested} actions={actions} />
            </Menu>
          )}
          <button className="row-act" title="Remove from the list (its decisions stay in history)" onClick={askRemove}>×</button>
        </span>
      )}
    </div>
  )
}, sameRow)

type Nearby = { on: boolean; dirs: string[]; skipped: { dir: string; sameAs: string }[]; untrusted: string[] }

export function SkillsView({ catalog, run, pins, togglePin, created }: {
  catalog: CatalogItem[]; run: (c: CatalogItem) => void; pins: Pin[]; togglePin: (c: CatalogItem) => void; created: () => void
}): React.JSX.Element {
  const [q, setQ] = useState('')
  const [making, setMaking] = useState(false)
  const [nearby, setNearby] = useState<Nearby | null>(null)
  useEffect(() => {
    window.api.catalog.nearby().then(setNearby)
  }, [catalog])
  const shown = catalog.filter((c) => (c.name + c.description).toLowerCase().includes(q.toLowerCase()))
  const groups: [string, CatalogItem[]][] = [['Skills', shown.filter((c) => c.kind === 'skill')], ['Commands', shown.filter((c) => c.kind === 'command')], ['Agents', shown.filter((c) => c.kind === 'agent')]]
  return (
    <div className="side-body">
      <SideHead title="SKILLS & AGENTS" actions={[making
        ? { icon: 'close', title: 'Close', onClick: () => setMaking(false) }
        : { icon: 'plus', title: 'New skill', onClick: () => setMaking(true) }]} />
      {making && <NewSkillForm done={(ok) => { setMaking(false); if (ok) created() }} />}
      <input className="side-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter skills and agents" />
      {nearby && (
        <details className="nearby">
          <summary>{nearby.on ? `Skills from ${nearby.dirs.length} nearby folder${nearby.dirs.length === 1 ? '' : 's'} load in every Claude session` : 'Nearby folder skills are off (Settings)'}</summary>
          {nearby.on && nearby.dirs.map((d) => <div key={d} className="ref" title={d}>+ {d.replace(/^\/Users\/[^/]+/, '~')}</div>)}
          {nearby.on && nearby.skipped.map((s) => <div key={s.dir} className="ref meta" title={`Same skills as ${s.sameAs}`}>skipped {s.dir.replace(/^\/Users\/[^/]+/, '~')} (same as {base(s.sameAs)})</div>)}
          {nearby.on && nearby.untrusted.length > 0 && (
            <details className="ref meta" title="Adding a folder Claude Code has not trusted would stop every session at start. Start Claude in that folder once and trust it there to include it.">
              <summary>{nearby.untrusted.length} not trusted yet, left out</summary>
              {nearby.untrusted.map((d) => <div key={d}>{d.replace(/^\/Users\/[^/]+/, '~')}</div>)}
            </details>
          )}
        </details>
      )}
      {catalog.length === 0 && <div className="side-empty">No skills found in ~/.claude, this folder's .claude, or enabled plugins.</div>}
      {groups.map(([title, items]) => items.length > 0 && (
        <div key={title}>
          <div className="side-group">{title} ({items.length})</div>
          {items.map((c) => (
            <div key={c.kind + c.name} className="side-item skill" {...press(() => run(c))} title={c.description}>
              <span className="name">{c.name}</span><span className="dir">{c.source}</span>
              <button className={'pin' + (pins.some((p) => p.key === itemKey(c)) ? ' on' : '')} onClick={(e) => { e.stopPropagation(); togglePin(c) }} title="Pin to the top bar">{pins.some((p) => p.key === itemKey(c)) ? 'Pinned' : 'Pin'}</button>
              <div className="desc">{c.description}</div>
            </div>
          ))}
        </div>
      ))}
    </div>
  )
}

// A new Claude Code skill, written as SKILL.md (works in every Claude session, not only this app).
function NewSkillForm({ done }: { done: (ok: boolean) => void }): React.JSX.Element {
  const [f, setF] = useState({ name: '', description: '', body: '', scope: 'user' as 'user' | 'project' })
  const [err, setErr] = useState<string | null>(null)
  const save = (): void => {
    window.api.catalog.create(f).then(() => done(true), (e: unknown) => setErr(errText(e)))
  }
  return (
    <div className="integ-form">
      <label className="draft-field"><span>Name</span><input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value.toLowerCase().replace(/[^a-z0-9-]+/g, '-') })} placeholder="start-my-day" /></label>
      <label className="draft-field"><span>When should Claude use it?</span><input value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} placeholder="When I say start my day, or open the app in the morning" /></label>
      <label className="draft-field"><span>What should it do?</span>
        <textarea value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} rows={7}
          placeholder={'1. Pull and show what changed on my branches since yesterday.\n2. List my open decisions and reviews.\n3. Give me standup points (use the standup skill).\n4. Check today\'s meetings.'} /></label>
      <label className="draft-field"><span>Save for</span>
        <select value={f.scope} onChange={(e) => setF({ ...f, scope: e.target.value as 'user' | 'project' })}>
          <option value="user">Just me, in every project (~/.claude/skills)</option>
          <option value="project">This repo, for everyone (.claude/skills)</option>
        </select></label>
      <div className="bar"><button className="primary" onClick={save}>Create skill</button><button onClick={() => done(false)}>Cancel</button></div>
      {err && <div className="err">{err}</div>}
    </div>
  )
}
