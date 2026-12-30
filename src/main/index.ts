// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { homedir, join } from '../shared/path'
import { SANDBOX_OFF, sandboxOff } from './linux-sandbox'
import { noKeyStore, passwordStoreFor } from './key-store'
import { userShell } from './user-shell'
import { app, BrowserWindow, dialog, ipcMain, Notification, safeStorage } from 'electron'

import { writeSync } from 'fs'
import { hostname, userInfo } from 'os'
import { electronApp, optimizer, is } from '@electron-toolkit/utils'
import { openStore, storeVersion, type Store } from './store'
import { TerminalManager } from './terminals'
import { registerTerminalIpc } from './ipc-terminals'
import { protocolLaunch } from './protocol'
import { ChatManager } from './chat'
import { hasCatalogRole, registerIdeIpc, type ReportFor } from './ipc-ide'
import { registerCostIpc } from './ipc-cost'
import { ownStatusLine } from './statusline'
import { registerIntakeIpc } from './ipc-intake'
import { TestRunner } from './testing'
import { Pipeline } from './pipeline'
import { Teams } from './teams'
import { OwnHost } from './own-host'
import { sessionHostKind, SessionHosts } from './session-hosts'
import { Tmux } from './tmux'
import { ensureUtf8Locale, loadShellPath, withShellPath } from './shell-env'
import { holdIpcUntilShellPath } from './ipc-shell-path'
import { ensureBrewDirsOnPath } from './setup'
import { changes, getWorkspace, isTrusted, TRUST_FIRST } from './workspace'
import { adoptFileTypes, getSettings, saveSettings } from './settings'
import { skillDirs } from './skilldirs'
import { appFiles, cliClient, hostFolder, hostProgram, ownHostAt, pinUserData } from './paths'
import { DEEP_LINK_SCHEMES, parseDeepLink, type DeepLink } from './deeplink'
import { registerBoardIpc } from './ipc-board'
import { registerBackgroundIpc, rememberFunesEntry } from './ipc-background'
import { pullRequestOf, startDoneWorktreeSweep } from './done-worktrees'
import { appWorktrees } from './app-worktrees'
import { defineCheck } from './checks'
import { processList } from '../shared/process-list'
import { parsePs, parseTop, withFootprint, type Row } from './processes'
import { BLOATED_KB, BLOATED_MINUTES } from './idle'
import { STUCK_AFTER_MS } from './watchdog'
import { askToShareFunes, FUNES_QUESTION, FunesHub, funesEntry, hubPaths, SHARE_FUNES, writeShim, CAN_SHARE_FUNES } from './funes-hub'
import { viewing } from './visibility'
import { execFile, spawn } from 'child_process'
import { promisify } from 'util'

// The prototype's data, imported once into an empty store (Phase 1, D4).

let store: Store
let mainWindow: BrowserWindow | null = null
let activityNotifier: ActivityNotifier | null = null
let coreCopy: CoreManager | null = null
let developerTools: DeveloperSwitch | null = null
const terminals = new TerminalManager()
const NOTIFICATION_KEEP_MS = 60 * 60_000 // a macOS notification's click still opens its item this long
const COPY_BACKFILL_DELAY_MS = 30_000 // the start-up pass over conversation copies waits this long after start
import icon from '../../resources/icon.png?asset'
import { sendTo } from './window-send'
import { SpeechInput } from './speech'
import { deployWorkflowOf, gh, ghIn, MonitorWatcher } from './monitor-watch'
import { registerMonitorIpc } from './ipc-monitor'
import { registerStoryIpc } from './ipc-story'
import { writeStory } from './story'
import { checkApprovals, sendReviewRequest } from './monitor-notify'
import { checkErrors } from './monitor-errors'
import { startFirefight } from './monitor-firefight'
import { runHeadless } from './headless'
import { addEvent, type Monitor } from '../shared/monitors'
import { answer as answerDecision, queueMessage } from '../shared/board'
import { repairIntegration } from './integration'
import { appPage, denyPermissions, guardIpc, hardenWindow, lockDataDir } from './security'
import { ActivityNotifier } from './activity-notify'
import type { Notice } from '../shared/need-notice'
import { onStoreChange } from './db-watch'
import { registerJobsIpc } from './ipc-jobs'
import { registerGateIpc } from './ipc-gate'
import { addToHelp, addWalkthroughToHelp, registerTourIpc } from './ipc-tour'
import { dailyCounts, usageSoFar } from './daily-counts'
import { hasAccountService, openAccessDesk, registerAccessIpc } from './ipc-access'
import { Failures, givenNames, SEND_AFTER_MS } from './failures'
import { registerFailureIpc, watchFailures } from './failure-watch'
import { addLayoutToView } from './layout-menu'
import { clearTour } from './tour'
import { TranscriptCopies } from './transcript-copies'
import { AddonHost } from './addon-host'
import { settingsTableState } from './addon-state'
import { writeAddonGuide } from './addon-guide'
import { approvalDialog, registerAddonIpc, registerAddonSchemePrivileges } from './ipc-addons'
import { approvalsFile, fileApprovals, signerSeal } from './addon-approvals'
import { AddonBroker } from './addon-broker'
import { registerLspIpc } from './ipc-lsp'
import { registerLanguagesIpc } from './ipc-languages'
import { fileServerApprovals, LanguageServers, serverApprovalsFile, signerServerSeal } from './language-servers'
import { FILE_TYPES_ADDON } from './first-party-addons'
import { APP_SERVERS } from '../shared/language-servers'
import { LspHost } from './lsp-host'
import { allowedRoots, readCode } from './code-search'
import { checkOptionKey, safeModeFlag } from './safe-mode'
import { AddonUpkeep, settingsTableUpkeep } from './addon-upkeep'
import { CoreManager } from './core-manager'
import { buildEnv, spawnRunner } from './core-build'
import { corePaths, settingsTableCore, takeCoreBuildWhen } from './core-state'
import { buildInfo } from './build-info'
import { DeveloperSwitch, developerFile, requireDeveloperFor } from './developer-mode'
import { registerDeveloperIpc } from './ipc-developer'
import { registerLooksIpc } from './ipc-looks'
import { theHouse } from './look-house'
import { LookStore } from './looks'
import { addonFolders } from './addon-manifest'
import { hasCopy } from './core-copy'
import { guardUnsaved } from './ipc-unsaved'
import { registerUpdateCheck } from './update-check'
import { UpdateNotifier } from './update-notifier'
import { copyKeepDays, settleCopyRetention } from './copy-retention'
import { copyDaysLabel } from '../shared/copy-retention'
import { KEY_FILE, NOT_COUNTED, startSigner, whoOrOpenAgain } from './signer'
import { ApprovalDesk } from './approval-desk'
import { cliEnv, CliServer, runCliToEnd } from './cli-server'
import { GateRunner, signerGateSeal } from './gate-runner'
import { applySignedAnswer } from './signed-answers'
import { startCliChild } from './cli-child'
import { calledAsNode } from './not-node'
import { nodeRunner } from './node-runner'
import { SOCKET_NAME } from '../shared/cli-wire'
import { runActivityHook } from '../shared/activity'
import { buildId, firstSeen, restartQuestion, restartReport, serverIsStale, STALE_NOTICE } from './stale-sessions'

// An old launcher or hook ran this binary as Node (not-node.ts): end now, before anything starts.
const oldLauncher = calledAsNode(process.env, app.isPackaged, process.argv)
if (oldLauncher) {
  if (oldLauncher.say) writeSync(2, oldLauncher.say + '\n')
  process.exit(oldLauncher.code)
}

// The app's own page (out/renderer); the only page allowed in the window and to talk to the main process.
const page = appPage(join(__dirname, '../renderer'))
// Unsaved editor files hold a close or a quit until you answer (ipc-unsaved.ts).
// Here, before any 'before-quit' listener is added: clean-up must not run for a quit that was held.
const unsaved = guardUnsaved(() => mainWindow)

function createWindow(): void {
  // Create the browser window.
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 960,
    minHeight: 600,
    title: 'Signoff AI',
    // macOS: toolbar sits beside the window buttons, as in VS Code.
    ...(process.platform === 'darwin' ? { titleBarStyle: 'hiddenInset' as const } : {}),
    show: false,
    autoHideMenuBar: true,
    ...(process.platform === 'linux' ? { icon } : {}),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      // The page runs sandboxed with no Node access; it reaches the app only through the preload's window.api.
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true
    }
  })

  // Full screen hides macOS's window buttons, so the top bar drops the space it keeps for them.
  mainWindow.on('enter-full-screen', () => sendTo(mainWindow, 'window:fullscreen', true))
  mainWindow.on('leave-full-screen', () => sendTo(mainWindow, 'window:fullscreen', false))
  mainWindow.on('ready-to-show', () => {
    mainWindow?.show()
  })
  mainWindow.webContents.on('did-finish-load', () => {
    // The store is open by now: a build being swapped in tells the installer it started (core-manager.ts).
    if (developerTools?.on()) coreCopy?.startedOk()
    pageReady = true
    for (const l of pendingLinks) sendTo(mainWindow, 'deeplink', l)
    pendingLinks = []
    for (const n of pendingNotices) sendTo(mainWindow, 'notice:show', n)
    pendingNotices = []
  })

  hardenWindow(mainWindow, page)
  unsaved.watch(mainWindow)

  // HMR for renderer base on electron-vite cli.
  // Load the remote URL for development or the local html file for production.
  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

// This method will be called when Electron has finished
// initialization and is ready to create browser windows.
// Some APIs can only be used after this event occurs.
// Before ready: the data folder must not depend on the app's display name.
pinUserData()
registerAddonSchemePrivileges()

// signoff:// links (Shortcuts, Siri; decision-ide:// too). macOS can deliver one before the window exists: keep it until the page loads.
let pendingLinks: DeepLink[] = []
let pageReady = false
// A notice from start-up code (stale-sessions.ts), kept the same way until the page can show it.
let pendingNotices: Notice[] = []
const showNotice = (n: Notice): void => {
  if (pageReady) sendTo(mainWindow, 'notice:show', n)
  else pendingNotices.push(n)
}
const deliver = (link: DeepLink): void => {
  if (pageReady) sendTo(mainWindow, 'deeplink', link)
  else pendingLinks.push(link)
}
for (const scheme of DEEP_LINK_SCHEMES) app.setAsDefaultProtocolClient(scheme)
app.on('open-url', (e, url) => {
  e.preventDefault()
  const link = parseDeepLink(url)
  if (link) deliver(link)
  mainWindow?.show()
})

const passwordStore = passwordStoreFor(process.platform, process.env.XDG_CURRENT_DESKTOP)
if (passwordStore && !app.commandLine.hasSwitch('password-store')) app.commandLine.appendSwitch('password-store', passwordStore)

app.whenReady().then(() => {
  if (sandboxOff(process.platform, app.isPackaged, (name) => app.commandLine.hasSwitch(name)) && dialog.showMessageBoxSync({ type: 'warning', ...SANDBOX_OFF, defaultId: 0, cancelId: 0 }) !== 1) return app.exit(0)
  // Set app user model id for windows
  electronApp.setAppUserModelId('io.github.harshdigi.signoffai') // Windows taskbar identity; same as the bundle id

  // Default open or close DevTools by F12 in development
  // and ignore CommandOrControl + R in production.
  // see https://github.com/alex8088/electron-toolkit/tree/master/packages/utils
  app.on('browser-window-created', (_, window) => {
    optimizer.watchWindowShortcuts(window)
  })

  // Before any handler is registered: only the app's page may call the main process; OS permissions denied.
  guardIpc(page)
  holdIpcUntilShellPath(ipcMain)
  unsaved.listen()
  ipcMain.handle('window:isFullScreen', () => mainWindow?.isFullScreen() ?? false) // after guardIpc: only the app's page may ask
  denyPermissions()
  lockDataDir(app.getPath('userData'))
  // From here on, what breaks is kept for the maker (failures.ts): cleaned, only in a build with sign-in, unless turned off.
  const opened = (): Store | undefined => store as Store | undefined // not open yet: nothing is known of you but your user name
  let sendSoon: NodeJS.Timeout | null = null
  const failures = new Failures({
    dir: app.getPath('userData'), version: app.getVersion(), system: `${process.platform} ${process.getSystemVersion()} ${process.arch}`,
    enabled: () => { const db = opened(); return hasAccountService() && (!db || getSettings(db).sendFailures) },
    names: () => { const db = opened(); return [userInfo().username, hostname(), ...(db ? givenNames(db) : [])] },
    recorded: () => { sendSoon ??= setTimeout(() => { sendSoon = null; void sendFailures() }, SEND_AFTER_MS) }
  })
  let sendFailures = async (): Promise<void> => {} // until sign-in is set up below; the reports wait
  if (hasAccountService()) {
    failures.started()
    app.on('quit', () => failures.closed())
    watchFailures(app, process, failures)
    registerFailureIpc(ipcMain, failures)
  }
  const dbPath = join(app.getPath('userData'), 'board.db')
  const files = appFiles()
  // Developer tools (developer-mode.ts): add-ons, their language servers, Customize Signoff and your own build.
  // Off unless you turned them on; an install that already had add-ons or its own copy starts with them on, once.
  const userData = app.getPath('userData')
  const addonsDir = join(userData, 'addons')
  const developer = new DeveloperSwitch(developerFile(userData), () => addonFolders(addonsDir).length > 0 || hasCopy(corePaths(userData).dir))
  developerTools = developer
  if (developer.state().migrated) console.log('developer tools are on because this install already had add-ons (Settings turns them off)')
  const claude = (cwd: string): ReturnType<typeof protocolLaunch> => {
    requireDeveloperFor(developer, [addonsDir, corePaths(userData).dir], cwd) // no Customize Signoff session while they are off
    const settings = getSettings(store)
    return protocolLaunch({
      resources: files.resources, promptFile: join(app.getPath('userData'), 'session-prompt.md'),
      db: dbPath, settings, addDirs: settings.nearbySkills ? skillDirs(cwd).dirs : []
    })
  }
  // PATH is read while the window opens (SIGNOFF-60); whatever starts a program waits for it (shell-env.ts).
  // Then Homebrew's folders: tmux from Homebrew, even when the shell profile did not put it on PATH.
  const pathKnown = loadShellPath(ensureBrewDirsOnPath)
  ensureUtf8Locale()
  const storeWas = storeVersion(dbPath) // before openStore upgrades it: signer.ts signs older answers once, at that upgrade
  store = openStore(dbPath)
  createWindow()
  // Your answers are signed by the app (signer.ts); the key file is encrypted through the macOS Keychain.
  // A key that cannot be read is said in a dialog once the window shows (below): answers then count for this run only.
  const keychain = { missing: noKeyStore(process.platform), available: () => safeStorage.isEncryptionAvailable(), encrypt: (t: string) => safeStorage.encryptString(t), decrypt: (d: Buffer) => safeStorage.decryptString(d) }
  const { signer, problem: signerProblem } = startSigner(store, join(userData, KEY_FILE), keychain, storeWas, (line) => console.log(line))
  const approvals = new ApprovalDesk(store, signer, (line) => console.log(line))
  // The signoff command (cli-server.ts): Claude sessions and hooks reach the app over a socket in the data folder.
  const socketPath = join(userData, SOCKET_NAME)
  let addonLines = (): string[] => { throw new Error('add-ons are still starting; try again in a moment') }
  let reportFor: ReportFor = async () => { throw new Error('Signoff AI is still starting; try again in a moment') }
  const startCli = startCliChild(files.cli)
  // The gate of a team member's piece (gate-runner.ts): run by the app, each run sealed with the signing key.
  const gateSeal = signerGateSeal(signer, store)
  const gate = new GateRunner(store, gateSeal)
  ipcMain.handle('team:reviewLoop', (_e, lead: string) => gate.reviewLoop(lead))
  const commandEnv = (client: Record<string, string>, clientPid: number): Record<string, string> =>
    cliEnv(withShellPath({ ...process.env }), client, { DECISION_IDE_DB: dbPath, DECISION_IDE_RESOURCES: files.resources, SIGNOFF_SOCK: socketPath, ...(clientPid > 0 ? { SIGNOFF_CLIENT_PID: String(clientPid) } : {}) })
  const cliStdin = join(userData, 'cli-input')
  const cliServer = new CliServer(socketPath, {
    start: startCli, env: commandEnv, stdinDir: cliStdin, log: (line) => console.log(line),
    activity: (event, stdin, atMs) => void runActivityHook(store, event, stdin, atMs),
    // The status line of a session the app started: Claude Code's own numbers are recorded, and the app's line answered.
    statusline: (startedAs, stdin, atMs) => ownStatusLine(store, copies, startedAs, stdin, atMs, (line) => console.log(line)),
    permission: async (ask, until, alive) => {
      const a = await approvals.wait(approvals.request(ask.session, ask.tool, ask.input, ask.toolUseId), until, alive)
      return a.status === 'terminal' ? null : (JSON.parse(a.result!) as Record<string, unknown>)
    },
    // An answer that is nobody's is opened again, and you are told once (signer.ts whoOrOpenAgain).
    who: (kind, ref) => whoOrOpenAgain(store, signer, kind, ref, (k, r) => {
      console.log(`${k} ${r}: an answer that was not made in the app was not counted; it is open again`)
      const session = (store.prepare(`SELECT session_id FROM ${k === 'decision' ? 'decisions' : 'reviews'} WHERE id = ?`).get(r) as { session_id: string | null } | undefined)?.session_id ?? null
      showNotice({ key: `not-counted:${k}:${r}:${Date.now()}`, line: `${NOT_COUNTED}: ${r}`, session: 'Signoff AI', target: k === 'decision' ? { decision: r } : { session, tab: 'chat' }, stays: true })
    }),
    // signoff addon list: the add-on host is made further down; it answers once it is there.
    addons: () => addonLines(),
    // signoff deliver: the report is worked out where the signing key and the spec runs are (ipc-ide.ts); it answers once that is up.
    delivery: (plan, session, built) => reportFor(plan, session, built),
    // signoff done runs the gate; signoff pass asks where it stands.
    gate: (session, run) => (run ? gate.handOver(session) : gate.now(session)),
    gateSeals: (session) => gate.sealedRuns(session),
    // signoff answer from your own terminal: nothing is recorded until you confirm it here.
    confirmAnswer: async (id, text) => {
      const d = store.prepare('SELECT question, status FROM decisions WHERE id = ?').get(id) as { question: string; status: string } | undefined
      if (!d) throw new Error(`no decision ${id}`)
      if (d.status !== 'open') throw new Error(`${id} is ${d.status}, not open`)
      const options = { type: 'question' as const, message: `Answer ${id} from the terminal?`, detail: `${d.question}\n\nAnswer: ${text}\n\nA signoff answer command asked for this. Confirm only if you ran it yourself.`, buttons: ['Answer', 'Cancel'], defaultId: 1, cancelId: 1 }
      const r = mainWindow ? await dialog.showMessageBox(mainWindow, options) : await dialog.showMessageBox(options)
      if (r.response !== 0) return false
      // A review disagreement put to you, or a gate card, is applied with the answer, as on its card (ipc-board.ts).
      const told = store.transaction(() => {
        answerDecision(store, id, text, 'terminal')
        signer.sign(store, 'decision', id, 'dialog')
        return applySignedAnswer(store, signer, id)
      })()
      for (const s of told) try { chat.wake(s) } catch (e) { console.error(`could not wake session ${s}:`, e) } // the message waits on the board
      return true
    }
  })
  void cliServer.start().catch((e: unknown) => console.error('the signoff command is not served; sessions cannot reach the app:', e))
  app.on('before-quit', () => { gate.stop(); cliServer.stop() })
  // After a rename or a move (Decision IDE.app -> Signoff AI.app), Terminal integration still points into the old app.
  // Packaged builds only: a dev run must not take over your terminal's decide.
  if (app.isPackaged) {
    try {
      const f = appFiles()
      if (repairIntegration(homedir(), join(app.getPath('userData'), 'terminal-integration.json'), { client: cliClient(f.resources), resources: f.resources, db: dbPath, shell: userShell(), host: ownHostAt(f.resources, getSettings(store).sessionHost) }))
        console.log('terminal integration now points at this app')
    } catch (e) {
      console.error('could not update terminal integration for this app:', e) // Settings → Terminal integration can redo it
    }
  }
  registerTerminalIpc(terminals, () => mainWindow, claude, () => getWorkspace(store).current)
  // chat is made just below; a wake only happens later, from the window.
  const tmux = new Tmux(join(files.resources, 'tmux.conf'))
  const hosts = new SessionHosts(tmux, new OwnHost(hostProgram(files.resources), hostFolder()), () => sessionHostKind(getSettings(store).sessionHost))
  const stopBoardWatch = registerBoardIpc(store, () => mainWindow, (s) => chat.wake(s), signer)
  app.on('before-quit', stopBoardWatch)
  // Signoff's own copy of each conversation: Claude Code deletes chats untouched for a while (transcript-copies.ts).
  const copies = new TranscriptCopies(join(app.getPath('userData'), 'transcripts'), () => getSettings(store).keepTranscriptCopies, () => copyKeepDays(store))
  copies.clearLeftovers()
  // How long copies are kept is recorded once: 90 days, or forever when this install already has copies (copy-retention.ts).
  const firstKeep = settleCopyRetention(store, copies.size() > 0)
  if (firstKeep !== null) console.log(`conversation copies are kept ${copyDaysLabel(firstKeep).toLowerCase()} (Settings → Saved conversations changes it)`)
  // Sign-in, locks and update notices (SIGNOFF-68); a build without the account service allows everything.
  const access = openAccessDesk(userData, keychain, () => (getSettings(store).sendDailyCounts ? dailyCounts(store) : []), () => usageSoFar(store), failures, () => {
    sendTo(mainWindow, 'access:changed', null)
    updateNotifier.check()
  })
  registerAccessIpc(access)
  sendFailures = access.sendFailures
  app.on('before-quit', onStoreChange(store, () => failures.forgetIfOff())) // turned off in Settings: what waits is deleted
  const chat = new ChatManager(store, (cwd) => ({ ...claude(cwd), decide: join(files.resources, 'decision-protocol/bin/decide') }), {
    settings: () => getSettings(store),
    mayStart: access.need,
    failed: (what) => failures.record('chat-start', what),
    files: async (cwd) => (await changes(cwd)).files.map((f) => f.path),
    attachments: join(app.getPath('userData'), 'attachments'),
    host: hosts,
    copies,
    approvals,
    // The Antigravity brief (agy.ts): the session-start hook, run as a child of the app like any signoff command.
    cli: (argv, stdin, cwd) => runCliToEnd(startCli, { argv, cwd, env: commandEnv({}, 0) }, stdin, cliStdin, 20_000)
  }, terminals)
  // Something needs you (activity-notify.ts): a notice in the window while it is focused, else a macOS notification
  // (click opens the item). The Dock badge counts open items.
  // Kept until clicked, closed or NOTIFICATION_KEEP_MS old: a notification collected meanwhile loses its click.
  const shown = new Set<Notification>()
  const notifyMac = (title: string, body: string, opened: () => void): void => {
    if (!Notification.isSupported()) return
    const note = new Notification({ title, body })
    shown.add(note)
    const forget = setTimeout(() => shown.delete(note), NOTIFICATION_KEEP_MS)
    note.on('click', () => {
      clearTimeout(forget)
      shown.delete(note)
      if (!mainWindow) return
      mainWindow.show()
      mainWindow.focus()
      opened()
    })
    note.on('close', () => { clearTimeout(forget); shown.delete(note) })
    note.show()
  }
  const notifyNeed = (n: Notice): void => notifyMac(n.session, n.line, () => sendTo(mainWindow, 'notice:open', n.target))
  const windowFocused = (): boolean => !!mainWindow && !mainWindow.isDestroyed() && mainWindow.isFocused()
  // A new version or a last day to update. A click shows the window, where the line with Get the update is.
  const updateNotifier = new UpdateNotifier(store, { view: access.view, focused: windowFocused, enabled: () => getSettings(store).showNeedNotices, notify: (title, body) => notifyMac(title, body, () => {}) })
  app.on('before-quit', access.start()) // checks from here on, so updateNotifier is there for the first answer
  activityNotifier = new ActivityNotifier(store, {
    focused: windowFocused,
    enabled: () => getSettings(store).showNeedNotices,
    show: (n) => sendTo(mainWindow, 'notice:show', n),
    notify: notifyNeed,
    badge: (count) => app.dock?.setBadge(count ? String(count) : '')
  })
  const stopActivityWatch = onStoreChange(store, () => activityNotifier?.check())
  app.on('before-quit', stopActivityWatch)
  // One funes for all sessions (SIGNOFF-42-IDLE/D9). The hub always listens; funes starts only when a session asks.
  // Its command is your funes entry from before sharing; never shared yet: 'funes mcp', what funes sets up by itself.
  const funesPaths = hubPaths(app.getPath('userData'))
  const funesCommand = (): string[] => getSettings(store).funesOriginal ?? ['funes', 'mcp']
  const funesHub = new FunesHub(funesPaths.socket, funesCommand, process.env)
  if (CAN_SHARE_FUNES) funesHub.start()
  // Sharing changes your funes entry in ~/.claude.json, so nothing is switched on start any more: funes set up and
  // not shared yet is asked about once, after the window shows (askFunesOnce below). Already shared stays shared.
  if (CAN_SHARE_FUNES) writeShim(funesPaths.shim, funesPaths.socket, funesCommand())
  const askFunesOnce = async (): Promise<unknown> => CAN_SHARE_FUNES && askToShareFunes({
    entry: funesEntry(homedir()), shim: funesPaths.shim, shareFunes: getSettings(store).shareFunes,
    ask: async () => {
      const options = { type: 'question' as const, message: FUNES_QUESTION.message, detail: FUNES_QUESTION.detail, buttons: [FUNES_QUESTION.share, FUNES_QUESTION.keep], defaultId: 1, cancelId: 1 }
      const r = mainWindow ? await dialog.showMessageBox(mainWindow, options) : await dialog.showMessageBox(options)
      return r.response === 0 ? 'share' : 'keep'
    },
    keep: () => void saveSettings(store, { shareFunes: false }),
    // The entry it replaces is remembered first, so "One per session again" can put it back.
    share: async (entry) => {
      rememberFunesEntry(store, funesPaths, entry)
      await pathKnown // `claude` is found on the login shell's PATH
      await promisify(execFile)('/bin/sh', ['-c', SHARE_FUNES, 'sh', funesPaths.shim], { timeout: 60_000 })
      console.log('shared one funes for all sessions')
    }
  })
  app.on('before-quit', () => funesHub.stop())
  // Worktrees whose pull request is merged or closed are removed when nothing would be lost (done-worktrees.ts).
  // Only while Settings removeDoneWorktrees is on (off by default). The record of worktrees the app made starts here.
  appWorktrees(store)
  const doneWorktrees = startDoneWorktreeSweep(store, { enabled: () => getSettings(store).removeDoneWorktrees, pullRequest: pullRequestOf, runsAnywhere: (s) => chat.runsAnywhere(s), log: (line) => console.log(line) })
  app.on('before-quit', doneWorktrees.stop)
  registerBackgroundIpc(store, tmux.socket, hosts, terminals, (s) => chat.suspend(s), () => chat.agyPanes(), { hub: funesHub, ...funesPaths }, doneWorktrees.kept)
  const pipeline = new Pipeline(store, chat, () => getSettings(store))
  // Monitors (SIGNOFF-23): GitHub is checked every 2 minutes with gh, at no token cost.
  const tell = (m: Monitor, text: string): void => {
    if (!m.session_id) return
    queueMessage(store, m.session_id, text, 'monitor')
    try { chat.wake(m.session_id) } catch (e) { console.error(`could not wake session ${m.session_id}:`, e) } // the message waits on the board
  }
  const watcher = new MonitorWatcher(store, gh, {
    ciGreen: (m) => {
      if (!m.notify) return
      const cwd = (store.prepare('SELECT cwd FROM sessions WHERE id = ?').get(m.session_id) as { cwd: string | null } | undefined)?.cwd ?? homedir()
      void sendReviewRequest(store, m, {
        pr: async (repo, n) => JSON.parse(await gh(['pr', 'view', String(n), '-R', repo, '--json', 'title,url'])) as { title: string; url: string },
        run: (args) => runHeadless(args, { cwd, env: { ...process.env, DECISION_IDE_DB: dbPath, DECISION_IDE_APP: '1' }, timeoutMs: 180_000 })
      }).catch((e: unknown) => addEvent(store, m.id, 'notify-failed', `Review request failed: ${(e as Error).message.slice(0, 200)}`))
    },
    ciRed: (m, failed) => tell(m, `Monitor ${m.id}: CI failed on ${m.repo}#${m.pr}: ${failed.join(', ')}. Fix it, or tell the user why not.`),
    started: (m) => {
      if (!m.ticket) return
      const cwd = (store.prepare('SELECT cwd FROM sessions WHERE id = ?').get(m.session_id) as { cwd: string | null } | undefined)?.cwd
      if (!cwd) return
      void writeStory(store, m.ticket, cwd, (args) => runHeadless(args, { cwd, env: { ...process.env, DECISION_IDE_DB: dbPath, DECISION_IDE_APP: '1' }, timeoutMs: 240_000 }))
        .catch((e: unknown) => addEvent(store, m.id, 'error', `Could not write the Story: ${(e as Error).message.slice(0, 200)}`))
    },
    checkApproval: async (m) => {
      const cwd = (store.prepare('SELECT cwd FROM sessions WHERE id = ?').get(m.session_id) as { cwd: string | null } | undefined)?.cwd ?? homedir()
      const { url } = JSON.parse(await gh(['pr', 'view', String(m.pr), '-R', m.repo, '--json', 'url'])) as { url: string }
      return checkApprovals(store, m, (args) => runHeadless(args, { cwd, env: { ...process.env, DECISION_IDE_DB: dbPath, DECISION_IDE_APP: '1' }, timeoutMs: 180_000 }), url)
    },
    checkErrors: (m) => {
      const cwd = (store.prepare('SELECT cwd FROM sessions WHERE id = ?').get(m.session_id) as { cwd: string | null } | undefined)?.cwd ?? homedir()
      return checkErrors(store, m, (args) => runHeadless(args, { cwd, env: { ...process.env, DECISION_IDE_DB: dbPath, DECISION_IDE_APP: '1' }, timeoutMs: 240_000 }), new Date().toISOString())
    },
    incident: (m, what) => {
      // A change watch (SIGNOFF-34/D2): no PR to revert, so no fire-fighting session; the session proposes undoing it.
      if (m.kind === 'change') {
        tell(m, `Monitor ${m.id}, production: ${what} (after: ${m.subject}${m.focus ? `; focus: ${m.focus}` : ''}). Look into it and propose undoing the change; ask the user before changing anything.`)
        if (Notification.isSupported()) new Notification({ title: `Production problem after: ${m.subject}`, body: what }).show()
        return
      }
      // Fire fighting is this watch's own opt-in (M6). Off: no session starts and none is told or woken; you get the
      // notification below, and the watch's card has Start fire fighting.
      const ff = startFirefight(store, chat, m, what, 'watch')
      if (m.firefight) tell(m, `Monitor ${m.id}, production: ${what} (${m.repo}#${m.pr}).${ff ? ` Fire fighting runs in session ${ff.slice(0, 8)}; it prepares the fix and the rollback for the user's approval.` : ''}`)
      if (Notification.isSupported()) new Notification({ title: `Production incident: ${m.repo}#${m.pr}`, body: what }).show()
    }
  }, (repo) => deployWorkflowOf(store, repo))
  const monitorsRan = defineCheck('monitors', 'Monitors: GitHub CI and deploys (gh)', '2 min', false)
  const watchTimer = setInterval(() => {
    monitorsRan()
    void watcher.tick()
  }, 120_000)
  // Idle sessions (SIGNOFF-42-IDLE): checked once a minute, also while the window is hidden, since memory matters then
  // too. Off when Settings idle minutes is 0. A failed ps skips that round (logged); the next minute tries again.
  // Footprints (top, about half a second of CPU) only when a session has been quiet for 5 min, the bloated window (D7).
  // top failing: rss is used, so a bloated tool waits for the normal window; logged.
  const execAsync = promisify(execFile)
  const listing = processList()
  const idleRows = async (): Promise<Row[]> => {
    const { stdout } = await execAsync(listing.command, listing.args, { windowsHide: true, maxBuffer: 16 * 1024 * 1024 })
    const rows = parsePs(stdout)
    if (process.platform !== 'darwin') return rows // only macOS's top reports the footprint
    if (!chat.anyQuietFor(BLOATED_MINUTES * 60_000, Date.now())) return rows
    try {
      return withFootprint(rows, parseTop((await execAsync('top', ['-l', '1', '-stats', 'pid,mem'], { maxBuffer: 16 * 1024 * 1024 })).stdout))
    } catch (e) {
      console.error('idle check: top failed, using resident memory', e)
      return rows
    }
  }
  // The same check looks for hung sessions (watchdog.ts). With suspending off, ps is read only when a session has
  // reported working with no hook for STUCK_AFTER_MS.
  const idleRan = defineCheck('idle', 'Suspend idle sessions, find hung ones', '1 min', false)
  const idleTimer = setInterval(() => {
    const minutes = getSettings(store).idleSuspendMinutes
    if (minutes <= 0 && !chat.anyWorkingFor(STUCK_AFTER_MS, Date.now())) return
    idleRan()
    void idleRows().then((rows) => {
      const stuck = chat.checkStuck(rows, Date.now())
      if (stuck.length) console.log(`sessions that look stuck: ${stuck.join(', ')}`)
      if (minutes <= 0) return
      // The shared funes grows like any other after a search (D7): restarted when nothing is in flight.
      const hubPid = funesHub.pid()
      if (hubPid && (rows.find((r) => r.pid === hubPid)?.mem ?? 0) >= BLOATED_KB && funesHub.restartIfIdle()) console.log('restarted the shared funes (over 1 GB)')
      const stopped = chat.suspendIdle(rows, minutes, viewing(), Date.now())
      if (stopped.length) console.log(`suspended idle sessions: ${stopped.join(', ')}`)
    }, (e: unknown) => console.error('idle check: ps failed', e))
  }, 60_000)
  app.on('before-quit', () => clearInterval(idleTimer))
  registerMonitorIpc(store, withShellPath({ ...process.env, DECISION_IDE_DB: dbPath, DECISION_IDE_APP: '1' }), watcher, chat)
  registerStoryIpc(store, withShellPath({ ...process.env, DECISION_IDE_DB: dbPath, DECISION_IDE_APP: '1' }))
  // Walkthrough items left on the board by a tour that was interrupted (app quit mid-tour) go first.
  try {
    const left = clearTour(store, app.getPath('userData'))
    if (left.decisions || left.reviews) console.log(`removed walkthrough items left from last time: ${left.decisions} decisions, ${left.reviews} reviews`)
  } catch (e) {
    console.error('could not remove walkthrough items left from last time:', e) // the next tour start or finish tries again
  }
  registerTourIpc(store, app.getPath('userData'))
  // Your add-ons (SIGNOFF-59): a git repo in the data folder, watched; safe mode (--safe-mode or Option held) loads none.
  // A folder that cannot be set up is logged; the app runs without add-ons.
  // All of it only while developer tools are on (developer-mode.ts): off, nothing here starts, loads or builds.
  const safeMode = safeModeFlag(process.argv) ? Promise.resolve(true) : checkOptionKey(process.platform)
  // Looks (SIGNOFF-61): data only, so for everyone, developer tools on or off. Safe mode shows the house look.
  registerLooksIpc({
    looks: new LookStore(join(userData, 'looks'), theHouse), house: theHouse, chosen: () => getSettings(store).look,
    choose: (id) => void saveSettings(store, { look: id }), window: () => mainWindow, safeMode: () => safeMode
  })
  const addonsReloaded = defineCheck('addons', 'Add-ons: reload when the add-ons folder changes', 'on change', false)
  const addonsChanged = (): void => { addonsReloaded(); sendTo(mainWindow, 'addons:changed') }
  // Upkeep (SIGNOFF-59 step 7): add-on checks run your own Node, found on PATH, as signoff addon check does
  // (node-runner.ts). The app's binary is no longer run as Node.
  const upkeep = new AddonUpkeep(addonsDir, settingsTableUpkeep(store), nodeRunner(files.resources, withShellPath({ ...process.env })))
  // A change in the folder may be the session's fix for an add-on held off after an update: checked again first.
  const addonFolderChanged = (): void => {
    const passed = upkeep.recheckHeld()
    if (passed.length) console.log(`add-ons pass their check again: ${passed.join(', ')}`)
    addonsChanged()
  }
  // What you allowed each code add-on to do: its own file in the data folder, written only after the macOS dialog and
  // signed with the install's key (signer.ts), so a record the app did not write counts for nothing (SIGNOFF-61).
  const addons = new AddonHost(addonsDir, { state: settingsTableState(store), approvals: fileApprovals(approvalsFile(addonsDir)), seal: signerSeal(signer, store), safeMode: () => safeMode, onChanged: addonFolderChanged, needsFix: () => upkeep.needsFix(), allowed: () => developer.on() })
  // Your private copy of the app (SIGNOFF-59 step 6). The swap is offered only for the installed app on macOS.
  const installed = app.isPackaged && process.platform === 'darwin' ? join(app.getPath('exe'), '../../..') : null
  coreCopy = new CoreManager({
    dataDir: userData, source: () => getSettings(store).coreSource, baseRef: () => getSettings(store).coreBaseRef || null, build: buildInfo(), appVersion: app.getVersion(),
    state: settingsTableCore(store), run: spawnRunner(withShellPath(buildEnv(process.env))),
    notice: (key, line) => upkeep.notice(key, line), notices: () => upkeep.notices(), onChanged: addonsChanged,
    installed, appPid: process.pid, log: (line) => console.log(line),
    launchInstaller: (script) => spawn('/bin/zsh', [script], { detached: true, stdio: 'ignore', env: process.env }).unref()
  })
  const core = coreCopy
  addonLines = () => addons.lines()
  // A frame's calls are decided in the main process (addon-broker.ts); files.read uses the file view's own guard.
  const addonBroker = new AddonBroker(addons, {
    readFile: (root, path) => {
      const folder = getWorkspace(store).current
      if (!folder) throw new Error('open a folder first')
      if (!isTrusted(store, folder)) throw new Error(TRUST_FIRST) // as the file view: nothing is read, and no git runs, before trust (M5)
      return readCode(folder, root, path)
    }
  })
  registerAddonIpc(addons, addonsChanged, store, (cwd, o) => chat.create(cwd, o), upkeep, core, developer, addonBroker, approvalDialog(() => mainWindow))
  // signoff core build leaves a request in the store; taken here, so a build runs without the window.
  // Developer tools off: the request is dropped, so it cannot start a build when they are turned on later.
  const takeBuildRequest = (): void => {
    const taken = takeCoreBuildWhen(store, developer.on())
    if (taken === 'build') core.requestBuild()
    else if (taken === 'ignored') console.log('ignored a request to build your copy of the app: developer tools are off')
  }
  const stopCoreWatch = onStoreChange(store, takeBuildRequest)
  app.on('before-quit', () => { stopCoreWatch(); core.cancel() })
  // Language servers (lsp-host.ts): started on demand, stopped when idle and here on quit. The app's own are for
  // everyone (language-servers.ts); an add-on's only while developer tools are on.
  const lsp = new LspHost({ onEvent: (e) => sendTo(mainWindow, 'lsp:event', e), allowed: (ref) => ref.addonId === APP_SERVERS || developer.on() })
  // What developer tools run in the background. Started at launch when they are on, and when you turn them on.
  // - The private copy: start-up checks, then a waiting build request.
  // - The add-ons folder: set up and watched. The Customize Signoff session's guide is rewritten after the folder is
  //   set up (addon-guide.ts); a guide that cannot be written is logged, add-ons still load. Then, after an app
  //   update, every add-on is checked.
  const startDeveloperTools = (): void => {
    core.onStart().then(takeBuildRequest, (e: unknown) => console.error('private copy: start-up checks failed; the app runs as it is:', e))
    addons.init().then(() => {
      addons.watch()
      try {
        writeAddonGuide(addons.dir)
      } catch (e) {
        console.error('add-ons guide could not be written:', e)
      }
      try {
        const checked = upkeep.onStart(app.getVersion())
        if (checked.length) console.log(`checked add-ons after the update: ${checked.join(', ')}`)
      } catch (e) {
        console.error('add-on checks after the update failed; add-ons load as before:', e)
      }
      addonsChanged()
    }, (e: unknown) => console.error('add-ons folder could not be set up; no add-ons this run:', e))
  }
  // Turned off: a running build and the add-ons' language servers stop, the folder is no longer watched. The app's
  // own language servers keep running.
  const stopDeveloperTools = (): void => {
    core.cancel()
    lsp.killThose((ref) => ref.addonId !== APP_SERVERS)
    addons.close()
  }
  if (developer.on()) startDeveloperTools()
  else takeBuildRequest()
  registerDeveloperIpc(developer, () => mainWindow, (on) => {
    console.log(`developer tools turned ${on ? 'on' : 'off'}`)
    if (on) startDeveloperTools()
    else stopDeveloperTools()
    addonsChanged()
  })
  app.on('before-quit', () => addons.close())
  const trustedRoots = async (): Promise<string[]> => {
    const folder = getWorkspace(store).current
    return folder && isTrusted(store, folder) ? allowedRoots(folder) : [] // not trusted yet: no git there (M5)
  }
  registerLspIpc(addons, lsp, trustedRoots, developer)
  // The app's own language help (SIGNOFF-63), for everyone. Nothing of it runs at launch: the window asks when a file
  // opens. A program starts only as you allowed it in the macOS dialog; that record is signed like an add-on approval,
  // under its own kind. Your "never" and "which server" choices are plain settings.
  const languageServers = new LanguageServers({
    approvals: fileServerApprovals(serverApprovalsFile(userData)), seal: signerServerSeal(signer, store),
    choices: () => { const s = getSettings(store); return { never: s.languageServersOff, picked: s.languageServerChoice } },
    saveChoices: (c) => void saveSettings(store, { languageServersOff: c.never, languageServerChoice: c.picked }),
    path: () => process.env.PATH ?? '', onChanged: () => sendTo(mainWindow, 'languages:changed'), log: (line) => console.log(line)
  })
  registerLanguagesIpc(languageServers, lsp, trustedRoots, approvalDialog(() => mainWindow))
  // Once: the file type choices the vscode-languages add-on kept become the app's own setting (settings.ts).
  try {
    const adopted = adoptFileTypes(store, settingsTableState(store).read().settings[FILE_TYPES_ADDON]?.extensions)
    if (adopted) console.log(adopted)
  } catch (e) {
    console.error('file types: the add-on\'s choices could not be taken over; the defaults are used:', e)
  }
  app.on('before-quit', () => lsp.killAll())
  app.on('before-quit', () => clearInterval(watchTimer))
  const stopIde = registerIdeIpc(store, chat, terminals, new TestRunner(terminals), pipeline, new Teams(store, chat), copies, () => mainWindow, { signer, desk: approvals }, (report) => { reportFor = report }, failures)
  // Factory jobs (SIGNOFF-62): looked at when the store changes. Looking never starts a session (job-watch.ts).
  app.on('before-quit', registerJobsIpc(store, { who: (decision) => signer.who(store, 'decision', decision), sealed: gateSeal.sealed, runs: (s) => chat.runsAnywhere(s), log: (line) => console.log(line) }))
  app.on('before-quit', () => {
    stopIde()
    chat.closeForQuit()
  })
  registerCostIpc(store, copies)
  registerGateIpc(store, chat)
  app.on('before-quit', registerIntakeIpc(store, pipeline, ghIn, () => hasCatalogRole(store, 'start-ticket'), () => mainWindow))
  // Once, a while after start so it does not compete with opening: copies of board conversations missing or older.
  const backfillTimer = setTimeout(() => {
    const sessions = store.prepare("SELECT id, transcript FROM sessions WHERE transcript IS NOT NULL AND engine IS NOT 'antigravity' ORDER BY updated_at DESC").all() as { id: string; transcript: string }[]
    copies.backfill(sessions).then((n) => { if (n) console.log(`saved copies of ${n} conversations`) }, (e: unknown) => console.error('could not save conversation copies; the next start tries again:', e))
    // Copies of conversations not changed for the time set in Settings (Saved conversations) are deleted.
    copies.prune(Date.now()).then((n) => { if (n) console.log(`deleted the copies of ${n} conversations: not changed for ${copyDaysLabel(copyKeepDays(store)).toLowerCase()}`) }, (e: unknown) => console.error('could not delete old conversation copies; the next start tries again:', e))
  }, COPY_BACKFILL_DELAY_MS)
  app.on('before-quit', () => clearTimeout(backfillTimer))
  // Sessions kept running at the last quit (Settings): attached again. A failure leaves them running, unattached;
  // opening one attaches it then (start). tmux is found on the shell's PATH, so this waits for it.
  void pathKnown.then(() => {
    if (!getSettings(store).keepSessionsOnQuit) return
    try {
      const kept = chat.reattachKept()
      if (kept.length) console.log(`attached again to kept sessions: ${kept.join(', ')}`)
    } catch (e) {
      console.error('could not attach to kept sessions:', e)
    }
  })
  // Restart background sessions (stale-sessions.ts): sessions outlive the app, so after an update they still
  // run under the app that was here before. Told once at start; the restart itself only on your click.
  // Installed builds only: a development run is another program each time and would always find them stale.
  if (app.isPackaged) {
    void pathKnown.then(() => {
      try {
        const since = firstSeen(join(userData, 'build-seen.json'), buildId(app.getVersion(), buildInfo().commit, app.getPath('exe')), Date.now())
        if (serverIsStale(hosts.serverStartedAt(), since)) showNotice(STALE_NOTICE)
      } catch (e) {
        console.error('could not check whether sessions run under an earlier version:', e) // ⌘K → Restart background sessions still works
      }
    })
  }
  ipcMain.handle('sessions:restartHosted', async () => {
    const ask = restartQuestion(chat.hosted())
    const box = (o: Electron.MessageBoxOptions): Promise<Electron.MessageBoxReturnValue> => (mainWindow ? dialog.showMessageBox(mainWindow, o) : dialog.showMessageBox(o))
    if (!ask) return void (await box({ type: 'info', message: 'No session is running', detail: 'There is nothing to restart.', buttons: ['OK'] }))
    const r = await box({ type: 'question', ...ask, buttons: ['Restart them', 'Cancel'], defaultId: 1, cancelId: 1 })
    if (r.response !== 0) return
    const done = chat.restartHosted()
    console.log(`restarted background sessions: ${done.restarted.length} started, ${done.failed.length} failed`)
    if (done.failed.length) await box({ type: 'warning', ...restartReport(done), buttons: ['OK'] })
  })
  // Voice input in the chat box (speech.ts): the language comes from Settings, empty = the Mac's own.
  const speech = new SpeechInput(join(files.resources, 'speech/signoff-speech'), (e) => sendTo(mainWindow, 'speech:event', e))
  ipcMain.handle('speech:start', () => speech.start(getSettings(store).speechLocale || null))
  ipcMain.handle('speech:stop', () => speech.stop())
  ipcMain.handle('speech:languages', () => speech.languages())
  app.on('before-quit', () => speech.kill())

  // The window was created right after the store opened (above); it shows only after this start-up code has run.
  // A failed switch is logged and shown; sessions then keep their own funes, and Settings → Claude's toolbox can retry.
  if (signerProblem) mainWindow?.once('ready-to-show', () => dialog.showErrorBox('Your answers cannot be kept signed', `Signoff AI signs each answer you give, so nothing else can answer for you. It could not use its signing key: ${signerProblem}.\n\nAnswers you give now count until you quit. Cards answered before read as not answered to a session that is still waiting on them. ${process.platform === 'darwin' ? 'If macOS asked for access to "Signoff AI Safe Storage", allow it and reopen the app.' : 'Your sign-in is not kept either: nothing is written unencrypted, so you sign in again at each start.'}`))
  mainWindow?.once('ready-to-show', () => void askFunesOnce().catch((e: unknown) => {
    console.error('sharing funes failed; each session keeps its own:', e)
    dialog.showErrorBox('funes was not shared', `Each session keeps its own funes. You can try again in Settings, under Claude's toolbox.\n\n${(e as Error).message}`)
  }))
  addWalkthroughToHelp(() => sendTo(mainWindow, 'tour:open'))
  if (access.view().on) addToHelp({ label: 'Send Feedback…', click: () => sendTo(mainWindow, 'feedback:open', null) })
  registerUpdateCheck() // Check for Updates…: the releases page opens in the browser; nothing is fetched by the app
  addLayoutToView(getSettings(store).layout === 'pro', (pro) => sendTo(mainWindow, 'layout:changed', saveSettings(store, { layout: pro ? 'pro' : 'simple' }).layout))

  app.on('activate', function () {
    // On macOS it's common to re-create a window in the app when the
    // dock icon is clicked and there are no other windows open.
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

// Quit when all windows are closed, except on macOS. There, it's common
// for applications and their menu bar to stay active until the user quits
// explicitly with Cmd + Q.
// Quitting ends every embedded terminal's process.
app.on('before-quit', () => terminals.closeAll())

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})

// In this file you can include the rest of your app's specific main process
// code. You can also put them in separate files and require them here.
