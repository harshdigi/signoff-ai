// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { badStanding, type Standing } from '../shared/standing'
import { SAFE_MODES } from './security-rules'
import type { Store } from './store'
import { ASK, normalize, type Autonomy } from '../shared/autonomy'
import { badPattern, SUGGESTED, type Rules } from '../shared/sensitive'
import { PUBLIC_REPO } from '../shared/core-copy'
import { DEFAULT_LOOK_ID, LOOK_ID } from '../shared/look'
import { COPY_DAYS } from '../shared/copy-retention'
import { DEFAULT_FILE_TYPES, fileTypesFrom, fileTypesProblem, type FileTypes } from '../shared/file-types'
import { knownLanguage } from '../shared/language-servers'

// App settings the user changes in the Settings dialog. Stored as one JSON row in `settings`.
// Every field has a stated default, used until the user saves a value.
export type Settings = {
  profile: 'developer' | 'product'   // default developer: the app shows code-level decisions and diffs
  preferences: string                // default empty: no extra instructions
  autoHandoff: boolean               // default true: a full chat continues in a fresh one by itself
  handoffAt: number                  // default 75: percent of the context window that triggers it
  branching: 'main' | 'stacked'      // default main: every subtask branches from the base branch
  branchTemplate: string             // default {KEY}-{slug}: KEY is the subtask's Jira key, else the ticket's
  flowDocs: string                   // default empty: no flow docs folder, so flow features stay off
  nearbySkills: boolean              // default true: add skills from parent and child folders with --add-dir
  pins: Pin[]                        // default none: skills pinned to the top bar
  onOpen: string | null              // default null: nothing runs when the app opens; else a pinned skill's key
  askTicket: boolean                 // default true: with no ticket, Claude first asks whether to create one
  docsByFolder: Record<string, string> // each opened project's own flow docs folder ('' = none); flowDocs is the open one's
  docsOffered: string[]              // folders already offered "Generate flow docs" (asked once per folder)
  defaultMode: (typeof SAFE_MODES)[number] // default 'default' (Manual): the mode new and resumed chats start in
  tidyDecisions: boolean             // default true: when a turn ends, ask the session once to close decisions the chat settled
  speechLocale: string               // default empty: voice input listens in the Mac's own language; else e.g. 'en-IN'
  speechAutoSend: boolean            // default false: voice input fills the box; true: it also sends when you stop
  autonomy: Autonomy                 // default ask everything: what new sessions let Claude decide alone (SIGNOFF-24)
  discuss: boolean                   // new sessions start in Discuss (true) or Decide (false, the default) (SIGNOFF-35)
  defaultEngine: 'claude' | 'antigravity' // default claude: the agent new sessions run on; each session can pick its own (SIGNOFF-49)
  sensitiveRules: Rules              // default: the suggested set for every folder: what makes a proposal sensitive (SIGNOFF-44-REVIEW/D1)
  funesOriginal: string[] | null     // default null: funes is as you set it up; else its entry before the app shared it (SIGNOFF-42-IDLE/D9)
  idleSuspendMinutes: number         // default 20: an app session idle this long is suspended to free memory; 0 = never (SIGNOFF-42-IDLE/D1)
  betaGodMode: boolean               // default false: God mode beta (project map) is off; on, each session can still switch it off (SIGNOFF-51)
  keepSessionsOnQuit: boolean        // default false: quitting stops the app's sessions; true: they keep running and are attached again at the next start
  sessionHost: HostKind              // default own: where new sessions run: Signoff's own host (own-host.ts), or tmux. Running ones stay where they are (SIGNOFF-70)
  tourDone: boolean                  // default false: the walkthrough opens once on start; true after it is finished or skipped
  tourStep: number                   // default 0: the last walkthrough step shown (0 = Setup … 6 = Done)
  layout: Layout                     // default simple: few tabs and plain words; pro: every tab and control
  standing: Standing[]               // default none: kinds of go-ahead you said to stop asking for, per project (shared/standing.ts)
  sendFailures: boolean              // default true: what broke is sent, cleaned (shared/failures.ts); only in a build that has sign-in
  sendDailyCounts: boolean           // default true: the three daily totals go with an access check (daily-counts.ts); only in a build that has sign-in
  systemNotices: 'ask' | 'yes' | 'no' // macOS notifications: 'ask' on a new install, explained before macOS asks (system-permissions.ts)
  voiceTyping: 'ask' | 'yes'          // the microphone, the same way
  showNeedNotices: boolean           // default true: a notice (in the app, or macOS when elsewhere) when something needs you, or an update is out (update-notifier.ts)
  keepTranscriptCopies: boolean      // default true: Signoff keeps a gzip copy of each conversation (transcript-copies.ts)
  transcriptCopyDays: number | null  // default null, until the first start records 90, or 0 (forever) when copies already exist (copy-retention.ts): a copy is deleted when its conversation has not changed for this many days
  shareFunes: ShareFunes             // default 'ask': not chosen; sharing one funes for all sessions is offered in Settings only; true: shared; false: one per session (funes-hub.ts shouldAskToShare)
  removeDoneWorktrees: boolean       // default false: worktrees whose pull request is done stay until you remove them; true: the app removes them when nothing would be lost (done-worktrees.ts)
  customizeSession: string | null    // default null: no Customize Signoff session yet; else its id (customize-session.ts)
  coreSource: string                 // default the public repo: where your private copy of the app is cloned from (core-copy.ts); a git URL or a local folder
  coreBaseRef: string                // default empty: the copy starts at this app's build commit; else a branch or commit in coreSource to start (and replay) from
  look: string                       // default builtin:sign-here (the house look): the look in use, builtin:<name> or user:<name> (looks.ts); set by looks:use only
  confirmBeforeSignOff: boolean      // default false: a click on a question's option answers it; true: the click selects it and Approve answers (SIGNOFF-61, board/sign-off.ts)
  fileIcons: FileIcons               // default seti: VS Code's Seti file icons, shipped in the app; none: each list's own plain marks (SIGNOFF-63)
  fileTypes: FileTypes               // default three rows the vscode-languages add-on had (.jbuilder, .axlsx, .envrc): a file ending or name -> the language it opens as (shared/file-types.ts)
  languageServersOff: string[]       // default none: languages you said "never" for in the editor's bar or Settings → Languages (ids of shared/language-servers.ts)
  languageServerChoice: Record<string, string> // default none: the first installed server is used; else language id -> server id, when two are installed
  recordClaudeUsage: boolean         // default true: sessions the app starts get a status line command that records Claude Code's own cost estimate and plan limits (protocol.ts, statusline.ts); false: they start without it and nothing is recorded (SIGNOFF-62/D4)
}

export const HOST_KINDS = ['tmux', 'own'] as const
export type HostKind = (typeof HOST_KINDS)[number]

export const FILE_ICONS = ['seti', 'none'] as const
export type FileIcons = (typeof FILE_ICONS)[number]

// 'ask': not chosen yet. The app never changes the funes entry in ~/.claude.json before you say so.
export type ShareFunes = boolean | 'ask'

// Simple hides most tabs and side views behind More ▸ and ⌘K; Pro is the full layout.
export const LAYOUTS = ['simple', 'pro'] as const
export type Layout = (typeof LAYOUTS)[number]

// A skill on the top bar. key = catalog kind:name; label = what the button says (e.g. "Start my day").
export type Pin = { key: string; label: string }

export const DEFAULTS: Settings = { standing: [], sessionHost: 'own', sendFailures: true, sendDailyCounts: true, profile: 'developer', preferences: '', autoHandoff: true, handoffAt: 75, branching: 'main', branchTemplate: '{KEY}-{slug}', flowDocs: '', nearbySkills: true, pins: [], onOpen: null, askTicket: true, docsByFolder: {}, docsOffered: [], defaultMode: 'default', tidyDecisions: true, speechLocale: '', speechAutoSend: false, autonomy: ASK, discuss: false, idleSuspendMinutes: 20, funesOriginal: null, defaultEngine: 'claude', sensitiveRules: { default: SUGGESTED, folders: {} }, betaGodMode: false, keepSessionsOnQuit: false, tourDone: false, tourStep: 0, layout: 'simple', systemNotices: 'yes', voiceTyping: 'yes', showNeedNotices: true, keepTranscriptCopies: true, transcriptCopyDays: null, shareFunes: 'ask', removeDoneWorktrees: false, customizeSession: null, coreSource: PUBLIC_REPO, coreBaseRef: '', look: DEFAULT_LOOK_ID, confirmBeforeSignOff: false, fileIcons: 'seti', fileTypes: DEFAULT_FILE_TYPES, languageServersOff: [], languageServerChoice: {}, recordClaudeUsage: true }
const KEY = 'app'
const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

// What a new install starts with, where it differs from DEFAULTS (SIGNOFF-76): Claude works on its own and asks before
// a push or a pull request. Only for a board made just now: anyone already using the app keeps what they have.
export const NEW_INSTALL = { autonomy: normalize({ mode: 'fullAskPush' }), defaultMode: 'auto', askTicket: false, systemNotices: 'ask', voiceTyping: 'ask' } as const satisfies Partial<Settings>
export function startAsNewInstall(db: Store): void {
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO NOTHING').run(KEY, JSON.stringify(NEW_INSTALL))
}

export function getSettings(db: Store): Settings {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(KEY) as { value: string } | undefined
  return { ...DEFAULTS, ...(row ? JSON.parse(row.value) : {}) }
}

export function saveSettings(db: Store, patch: Partial<Settings>): Settings {
  if (patch.profile && !['developer', 'product'].includes(patch.profile)) throw new Error(`bad profile ${patch.profile}`)
  if (patch.branching && !['main', 'stacked'].includes(patch.branching)) throw new Error(`bad branching ${patch.branching}`)
  if (patch.branchTemplate !== undefined && !patch.branchTemplate.includes('{slug}') && !patch.branchTemplate.includes('{n}')) throw new Error('the branch template needs {slug} or {n} so branches differ')
  if (patch.pins && !patch.pins.every((p) => /^(skill|command|agent):\S+$/.test(p.key) && p.label.trim())) throw new Error('each pin needs a skill and a label')
  const pins = patch.pins ?? getSettings(db).pins
  if (patch.onOpen && !pins.some((p) => p.key === patch.onOpen)) throw new Error('only a pinned skill can run when the app opens')
  if (patch.handoffAt !== undefined && !(patch.handoffAt >= 40 && patch.handoffAt <= 95)) throw new Error('handoff point must be between 40 and 95 percent')
  if (patch.idleSuspendMinutes !== undefined && !(Number.isInteger(patch.idleSuspendMinutes) && patch.idleSuspendMinutes >= 0 && patch.idleSuspendMinutes <= 240)) throw new Error('idle minutes must be 0 (never) to 240')
  if (patch.sensitiveRules) {
    const bad = badPattern(patch.sensitiveRules)
    if (bad) throw new Error(`sensitive areas: ${bad}`)
  }
  if (patch.defaultEngine !== undefined && !['claude', 'antigravity'].includes(patch.defaultEngine)) throw new Error(`bad engine ${patch.defaultEngine}`)
  if (patch.betaGodMode !== undefined && typeof patch.betaGodMode !== 'boolean') throw new Error(`bad God mode beta ${String(patch.betaGodMode)}`)
  if (patch.keepSessionsOnQuit !== undefined && typeof patch.keepSessionsOnQuit !== 'boolean') throw new Error(`bad keep sessions on quit ${String(patch.keepSessionsOnQuit)}`)
  if (patch.sessionHost !== undefined && !(HOST_KINDS as readonly string[]).includes(patch.sessionHost)) throw new Error(`bad session host ${String(patch.sessionHost)}`)
  if (patch.tourDone !== undefined && typeof patch.tourDone !== 'boolean') throw new Error(`bad walkthrough done ${String(patch.tourDone)}`)
  if (patch.tourStep !== undefined && !(Number.isInteger(patch.tourStep) && patch.tourStep >= 0 && patch.tourStep <= 6)) throw new Error(`bad walkthrough step ${String(patch.tourStep)}`)
  if (patch.standing) { const bad = badStanding(patch.standing); if (bad) throw new Error(bad) }
  if (patch.sendFailures !== undefined && typeof patch.sendFailures !== 'boolean') throw new Error(`bad send failures ${String(patch.sendFailures)}`)
  if (patch.sendDailyCounts !== undefined && typeof patch.sendDailyCounts !== 'boolean') throw new Error(`bad send daily counts ${String(patch.sendDailyCounts)}`)
  if (patch.showNeedNotices !== undefined && typeof patch.showNeedNotices !== 'boolean') throw new Error(`bad show notices ${String(patch.showNeedNotices)}`)
  if (patch.systemNotices !== undefined && !['ask', 'yes', 'no'].includes(patch.systemNotices)) throw new Error(`bad system notices ${String(patch.systemNotices)}`)
  if (patch.voiceTyping !== undefined && !['ask', 'yes'].includes(patch.voiceTyping)) throw new Error(`bad voice typing ${String(patch.voiceTyping)}`)
  if (patch.shareFunes !== undefined && typeof patch.shareFunes !== 'boolean' && patch.shareFunes !== 'ask') throw new Error(`bad share funes ${String(patch.shareFunes)}`)
  if (patch.removeDoneWorktrees !== undefined && typeof patch.removeDoneWorktrees !== 'boolean') throw new Error(`bad remove done worktrees ${String(patch.removeDoneWorktrees)}`)
  if (patch.keepTranscriptCopies !== undefined && typeof patch.keepTranscriptCopies !== 'boolean') throw new Error(`bad keep conversation copies ${String(patch.keepTranscriptCopies)}`)
  if (patch.transcriptCopyDays !== undefined && !(typeof patch.transcriptCopyDays === 'number' && COPY_DAYS.includes(patch.transcriptCopyDays))) throw new Error(`conversation copies are kept ${COPY_DAYS.filter((d) => d).join(', ')} days or forever (0), not ${String(patch.transcriptCopyDays)}`)
  if (patch.coreSource !== undefined && (typeof patch.coreSource !== 'string' || !patch.coreSource.trim() || patch.coreSource.startsWith('-'))) throw new Error('the source of your copy must be a git URL or a folder')
  // git's "<helper>::<address>" form (ext::, fd::) makes git run a program as the transport: never a source.
  if (patch.coreSource !== undefined && /^[A-Za-z0-9+.-]+::/.test(patch.coreSource.trim())) throw new Error('the source of your copy must be a git URL or a folder, not a transport helper (name::address)')
  if (patch.funesOriginal !== undefined && patch.funesOriginal !== null && !(Array.isArray(patch.funesOriginal) && patch.funesOriginal.length > 0 && patch.funesOriginal.every((w) => typeof w === 'string' && w.length > 0))) throw new Error('the funes command must be a list of words')
  if (patch.coreBaseRef !== undefined && (typeof patch.coreBaseRef !== 'string' || !/^([^\s-][^\s]*)?$/.test(patch.coreBaseRef))) throw new Error('the base of your copy must be one branch name or commit, or empty')
  if (patch.look !== undefined && !(typeof patch.look === 'string' && LOOK_ID.test(patch.look))) throw new Error(`bad look ${String(patch.look).slice(0, 80)}`)
  if (patch.confirmBeforeSignOff !== undefined && typeof patch.confirmBeforeSignOff !== 'boolean') throw new Error(`bad confirm before sign-off ${String(patch.confirmBeforeSignOff)}`)
  if (patch.recordClaudeUsage !== undefined && typeof patch.recordClaudeUsage !== 'boolean') throw new Error(`bad record cost and plan use ${String(patch.recordClaudeUsage)}`)
  if (patch.layout !== undefined && !(LAYOUTS as readonly string[]).includes(patch.layout)) throw new Error(`bad layout ${String(patch.layout)}`)
  if (patch.fileIcons !== undefined && !(FILE_ICONS as readonly string[]).includes(patch.fileIcons)) throw new Error(`bad file icons ${String(patch.fileIcons)}`)
  if (patch.fileTypes !== undefined) {
    const bad = fileTypesProblem(patch.fileTypes)
    if (bad) throw new Error(`file types: ${bad}`)
  }
  if (patch.languageServersOff !== undefined && !(Array.isArray(patch.languageServersOff) && patch.languageServersOff.every((id) => !!knownLanguage(id)))) throw new Error('languages switched off must be languages the app knows')
  if (patch.languageServerChoice !== undefined && !(isRecord(patch.languageServerChoice) && Object.entries(patch.languageServerChoice).every(([l, s]) => knownLanguage(l)?.servers.some((x) => x.id === s)))) throw new Error('a language server choice must name a server of that language')
  if (patch.speechLocale !== undefined && !/^([a-z]{2,3}([-_][A-Za-z0-9]{2,8})*)?$/.test(patch.speechLocale)) throw new Error(`bad voice input language ${patch.speechLocale}`)
  if (patch.defaultMode !== undefined && !(SAFE_MODES as readonly string[]).includes(patch.defaultMode)) throw new Error(`bad default mode ${patch.defaultMode}`)
  const next = { ...getSettings(db), ...patch, ...(patch.autonomy ? { autonomy: normalize(patch.autonomy) } : {}) }
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(KEY, JSON.stringify(next))
  return next
}

// Once, at the first start with file types in the app (SIGNOFF-63): the choices the vscode-languages add-on kept as
// its "extensions" setting become the app's fileTypes.
// - Only while no fileTypes was ever saved; after that your own rows are never touched.
// - addonSetting: that add-on's stored value. Absent: nothing to take over, the defaults stay.
// - Not a list of rows: nothing is taken over, the defaults stay, and the line returned says so (index.ts logs it).
// - Rows that are not well formed are left out and counted.
export function adoptFileTypes(db: Store, addonSetting: unknown): string | null {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(KEY) as { value: string } | undefined
  if (row && 'fileTypes' in (JSON.parse(row.value) as object)) return null
  if (addonSetting === undefined) return null
  const taken = fileTypesFrom(addonSetting)
  if (!taken) return 'file types: the choices kept by the vscode-languages add-on could not be read, so the defaults are used; add yours in Settings → Languages'
  saveSettings(db, { fileTypes: taken.types })
  return `file types: took over ${Object.keys(taken.types).length} choice(s) from the vscode-languages add-on${taken.dropped ? `, left out ${taken.dropped} that were not well formed` : ''}`
}
