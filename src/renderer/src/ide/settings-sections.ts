// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { PLAIN } from '../../../shared/plain-words'

// Settings in seven sections (SIGNOFF-60; Look added by SIGNOFF-61): which row sits where, and what search finds it by.
// Languages and file icons (SIGNOFF-63) are rows of General and Look: for everyone, developer tools on or off.
// Kept out of Settings.tsx so tests can check that every stored setting has a place.
export const SECTIONS = [
  { id: 'general', title: 'General', developerOnly: false },
  // Looks are data, not code: for everyone, developer tools on or off.
  { id: 'look', title: 'Look', developerOnly: false },
  { id: 'claude', title: 'Working with Claude', developerOnly: false },
  { id: 'tickets', title: 'Tickets & branches', developerOnly: false },
  { id: 'safety', title: 'Safety', developerOnly: false },
  { id: 'toolbox', title: "Claude's toolbox", developerOnly: false },
  // Developer mode only (main enforces the switch; the window only hides the section).
  { id: 'advanced', title: 'Advanced', developerOnly: true }
] as const
export type SectionId = (typeof SECTIONS)[number]['id']

// One row of Settings.
// - fields: the stored settings it edits (main/settings.ts Settings). Empty: the row is an action or a list kept elsewhere.
// - find: extra words search matches, such as the row's old name.
type Row = { id: string; section: SectionId; title: string; fields: readonly string[]; find: string }
export const ROWS = [
  { id: 'account', section: 'general', title: 'Account', fields: ['sendDailyCounts', 'sendFailures'], find: 'crash failure error report sign in out github access subscription privacy sent contribute coffee' },
  { id: 'feedback', section: 'general', title: 'Feedback', fields: [], find: 'suggest improvement report problem bug review stars rate' },
  { id: 'advancedTools', section: 'general', title: PLAIN.advancedTools, fields: ['layout'], find: 'layout simple pro tabs more rail' },
  { id: 'notifications', section: 'general', title: 'Notifications', fields: ['showNeedNotices', 'systemNotices'], find: 'notices alerts needs you' },
  { id: 'permissions', section: 'general', title: 'Permissions', fields: [], find: 'macos asks privacy keychain microphone folders documents notifications why reason allow' },
  { id: 'voice', section: 'general', title: 'Voice typing', fields: ['speechLocale', 'speechAutoSend', 'voiceTyping'], find: 'voice input microphone dictation language speech' },
  { id: 'quit', section: 'general', title: 'When you quit', fields: ['keepSessionsOnQuit'], find: 'on quit keep sessions running' },
  { id: 'sessionHost', section: 'general', title: 'Where sessions run', fields: ['sessionHost'], find: 'tmux session host engine terminal fast speed background' },
  { id: 'health', section: 'general', title: 'App health', fields: [], find: 'cpu memory sessions running slow background' },
  // Opens the Languages page. languageServersOff and languageServerChoice are saved by main (languages:setNever, languages:pick).
  { id: 'languages', section: 'general', title: 'Languages', fields: ['fileTypes', 'languageServersOff', 'languageServerChoice'], find: 'language servers smarter help go to definition hover error marks file types endings extensions lsp ruby typescript python' },
  // Not a stored setting: the switch is its own file, changed only through a macOS dialog (main/developer-mode.ts).
  { id: 'developerMode', section: 'general', title: 'Developer tools', fields: [], find: 'developer mode add-ons customize your own builds advanced extensions' },

  // Saved by the main process when a look is used (looks:use), after it passed the check; not through settings:save.
  { id: 'look', section: 'look', title: 'Looks', fields: ['look'], find: 'theme colours colors appearance dark light font corners density skin style import export share' },
  { id: 'fileIcons', section: 'look', title: 'File icons', fields: ['fileIcons'], find: 'seti icons files tree tabs changes search' },

  { id: 'standing', section: 'claude', title: 'Stopped asking', fields: ['standing'], find: 'always allow approve commit push build learn' },
  { id: 'profile', section: 'claude', title: 'How technical are you?', fields: ['profile'], find: 'who is deciding developer code product' },
  { id: 'asks', section: 'claude', title: 'How much should Claude ask you?', fields: ['autonomy', 'defaultMode', 'discuss'], find: 'claude asks autonomy auto mode permission plan just talk discuss decide default' },
  { id: 'instructions', section: 'claude', title: 'Instructions for Claude', fields: ['preferences'], find: 'your preferences style writing' },
  { id: 'assistant', section: 'claude', title: 'Which assistant', fields: ['defaultEngine'], find: 'agent claude code antigravity engine' },
  { id: 'longChats', section: 'claude', title: 'Long chats', fields: ['autoHandoff', 'handoffAt'], find: 'context fills up fresh chat handoff percent' },
  { id: 'idle', section: 'claude', title: 'Idle sessions', fields: ['idleSuspendMinutes'], find: 'pause suspend memory minutes' },
  { id: 'tidy', section: 'claude', title: 'Questions settled in the chat', fields: ['tidyDecisions'], find: 'tidy close decisions extra turn' },
  { id: 'signOff', section: 'claude', title: 'Signing off a question', fields: ['confirmBeforeSignOff'], find: 'sign-off sign off approve confirm pick an option one click answer decision card' },
  { id: 'costRecording', section: 'claude', title: 'Cost and plan use', fields: ['recordClaudeUsage'], find: 'record money estimate usage limits 5-hour weekly subscription status line statusline' },

  { id: 'ticketAsk', section: 'tickets', title: 'Tickets', fields: ['askTicket'], find: 'jira ticket ask when starting a task' },
  { id: 'branching', section: 'tickets', title: 'Branches for ticket subtasks', fields: ['branching', 'branchTemplate'], find: 'stacked branch name template pull request' },
  // Not in the app's settings row: kept per repo under its own key (main/intake.ts), saved by its own button.
  { id: 'issueIntake', section: 'tickets', title: 'Work from issues', fields: [], find: 'intake github issue label gh start ticket prefix' },

  { id: 'trusted', section: 'safety', title: 'Trusted folders', fields: [], find: 'trust untrust remove folder' },
  { id: 'protected', section: 'safety', title: 'Protected areas', fields: ['sensitiveRules'], find: 'sensitive areas sign-in payments personal data secrets database public api' },
  { id: 'savedChats', section: 'safety', title: 'Saved conversations', fields: ['keepTranscriptCopies', 'transcriptCopyDays'], find: 'conversation copies delete transcripts keep days forever retention' },
  { id: 'doneWorkFolders', section: 'safety', title: 'Finished work folders', fields: ['removeDoneWorktrees'], find: 'worktree worktrees remove clean up pull request merged closed' },
  { id: 'reset', section: 'safety', title: 'Reset app', fields: [], find: 'start fresh delete everything' },

  { id: 'toolboxViews', section: 'toolbox', title: 'Connections, skills and teams', fields: [], find: 'tools mcp servers slack github integrations workflows agents' },
  { id: 'pins', section: 'toolbox', title: 'Pinned skills', fields: ['pins', 'onOpen'], find: 'top bar run when the app opens routine' },
  { id: 'nearbySkills', section: 'toolbox', title: 'Skills from nearby folders', fields: ['nearbySkills'], find: 'parent child folders commands agents' },
  // Not saved from Settings: the switch runs `claude mcp` and main records the answer (shareFunes, funesOriginal).
  { id: 'memoryTool', section: 'toolbox', title: 'Memory tool shared between sessions', fields: [], find: 'funes share one per session memory' },
  { id: 'ownTerminal', section: 'toolbox', title: 'Use Signoff from your own terminal', fields: [], find: 'terminal integration claude sessions hooks' },
  { id: 'voiceCommands', section: 'toolbox', title: 'Siri & Shortcuts', fields: [], find: 'voice commands links' },
  { id: 'codeGraph', section: 'toolbox', title: 'Code graph', fields: [], find: 'graphify calls imports' },
  { id: 'flowDocs', section: 'toolbox', title: 'Flow docs', fields: ['flowDocs'], find: 'docs folder anchors generate verify' },
  { id: 'projectMap', section: 'toolbox', title: 'Project map (beta)', fields: ['betaGodMode'], find: 'map beta' },

  { id: 'customize', section: 'advanced', title: 'Customize Signoff', fields: ['coreSource', 'coreBaseRef'], find: 'source of your copy core base ref private build' },
  { id: 'extensions', section: 'advanced', title: 'Extensions & health', fields: [], find: 'add-ons language servers processes checks worktrees background' }
] as const satisfies readonly Row[]
export type RowId = (typeof ROWS)[number]['id']
export type SettingsRow = (typeof ROWS)[number]

// Stored settings with no row: the app keeps them itself. Each says who writes it.
export const KEPT_BY_APP: Record<string, string> = {
  docsByFolder: 'each project\'s flow docs folder, as you open it, choose one or have docs written',
  docsOffered: 'folders already offered flow docs (the offer banner)',
  tourDone: 'the walkthrough, when finished or skipped',
  tourStep: 'the walkthrough, as it moves',
  funesOriginal: 'the memory tool switch (Claude\'s toolbox), when it is shared',
  shareFunes: 'the memory tool switch (Claude\'s toolbox)',
  customizeSession: 'Customize Signoff, on first use'
}

// The row that edits a stored setting, or null when none does.
export const rowOf = (field: string): SettingsRow | null => ROWS.find((r) => (r.fields as readonly string[]).includes(field)) ?? null
// Stored settings that have neither a row nor an entry in KEPT_BY_APP: must stay empty (settings-sections.test).
export const unplaced = (fields: readonly string[]): string[] => fields.filter((f) => !rowOf(f) && !(f in KEPT_BY_APP))

// mac: left out counts as a Mac. macOnly rows are hidden elsewhere: voice typing and Siri have no counterpart there.
// windows: rows that work through tmux or a login shell's own script are hidden there.
export type Shown = { developer: boolean; mac?: boolean; windows?: boolean }
const MAC_ONLY: readonly string[] = ['voice', 'voiceCommands']
const NOT_ON_WINDOWS: readonly string[] = ['sessionHost', 'ownTerminal']
const sectionOf = (id: SectionId): (typeof SECTIONS)[number] => SECTIONS.find((s) => s.id === id)!
// A row is shown unless its section is developer-only and developer tools are off.
const shown = (r: SettingsRow, o: Shown): boolean => (o.developer || !sectionOf(r.section).developerOnly) && (o.mac !== false || !MAC_ONLY.includes(r.id)) && !(o.windows && NOT_ON_WINDOWS.includes(r.id))

export const sectionsFor = (o: Shown): (typeof SECTIONS)[number][] => SECTIONS.filter((s) => o.developer || !s.developerOnly)
export const rowsIn = (section: SectionId, o: Shown): SettingsRow[] => ROWS.filter((r) => r.section === section && shown(r, o))

// Search: every word typed must be in the row's title, its section's title or its find words.
export function searchRows(query: string, o: Shown): SettingsRow[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return []
  return ROWS.filter((r) => {
    const text = `${r.title} ${sectionOf(r.section).title} ${r.find}`.toLowerCase()
    return shown(r, o) && words.every((w) => text.includes(w))
  })
}
