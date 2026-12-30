// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from 'electron'
import type { ShellPathState } from '../shared/setting-up'
import type { Notice, NoticeTarget } from '../shared/need-notice'
import type { AddonsState, LanguageServerCheck, LoadedContributions } from '../shared/addon-api'
import type { CoreView } from '../shared/core-copy'
import type { DeveloperState } from '../shared/developer-state'
import type { StandingOffer } from '../shared/standing'
import type { AccessPage, AccessView } from '../shared/access-view'
import type { AskedFirst } from '../shared/system-permissions'
import type { FlowDocsRun } from '../shared/flow-docs-run'
import type { Feedback } from '../shared/feedback'
import type { LspEvent, LspLocationRequest, LspNotification, LspOpened, LspRequest, LspSpots } from '../shared/lsp'
import type { LanguagesState } from '../shared/language-servers'
import type { House, LookCheck } from '../shared/look-gate'
import type { RefCheck } from '../shared/visual-blocks'
import type { AddedLook, CurrentLook, ImportedLook, LookList, UsedLook } from '../shared/look-api'

// The window gets these calls and nothing else (no raw ipcRenderer).
type DataEvent = { id: string; data: string }
type ExitEvent = { id: string; exitCode: number }
type ChatEvent = { session: string; event: Record<string, unknown> }
type ReviewViewArg = { session: string | null; scope: 'ticket' | 'session' | 'today' | 'commit' | 'uncommitted'; commit?: string | null }
type ChatStatus = { session: string; running: boolean; busy: boolean; sending: boolean; terminal: string | null; menu: { question: string; detail: string[]; options: string[]; selected: number } | null }
type SpeechEvent = { type: 'ready' | 'ended' } | { type: 'partial' | 'final'; text: string } | { type: 'error'; code: string; message: string }
type CodeSpot = { root: string; path: string; line: number; text: string }

const subscribe = <T,>(channel: string, cb: (e: T) => void): (() => void) => {
  const handler = (_e: IpcRendererEvent, payload: T): void => cb(payload)
  ipcRenderer.on(channel, handler)
  return () => ipcRenderer.removeListener(channel, handler)
}

const api = {
  platform: process.platform,
  window: {
    isFullScreen: (): Promise<boolean> => ipcRenderer.invoke('window:isFullScreen'),
    onFullScreen: (cb: (on: boolean) => void) => subscribe<boolean>('window:fullscreen', cb)
  },
  // Unsaved editor files (shared/unsaved.ts): the page reports them; on close or quit main may ask it to save them all.
  unsaved: {
    report: (paths: string[]) => ipcRenderer.send('unsaved:report', paths),
    saved: (id: number, failed: { path: string; why: string }[]) => ipcRenderer.send('unsaved:saved', id, failed),
    onSaveAll: (cb: (id: number) => void) => subscribe<number>('unsaved:saveAll', cb)
  },
  // Check for updates (main/update-check.ts): opens the app's releases page in your browser. No address is passed.
  updates: {
    open: (): Promise<void> => ipcRenderer.invoke('updates:open')
  },
  // Sign-in, locks and update notices (main/access-desk.ts). open names a page; main holds the addresses.
  access: {
    view: (): Promise<AccessView> => ipcRenderer.invoke('access:view'),
    signIn: (): Promise<void> => ipcRenderer.invoke('access:signIn'),
    cancel: (): Promise<void> => ipcRenderer.invoke('access:cancel'),
    signOut: (): Promise<void> => ipcRenderer.invoke('access:signOut'),
    check: (): Promise<void> => ipcRenderer.invoke('access:check'),
    request: (): Promise<void> => ipcRenderer.invoke('access:request'),
    open: (page: AccessPage): Promise<void> => ipcRenderer.invoke('access:open', page),
    onChanged: (cb: () => void) => subscribe<null>('access:changed', cb)
  },
  // What you tell the maker (shared/feedback.ts); onOpen: Help → Send Feedback.
  feedback: {
    send: (f: Feedback): Promise<void> => ipcRenderer.invoke('feedback:send', f),
    onOpen: (cb: () => void) => subscribe<null>('feedback:open', cb)
  },
  // For the maker's failure reports (main/failure-watch.ts): cleaned there, before anything is kept.
  failures: {
    window: (message: string, stack: string): void => ipcRenderer.send('failure:window', message, stack),
    setup: (step: string, code: number): void => ipcRenderer.send('failure:setup', step, code)
  },
  // "Stop asking me for this" (shared/standing.ts): offered after you approved one kind ten times in a row in a project.
  standing: {
    onOffer: (cb: (o: StandingOffer) => void) => subscribe<StandingOffer>('standing:offer', cb),
    set: (c: { project: string; item: string; on: boolean }): Promise<void> => ipcRenderer.invoke('standing:set', c)
  },
  // Asked in the app before macOS asks (main/system-permissions.ts).
  permissions: {
    onAsk: (cb: (what: AskedFirst) => void) => subscribe<AskedFirst>('permission:ask', cb),
    answer: (what: AskedFirst, allow: boolean): Promise<void> => ipcRenderer.invoke('permission:answer', what, allow)
  },
  // Something needs you (activity-notify.ts): show is a notice for the window; open is a clicked macOS notification.
  notices: {
    onShow: (cb: (n: Notice) => void) => subscribe<Notice>('notice:show', cb),
    onOpen: (cb: (t: NoticeTarget) => void) => subscribe<NoticeTarget>('notice:open', cb)
  },
  // Your add-ons (main/addon-host.ts): the window runs each in its own closed frame; main keeps the folder, snapshots,
  // switches and approvals. This object is the app page's only: a frame has no bridge at all.
  // - review: opens the macOS dialog that allows a code add-on. Nothing here approves; only that dialog does.
  // - call: a frame's files / programs / settings call, forwarded with that frame's add-on id. Main checks the
  //   approved permissions itself (main/addon-broker.ts).
  // - data: the JSON contributions of a loaded add-on, read by main.
  addons: {
    list: (): Promise<AddonsState> => ipcRenderer.invoke('addons:list'),
    setEnabled: (id: string, on: boolean): Promise<void> => ipcRenderer.invoke('addons:setEnabled', id, on),
    review: (id: string): Promise<{ approved: boolean }> => ipcRenderer.invoke('addons:review', id),
    removeBuiltIn: (id: string): Promise<void> => ipcRenderer.invoke('addons:removeBuiltIn', id),
    call: (id: string, method: 'files.read' | 'process.checkLanguageServers' | 'settings.set', args: unknown[]): Promise<unknown> => ipcRenderer.invoke('addons:call', id, method, args),
    data: (id: string): Promise<LoadedContributions> => ipcRenderer.invoke('addons:data', id),
    undo: (id: string): Promise<void> => ipcRenderer.invoke('addons:undo', id),
    loaded: (id: string, hash: string): Promise<void> => ipcRenderer.invoke('addons:loaded', id, hash),
    crashed: (id: string, message: string, phase: 'activate' | 'runtime' | 'abuse'): Promise<{ disabled: boolean; rolledBack: boolean; crashes: number }> => ipcRenderer.invoke('addons:crashed', id, message, phase),
    restart: (safe: boolean): Promise<void> => ipcRenderer.invoke('addons:restart', safe),
    customize: (): Promise<string> => ipcRenderer.invoke('addons:customize'),
    noticeSeen: (key: string): Promise<void> => ipcRenderer.invoke('addons:noticeSeen', key),
    onChanged: (cb: () => void) => subscribe<void>('addons:changed', () => cb())
  },
  // Developer tools (main/developer-mode.ts): add-ons, their language servers, Customize Signoff, your own build.
  // ask: the main process asks you in a macOS dialog; the answer is the state after it.
  developer: {
    state: (): Promise<DeveloperState> => ipcRenderer.invoke('developer:state'),
    ask: (on: boolean): Promise<DeveloperState> => ipcRenderer.invoke('developer:ask', on)
  },
  // Your private copy of the app (main/core-manager.ts): its state, stop a build, restart into a staged build.
  // state is null while developer tools are off.
  core: {
    state: (): Promise<CoreView | null> => ipcRenderer.invoke('core:state'),
    cancel: (): Promise<void> => ipcRenderer.invoke('core:cancel'),
    restart: (): Promise<void> => ipcRenderer.invoke('core:restart')
  },
  // The app's own language help (main/language-servers.ts), for everyone. turnOn only opens a macOS dialog.
  languages: {
    state: (fresh: boolean): Promise<LanguagesState> => ipcRenderer.invoke('languages:state', fresh),
    turnOn: (language: string): Promise<{ asked: boolean; allowed: boolean }> => ipcRenderer.invoke('languages:turnOn', language),
    setNever: (language: string, never: boolean): Promise<void> => ipcRenderer.invoke('languages:setNever', language, never),
    pick: (language: string, server: string): Promise<void> => ipcRenderer.invoke('languages:pick', language, server),
    open: (server: string, root: string): Promise<LspOpened> => ipcRenderer.invoke('languages:open', server, root),
    onChanged: (cb: () => void) => subscribe<void>('languages:changed', () => cb())
  },
  // Language servers from add-ons (main/lsp-host.ts).
  lsp: {
    open: (addonId: string, serverId: string, root: string): Promise<LspOpened> => ipcRenderer.invoke('lsp:open', addonId, serverId, root),
    request: (key: string, method: LspRequest, params: unknown): Promise<unknown> => ipcRenderer.invoke('lsp:request', key, method, params),
    locations: (key: string, method: LspLocationRequest, params: unknown): Promise<LspSpots> => ipcRenderer.invoke('lsp:locations', key, method, params),
    notify: (key: string, method: LspNotification, params: unknown): Promise<void> => ipcRenderer.invoke('lsp:notify', key, method, params),
    check: (addonId: string): Promise<LanguageServerCheck[]> => ipcRenderer.invoke('lsp:check', addonId),
    onEvent: (cb: (e: LspEvent) => void) => subscribe<LspEvent>('lsp:event', cb)
  },
  onDeepLink: (cb: (l: { action: 'run'; skill: string } | { action: 'ask'; text: string }) => void) => subscribe<{ action: 'run'; skill: string } | { action: 'ask'; text: string }>('deeplink', cb),
  board: {
    state: () => ipcRenderer.invoke('board:state'),
    // What changed since this window last asked (fresh: it has nothing yet), and older settled items, a page at a time.
    sync: (fresh: boolean) => ipcRenderer.invoke('board:sync', fresh),
    history: () => ipcRenderer.invoke('board:history'),
    reviewDiff: (review: string, change: string): Promise<string> => ipcRenderer.invoke('board:reviewDiff', review, change),
    thread: (id: string) => ipcRenderer.invoke('board:thread', id),
    answer: (id: string, text: string) => ipcRenderer.invoke('board:answer', id, text),
    deliver: (session: string): Promise<'running' | 'started' | 'turn-end'> => ipcRenderer.invoke('board:deliver', session),
    resend: (message: string): Promise<'running' | 'started' | 'turn-end'> => ipcRenderer.invoke('board:resend', message),
    withdraw: (id: string, reason: string) => ipcRenderer.invoke('board:withdraw', id, reason),
    ask: (id: string, text: string) => ipcRenderer.invoke('board:ask', id, text),
    forProduct: (id: string, note: string) => ipcRenderer.invoke('board:forProduct', id, note),
    backFromProduct: (id: string) => ipcRenderer.invoke('board:backFromProduct', id),
    setAside: (id: string) => ipcRenderer.invoke('board:setAside', id),
    bringBack: (id: string) => ipcRenderer.invoke('board:bringBack', id),
    reopen: (id: string) => ipcRenderer.invoke('board:reopen', id),
    object: (id: string, reason: string) => ipcRenderer.invoke('board:object', id, reason),
    message: (session: string, text: string) => ipcRenderer.invoke('board:message', session, text),
    typed: (session: string, text: string) => ipcRenderer.invoke('board:typed', session, text),
    verdict: (rid: string, cid: string, verdict: 'pending' | 'reject' | 'question', comment?: string) => ipcRenderer.invoke('board:verdict', rid, cid, verdict, comment),
    submit: (rid: string, version: number, note?: string) => ipcRenderer.invoke('board:submit', rid, version, note),
    dismissReview: (rid: string) => ipcRenderer.invoke('board:dismissReview', rid),
    // map: the change touched the map tables (Map β's notes, statuses, comments)
    onChanged: (cb: (change: { map: boolean }) => void) => subscribe<{ map: boolean }>('board:changed', (c) => cb(c))
  },
  workspace: {
    get: () => ipcRenderer.invoke('ws:get'),
    pick: () => ipcRenderer.invoke('ws:pick'),
    open: (path: string) => ipcRenderer.invoke('ws:open', path),
    trust: (path: string, yes: boolean) => ipcRenderer.invoke('ws:trust', path, yes),
    changes: (mode: 'branch' | 'uncommitted') => ipcRenderer.invoke('ws:changes', mode),
    diff: (root: string, path: string, mode: 'branch' | 'uncommitted', view?: ReviewViewArg) => ipcRenderer.invoke('ws:diff', root, path, mode, view),
    impact: (root: string, path: string, mode: 'branch' | 'uncommitted', view?: ReviewViewArg) => ipcRenderer.invoke('ws:impact', root, path, mode, view),
    scoped: (view: ReviewViewArg) => ipcRenderer.invoke('ws:scoped', view),
    reviewed: (view: ReviewViewArg, root: string, path: string, on: boolean) => ipcRenderer.invoke('ws:reviewed', view, root, path, on),
    pickDir: (): Promise<string | null> => ipcRenderer.invoke('ws:pickDir'),
    onChanged: (cb: () => void) => subscribe<void>('ws:changed', () => cb())
  },
  tasks: {
    list: () => ipcRenderer.invoke('tasks:list'),
    run: (id: string) => ipcRenderer.invoke('tasks:run', id),
    removeRun: (root: string, label: string) => ipcRenderer.invoke('tasks:removeRun', root, label)
  },
  tests: {
    info: (root: string) => ipcRenderer.invoke('tests:info', root),
    run: (root: string, target: string) => ipcRenderer.invoke('tests:run', root, target),
    runMany: (root: string, files: string[]) => ipcRenderer.invoke('tests:runMany', root, files),
    runs: () => ipcRenderer.invoke('tests:runs'),
    onResult: (cb: (r: Record<string, unknown>) => void) => subscribe<Record<string, unknown>>('tests:result', cb)
  },
  sessions: {
    rename: (id: string, title: string) => ipcRenderer.invoke('session:rename', id, title),
    setParent: (id: string, parent: string | null) => ipcRenderer.invoke('session:setParent', id, parent),
    // worktree: also remove its worktree (branch kept); anyway: even with unsaved work. Returns what happened to the folder.
    remove: (id: string, o: { worktree?: boolean; anyway?: boolean } = {}): Promise<{ removed: string | null; kept: string | null }> => ipcRenderer.invoke('session:remove', id, o),
    removeCheck: (id: string): Promise<{ path: string; unsaved: string } | null> => ipcRenderer.invoke('session:removeCheck', id),
    restore: (id: string) => ipcRenderer.invoke('session:restore', id),
    // Its folder is gone: add the worktree again from the parent's folder, or pick another folder (null: cancelled).
    restoreFolder: (id: string) => ipcRenderer.invoke('session:restoreFolder', id),
    pickFolder: (id: string): Promise<string | null> => ipcRenderer.invoke('session:pickFolder', id),
    // Removed sessions only; permanent.
    delete: (ids: string[]) => ipcRenderer.invoke('session:delete', ids),
    // Restart background sessions (main/stale-sessions.ts): main lists them and asks in a macOS dialog first.
    restartHosted: (): Promise<void> => ipcRenderer.invoke('sessions:restartHosted')
  },
  // The result report of a session's ticket, worked out against the requirement you signed (main/delivery-facts.ts).
  result: {
    get: (session: string) => ipcRenderer.invoke('result:get', session)
  },
  // The factory job of a session's ticket, as the app works it out (main/job-watch.ts); null: none.
  job: {
    get: (session: string) => ipcRenderer.invoke('job:get', session),
    stop: (id: string): Promise<void> => ipcRenderer.invoke('job:stop', id)
  },
  // The gate of the open repo(s) (main/gate-setup-session.ts): whether checks are set, and the session that proposes them.
  gate: {
    status: () => ipcRenderer.invoke('gate:status'),
    setup: (repo: string): Promise<string> => ipcRenderer.invoke('gate:setup', repo)
  },
  // How far the app is with reading PATH from the login shell (main/shell-env.ts).
  shellPath: {
    state: (): Promise<ShellPathState> => ipcRenderer.invoke('shell:pathState'),
    onState: (cb: (state: ShellPathState) => void) => subscribe<ShellPathState>('shell:pathState', cb)
  },
  // Time and cost of a session, and of a ticket with its team (main/cost-facts.ts). Only what was recorded.
  cost: {
    session: (session: string) => ipcRenderer.invoke('cost:session', session),
    ticket: (ticket: string) => ipcRenderer.invoke('cost:ticket', ticket)
  },
  // Issues labelled for Signoff (main/intake.ts). start: your click on Start; nothing else starts an issue.
  intake: {
    list: () => ipcRenderer.invoke('intake:list'),
    refresh: () => ipcRenderer.invoke('intake:refresh'),
    saveRepo: (repo: string, label: string, prefix: string) => ipcRenderer.invoke('intake:saveRepo', repo, label, prefix),
    start: (repo: string, number: number) => ipcRenderer.invoke('intake:start', repo, number),
    open: (repo: string, number: number) => ipcRenderer.invoke('intake:open', repo, number),
    onListed: (cb: () => void) => subscribe<void>('intake:listed', () => cb())
  },
  story: {
    get: (session: string) => ipcRenderer.invoke('story:get', session),
    write: (session: string) => ipcRenderer.invoke('story:write', session)
  },
  autonomy: {
    get: (session: string) => ipcRenderer.invoke('autonomy:get', session),
    catalog: () => ipcRenderer.invoke('autonomy:catalog'),
    set: (session: string, choice: { mode?: string; items?: string[] }) => ipcRenderer.invoke('autonomy:set', session, choice),
    discuss: (session: string, on: boolean) => ipcRenderer.invoke('discuss:set', session, on)
  },
  // God mode beta (SIGNOFF-51): the per-session switch and the Map β tab.
  map: {
    godMode: (session: string): Promise<{ beta: boolean; on: boolean }> => ipcRenderer.invoke('godmode:get', session),
    setGodMode: (session: string, on: boolean) => ipcRenderer.invoke('godmode:set', session, on),
    // mode: open (first open updates the graph once per app run), refresh (always updates it), read (neither).
    open: (session: string, mode: 'open' | 'refresh' | 'read', repo: string | null, zoom: { level: string; focus: { kind: string; name?: string }; page: number }) => ipcRenderer.invoke('map:open', session, mode, repo, zoom),
    // The product view: screens, parts and flows read from the code (no graph update). mode: open serves the stored
    // model while the code is unchanged; refresh always reads the code.
    product: (session: string, repo: string | null, mode: 'open' | 'refresh') => ipcRenderer.invoke('map:product', session, repo, mode),
    // after a map change: each node's purpose and the notes, from the stored model (no code read)
    productNotes: (project: string, checkout: string) => ipcRenderer.invoke('map:productNotes', project, checkout),
    // one flow's called functions, for the Functions level
    productFns: (project: string, checkout: string, node: string, action: string) => ipcRenderer.invoke('map:productFns', project, checkout, node, action),
    // Claude: a state machine's or a walkthrough's text (stored: read the store only, no run), a repo's map (pass 1),
    // one feature's flows (pass 2), and the tokens used so far
    explain: (project: string, checkout: string, kind: 'machine' | 'walk', id: string, stored: boolean) => ipcRenderer.invoke('map:explain', project, checkout, kind, id, stored),
    claudeMap: (session: string, repo: string | null, force: boolean) => ipcRenderer.invoke('map:claudeMap', session, repo, force),
    claudeFeature: (project: string, checkout: string, node: string) => ipcRenderer.invoke('map:claudeFeature', project, checkout, node),
    usage: (project: string) => ipcRenderer.invoke('map:usage', project),
    // search: flow-doc sections holding the words (free); ask: one Claude run per question and model, stored and reused
    // (deep: a second run with read-only tools, after Claude said it needs more code)
    searchDocs: (project: string, query: string) => ipcRenderer.invoke('map:searchDocs', project, query),
    ask: (project: string, checkout: string, question: string, o: { model: 'sonnet' | 'opus'; deep: boolean }) => ipcRenderer.invoke('map:ask', project, checkout, question, o),
    layoutSave: (project: string, view: string, layout: unknown) => ipcRenderer.invoke('map:layoutSave', project, view, layout),
    layoutReset: (project: string, view: string) => ipcRenderer.invoke('map:layoutReset', project, view),
    request: (property: number, value: string) => ipcRenderer.invoke('map:request', property, value),
    comment: (c: { entity: number; text: string; parent?: number | null }) => ipcRenderer.invoke('map:comment', c),
    resolve: (thread: number, resolved: boolean) => ipcRenderer.invoke('map:resolve', thread, resolved),
    setStatus: (entity: number, status: 'accepted' | 'suggested' | 'dismissed') => ipcRenderer.invoke('map:status', entity, status)
  },
  monitor: {
    forSession: (session: string) => ipcRenderer.invoke('monitor:forSession', session),
    setup: (session: string) => ipcRenderer.invoke('monitor:setup', session),
    checkAsked: (session: string, recipients: { app: string; where: string; tags: string[] }[]) => ipcRenderer.invoke('monitor:checkAsked', session, recipients),
    choose: (repo: string, chosen: unknown) => ipcRenderer.invoke('monitor:choose', repo, chosen),
    start: (o: { session: string; owner?: string; windowMinutes: number; checkMinutes: number; notify: boolean; firefight: boolean; recipients: { app: string; where: string; tags: string[] }[] }) => ipcRenderer.invoke('monitor:start', o),
    setUnattended: (id: string, o: { notify?: boolean; firefight?: boolean }) => ipcRenderer.invoke('monitor:setUnattended', id, o),
    firefight: (id: string): Promise<string> => ipcRenderer.invoke('monitor:firefight', id),
    stop: (id: string, why: string) => ipcRenderer.invoke('monitor:stop', id, why),
    startChange: (o: { session: string; subject: string; focus?: string; since: string; windowMinutes: number; checkMinutes: number }) => ipcRenderer.invoke('monitor:startChange', o),
    checkNow: (id: string) => ipcRenderer.invoke('monitor:checkNow', id),
    extend: (id: string, minutes: number) => ipcRenderer.invoke('monitor:extend', id, minutes),
    describe: (session: string, text: string) => ipcRenderer.invoke('monitor:describe', session, text)
  },
  tickets: {
    start: (key: string, title: string, description: string) => ipcRenderer.invoke('ticket:start', key, title, description),
    startSubtask: (key: string, idx: number) => ipcRenderer.invoke('ticket:startSubtask', key, idx),
    openPr: (key: string, idx: number) => ipcRenderer.invoke('ticket:openPr', key, idx),
    setStatus: (key: string, idx: number, status: string) => ipcRenderer.invoke('ticket:setStatus', key, idx, status),
    close: (key: string) => ipcRenderer.invoke('ticket:close', key),
    reopen: (key: string) => ipcRenderer.invoke('ticket:reopen', key)
  },
  flows: {
    touched: () => ipcRenderer.invoke('flows:touched'),
    doc: (rel: string) => ipcRenderer.invoke('flows:doc', rel),
    list: (): Promise<string[]> => ipcRenderer.invoke('flows:list'),
    detect: (): Promise<{ set: string | null; offer: boolean }> => ipcRenderer.invoke('flows:detect'),
    dismissOffer: () => ipcRenderer.invoke('flows:dismissOffer'),
    generate: (): Promise<void> => ipcRenderer.invoke('flows:generate'),
    write: (slugs: string[]): Promise<void> => ipcRenderer.invoke('flows:write', slugs),
    stop: (): Promise<void> => ipcRenderer.invoke('flows:stop'),
    hideRun: (): Promise<void> => ipcRenderer.invoke('flows:hideRun'),
    run: (): Promise<FlowDocsRun | null> => ipcRenderer.invoke('flows:run'),
    onRun: (cb: (r: FlowDocsRun | null) => void) => subscribe<FlowDocsRun | null>('flows:run', cb),
    verify: (): Promise<{ checked: number; skipped: number; broken: { doc: string; docLine: number; anchor: string; problem: string }[] }> => ipcRenderer.invoke('flows:verify')
  },
  memory: { search: (q: string) => ipcRenderer.invoke('memory:search', q) },
  code: {
    files: (q: string, include?: string) => ipcRenderer.invoke('code:files', q, include),
    grep: (o: { q: string; regex?: boolean; caseSensitive?: boolean; word?: boolean; include?: string }) => ipcRenderer.invoke('code:grep', o),
    read: (root: string, path: string): Promise<string> => ipcRenderer.invoke('code:read', root, path),
    write: (root: string, path: string, text: string): Promise<void> => ipcRenderer.invoke('code:write', root, path, text),
    resolve: (ref: string, session: string | null): Promise<{ root: string; path: string; line: number } | null> => ipcRenderer.invoke('code:resolve', ref, session),
    definition: (root: string, path: string, word: string, line: number): Promise<CodeSpot[]> => ipcRenderer.invoke('code:definition', root, path, word, line),
    references: (root: string, path: string, word: string): Promise<{ hits: CodeSpot[]; truncated: boolean }> => ipcRenderer.invoke('code:references', root, path, word),
    repos: (): Promise<string[]> => ipcRenderer.invoke('code:repos'),
    list: (root: string, dir: string): Promise<{ name: string; path: string; dir: boolean }[]> => ipcRenderer.invoke('code:list', root, dir),
    reveal: (root: string, path: string): Promise<void> => ipcRenderer.invoke('code:reveal', root, path)
  },
  // Visual blocks (main/ipc-visuals.ts): the file:line a block cites, checked; a local picture as a data: URL.
  visuals: {
    refs: (session: string | null, items: { ref: string; label?: string | null }[]): Promise<RefCheck[]> => ipcRenderer.invoke('visuals:refs', session, items),
    image: (session: string | null, src: string): Promise<{ ok: true; url: string } | { ok: false; why: string }> => ipcRenderer.invoke('visuals:image', session, src),
    live: (session: string | null, file: string): Promise<{ ok: true; url: string } | { ok: false; why: string }> => ipcRenderer.invoke('visuals:live', session, file)
  },
  setup: {
    check: () => ipcRenderer.invoke('setup:check'),
    installClaude: () => ipcRenderer.invoke('setup:installClaude'),
    login: () => ipcRenderer.invoke('setup:login'),
    firstQuestions: () => ipcRenderer.invoke('setup:firstQuestions'),
    installGit: () => ipcRenderer.invoke('setup:installGit'),
    installTmux: () => ipcRenderer.invoke('setup:installTmux')
  },
  integrations: {
    list: () => ipcRenderer.invoke('integrations:list'),
    add: (req: Record<string, unknown>) => ipcRenderer.invoke('integrations:add', req),
    login: (name: string) => ipcRenderer.invoke('integrations:login', name),
    remove: (name: string, scope: string) => ipcRenderer.invoke('integrations:remove', name, scope),
    openConnectors: () => ipcRenderer.invoke('integrations:openConnectors')
  },
  tools: {
    status: () => ipcRenderer.invoke('tools:status')
  },
  catalog: {
    list: () => ipcRenderer.invoke('catalog:list'),
    nearby: () => ipcRenderer.invoke('catalog:nearby'),
    create: (s: Record<string, unknown>): Promise<string> => ipcRenderer.invoke('catalog:create', s)
  },
  shortcuts: { info: () => ipcRenderer.invoke('shortcuts:info') },
  // A lead's Review loop list: each piece of its team with its gate and its findings (main/gate-runner.ts).
  team: {
    reviewLoop: (lead: string) => ipcRenderer.invoke('team:reviewLoop', lead)
  },
  workflows: {
    list: () => ipcRenderer.invoke('workflows:list'),
    save: (w: unknown) => ipcRenderer.invoke('workflows:save', w),
    remove: (id: string) => ipcRenderer.invoke('workflows:delete', id),
    adopt: (decision: string): Promise<string> => ipcRenderer.invoke('workflows:adopt', decision)
  },
  reset: () => ipcRenderer.invoke('app:reset'),
  visible: (v: boolean) => ipcRenderer.send('app:visible', v),
  viewing: (session: string | null) => ipcRenderer.send('app:viewing', session),
  background: {
    list: () => ipcRenderer.invoke('bg:list'),
    stop: (stop: { server: string } | { session: string }) => ipcRenderer.invoke('bg:stop', stop),
    suspend: (session: string) => ipcRenderer.invoke('bg:suspend', session),
    doneKept: (): Promise<{ path: string; pr: number; reason: string }[]> => ipcRenderer.invoke('worktrees:doneKept'),
    funes: () => ipcRenderer.invoke('funes:state'),
    share: (): Promise<{ id: string; title: string }> => ipcRenderer.invoke('funes:share'),
    unshare: (): Promise<{ id: string; title: string }> => ipcRenderer.invoke('funes:unshare')
  },
  comments: {
    add: (c: { session: string; root: string; path: string; start: number; end: number; code: string; text: string }) => ipcRenderer.invoke('comments:add', c),
    addVisual: (c: { session: string; visual: string; part: string; label: string; title: string; text: string }) => ipcRenderer.invoke('comments:addVisual', c),
    edit: (id: number, text: string) => ipcRenderer.invoke('comments:edit', id, text),
    remove: (id: number) => ipcRenderer.invoke('comments:remove', id),
    send: (session: string, ids: number[]) => ipcRenderer.invoke('comments:send', session, ids)
  },
  plan: {
    add: (plan: string, c: { title: string; steps?: string; expected?: string }) => ipcRenderer.invoke('plan:add', plan, c),
    set: (plan: string, idx: number, f: Record<string, unknown>) => ipcRenderer.invoke('plan:set', plan, idx, f),
    remove: (plan: string, idx: number) => ipcRenderer.invoke('plan:remove', plan, idx)
  },
  evidence: (session: string, ref: string) => ipcRenderer.invoke('evidence:snippet', session, ref),
  integration: {
    plan: () => ipcRenderer.invoke('integration:plan'),
    enable: () => ipcRenderer.invoke('integration:enable'),
    disable: () => ipcRenderer.invoke('integration:disable')
  },
  // Voice input (main/speech.ts): start listens in the language from Settings; events stream partial and final text.
  speech: {
    start: (): Promise<boolean> => ipcRenderer.invoke('speech:start'),
    stop: () => ipcRenderer.invoke('speech:stop'),
    languages: (): Promise<{ id: string; onDevice: boolean }[]> => ipcRenderer.invoke('speech:languages'),
    onEvent: (cb: (e: SpeechEvent) => void) => subscribe<SpeechEvent>('speech:event', cb)
  },
  // The first-run walkthrough (main/tour.ts); onOpen: Help → Walkthrough was picked.
  tour: {
    sample: () => ipcRenderer.invoke('tour:sample'),
    postDecision: (): Promise<string> => ipcRenderer.invoke('tour:postDecision'),
    postReview: (): Promise<string> => ipcRenderer.invoke('tour:postReview'),
    clear: (): Promise<{ decisions: number; reviews: number }> => ipcRenderer.invoke('tour:clear'),
    onOpen: (cb: () => void) => subscribe<void>('tour:open', () => cb())
  },
  settings: {
    get: () => ipcRenderer.invoke('settings:get'),
    save: (patch: Record<string, unknown>) => ipcRenderer.invoke('settings:save', patch),
    sensitiveSuggested: () => ipcRenderer.invoke('settings:sensitiveSuggested'),
    // Signoff's copies of conversations: bytes on disk, and Delete copies (returns how many were deleted).
    copiesSize: (): Promise<number> => ipcRenderer.invoke('copies:size'),
    clearCopies: (): Promise<number> => ipcRenderer.invoke('copies:clear'),
    // View → Pro layout was ticked or unticked (main/layout-menu.ts); already saved.
    onLayout: (cb: (layout: 'simple' | 'pro') => void) => subscribe<'simple' | 'pro'>('layout:changed', cb)
  },
  // Looks (main/ipc-looks.ts): data only. The window names a look; the main process checks it and hands back values.
  looks: {
    current: (): Promise<CurrentLook> => ipcRenderer.invoke('looks:current'),
    list: (): Promise<LookList & CurrentLook> => ipcRenderer.invoke('looks:list'),
    house: (): Promise<House> => ipcRenderer.invoke('looks:house'),
    check: (text: string): Promise<LookCheck> => ipcRenderer.invoke('looks:check', text),
    text: (id: string): Promise<string> => ipcRenderer.invoke('looks:text', id),
    use: (id: string): Promise<UsedLook> => ipcRenderer.invoke('looks:use', id),
    add: (text: string): Promise<AddedLook> => ipcRenderer.invoke('looks:add', text),
    remove: (id: string): Promise<CurrentLook> => ipcRenderer.invoke('looks:remove', id),
    exportFile: (id: string): Promise<string | null> => ipcRenderer.invoke('looks:export', id),
    importFile: (): Promise<ImportedLook | null> => ipcRenderer.invoke('looks:import')
  },
  agent: {
    state: (): Promise<{ defaultEngine: 'claude' | 'antigravity'; agy: { installed: boolean; signedIn: boolean; detail: string } }> => ipcRenderer.invoke('agent:state'),
    signIn: (): Promise<{ id: string; title: string }> => ipcRenderer.invoke('agent:signIn')
  },
  graph: {
    state: (): Promise<{ installed: boolean; repo: string | null; built: string | null }> => ipcRenderer.invoke('graph:state'),
    install: (): Promise<{ id: string; title: string }> => ipcRenderer.invoke('graph:install'),
    build: (folder?: string): Promise<{ id: string; title: string }> => ipcRenderer.invoke('graph:build', folder ?? null)
  },
  chat: {
    tail: (session: string, n: number) => ipcRenderer.invoke('chat:tail', session, n),
    agents: (session: string) => ipcRenderer.invoke('chat:agents', session),
    points: (session: string) => ipcRenderer.invoke('chat:points', session),
    status: (session: string) => ipcRenderer.invoke('chat:status', session),
    create: (workflow: string, engine?: 'claude' | 'antigravity'): Promise<string> => ipcRenderer.invoke('chat:create', workflow, engine),
    createChild: (parent: string): Promise<string> => ipcRenderer.invoke('chat:createChild', parent),
    setEngine: (session: string, engine: 'claude' | 'antigravity') => ipcRenderer.invoke('chat:setEngine', session, engine),
    startSplit: (decision: string, keep: number[]): Promise<string[]> => ipcRenderer.invoke('split:start', decision, keep),
    openInTerminal: (session: string) => ipcRenderer.invoke('session:openTerminal', session),
    conversations: (): Promise<{ id: string; title: string; at: string }[]> => ipcRenderer.invoke('chat:conversations'),
    resume: (id: string, title: string): Promise<string> => ipcRenderer.invoke('chat:resume', id, title),
    send: (session: string | null, text: string, images: { mediaType: string; data: string }[] = [], choice?: 'here' | 'existing' | 'new', files: string[] = [], engine?: 'claude' | 'antigravity'): Promise<{ session: string | null; notice?: string; ask?: { key: string; current: string | null; existing: string | null } }> => ipcRenderer.invoke('chat:send', session, text, images, choice, files, engine),
    // A dropped, pasted or picked file's path on disk; '' when it has none (a pasted screenshot).
    pathOf: (file: File): string => webUtils.getPathForFile(file),
    files: (session: string | null): Promise<string[]> => ipcRenderer.invoke('chat:files', session),
    handoff: (session: string): Promise<string> => ipcRenderer.invoke('chat:handoff', session),
    interrupt: (session: string) => ipcRenderer.invoke('chat:interrupt', session),
    pressEnter: (session: string) => ipcRenderer.invoke('chat:pressEnter', session),
    restart: (session: string) => ipcRenderer.invoke('chat:restart', session),
    setMode: (session: string, mode: string) => ipcRenderer.invoke('chat:setMode', session, mode),
    choose: (session: string, seen: { question: string; detail: string[]; options: string[]; selected: number }, option: number) => ipcRenderer.invoke('chat:choose', session, seen, option),
    cycleMode: (session: string) => ipcRenderer.invoke('chat:cycleMode', session),
    command: (session: string, line: string) => ipcRenderer.invoke('chat:command', session, line),
    terminal: (session: string): Promise<string> => ipcRenderer.invoke('chat:terminal', session),
    answerInTerminal: (id: string) => ipcRenderer.invoke('approval:terminal', id),
    answer: (id: string, ans: unknown) => ipcRenderer.invoke('approval:answer', id, ans),
    onEvent: (cb: (e: ChatEvent) => void) => subscribe<ChatEvent>('chat:event', cb),
    onStatus: (cb: (e: ChatStatus) => void) => subscribe<ChatStatus>('chat:status', cb),
    onHandoff: (cb: (e: { from: string; to: string; reason: string }) => void) => subscribe<{ from: string; to: string; reason: string }>('chat:handoff', cb)
  },
  terminal: {
    spawnShell: (cwd?: string, session?: string) => ipcRenderer.invoke('term:spawn', { cwd, session }),
    spawnClaude: (args: string[], session: string) => ipcRenderer.invoke('term:spawn', { command: 'claude', args, session }),
    write: (id: string, data: string) => ipcRenderer.send('term:write', id, data),
    resize: (id: string, cols: number, rows: number) => ipcRenderer.send('term:resize', id, cols, rows),
    // Output reaches the page only between show and hide; show returns what to write first.
    show: (id: string): Promise<string> => ipcRenderer.invoke('term:show', id),
    hide: (id: string) => ipcRenderer.send('term:hide', id),
    list: () => ipcRenderer.invoke('term:list'),
    close: (id: string) => ipcRenderer.invoke('term:close', id),
    onData: (cb: (e: DataEvent) => void) => subscribe<DataEvent>('term:data', cb),
    onExit: (cb: (e: ExitEvent) => void) => subscribe<ExitEvent>('term:exit', cb),
    // Another window set the session's size.
    onSize: (cb: (e: { id: string; cols: number; rows: number }) => void) => subscribe<{ id: string; cols: number; rows: number }>('term:size', cb),
    // Main closed it (a finished job after its grace period, or an ended session's view).
    onClosed: (cb: (e: { id: string }) => void) => subscribe<{ id: string }>('term:closed', cb)
  }
}

export type Api = typeof api

contextBridge.exposeInMainWorld('api', api)
// A (re)loaded page shows no terminal yet: main stops sending output the old page's views asked for.
ipcRenderer.send('term:hideAll')
