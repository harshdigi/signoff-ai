// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { describe, expect, it } from 'vitest'
import { DEFAULTS } from '../settings'
import { KEPT_BY_APP, ROWS, rowOf, rowsIn, searchRows, SECTIONS, sectionsFor, unplaced } from '../../renderer/src/ide/settings-sections'
import { appHealth, healthLine, mb } from '../../renderer/src/ide/app-health'
import { tmuxNote } from '../../renderer/src/ide/setup-copy'

// SIGNOFF-60: Settings in sections (seven since Look, SIGNOFF-61), the developer-only parts, App health, and the first-run setup words.
const everyone = { developer: false }
const dev = { developer: true }

describe('Settings sections', () => {
  it('are the seven, in order; Advanced is the only developer-only one', () => {
    expect(SECTIONS.map((s) => s.title)).toEqual(['General', 'Look', 'Working with Claude', 'Tickets & branches', 'Safety', "Claude's toolbox", 'Advanced'])
    expect(SECTIONS.filter((s) => s.developerOnly).map((s) => s.id)).toEqual(['advanced'])
  })
  // Fails when a setting is added to main/settings.ts without a row here (or a line in KEPT_BY_APP saying who keeps it).
  it('every stored setting has a row in a section, or is kept by the app itself', () => {
    expect(unplaced(Object.keys(DEFAULTS))).toEqual([])
    expect(unplaced([...Object.keys(DEFAULTS), 'aNewSetting'])).toEqual(['aNewSetting'])
  })
  it('no setting sits in two rows, and none is both in a row and kept by the app', () => {
    const fields = ROWS.flatMap((r) => r.fields as readonly string[])
    expect(new Set(fields).size).toBe(fields.length)
    expect(fields.filter((f) => f in KEPT_BY_APP)).toEqual([])
  })
  it('every row is in one of the sections, with a title', () => {
    const ids = SECTIONS.map((s) => s.id as string)
    for (const r of ROWS) expect(ids.includes(r.section) && r.title.length > 0, r.id).toBe(true)
    expect(new Set(ROWS.map((r) => r.id)).size).toBe(ROWS.length)
  })
  it('places each setting where the plan says', () => {
    const where = (f: string): string | undefined => rowOf(f)?.section
    expect(['layout', 'showNeedNotices', 'speechLocale', 'speechAutoSend', 'keepSessionsOnQuit', 'sessionHost'].map(where)).toEqual(Array(6).fill('general'))
    expect(['look', 'fileIcons'].map(where)).toEqual(['look', 'look'])
    // SIGNOFF-63: languages and file types are for everyone, in General (one row that opens the Languages page).
    expect(['fileTypes', 'languageServersOff', 'languageServerChoice'].map((f) => rowOf(f)?.id)).toEqual(Array(3).fill('languages'))
    expect(where('fileTypes')).toBe('general')
    expect(['profile', 'autonomy', 'defaultMode', 'discuss', 'preferences', 'defaultEngine', 'autoHandoff', 'handoffAt', 'idleSuspendMinutes', 'tidyDecisions', 'confirmBeforeSignOff'].map(where)).toEqual(Array(11).fill('claude'))
    expect(['askTicket', 'branching', 'branchTemplate'].map(where)).toEqual(Array(3).fill('tickets'))
    expect(['sensitiveRules', 'keepTranscriptCopies', 'removeDoneWorktrees'].map(where)).toEqual(Array(3).fill('safety'))
    expect(['pins', 'onOpen', 'nearbySkills', 'flowDocs', 'betaGodMode'].map(where)).toEqual(Array(5).fill('toolbox'))
    expect(['coreSource', 'coreBaseRef'].map(where)).toEqual(Array(2).fill('advanced'))
  })
  // SIGNOFF-62/D4: the switch for the status line that records Claude Code's own cost estimate and plan limits.
  it('has "Cost and plan use" in Working with Claude, found by what it records', () => {
    expect(rowOf('recordClaudeUsage')).toMatchObject({ id: 'costRecording', section: 'claude', title: 'Cost and plan use' })
    expect([searchRows('cost', everyone), searchRows('plan use', everyone), searchRows('status line', everyone), searchRows('weekly limits', everyone)].map((rows) => rows.map((r) => r.id))).toEqual(Array(4).fill(['costRecording']))
  })
  it('hides Advanced and its rows unless developer mode is on', () => {
    expect(sectionsFor(everyone).map((s) => s.id)).toEqual(['general', 'look', 'claude', 'tickets', 'safety', 'toolbox'])
    expect(sectionsFor(dev).map((s) => s.id)).toContain('advanced')
    expect(rowsIn('advanced', everyone)).toEqual([])
    expect(rowsIn('advanced', dev).map((r) => r.id)).toEqual(['customize', 'extensions'])
    expect(rowsIn('general', everyone).map((r) => r.id)).toContain('health')
    // Built-in language help and file icons are not developer tools.
    expect([rowsIn('general', everyone).map((r) => r.id).includes('languages'), rowsIn('look', everyone).map((r) => r.id)]).toEqual([true, ['look', 'fileIcons']])
  })
  it('shows the developer switch to everyone, in General; it is not a stored setting', () => {
    expect(rowsIn('general', everyone).map((r) => r.id)).toContain('developerMode')
    expect(ROWS.find((r) => r.id === 'developerMode')).toMatchObject({ title: 'Developer tools', fields: [] })
    expect(Object.keys(DEFAULTS)).not.toContain('developerMode')
  })
  it('search finds a row by its title, its old name or its section; developer-only rows only in developer mode', () => {
    expect(searchRows('voice', everyone).map((r) => r.id)).toEqual(['voice', 'voiceCommands'])
    expect(searchRows('autonomy', everyone).map((r) => r.id)).toEqual(['asks'])
    expect(searchRows('TRUST folder', everyone).map((r) => r.id)).toEqual(['trusted'])
    expect(searchRows('tickets branches', everyone).map((r) => r.id)).toEqual(['ticketAsk', 'branching', 'issueIntake'])
    expect(searchRows('issue label', everyone).map((r) => r.id)).toEqual(['issueIntake'])
    expect(searchRows('add-ons', everyone).map((r) => r.id)).toEqual(['developerMode'])
    expect(searchRows('add-ons', dev).map((r) => r.id)).toEqual(['developerMode', 'extensions'])
    expect(searchRows('   ', dev)).toEqual([])
    expect(searchRows('no such thing', dev)).toEqual([])
    expect([searchRows('language servers', everyone).map((r) => r.id), searchRows('file types', everyone).map((r) => r.id), searchRows('icons', everyone).map((r) => r.id)]).toEqual([['languages'], ['languages'], ['fileIcons']])
  })
  it('keeps internal names out of the titles everyone sees', () => {
    const seen = ROWS.filter((r) => r.section !== 'advanced').map((r) => r.title).join(' | ')
    for (const word of ['funes', 'tmux', 'process.spawn', 'Core base ref', 'God mode', 'MCP', 'Autonomy']) expect(seen, word).not.toContain(word)
  })
})

describe('App health', () => {
  const procs = [
    { kind: 'app', cpu: 1.2, memMB: 300 }, { kind: 'session', cpu: 4.4, memMB: 600 }, { kind: 'session', cpu: 0, memMB: 500 },
    { kind: 'tool', cpu: 0.6, memMB: 124 }
  ]
  it('sums CPU and memory and counts sessions', () => {
    expect(appHealth(procs)).toEqual({ cpu: 6, memMB: 1524, sessions: 2 })
    expect(healthLine(appHealth(procs))).toBe('CPU 6% · 1.5 GB of memory · 2 sessions running')
  })
  it('reads well with one session and with none', () => {
    expect(healthLine(appHealth(procs.slice(0, 2)))).toBe('CPU 6% · 900 MB of memory · 1 session running')
    expect(healthLine(appHealth([]))).toBe('CPU 0% · 0 MB of memory · no sessions running')
    expect([512, 1024, 2560].map(mb)).toEqual(['512 MB', '1.0 GB', '2.5 GB'])
  })
})

describe('first-run setup: the session engine step', () => {
  it('on a Mac without Homebrew, says what happens in order, including the password prompt', () => {
    const { why, steps } = tmuxNote('darwin', false)
    expect(why).toContain('Chats cannot start without it')
    expect(steps).toHaveLength(3)
    expect(steps[0]).toContain('Homebrew')
    expect(steps[1]).toContain('Mac password')
    expect(steps[1]).toContain('Nothing shows while you type')
    expect(steps[2]).toContain('installs tmux')
  })
  it('with Homebrew it is one command; elsewhere it points to the guide', () => {
    expect(tmuxNote('darwin', true).steps.join(' ')).toContain('brew install tmux')
    expect(tmuxNote('darwin', true).steps.join(' ')).not.toContain('password')
    expect(tmuxNote('linux', false).steps.join(' ')).toContain('sudo apt install tmux')
  })
})
