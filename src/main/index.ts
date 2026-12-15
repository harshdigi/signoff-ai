// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { app, BrowserWindow, ipcMain, Notification } from 'electron'

import { homedir } from 'os'
import { join } from 'path'
import { electronApp, optimizer, is } from '@electron-toolkit/utils'
import { openStore, type Store } from './store'
import { TerminalManager } from './terminals'
import { registerTerminalIpc } from './ipc-terminals'
import { protocolLaunch } from './protocol'
import { ChatManager } from './chat'
import { registerIdeIpc } from './ipc-ide'
import { TestRunner } from './testing'
import { Pipeline } from './pipeline'
import { Teams } from './teams'
import { Tmux } from './tmux'
import { ensureUtf8Locale, loadShellPath } from './shell-env'
import { ensureBrewDirsOnPath } from './setup'
import { changes, getWorkspace } from './workspace'
import { getSettings, saveSettings } from './settings'
import { skillDirs } from './skilldirs'
import { appFiles, pinUserData } from './paths'
import { parseDeepLink, type DeepLink } from './deeplink'
import { registerBoardIpc } from './ipc-board'
import { registerBackgroundIpc } from './ipc-background'
import { defineCheck } from './checks'
import { parsePs, parseTop, withFootprint, type Row } from './processes'
import { BLOATED_KB, BLOATED_MINUTES } from './idle'
import { STUCK_AFTER_MS } from './watchdog'
import { FunesHub, hubPaths, writeShim } from './funes-hub'
import { viewing } from './visibility'
import { execFile } from 'child_process'
import { promisify } from 'util'

// The prototype's data, imported once into an empty store (Phase 1, D4).

let store: Store
let mainWindow: BrowserWindow | null = null
let activityNotifier: ActivityNotifier | null = null
const terminals = new TerminalManager()
const NOTIFICATION_KEEP_MS = 60 * 60_000 // a macOS notification's click still opens its item this long
const COPY_BACKFILL_DELAY_MS = 30_000 // the start-up pass over conversation copies waits this long after start
import icon from '../../resources/icon.png?asset'
import { sendTo } from './window-send'
import { SpeechInput } from './speech'
import { deployWorkflowOf, gh, MonitorWatcher } from './monitor-watch'
import { registerMonitorIpc } from './ipc-monitor'
import { registerStoryIpc } from './ipc-story'
import { writeStory } from './story'
import { checkApprovals, sendReviewRequest } from './monitor-notify'
import { checkErrors } from './monitor-errors'
import { startFirefight } from './monitor-firefight'
import { runHeadless } from './headless'
import { addEvent, type Monitor } from '../shared/monitors'
import { queueMessage } from '../shared/board'
import { repairIntegration } from './integration'
import { appPage, denyPermissions, guardIpc, hardenWindow, lockDataDir } from './security'
import { ActivityNotifier } from './activity-notify'
import type { Notice } from '../shared/need-notice'
import { onStoreChange } from './db-watch'
import { addWalkthroughToHelp, registerTourIpc } from './ipc-tour'
import { addLayoutToView } from './layout-menu'
import { clearTour } from './tour'
import { TranscriptCopies } from './transcript-copies'

// The app's own page (out/renderer); the only page allowed in the window and to talk to the main process.
const page = appPage(join(__dirname, '../renderer'))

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
    pageReady = true
    for (const l of pendingLinks) sendTo(mainWindow, 'deeplink', l)
    pendingLinks = []
  })

  hardenWindow(mainWindow, page)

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

// decision-ide:// links (Shortcuts, Siri). macOS can deliver one before the window exists: keep it until the page loads.
let pendingLinks: DeepLink[] = []
let pageReady = false
const deliver = (link: DeepLink): void => {
  if (pageReady) sendTo(mainWindow, 'deeplink', link)
  else pendingLinks.push(link)
}
app.setAsDefaultProtocolClient('decision-ide')
app.on('open-url', (e, url) => {
  e.preventDefault()
  const link = parseDeepLink(url)
  if (link) deliver(link)
  mainWindow?.show()
})

app.whenReady().then(() => {
  ipcMain.handle('window:isFullScreen', () => mainWindow?.isFullScreen() ?? false)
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
  denyPermissions()
  lockDataDir(app.getPath('userData'))
  const dbPath = join(app.getPath('userData'), 'board.db')
  const files = appFiles()
  const claude = (cwd: string): ReturnType<typeof protocolLaunch> => {
    const settings = getSettings(store)
    return protocolLaunch({
      resources: files.resources, cli: files.cli, promptFile: join(app.getPath('userData'), 'session-prompt.md'),
      db: dbPath, node: process.execPath, settings, addDirs: settings.nearbySkills ? skillDirs(cwd).dirs : []
    })
  }
  loadShellPath()
  ensureUtf8Locale()
  ensureBrewDirsOnPath() // tmux from Homebrew, even when the shell profile did not put it on PATH
  store = openStore(dbPath)
  // After a rename or a move (Decision IDE.app -> Signoff AI.app), Terminal integration still points into the old app.
  // Packaged builds only: a dev run must not take over your terminal's decide.
  if (app.isPackaged) {
    try {
      const f = appFiles()
      if (repairIntegration(homedir(), join(app.getPath('userData'), 'terminal-integration.json'), { node: process.execPath, cli: f.cli, resources: f.resources, db: dbPath, shell: process.env.SHELL || '/bin/zsh' }))
        console.log('terminal integration now points at this app')
    } catch (e) {
      console.error('could not update terminal integration for this app:', e) // Settings → Terminal integration can redo it
    }
  }
  registerTerminalIpc(terminals, () => mainWindow, claude, () => getWorkspace(store).current)
  // chat is made just below; a wake only happens later, from the window.
  const tmux = new Tmux(join(files.resources, 'tmux.conf'))
  const stopBoardWatch = registerBoardIpc(store, () => mainWindow, (s) => chat.wake(s))
  app.on('before-quit', stopBoardWatch)
  // Signoff's own copy of each conversation: Claude Code deletes chats untouched for a while (transcript-copies.ts).
  const copies = new TranscriptCopies(join(app.getPath('userData'), 'transcripts'), () => getSettings(store).keepTranscriptCopies)
  copies.clearLeftovers()
  const chat = new ChatManager(store, (cwd) => ({ ...claude(cwd), decide: join(files.resources, 'decision-protocol/bin/decide') }), {
    settings: () => getSettings(store),
    files: (cwd) => changes(cwd).files.map((f) => f.path),
    attachments: join(app.getPath('userData'), 'attachments'),
    host: tmux,
    copies
  }, terminals)
  // Something needs you (activity-notify.ts): a notice in the window while it is focused, else a macOS notification
  // (click opens the item). The Dock badge counts open items.
  // Kept until clicked, closed or NOTIFICATION_KEEP_MS old: a notification collected meanwhile loses its click.
  const shown = new Set<Notification>()
  const notifyNeed = (n: Notice): void => {
    if (!Notification.isSupported()) return
    const note = new Notification({ title: n.session, body: n.line })
    shown.add(note)
    const forget = setTimeout(() => shown.delete(note), NOTIFICATION_KEEP_MS)
    note.on('click', () => {
      clearTimeout(forget)
      shown.delete(note)
      if (!mainWindow) return
      mainWindow.show()
      mainWindow.focus()
      sendTo(mainWindow, 'notice:open', n.target)
    })
    note.on('close', () => { clearTimeout(forget); shown.delete(note) })
    note.show()
  }
  activityNotifier = new ActivityNotifier(store, {
    focused: () => !!mainWindow && !mainWindow.isDestroyed() && mainWindow.isFocused(),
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
  funesHub.start()
  writeShim(funesPaths.shim, funesPaths.socket, funesCommand())
  app.on('before-quit', () => funesHub.stop())
  registerBackgroundIpc(store, tmux, terminals, (s) => chat.suspend(s), () => chat.agyPanes(), { hub: funesHub, ...funesPaths })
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
      const ff = startFirefight(store, chat, m, what)
      tell(m, `Monitor ${m.id}, production: ${what} (${m.repo}#${m.pr}).${ff ? ` Fire fighting runs in session ${ff.slice(0, 8)}; it prepares the fix and the rollback for the user's approval.` : ''}`)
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
  const idleRows = async (): Promise<Row[]> => {
    const { stdout } = await execAsync('ps', ['-A', '-o', 'pid=,ppid=,pcpu=,rss=,etime=,command='], { maxBuffer: 16 * 1024 * 1024 })
    const rows = parsePs(stdout)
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
  registerMonitorIpc(store, { ...process.env, DECISION_IDE_DB: dbPath, DECISION_IDE_APP: '1' }, watcher)
  registerStoryIpc(store, { ...process.env, DECISION_IDE_DB: dbPath, DECISION_IDE_APP: '1' })
  // Walkthrough items left on the board by a tour that was interrupted (app quit mid-tour) go first.
  try {
    const left = clearTour(store, app.getPath('userData'))
    if (left.decisions || left.reviews) console.log(`removed walkthrough items left from last time: ${left.decisions} decisions, ${left.reviews} reviews`)
  } catch (e) {
    console.error('could not remove walkthrough items left from last time:', e) // the next tour start or finish tries again
  }
  registerTourIpc(store, app.getPath('userData'))
  app.on('before-quit', () => clearInterval(watchTimer))
  const stopIde = registerIdeIpc(store, chat, terminals, new TestRunner(terminals), pipeline, new Teams(store, chat), copies, () => mainWindow)
  app.on('before-quit', () => {
    stopIde()
    chat.closeForQuit()
  })
  // Once, a while after start so it does not compete with opening: copies of board conversations missing or older.
  const backfillTimer = setTimeout(() => {
    const sessions = store.prepare("SELECT id, transcript FROM sessions WHERE transcript IS NOT NULL AND engine IS NOT 'antigravity' ORDER BY updated_at DESC").all() as { id: string; transcript: string }[]
    copies.backfill(sessions).then((n) => { if (n) console.log(`saved copies of ${n} conversations`) }, (e: unknown) => console.error('could not save conversation copies; the next start tries again:', e))
  }, COPY_BACKFILL_DELAY_MS)
  app.on('before-quit', () => clearTimeout(backfillTimer))
  // Sessions kept running at the last quit (Settings): attached again. A failure leaves them running, unattached;
  // opening one attaches it then (start).
  if (getSettings(store).keepSessionsOnQuit) {
    try {
      const kept = chat.reattachKept()
      if (kept.length) console.log(`attached again to kept sessions: ${kept.join(', ')}`)
    } catch (e) {
      console.error('could not attach to kept sessions:', e)
    }
  }
  // Voice input in the chat box (speech.ts): the language comes from Settings, empty = the Mac's own.
  const speech = new SpeechInput(join(files.resources, 'speech/signoff-speech'), (e) => sendTo(mainWindow, 'speech:event', e))
  ipcMain.handle('speech:start', () => speech.start(getSettings(store).speechLocale || null))
  ipcMain.handle('speech:stop', () => speech.stop())
  ipcMain.handle('speech:languages', () => speech.languages())
  app.on('before-quit', () => speech.kill())

  createWindow()
  addWalkthroughToHelp(() => sendTo(mainWindow, 'tour:open'))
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
