// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { basename, forExplorer, homedir, join } from '../shared/path'
import { BoardError } from '../shared/board'
import type { Failures } from './failures'
import { recording } from './failure-watch'
import { terminalFor } from './linux-terminal'
import { shellCommandArgs, userShell } from './user-shell'
import { signerGateSeal } from './gate-runner'
import { ticketCostOf } from './cost-facts'
import { costReportLines } from '../shared/session-cost'
import { agentEvents, chatPoints } from './chat-digest'
import { execFile, spawn } from 'child_process'
import { runGit } from './git-run'
import { app, BrowserWindow, ipcMain, shell } from 'electron'
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'fs'
import { leaveToTerminal, type Answer } from '../shared/approvals'
import type { ApprovalDesk } from './approval-desk'
import type { Signer } from './signer'
import { cliClient, ownHostAt } from './paths'
import { deleteSession, renameSession, setParent, setRemoved } from '../shared/board'
import { needFolder } from '../shared/session-folder'
import { askForFolder } from './folder-box'
import { folderAnswered, needProjectFolder } from './private-folders'
import { isAppWorktree } from '../shared/worktree-place'
import { moveSession, removeSessionWorktree, restoreSessionFolder, sessionWorktree, unsavedWords } from './session-folder'
import { readCatalog } from './catalog'
import { AREA_NAMES, SUGGESTED } from '../shared/sensitive'
import { buildArgs, excludeOut, GRAPH_FILE, graphifyBin, safeEnv } from '../shared/graph'
import { agyBin } from './agy'
import { isInside } from '../shared/system-paths'
import { FlowDocsWriter } from './flow-docs-run'
import { runHeadless } from './headless'
import { sessionHostKind } from './session-hosts'
import { onBack, onScreen, setOnScreen, setViewing } from './visibility'
import { defineCheck } from './checks'
import { RepoWatch } from './repo-watch'
import { KeptChangeSets, worktreesTouched } from './kept-change-sets'
import { groupCalls } from './group-calls'
import { SharedReads } from './shared-reads'
import { search } from '../shared/memory'
import { getSettings, saveSettings, type Settings, startAsNewInstall } from './settings'
import { forgetSkillDirs, skillDirs } from './skilldirs'
import { createSkill, type NewSkill } from './skillwriter'
import { appFiles } from './paths'
import { disableIntegration, enableIntegration, integrationPlan, repairIntegration, type App as IntegrationApp } from './integration'
import { syncBoard } from './store/import-board'
import { resetStore } from './store'
import { evidenceSnippet } from './evidence'
import { addCase, removeCase, setCase, type CaseStatus } from '../shared/testplan'
import { addComment, editComment, removeComment, sendComments, addVisualComment } from '../shared/comments'
import { editedFiles, loadTranscriptFacts, sessionSince, listConversations, shellDirs } from './transcript'
import type { TranscriptCopies } from './transcript-copies'
import { deleteWorkflow, getWorkflow, listWorkflows, saveWorkflow, teamLine, type WorkflowInput } from './workflows'
import type { ChatImage, ChatManager, Mode } from './chat'
import type { RouteChoice } from './context'
import type { Store } from './store'
import { detectAll } from './tasks'
import { customRuns, removeRun } from './runs'
import { impact } from './impact'
import { checkSetup, gitInstall, installCommand, tmuxInstall } from './setup'
import { addArgs, CATALOG, configured, CONNECTORS, CONNECTORS_URL, parseMcpList, SCOPES, specFor, type AddSpec, type Scope } from './integrations'
import { anchorsFor, anchorStatus, docsOfProject, indexDocs, readDoc, reposNear, touchedDocs, verifyDocs } from './flows'
import { allowedRoots, findFiles, forgetAllowedRoots, grep, newSearch, readCode, reposIn, repoPath, resolveRef, rootsWith, writeCode, type CodeQuery } from './code-search'
import { findDefinitions, findReferences, forgetListings, listDir } from './code-nav'
import type { Pipeline } from './pipeline'
import type { Teams } from './teams'
import { adoptTeam } from '../shared/team'
import { closeTicket, reopenTicket, updateSubtask, type SubtaskState } from '../shared/tickets'
import { detectFramework, listSpecs, relatedSpecs, type TestRunner } from './testing'
import { gatherDelivery, resultView, type DeliverySources, type Gathered, type SpecChecks } from './delivery-facts'
import { diffStatOf } from './story'
import { isTest } from '../shared/spec-runs'
import { inUserShell, type TerminalManager } from './terminals'
import { getWorkspace, gitAllowed, isTrusted, openFolder, review, rootsOf, setFileDiff, setTrust, TRUST_FIRST, tryGit, worktreeChanges, type ChangeSet, type DiffMode, type Review, type SessionBase, type Workspace } from './workspace'
import { markReviewed, scoped, SCOPES as REVIEW_SCOPES, type Scope as ReviewScope, type Scoped } from './scopes'
import { sendTo } from './window-send'
import { showLayoutInMenu } from './layout-menu'
import { registerMapIpc } from './ipc-map'
import { registerVisualsIpc } from './ipc-visuals'
import { openExternalSafely } from './security'
import type { TerminalMenu } from './terminal-menu'

// The IDE channels: folder, changes, diffs, tasks, skills catalog, chat and permission answers.
// Chats and tasks only run in a folder the user trusted (IDE/D12).
// What the review list shows: whose changes (session or the open folder), which scope, and for Commit, which one.
type View = { session: string | null; scope: ReviewScope; commit?: string | null }

// reportsFor: handed the function that works out a plan's result report, for signoff deliver (cli-server.ts).
export type ReportFor = (plan: string, session: string, built: string) => Promise<Gathered>
// Nearby folders whose skills load with --add-dir (Settings: nearbySkills).
const nearbySkillDirs = (db: Store): string[] => {
  const f = getWorkspace(db).current
  return f && getSettings(db).nearbySkills ? skillDirs(f).dirs : []
}
// Whether the catalog of the open folder has a skill for a role (start-ticket, create-pr).
export const hasCatalogRole = (db: Store, role: string): boolean => readCatalog(getWorkspace(db).current, undefined, nearbySkillDirs(db)).some((c) => c.role === role)

export function registerIdeIpc(db: Store, chat: ChatManager, terms: TerminalManager, tests: TestRunner, pipeline: Pipeline, teams: Teams, copies: TranscriptCopies, window: () => BrowserWindow | null, proof: { signer: Signer; desk: ApprovalDesk }, reportsFor: (report: ReportFor) => void = () => {}, failures?: Failures): () => void {
  const folder = (): string => {
    const w = getWorkspace(db)
    if (!w.current) throw new Error('open a folder first')
    return w.current
  }
  const trusted = (): string => {
    const f = folder()
    if (!isTrusted(db, f)) throw new Error(TRUST_FIRST)
    return f
  }
  // A chat that cannot start or take a message goes into the maker's failure reports; a refusal you are told about does not.
  const told = (e: unknown): boolean => e instanceof BoardError || (e instanceof Error && [TRUST_FIRST, 'open a folder first'].includes(e.message))
  const chatCall = <A extends unknown[], R>(run: (...a: A) => R): ((...a: A) => R) => (failures ? recording(failures, run, told) : run)
  // The open folder for git, or null while it is not trusted: no git runs in it then (workspace.ts gitAllowed).
  // - Lists and searches answer empty instead of failing, so an untrusted folder shows nothing and no error.
  // - Something you clicked on a file (open, save, diff) says "trust this folder first" (trusted()).
  const gitFolder = (): string | null => {
    const f = folder()
    return isTrusted(db, f) ? f : null
  }
  const NO_HITS = { hits: [], truncated: false }

  // The window reads the open folder only after this answer, so a macOS question about it is waited for first.
  // A folder that cannot be read still opens: its lists then say why.
  ipcMain.handle('ws:get', async () => {
    const w = getWorkspace(db)
    if (w.current) await folderAnswered(w.current).catch((e: Error) => console.warn(`the open folder cannot be read: ${e.message}`))
    return w
  })
  const openAnswered = async (path: string): Promise<Workspace> => {
    needProjectFolder(path)
    await folderAnswered(path)
    return openFolder(db, path)
  }
  ipcMain.handle('ws:pick', async () => {
    const picked = await askForFolder(window(), ['openDirectory', 'createDirectory'])
    return picked ? openAnswered(picked) : getWorkspace(db)
  })
  ipcMain.handle('ws:open', (_e, path: string) => openAnswered(path))
  ipcMain.handle('ws:trust', (_e, path: string, yes: boolean) => {
    const w = setTrust(db, path, yes)
    trustChanged()
    return w
  })
  // A worktree's base comes from the session working in it, when one says (stacked branches, or its own pin).
  const sessionBase = (root: string): SessionBase | null =>
    (db.prepare('SELECT base_branch AS base, base_pin AS pin FROM sessions WHERE cwd = ? AND (base_branch IS NOT NULL OR base_pin IS NOT NULL) ORDER BY updated_at DESC').get(root) as SessionBase | undefined) ?? null
  // The window reads its lists again. Changes in several worktrees at once, and the reads that follow, are one message.
  const CHANGED_GAP_MS = 500
  const changed = groupCalls(() => sendTo(window(), 'ws:changed'), CHANGED_GAP_MS)
  // All worktrees of a folder, read once for everyone who asks for the same folder and mode (shared-reads.ts).
  const reviews = new SharedReads<Review>(changed.call)
  // Each worktree's changes are kept while it is watched; a change reads again only the worktrees it touched.
  const keptSets = new KeptChangeSets((root) => repoWatch.roots().includes(root))
  const reviewOf = (f: string, mode: DiffMode, maxAge: number): Promise<Review> => reviews.get(JSON.stringify([f, mode]), maxAge, () => review(f, mode, sessionBase, keptSets))
  ipcMain.handle('ws:changes', (_e, mode: DiffMode = 'branch'): Review | Promise<Review> => {
    const f = gitFolder()
    return f ? reviewOf(f, mode, LIST_MS) : { git: false, groups: [] }
  })
  // Code comments (review): drafts are saved here; send types them into the session's chat as one message.
  ipcMain.handle('comments:add', (_e, c: Parameters<typeof addComment>[1]) => addComment(db, c))
  // A comment on a part of a visual block: stored like a code comment and sent to the session at once.
  ipcMain.handle('comments:addVisual', async (_e, c: Parameters<typeof addVisualComment>[1]) => {
    const made = addVisualComment(db, c)
    await chat.send(c.session, sendComments(db, c.session, [made.id]))
    return made
  })
  ipcMain.handle('comments:edit', (_e, id: number, text: string) => editComment(db, id, text))
  ipcMain.handle('comments:remove', (_e, id: number) => removeComment(db, id))
  ipcMain.handle('comments:send', (_e, session: string, ids: number[]) => chat.send(session, sendComments(db, session, ids)))
  // Test plan (session page): your own edits; Claude's go through signoff test.
  ipcMain.handle('plan:add', (_e, plan: string, c: { title: string; steps?: string; expected?: string }) => addCase(db, plan, c))
  ipcMain.handle('plan:set', (_e, plan: string, idx: number, f: { status?: CaseStatus; evidence?: string | null; title?: string; steps?: string; expected?: string }) => setCase(db, plan, idx, { ...f, by: 'you' }))
  ipcMain.handle('plan:remove', (_e, plan: string, idx: number) => removeCase(db, plan, idx))
  // Review (Files changed): a scope over the session's repos, wherever its files are (the folder need not be a repo),
  // or over the open folder's repo when no session is selected or it has edited nothing yet.
  // One review list takes about a second of git work, so results are shared:
  // - the same view within LIST_MS reuses the last result (or the one being computed);
  // - opening a diff or marking reviewed only checks the file against a list up to CHECK_MS old.
  const LIST_MS = 2500
  const CHECK_MS = 60_000
  const scopes = new SharedReads<Scoped>(changed.call)
  // Each view's repos are watched for file changes while the view is in use (SIGNOFF-39-PROCS/D4):
  // - a change expires that view's list and tells the window (ws:changed), instead of the window asking every 5 s;
  // - 'folder' is the open folder's own repos (the status bar), kept while the folder is open;
  // - a view not asked for in WATCH_MS stops being watched. The window still asks every 60 s, in case an event is missed.
  const WATCH_MS = 3 * 60_000
  const watched = new Map<string, { roots: string[]; at: number }>()
  const watchRoots = (key: string, roots: string[]): void => {
    watched.set(key, { roots, at: Date.now() })
    for (const [k, w] of watched) if (k !== 'folder' && Date.now() - w.at > WATCH_MS) watched.delete(k)
    repoWatch.set([...watched.values()].flatMap((w) => w.roots))
  }
  const gitRan = defineCheck('git', 'Git: Files changed and the status bar', 'on file change, else every 60 s', true)
  const repoWatch = new RepoWatch((root, files) => {
    keptSets.expire(worktreesTouched(root, files, keptSets.trees()))
    forgetListings(root)
    forgetAllowedRoots()
    forgetSkillDirs()
    scopes.expire((key) => !!watched.get(key)?.roots.includes(root))
    if (watched.get('folder')?.roots.includes(root)) reviews.expire(() => true)
    if (!onScreen()) return // the window reloads its lists when it is back
    gitRan()
    changed.call()
  })
  const scopedFor = (v: View, maxAge = LIST_MS): Promise<Scoped> => {
    const key = JSON.stringify({ session: v.session, scope: v.scope, commit: v.commit ?? null })
    const w = watched.get(key)
    if (w) w.at = Date.now()
    return scopes.get(key, maxAge, () => computeScoped(v), (s) => watchRoots(key, s.groups.map((g) => g.root)))
  }
  const computeScoped = async (v: View): Promise<Scoped> => {
    const open = gitFolder()
    if (!open) return { scope: v.scope, groups: [], outside: [], commits: [], commit: null } // not trusted yet: no git
    const s = v.session ? db.prepare('SELECT transcript, cwd, base_branch FROM sessions WHERE id = ?').get(v.session) as { transcript: string | null; cwd: string | null; base_branch: string | null } | undefined : undefined
    const path = v.session ? copies.locate(v.session, s?.transcript ?? null).path : null
    if (path) await loadTranscriptFacts(path) // in turns: a long transcript's first read
    const files = path ? editedFiles(path) : []
    if (!REVIEW_SCOPES.includes(v.scope)) throw new Error(`unknown scope ${v.scope}`)
    // The session's own repo or worktree; "whole" when it is a worktree made for this session (team member, subtask).
    const root = s?.cwd && existsSync(s.cwd) ? await tryGit(s.cwd, ['rev-parse', '--show-toplevel']) : null
    const own = root ? { root, whole: !!s?.base_branch || isAppWorktree(root) } : null
    const shellRoots = path ? await rootsOf(shellDirs(path)) : []
    return scoped(db, { folder: open, sessionFiles: files.length ? files : null, scope: v.scope, commit: v.commit, sessionBase, own, shellRoots, since: path ? sessionSince(path) : null })
  }
  ipcMain.handle('ws:scoped', (_e, v: View) => scopedFor(v))
  registerMapIpc(db, (session, scope) => scopedFor({ session, scope }))
  // A changed file's set: from the review view it was opened in, else from the folder's worktrees.
  // A file you clicked: in a folder not trusted yet this says so, instead of "not a changed file".
  const changedSet = async (root: string, mode: DiffMode, v?: View): Promise<ChangeSet | undefined> => {
    const f = trusted()
    return v ? (await scopedFor(v, CHECK_MS)).groups.find((g) => g.root === root) : worktreeChanges(f, root, mode, sessionBase)
  }
  ipcMain.handle('ws:reviewed', async (_e, v: View, root: string, path: string, on: boolean) => {
    const set = await changedSet(root, 'branch', v)
    const known = set?.files.find((f) => f.path === path)
    if (!set || !known) throw new Error(`not a changed file: ${path}`)
    await markReviewed(db, set, known, on)
    // Show it at once: update the flag in every cached list that has this file, instead of recomputing them.
    for (const list of scopes.results()) {
      for (const g of (await list.catch(() => null))?.groups ?? []) {
        if (g.root !== root) continue
        for (const f of g.files) if (f.path === path) f.reviewed = on ? 'done' : null
      }
    }
  })
  ipcMain.handle('ws:diff', async (_e, root: string, path: string, mode: DiffMode, v?: View) => {
    // Only files git reports as changed in a known worktree or the review view: the window cannot read arbitrary paths.
    const set = await changedSet(root, mode, v)
    const known = set?.files.find((f) => f.path === path)
    if (!set || !known) throw new Error(`not a changed file: ${path}`)
    return setFileDiff(set, known)
  })

  ipcMain.handle('ws:impact', async (_e, root: string, path: string, mode: DiffMode, v?: View) => {
    const set = await changedSet(root, mode, v)
    const known = set?.files.find((f) => f.path === path)
    if (!set || !known) throw new Error(`not a changed file: ${path}`)
    return impact(set, known, anchorsFor(indexDocs(getSettings(db).flowDocs).anchors, path))
  })

  // Flow docs (IDE/D16 G): which docs the changes touch, one doc with its anchors' status, and the doc folder picker.
  ipcMain.handle('flows:touched', async () => {
    const { anchors } = indexDocs(getSettings(db).flowDocs)
    if (!anchors.length) return []
    const open = gitFolder()
    if (!open) return [] // not trusted yet: no git, so no changed files to match
    const files = (await reviewOf(open, 'branch', LIST_MS)).groups.flatMap((g) => g.files.map((f) => f.path))
    return touchedDocs(anchors, files)
  })
  ipcMain.handle('flows:doc', (_e, rel: string) => {
    const dir = getSettings(db).flowDocs
    const root = getWorkspace(db).current ?? ''
    return { content: readDoc(dir, rel), anchors: indexDocs(dir).anchors.filter((a) => a.doc === rel).map((a) => ({ ...a, status: anchorStatus(a, root) })) }
  })
  ipcMain.handle('flows:list', () => indexDocs(getSettings(db).flowDocs).docs)
  // Flow docs belong to a project: opening one switches to its own (docsOfProject), found in it or written before.
  // set: a docs folder just found, so the app can say so once. offer: none, there is code, and it was not offered before.
  const setProjectDocs = (project: string, dir: string): void =>
    void saveSettings(db, { flowDocs: dir, docsByFolder: { ...getSettings(db).docsByFolder, [project]: dir } })
  ipcMain.handle('flows:detect', () => {
    const w = getWorkspace(db)
    const st = getSettings(db)
    if (!w.current) return { set: null, offer: false }
    const dir = docsOfProject(w.current, st)
    const justFound = !!dir && dir !== st.flowDocs && !(w.current in st.docsByFolder)
    // Only what is this project's own is remembered as its own; a folder you chose for all projects stays for all.
    if (dir && (dir !== st.flowDocs || isInside(w.current, dir))) setProjectDocs(w.current, dir)
    else if (!dir && st.flowDocs) saveSettings(db, { flowDocs: '' })
    return { set: justFound ? dir : null, offer: !dir && !st.docsOffered.includes(w.current) && reposNear(join(w.current, 'Claude Docs')).length > 0 }
  })
  const offered = (f: string): void => void saveSettings(db, { docsOffered: [...new Set([...getSettings(db).docsOffered, f])] })
  ipcMain.handle('flows:dismissOffer', () => offered(folder()))
  // Written in the background (flow-docs-run.ts), into Claude Docs in the open folder, or the docs folder it has there.
  const docsWriter = new FlowDocsWriter({
    db,
    run: (args, o) => runHeadless(args, o),
    houseStyle: () => readFileSync(join(appFiles().resources, 'flow-docs-guide.md'), 'utf8'),
    commitOf: (repo) => runGit(repo, ['rev-parse', 'HEAD']).then((sha) => sha.trim(), () => null),
    firstDocWritten: (project, dir) => {
      if (getWorkspace(db).current === project) return setProjectDocs(project, dir)
      saveSettings(db, { docsByFolder: { ...getSettings(db).docsByFolder, [project]: dir } }) // another one is open now
    },
    changed: (r) => sendTo(window(), 'flows:run', r)
  })
  ipcMain.handle('flows:generate', () => {
    chat.needAccess()
    const project = trusted()
    const own = getSettings(db).flowDocs
    offered(project)
    void docsWriter.find(project, own && isInside(project, own) ? own : join(project, 'Claude Docs'))
  })
  ipcMain.handle('flows:write', (_e, slugs: string[]) => { void docsWriter.write(slugs) })
  ipcMain.handle('flows:stop', () => docsWriter.stop())
  ipcMain.handle('flows:hideRun', () => docsWriter.dismiss())
  ipcMain.handle('flows:run', () => docsWriter.current())
  ipcMain.handle('flows:verify', () => {
    const dir = getSettings(db).flowDocs
    if (!dir) throw new Error('no flow docs folder is set')
    return verifyDocs(dir)
  })
  ipcMain.handle('ws:pickDir', () => askForFolder(window()))

  // Tasks of the open folder and each repo inside it, plus run commands added for them (runs.ts).
  const allTasks = (f: string): ReturnType<typeof detectAll> => detectAll(f, (r) => customRuns(db, r))
  ipcMain.handle('tasks:list', () => allTasks(folder()))
  ipcMain.handle('tasks:removeRun', (_e, root: string, label: string) => removeRun(db, root, label))
  ipcMain.handle('tasks:run', (_e, id: string) => {
    const task = allTasks(trusted()).tasks.find((t) => t.id === id)
    if (!task) throw new Error(`no task ${id}`)
    const info = terms.spawn({ cwd: task.root, closeAfterExit: true })
    terms.write(info.id, task.command + '\r')
    return { ...info, title: task.label }
  })

  ipcMain.handle('settings:get', () => getSettings(db))
  ipcMain.handle('settings:save', (_e, fromWindow: Partial<Settings>) => {
    // Set only by main (the funes command main starts and every session runs; the Customize session; the look, which
    // is checked first, ipc-looks.ts): the window's values for them are dropped.
    const patch = { ...fromWindow }
    delete patch.funesOriginal
    delete patch.customizeSession
    delete patch.look
    delete patch.docsByFolder
    const open = getWorkspace(db).current
    if (patch.flowDocs !== undefined && open) patch.docsByFolder = { ...getSettings(db).docsByFolder, [open]: patch.flowDocs }
    const next = saveSettings(db, patch)
    // Your terminal's claude wrapper starts sessions in the same place; new terminal windows get the new one.
    // Packaged builds only, as at start: a development run must not rewrite it.
    if (patch.sessionHost && app.isPackaged) repairIntegration(homedir(), integrationState(), where())
    if (patch.layout) showLayoutInMenu(next.layout === 'pro')
    return next
  })
  // Sensitive areas editor (SIGNOFF-44-REVIEW/D1): the suggested set and the area names, for Reset and labels.
  // Signoff's copies of conversations (transcript-copies.ts): their size, and Delete copies.
  ipcMain.handle('copies:size', () => copies.size())
  ipcMain.handle('copies:clear', () => copies.clear())
  ipcMain.handle('settings:sensitiveSuggested', () => ({ suggested: SUGGESTED, names: AREA_NAMES }))
  // Terminal integration (IDE/D19). Turning it on also copies the prototype board's sessions, decisions and reviews in.
  const integrationState = (): string => join(app.getPath('userData'), 'terminal-integration.json')
  // Your login shell decides which file gets the `claude` wrapper.
  const where = (): IntegrationApp => {
    const { resources } = appFiles()
    return { client: cliClient(resources), resources, db: db.name, shell: userShell(), host: ownHostAt(resources, getSettings(db).sessionHost) }
  }
  ipcMain.handle('integration:plan', () => integrationPlan(homedir(), integrationState(), where()))
  ipcMain.handle('integration:enable', () => {
    if (process.platform === 'win32') throw new Error('Using Signoff from your own terminal does not work on Windows yet. Sessions you start in the app do.')
    // The board is found from the prototype's hooks, so read it before they are replaced; copy only once that worked.
    const board = integrationPlan(homedir(), integrationState(), where()).prototypeBoard
    const plan = enableIntegration(homedir(), integrationState(), where())
    return { plan, copied: board ? syncBoard(db, board) : null }
  })
  ipcMain.handle('integration:disable', () => disableIntegration(homedir(), integrationState(), where()))
  // Tests run in a worktree git lists for the open folder (IDE/D16 E), or in a git repo inside the open folder
  // (a session's files may live in one when the folder itself is not a repo). Nothing outside the folder.
  const worktree = async (root: string): Promise<{ root: string; changed: string[] }> => {
    const inside = isInside(folder(), root)
    // Only this worktree is read: the spec list asks once per repo, and reading all 79 worktrees each time was the
    // main source of git bursts (SIGNOFF-55).
    const set = (await worktreeChanges(folder(), root, 'branch', sessionBase)) ??
      (inside ? await worktreeChanges(root, root, 'branch', sessionBase) : undefined)
    if (!set) throw new Error(`not a worktree of this folder: ${root}`)
    return { root, changed: set.files.filter((f) => f.status !== 'deleted').map((f) => f.path) }
  }
  ipcMain.handle('tests:info', async (_e, root: string) => {
    if (!gitFolder()) return { framework: null, specs: [], related: [] } // not trusted yet: no git
    const w = await worktree(root)
    const fw = detectFramework(root)
    if (!fw) return { framework: null, specs: [], related: [] }
    const specs = await listSpecs(root, fw)
    return { framework: fw, specs, related: relatedSpecs(fw, w.changed, specs) }
  })
  ipcMain.handle('tests:run', async (_e, root: string, target: string) => {
    trusted()
    await worktree(root)
    const fw = detectFramework(root)
    const m = /^(.+?)(?::(\d+))?$/.exec(target)
    if (!fw || !m || !(await listSpecs(root, fw)).includes(m[1])) throw new Error(`not a spec here: ${target}`)
    return tests.start(root, fw, target)
  })
  // Several spec files in one run (Test plan → Specs). Each must be a spec git knows in that repo.
  ipcMain.handle('tests:runMany', async (_e, root: string, files: string[]) => {
    trusted()
    await worktree(root)
    const fw = detectFramework(root)
    if (!fw) throw new Error(`no test framework found in ${root}`)
    const known = new Set(await listSpecs(root, fw))
    const bad = files.filter((f) => !known.has(f))
    if (!files.length || bad.length) throw new Error(`not specs here: ${bad.join(', ') || '(none given)'}`)
    return tests.start(root, fw, files)
  })
  ipcMain.handle('tests:runs', () => tests.list())
  // The result report (SIGNOFF-62): what it reads outside the store (delivery-facts.ts).
  // - Spec files: the ticket's changed files that its repo's framework treats as specs, the same list the Test plan's
  //   Specs part shows. Runs: the ones this app made. Not listed (the folder is not trusted, git failed): null, and
  //   the report says "not read".
  const specChecks = async (session: string): Promise<SpecChecks | null> => {
    try {
      const specs: SpecChecks['specs'] = []
      for (const g of (await scopedFor({ session, scope: 'ticket' })).groups) {
        const framework = detectFramework(g.root)
        const known = new Set(framework ? await listSpecs(g.root, framework) : [])
        for (const f of g.files) if (f.status !== 'deleted' && isTest(f.path) && (!framework || known.has(f.path))) specs.push({ repo: basename(g.root), root: g.root, file: f.path, framework })
      }
      return { specs, runs: tests.list() }
    } catch (e) {
      console.error(`result report: the changed spec files could not be listed for ${session}:`, e)
      return null
    }
  }
  const deliverySources: DeliverySources = {
    who: (decision) => proof.signer.who(db, 'decision', decision), specChecks, diffStat: diffStatOf,
    sealed: signerGateSeal(proof.signer, db).sealed,
    // A transcript that cannot be read must not stop the report: the section then says so.
    costLines: async (plan) => {
      try {
        return costReportLines(await ticketCostOf(db, plan, copies))
      } catch (e) {
        console.log(`result report: time and cost of ${plan} could not be read: ${(e as Error).message}`)
        return ['- Not read: the time and cost could not be worked out.']
      }
    }
  }
  ipcMain.handle('result:get', (_e, session: string) => resultView(db, session, deliverySources))
  reportsFor((plan, session, built) => gatherDelivery(db, plan, session, deliverySources, built))
  // Ticket pipeline (IDE/D16 C). Your own start-ticket / create-pr skills are used when present.
  const nearby = (): string[] => nearbySkillDirs(db)
  const hasRole = (role: string): boolean => hasCatalogRole(db, role)
  ipcMain.handle('ticket:start', (_e, key: string, title: string, description: string) =>
    pipeline.start(trusted(), key, { title, description, hasStartSkill: hasRole('start-ticket') }))
  ipcMain.handle('ticket:startSubtask', (_e, key: string, idx: number) => {
    trusted()
    chat.needAccess()
    return pipeline.startSubtask(key, idx)
  })
  ipcMain.handle('ticket:openPr', (_e, key: string, idx: number) => pipeline.openPr(key, idx, hasRole('create-pr')))
  ipcMain.handle('ticket:setStatus', (_e, key: string, idx: number, status: SubtaskState) => updateSubtask(db, key, idx, { status }))
  // Close stops the ticket's chats too, like removing each session.
  ipcMain.handle('ticket:close', (_e, key: string) => { for (const id of closeTicket(db, key)) chat.stop(id) })
  ipcMain.handle('ticket:reopen', (_e, key: string) => reopenTicket(db, key))
  ipcMain.handle('memory:search', (_e, q: string) => search(db, q, { limit: 40 }))
  // Code search (Search tab), in the repos of the open folder.
  // A new search stops the one before it (code-search.ts); the window ignores the stopped one's answer.
  // Not trusted yet (gitFolder): the lists and searches are empty; reading, saving or revealing a file says to trust first.
  ipcMain.handle('code:files', (_e, q: string, include?: string) => {
    const f = gitFolder()
    return f ? findFiles(f, q, include, newSearch('files')) : NO_HITS
  })
  ipcMain.handle('code:grep', (_e, o: CodeQuery) => {
    const f = gitFolder()
    return f ? grep(f, o, newSearch('lines')) : NO_HITS
  })
  ipcMain.handle('code:read', (_e, root: string, path: string) => readCode(trusted(), root, path))
  ipcMain.handle('code:write', (_e, root: string, path: string, text: string) => {
    if (typeof text !== 'string') throw new Error('code:write needs the text')
    return writeCode(trusted(), root, path, text)
  })
  // IDE navigation in file views (code-nav.ts) and the Files view, inside the open folder's repos only.
  ipcMain.handle('code:definition', (_e, root: string, path: string, word: string, line: number) => {
    const f = gitFolder()
    return f ? findDefinitions(f, root, path, word, line) : []
  })
  ipcMain.handle('code:references', (_e, root: string, path: string, word: string) => {
    const f = gitFolder()
    return f ? findReferences(f, root, path, word) : NO_HITS
  })
  ipcMain.handle('code:repos', () => {
    const f = gitFolder()
    return f ? reposIn(f) : []
  })
  ipcMain.handle('code:list', (_e, root: string, dir: string) => {
    const f = gitFolder()
    return f ? listDir(f, root, dir) : []
  })
  ipcMain.handle('code:reveal', async (_e, root: string, path: string) => shell.showItemInFolder(forExplorer(await repoPath(trusted(), root, path))))
  // A code reference in a message: looked up in the session's own repo or worktree first, then the folder's repos.
  const cwdOf = (session: string | null): string | null =>
    (session ? (db.prepare('SELECT cwd FROM sessions WHERE id = ?').get(session) as { cwd: string | null } | undefined)?.cwd : null) ?? null
  // Where a session's files may be read: the open folder's repos and worktrees, the session's own first.
  const sessionRoots = async (open: string, session: string | null): Promise<string[]> => {
    const cwd = cwdOf(session)
    const own = cwd ? await tryGit(cwd, ['rev-parse', '--show-toplevel']) : null
    const roots = own ? await rootsWith(open, own) : await allowedRoots(open) // its worktree may be a moment old
    return own && roots.includes(own) ? [own, ...roots.filter((r) => r !== own)] : roots
  }
  ipcMain.handle('code:resolve', async (_e, ref: string, session: string | null) => {
    const open = gitFolder()
    if (!open) return null // not trusted yet: the reference stays plain text
    return resolveRef(await sessionRoots(open, session), ref)
  })
  // Visual blocks: the file:line they cite and the local pictures they show, from the same roots.
  registerVisualsIpc({ folder: gitFolder, cwdOf, roots: async (session) => { const open = gitFolder(); return open ? sessionRoots(open, session) : [] } })
  // First-run setup (IDE/D16 H). Each action runs in a visible terminal tab, only when the user clicks.
  ipcMain.handle('setup:check', () => checkSetup(sessionHostKind(getSettings(db).sessionHost) === 'own'))
  ipcMain.handle('setup:installClaude', () => {
    const c = installCommand(process.platform)
    return { ...terms.spawn({ command: c.shell, args: c.args, closeAfterExit: true }), title: 'Install Claude Code' }
  })
  ipcMain.handle('setup:login', () => ({ ...terms.spawn({ command: 'claude', args: ['auth', 'login'], closeAfterExit: true }), title: 'Sign in to Claude' }))
  // Claude Code's own first questions, answered once in an empty folder of the app's: no project is touched. It starts in
  // the mode new chats use, so what Claude Code asks about that mode comes up here too.
  ipcMain.handle('setup:firstQuestions', () => {
    const empty = join(app.getPath('userData'), 'first-questions')
    mkdirSync(empty, { recursive: true })
    return { ...terms.spawn({ command: 'claude', args: ['--permission-mode', getSettings(db).defaultMode], cwd: empty, closeAfterExit: true }), title: 'Claude Code: first questions' }
  })
  ipcMain.handle('setup:installTmux', async () => {
    const t = tmuxInstall(process.platform, (await checkSetup(false)).tmux.brew)
    if (!t.command) { openExternalSafely(t.url); return null }
    return { ...terms.spawn({ ...inUserShell(t.command), closeAfterExit: true }), title: 'Install tmux' }
  })
  ipcMain.handle('setup:installGit', () => {
    const g = gitInstall(process.platform)
    if (!g.command) { openExternalSafely(g.url); return null }
    return { ...terms.spawn({ ...inUserShell(g.command), closeAfterExit: true }), title: 'Install git' }
  })
  // Connected tools: checked live, only when you press refresh in the Tools view (SIGNOFF-17/D1). `claude mcp list` starts
  // every configured server to check it, so it never runs by itself. Run in the open folder: local and project servers
  // belong to it.
  ipcMain.handle('tools:status', () => new Promise((resolve, reject) => {
    execFile('claude', ['mcp', 'list'], { cwd: getWorkspace(db).current ?? homedir(), timeout: 90_000 }, (err, out) => {
      if (err && !out) return reject(new Error(`could not check the MCP servers: ${err.message}`))
      resolve({ servers: parseMcpList(out), at: new Date().toISOString() })
    })
  }))
  // Integrations: connect through Claude Code's own `claude mcp` commands, in a visible terminal in the open folder
  // (local and project scope belong to that folder).
  ipcMain.handle('integrations:list', () => ({
    catalog: CATALOG.map((c) => ({ ...c, fields: c.fields.map(({ key, label, secret }) => ({ key, label, secret })) })),
    connectors: CONNECTORS, connectorsUrl: CONNECTORS_URL, scopes: SCOPES,
    configured: configured(getWorkspace(db).current)
  }))
  const inFolder = (scope: Scope): string | undefined => {
    if (scope === 'user') return getWorkspace(db).current ?? undefined
    return trusted()
  }
  ipcMain.handle('integrations:add', (_e, req: { catalogId?: string; scope: Scope; values?: Record<string, string>; name?: string; custom?: AddSpec }) => {
    const entry = req.catalogId ? CATALOG.find((c) => c.id === req.catalogId) : undefined
    if (req.catalogId && !entry) throw new Error(`unknown integration ${req.catalogId}`)
    const spec = entry ? specFor(entry, req.scope, req.values ?? {}, req.name || entry.id) : req.custom
    if (!spec) throw new Error('nothing to add')
    return { ...terms.spawn({ command: 'claude', args: addArgs(spec), cwd: inFolder(spec.scope), closeAfterExit: true }), title: `Connect ${spec.name}` }
  })
  ipcMain.handle('integrations:login', (_e, name: string) => {
    if (!/^[A-Za-z0-9_. -]{1,80}$/.test(name)) throw new Error('bad server name')
    return { ...terms.spawn({ command: 'claude', args: ['mcp', 'login', name], cwd: getWorkspace(db).current ?? undefined, closeAfterExit: true }), title: `Sign in: ${name}` }
  })
  // Code graph (SIGNOFF-46-GRAPH): install and build run in a visible terminal (D2); always code-only and local (D3).
  // folder: the repo to build for (the Map β tab passes the repo it shows); default: the app's open folder.
  // - Through the git line, so the window does not wait on git (SIGNOFF-61). null: no folder, not a git repo, or a
  //   folder git may not run in yet (not trusted): nothing to build a graph for.
  const graphTop = async (folder?: string | null): Promise<string | null> => {
    const f = folder ?? getWorkspace(db).current
    if (!f || !gitAllowed(db, f)) return null
    return (await tryGit(f, ['rev-parse', '--show-toplevel'])) || null
  }
  // Agents (SIGNOFF-49): whether Antigravity is installed and signed in; sign-in runs agy in a terminal you can watch.
  // The check runs `agy models`, which lists models only when signed in; it is run when Settings opens, not polled.
  ipcMain.handle('agent:state', async () => {
    const bin = agyBin()
    if (!bin) return { defaultEngine: getSettings(db).defaultEngine, agy: { installed: false, signedIn: false, detail: 'not installed' } }
    return new Promise((resolve) => {
      execFile(bin, ['models'], { timeout: 20_000 }, (err, out) => resolve({
        defaultEngine: getSettings(db).defaultEngine,
        agy: { installed: true, signedIn: !err && /\t/.test(out), detail: err ? (err.message.split('\n')[0] ?? '').slice(0, 160) : `${out.split('\n').filter((l) => l.includes('\t')).length} models` }
      }))
    })
  })
  ipcMain.handle('agent:signIn', () => {
    const bin = agyBin()
    if (!bin) throw new Error('Antigravity (agy) is not installed')
    return { ...terms.spawn({ command: bin, args: [], cwd: homedir(), closeAfterExit: true }), title: 'Sign in to Antigravity' }
  })
  ipcMain.handle('graph:state', async () => {
    const bin = graphifyBin()
    const top = await graphTop()
    const file = top ? join(top, GRAPH_FILE) : null
    return { installed: !!bin, repo: top, built: file && existsSync(file) ? statSync(file).mtime.toISOString() : null }
  })
  ipcMain.handle('graph:install', () => ({
    ...terms.spawn({ command: userShell(), args: process.platform === 'win32' ? shellCommandArgs('uv tool install graphifyy; ~/.local/bin/graphify --version') : ['-lc', `${process.platform === 'darwin' ? 'brew install uv && ' : ''}uv tool install graphifyy && ~/.local/bin/graphify --version`], closeAfterExit: true }), title: 'Install Graphify'
  }))
  ipcMain.handle('graph:build', async (_e, folder?: string | null) => {
    const bin = graphifyBin()
    const f = folder ?? getWorkspace(db).current
    if (f && !gitAllowed(db, f)) throw new Error(TRUST_FIRST) // the build runs a program in that folder
    const top = await graphTop(folder)
    if (!bin) throw new Error('graphify is not installed')
    if (!top) throw new Error(folder ? `not a git repo: ${folder}` : 'open a git repo first')
    excludeOut(top)
    return { ...terms.spawn({ command: bin, args: buildArgs(top, 'build'), cwd: top, cleanEnv: safeEnv(process.env), closeAfterExit: true }), title: 'Build code graph' }
  })
  ipcMain.handle('integrations:remove', (_e, name: string, scope: Scope) => {
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(name) || !SCOPES.includes(scope)) throw new Error('bad server name or scope')
    return { ...terms.spawn({ command: 'claude', args: ['mcp', 'remove', name, '--scope', scope], cwd: inFolder(scope), closeAfterExit: true }), title: `Remove ${name}` }
  })
  ipcMain.handle('integrations:openConnectors', () => openExternalSafely(CONNECTORS_URL))
  ipcMain.handle('catalog:list', () => readCatalog(getWorkspace(db).current, undefined, nearby()))
  ipcMain.handle('catalog:create', (_e, s: NewSkill) => createSkill({ ...s, folder: getWorkspace(db).current }))
  // Siri & Shortcuts: the exact commands for this install (paths differ between dev and the packaged app).
  ipcMain.handle('shortcuts:info', () => {
    // The signoff command (a client of this running app): Siri gets an answer only while the app is open.
    const ask = `"${cliClient(appFiles().resources)}" ask`
    return { ask, runUrl: 'signoff://run?skill=', askUrl: 'signoff://ask?text=' }
  })
  ipcMain.handle('catalog:nearby', () => {
    const f = getWorkspace(db).current
    return f ? { on: getSettings(db).nearbySkills, ...skillDirs(f) } : { on: getSettings(db).nearbySkills, dirs: [], skipped: [], untrusted: [] }
  })

  // A chat's end, and the parts some views need, instead of the whole conversation (SIGNOFF-38-PERF/D1).
  ipcMain.handle('chat:tail', (_e, session: string, n: number) => chat.tail(session, n))
  ipcMain.handle('chat:agents', async (_e, session: string) => agentEvents(await chat.historyInTurns(session)))
  ipcMain.handle('chat:points', async (_e, session: string) => chatPoints(await chat.historyInTurns(session)))
  ipcMain.handle('chat:status', (_e, session: string) => chat.status(session))
  ipcMain.handle('chat:send', chatCall((_e, session: string | null, text: string, images: ChatImage[] = [], choice?: RouteChoice, files: string[] = [], engine?: 'claude' | 'antigravity') => chat.routeAndSend(session, text, trusted(), images, choice, files, engine)))
  ipcMain.handle('chat:setEngine', (_e, session: string, engine: 'claude' | 'antigravity') => chat.setEngine(session, engine))
  // A new session with a team setup (IDE/D21); its Claude terminal starts with the first message, like any chat.
  ipcMain.handle('chat:create', chatCall((_e, workflow: string, engine?: 'claude' | 'antigravity') => {
    const w = getWorkflow(db, workflow)
    return chat.create(trusted(), { workflow: w.id === 'solo' ? null : w.id, engine })
  }))
  // Row +: a new chat nested under a session, starting where that one starts and on its ticket and branch (no worktree, no team role).
  ipcMain.handle('chat:createChild', chatCall((_e, parent: string) => {
    const p = db.prepare('SELECT id, cwd, COALESCE(start_cwd, cwd) AS startsIn, ticket, branch FROM sessions WHERE id = ?').get(parent) as { id: string; cwd: string | null; startsIn: string | null; ticket: string | null; branch: string | null } | undefined
    if (!p?.cwd) throw new Error('That session has no folder to start a session in.')
    needFolder(p.startsIn)
    return chat.create(p.startsIn!, { worksIn: p.cwd, parent: p.id, ticket: p.ticket, branch: p.branch })
  }))
  // Your approval in the app: recorded by teams.start (or adoptTeam below), then signed (signer.ts).
  ipcMain.handle('split:start', async (_e, decision: string, keep: number[]) => {
    chat.needAccess()
    const started = await teams.start(decision, keep)
    proof.signer.sign(db, 'decision', decision, 'window')
    return started
  })
  // The code lines behind a decision's evidence, read from that decision's session folder only.
  ipcMain.handle('evidence:snippet', (_e, session: string, ref: string) => {
    const s = db.prepare('SELECT cwd FROM sessions WHERE id = ?').get(session) as { cwd: string | null } | undefined
    return s?.cwd ? evidenceSnippet(s.cwd, ref) : null
  })
  // Resume (Sessions → Resume…): Claude Code's saved conversations for the open folder.
  ipcMain.handle('chat:conversations', () => {
    const f = getWorkspace(db).current
    return f ? listConversations(f) : []
  })
  ipcMain.handle('chat:resume', chatCall((_e, id: string, title: string) => chat.resume(id, trusted(), title)))
  // Reset (Settings): ends the app's sessions, empties the store (a backup copy is kept), deletes pasted images,
  // then restarts the app. Claude Code's own conversations, your code and terminal integration are not touched.
  ipcMain.on('app:visible', (_e, v: boolean) => setOnScreen(v))
  ipcMain.on('app:viewing', (_e, session: string | null) => setViewing(session))
  ipcMain.handle('app:reset', () => {
    chat.stopAll()
    const data = app.getPath('userData')
    resetStore(db, join(data, `board.backup-${Date.now()}.db`))
    startAsNewInstall(db)
    for (const d of ['attachments', 'open']) rmSync(join(data, d), { recursive: true, force: true })
    app.relaunch()
    app.exit(0)
  })
  // Open in Terminal: a .command file that attaches to the session; macOS opens it in your default terminal app, on
  // Linux it is run by the first terminal found (linux-terminal.ts).
  ipcMain.handle('session:openTerminal', async (_e, session: string) => {
    const dir = join(app.getPath('userData'), 'open')
    mkdirSync(dir, { recursive: true })
    const file = join(dir, `${session}.command`)
    const attach = chat.attachCommand(session)
    if (process.platform === 'win32') {
      // A .cmd file opens in the user's terminal the same way. % is doubled: cmd would read it as a variable.
      const script = join(dir, `${session}.cmd`)
      writeFileSync(script, `@chcp 65001 >nul\r\n@${[attach.command, ...attach.args].map((a) => `"${a.replace(/%/g, '%%')}"`).join(' ')}\r\n`)
      const failed = await shell.openPath(script)
      if (failed) throw new Error(failed)
      return
    }
    writeFileSync(file, `#!/bin/sh\nexec ${[attach.command, ...attach.args].map((a) => `'${a.replace(/'/g, `'\\''`)}'`).join(' ')}\n`)
    chmodSync(file, 0o755)
    if (process.platform === 'linux') {
      const t = terminalFor(file)
      if (!t) throw new Error(`No terminal program was found. Run this in yours: ${[attach.command, ...attach.args].join(' ')}`)
      const opened = spawn(t.command, t.args, { detached: true, stdio: 'ignore' })
      await new Promise<void>((ok, failed) => { opened.once('spawn', ok); opened.once('error', failed) })
      return opened.unref()
    }
    const err = await shell.openPath(forExplorer(file))
    if (err) throw new Error(err)
  })
  ipcMain.handle('workflows:list', () => listWorkflows(db).map((w) => ({ ...w, line: teamLine(w) })))
  ipcMain.handle('workflows:save', (_e, w: WorkflowInput) => saveWorkflow(db, w))
  ipcMain.handle('workflows:delete', (_e, id: string) => deleteWorkflow(db, id))
  // A team setup a session proposed (signoff team propose), approved on its card: saved, and that session leads it.
  ipcMain.handle('workflows:adopt', (_e, decision: string) => db.transaction(() => {
    const saved = adoptTeam(db, decision)
    proof.signer.sign(db, 'decision', decision, 'window')
    return saved
  })())
  // Files for @-mentions in the chat: tracked and new files of the chat's folder, from git.
  ipcMain.handle('chat:files', async (_e, session: string | null) => {
    const cwd = session ? (db.prepare('SELECT cwd FROM sessions WHERE id = ?').get(session) as { cwd: string } | undefined)?.cwd : getWorkspace(db).current
    if (!cwd || !gitAllowed(db, cwd)) return [] // no folder, or one not trusted yet: no file suggestions
    try {
      return (await runGit(cwd, ['ls-files', '--cached', '--others', '--exclude-standard'])).split('\n').filter(Boolean).slice(0, 20000)
    } catch {
      return [] // not a git folder: no file suggestions
    }
  })
  ipcMain.handle('chat:handoff', (_e, session: string) => chat.handoff(session, 'manual'))
  // Rename / remove / restore a chat or session. Removing a chat also stops its Claude process.
  ipcMain.handle('session:rename', (_e, id: string, title: string) => renameSession(db, id, title))
  ipcMain.handle('session:setParent', (_e, id: string, parent: string | null) => setParent(db, id, parent))
  // What removing a session would do to its worktree (the confirm's checkbox), then the removal. The session is
  // stopped first, so its Claude no longer runs in the folder; it is removed from the list even if git fails.
  ipcMain.handle('session:removeCheck', async (_e, id: string) => {
    const w = await sessionWorktree(db, id)
    return w ? { path: w.path, unsaved: unsavedWords(w) } : null
  })
  ipcMain.handle('session:remove', async (_e, id: string, o: { worktree?: boolean; anyway?: boolean } = {}) => {
    chat.stop(id)
    let worktree: { removed: string | null; kept: string | null } = { removed: null, kept: null }
    try {
      if (o.worktree) worktree = await removeSessionWorktree(db, id, !!o.anyway)
    } finally {
      setRemoved(db, id, true)
    }
    return worktree
  })
  ipcMain.handle('session:restore', (_e, id: string) => setRemoved(db, id, false))
  // A session whose folder is gone: add its worktree again, or move it to a folder you pick (as register --cwd).
  ipcMain.handle('session:restoreFolder', (_e, id: string) => restoreSessionFolder(db, id))
  ipcMain.handle('session:pickFolder', async (_e, id: string) => {
    const dir = await askForFolder(window())
    if (dir) await folderAnswered(dir).then(() => moveSession(db, id, dir))
    return dir
  })
  ipcMain.handle('session:delete', async (_e, ids: string[]) => {
    for (const id of ids) {
      chat.stop(id)
      // Its worktree too, when nothing would be lost; otherwise the folder stays (the branch always does).
      await removeSessionWorktree(db, id, false).catch((e: unknown) => console.error(`worktree of ${id} kept:`, (e as Error).message))
      deleteSession(db, id)
    }
  })
  ipcMain.handle('chat:interrupt', (_e, session: string) => chat.interrupt(session))
  ipcMain.handle('chat:pressEnter', (_e, session: string) => chat.pressEnter(session))
  ipcMain.handle('chat:restart', (_e, session: string) => chat.restart(session))
  ipcMain.handle('chat:setMode', (_e, session: string, mode: Mode) => chat.setMode(session, mode))
  ipcMain.handle('chat:choose', (_e, session: string, seen: TerminalMenu, option: number) => chat.choose(session, seen, option))
  // Terminal chats: Shift+Tab cycles Claude Code's mode; model and effort are typed as /model and /effort.
  ipcMain.handle('chat:cycleMode', (_e, session: string) => chat.cycleMode(session))
  ipcMain.handle('chat:command', (_e, session: string, line: string) => chat.command(session, line))
  ipcMain.handle('chat:terminal', (_e, session: string) => chat.terminalOf(session))
  ipcMain.handle('approval:terminal', (_e, id: string) => leaveToTerminal(db, id))
  ipcMain.handle('approval:answer', (_e, id: string, ans: Answer) => proof.desk.answer(id, ans))

  const offEvent = chat.onEvent((e) => sendTo(window(), 'chat:event', e))
  const offStatus = chat.onStatus((s) => sendTo(window(), 'chat:status', s))
  const offHandoff = chat.onHandoff((h) => sendTo(window(), 'chat:handoff', h))
  const offTests = tests.onResult((r) => sendTo(window(), 'tests:result', r))

  // Changes view: file changes in the folder's repos tell the window at once (repoWatch, above). This re-read is the
  // safety net for a missed event: every 60 s after the previous read finished, telling the window only when
  // something differs (SIGNOFF-39-PROCS/D4; it was every 2 s).
  // Off screen, no git runs; one runs as soon as the window is back (SIGNOFF-38-PERF/D5).
  const FALLBACK_MS = 60_000
  let last = ''
  let stopped = false
  let running = false
  let timer: NodeJS.Timeout
  const poll = async (): Promise<void> => {
    running = true
    const cur = getWorkspace(db).current
    // A folder not trusted yet is not read: no git there (gitAllowed). Trusting it reads at once (trustChanged).
    if (cur && isTrusted(db, cur) && onScreen()) {
      try {
        gitRan()
        const r = await reviewOf(cur, 'branch', 0) // joins a run under way, never an earlier result
        watchRoots('folder', r.groups.map((g) => g.root))
        const snap = JSON.stringify(r)
        if (snap !== last) {
          last = snap
          changed.call()
        }
      } catch (e) {
        console.error('reading git changes failed:', (e as Error).message)
      }
    }
    running = false
    if (!stopped) timer = setTimeout(poll, FALLBACK_MS)
  }
  timer = setTimeout(poll, 0)
  const pollNow = (): void => {
    if (running || stopped) return
    clearTimeout(timer)
    void poll()
  }
  const offBack = onBack(pollNow)
  // Trust given or taken back (ws:trust): what was read before no longer holds.
  // - Kept lists are dropped and the open folder's repos are no longer watched; the window reads its lists again.
  // - Trusted: they now come from git, and the poll reads at once. Not trusted: they are empty, and no git runs.
  function trustChanged(): void {
    reviews.expire(() => true)
    scopes.expire(() => true)
    keptSets.expire('all')
    forgetAllowedRoots()
    last = ''
    watched.clear()
    repoWatch.set([])
    changed.call()
    pollNow()
  }
  return () => {
    docsWriter.stop()
    stopped = true
    clearTimeout(timer)
    repoWatch.close()
    changed.stop()
    offBack()
    offEvent()
    offStatus()
    offHandoff()
    offTests()
    tests.dispose()
  }
}
