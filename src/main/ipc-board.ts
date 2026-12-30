// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { BrowserWindow, ipcMain } from 'electron'
import * as b from '../shared/board'
import { autonomyBrief, DECIDE_BRIEF, DISCUSS_BRIEF, getAutonomy, getDiscuss, LOCKED, MODES, PHASES, setAutonomy, setDiscuss } from '../shared/autonomy'
import { getSettings, saveSettings } from './settings'
import { standingOffer, type Standing } from '../shared/standing'
import { mainCheckout } from './workspace'
import { getGodMode, GOD_MODE_BRIEF, GOD_MODE_OFF, setGodMode } from '../shared/project-map'
import { BoardSync, changeStamp, decisionThread, readBoard } from './board-state'
import type { Store } from './store'
import { defineCheck } from './checks'
import { onBack, onScreen } from './visibility'
import { sendTo } from './window-send'
import { mapVersion } from './product-store'
import { ensureStoreWatch, onStoreChange } from './db-watch'
import type { Signer } from './signer'
import { applySignedAnswer } from './signed-answers'

// The board is pushed at most this often; and checked this often in case the store watch missed a change.
export const BOARD_PUSH_GAP_MS = 2000
export const BOARD_SAFETY_POLL_MS = 15_000

// What the window may do to the board. Every write goes through the shared board operations (same rules as decide).
// `by` is always 'board' or 'you': the window cannot act as a session.
// wake: makes sure a session can receive a board message now (ChatManager.wake): started if it is not running.
// signer: an answer or a submitted review from the window is signed in the same transaction that saves it (signer.ts),
// so nothing else that writes the store can pass for you.
export function registerBoardIpc(db: Store, window: () => BrowserWindow | null, wake: (session: string) => string, signer: Signer): () => void {
  // After your answer is saved, its session is woken so the message reaches it. If waking fails (tmux gone, say),
  // the answer stays saved and the message waiting; the card shows "Not delivered yet" with Send now.
  const tryWake = (session: string | null): void => {
    if (!session) return
    try {
      wake(session)
    } catch (e) {
      console.error(`could not wake session ${session}:`, e)
    }
  }
  ipcMain.handle('board:state', () => readBoard(db))
  // What changed since the window last asked, and the older settled items in pages (board-state.ts BoardSync).
  const sync = new BoardSync(db)
  ipcMain.handle('board:sync', (_e, fresh: boolean) => sync.sync(fresh === true))
  ipcMain.handle('board:history', () => sync.history())
  ipcMain.handle('board:thread', (_e, id: string) => decisionThread(db, id))
  ipcMain.handle('board:reviewDiff', (_e, review: string, change: string) =>
    (db.prepare('SELECT diff FROM review_changes WHERE review_id = ? AND change_id = ?').get(review, change) as { diff: string } | undefined)?.diff ?? '')
  // A review disagreement put to you, and a repo's gate card: your signed answer is applied at once, in the same
  // transaction, and the sessions it concerns are told (signed-answers.ts). For any other card nothing more happens.
  // After an approval: maybe offer to stop asking for that kind here (shared/standing.ts). Never holds up the answer.
  const projectOf = (cwd: string): Promise<string | null> => mainCheckout(cwd).catch(() => null) // not a git repo, or gone
  const offerToStopAsking = (id: string): void => void standingOffer(db, id, { standing: getSettings(db).standing, fallback: getSettings(db).autonomy, signed: (d) => signer.who(db, 'decision', d) === 'user', projectOf })
    .then((offer) => { if (offer) sendTo(window(), 'standing:offer', offer) }, (err: unknown) => console.error('could not work out whether to offer to stop asking:', err))
  ipcMain.handle('standing:set', (_e, c: Pick<Standing, 'project' | 'item' | 'on'>) => {
    const kept = getSettings(db).standing.filter((s) => s.project !== c.project || s.item !== c.item)
    saveSettings(db, { standing: [...kept, { project: c.project, item: c.item, on: c.on, since: b.now() }] })
  })
  ipcMain.handle('board:answer', (_e, id: string, text: string) => (db.transaction(() => {
    const session = b.answerFromBoard(db, id, text)
    signer.sign(db, 'decision', id, 'window')
    return [...new Set([session, ...applySignedAnswer(db, signer, id)])]
  })().forEach(tryWake), offerToStopAsking(id)))
  // Delivery: send waiting messages now (starting the session if needed), or put a stuck one back in the queue.
  ipcMain.handle('board:deliver', (_e, session: string) => wake(session))
  ipcMain.handle('board:resend', (_e, message: string) => wake(b.resendMessage(db, message)))
  ipcMain.handle('board:withdraw', (_e, id: string, reason: string) => b.withdraw(db, id, 'you', reason || 'dismissed on the board'))
  ipcMain.handle('board:object', (_e, id: string, reason: string) => b.object(db, id, reason))
  ipcMain.handle('board:ask', (_e, id: string, text: string) => {
    b.askAbout(db, id, text)
    tryWake((db.prepare('SELECT session_id FROM decisions WHERE id = ?').get(id) as { session_id: string | null }).session_id)
  })
  ipcMain.handle('board:forProduct', (_e, id: string, note: string) => b.openForProduct(db, id, note))
  ipcMain.handle('board:backFromProduct', (_e, id: string) => b.backFromProduct(db, id))
  ipcMain.handle('board:setAside', (_e, id: string) => b.setAside(db, id))
  ipcMain.handle('board:bringBack', (_e, id: string) => b.bringBack(db, id))
  ipcMain.handle('board:reopen', (_e, id: string) => b.reopen(db, id))
  ipcMain.handle('board:message', (_e, session: string, text: string) => b.queueMessage(db, session, text, 'board'))
  ipcMain.handle('board:typed', (_e, session: string, text: string) => b.logTyped(db, session, text))
  // Autonomy (SIGNOFF-24): the session's checklist, and a change to it, told to the session at once.
  const catalog = (): object => ({ phases: PHASES, locked: LOCKED, modes: Object.fromEntries(Object.entries(MODES).map(([k, v]) => [k, { label: v.label, items: [...v.items], plan: v.plan }])) })
  ipcMain.handle('autonomy:catalog', catalog)
  ipcMain.handle('autonomy:get', (_e, session: string) => ({ autonomy: getAutonomy(db, session, getSettings(db).autonomy), discuss: getDiscuss(db, session, getSettings(db).discuss), claudeMode: (db.prepare('SELECT mode FROM sessions WHERE id = ?').get(session) as { mode: string | null } | undefined)?.mode ?? null, ...catalog() }))
  ipcMain.handle('autonomy:set', (_e, session: string, choice: { mode?: string; items?: string[] }) => {
    const a = setAutonomy(db, session, choice)
    b.queueMessage(db, session, `The user changed your autonomy. ${autonomyBrief(a)}`, 'board')
    tryWake(session)
    return a
  })
  // Discuss or Decide (SIGNOFF-35), per session; the session is told at once.
  ipcMain.handle('discuss:set', (_e, session: string, on: boolean) => {
    setDiscuss(db, session, on, getSettings(db).autonomy)
    b.queueMessage(db, session, `The user switched you to ${on ? 'Discuss' : 'Decide'}. ${on ? DISCUSS_BRIEF : DECIDE_BRIEF}`, 'board')
    tryWake(session)
  })
  // God mode beta (SIGNOFF-51), per session: shown only while the beta is on in Settings; the session is told at once.
  ipcMain.handle('godmode:get', (_e, session: string) => ({ beta: getSettings(db).betaGodMode, on: getGodMode(db, session, getSettings(db).betaGodMode) }))
  ipcMain.handle('godmode:set', (_e, session: string, on: boolean) => {
    setGodMode(db, session, on)
    b.queueMessage(db, session, `The user turned God mode ${on ? 'on' : 'off'}. ${on ? GOD_MODE_BRIEF : GOD_MODE_OFF}`, 'board')
    tryWake(session)
  })
  ipcMain.handle('board:verdict', (_e, rid: string, cid: string, verdict: Parameters<typeof b.setVerdict>[3], comment?: string) => tryWake(b.setVerdict(db, rid, cid, verdict, comment)))
  ipcMain.handle('board:dismissReview', (_e, rid: string) => tryWake(b.dismissReview(db, rid)))
  ipcMain.handle('board:submit', (_e, rid: string, version: number, note?: string) => {
    const status = db.transaction(() => {
      const outcome = b.submitReview(db, rid, { version, note })
      signer.sign(db, 'review', rid, 'window')
      return outcome
    })()
    tryWake((db.prepare('SELECT session_id FROM reviews WHERE id = ?').get(rid) as { session_id: string | null }).session_id)
    return status
  })

  // Tell the window when the board changed, every BOARD_PUSH_GAP_MS at most (SIGNOFF-38-PERF/D1: each push re-reads the board):
  // - a store file change (db-watch.ts) or the safety poll asks; the stamps below say whether anything really changed;
  // - data_version moves when another connection commits (decide, a session, the MCP server);
  // - total_changes moves when this connection writes (the app's own actions: remove, rename, ticket steps…).
  // Without the second, the app's own changes did not show until something else wrote.
  // Off screen, nothing is sent; a change made meanwhile is sent when the window is back (SIGNOFF-38-PERF/D5).
  // map: the map tables changed too (Map β reloads its notes only then).
  let seen = changeStamp(db)
  let seenMap = mapVersion(db)
  let lastPush = 0
  let pending: NodeJS.Timeout | null = null
  const ran = defineCheck('board', 'Board: safety check for missed changes', '15 s', true)
  const check = (): void => {
    if (!onScreen()) return
    const v = changeStamp(db)
    if (v === seen) return
    // Too soon after the last push: one push at the end of the gap carries this change and any that follow.
    const wait = lastPush + BOARD_PUSH_GAP_MS - Date.now()
    if (wait > 0) {
      pending ??= setTimeout(() => { pending = null; check() }, wait)
      return
    }
    seen = v
    lastPush = Date.now()
    const map = mapVersion(db)
    sendTo(window(), 'board:changed', { map: map !== seenMap })
    seenMap = map
  }
  const offStore = onStoreChange(db, check)
  // Covers a change the store watch missed (or a watch that failed). Off screen it does nothing (check returns).
  const timer = setInterval(() => {
    if (!onScreen()) return
    ran()
    ensureStoreWatch(db)
    check()
  }, BOARD_SAFETY_POLL_MS)
  const offBack = onBack(check)
  return () => {
    clearInterval(timer)
    if (pending) clearTimeout(pending)
    offStore()
    offBack()
  }
}
