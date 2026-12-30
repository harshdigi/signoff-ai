// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { join } from '../../shared/path'
import { readdirSync, readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'
import { parseCss } from '../../shared/css-tokens'
import { CHIP_ICON, statusChip, toolChip, type ChipKind, type SessionStatus } from '../../renderer/src/ide/session-list'
import { inTally, tally, TALLY_ORDER, tallyKind, tallyPick } from '../../renderer/src/ide/tally'
import { markSplit } from '../../renderer/src/ide/display'
import { noticeKind } from '../../renderer/src/ide/notice-stack'
import { elapsed, runningNow, workingSince } from '../../renderer/src/chat/working'
import { JUST_TALK_SAYS } from '../../renderer/src/chat/just-talk'
import { isDarkColour, TERM_TOKENS, xtermTheme } from '../../renderer/src/components/terminal-screen'

// SIGNOFF-61, Look part two: the pure parts behind the status bar's tally, the chips, the working strip, the display
// titles, notices and the terminal's colours; and the Sessions header (always grouped, one History button).
const src = (file: string): string => readFileSync(join(__dirname, '../../renderer/src', file), 'utf8')

type S = { id: string; parent_id: string | null; state: SessionStatus; activity: { status: SessionStatus } | null }
const s = (id: string, status: SessionStatus, parent_id: string | null = null): S => ({ id, parent_id, state: 'working', activity: { status } })
const SESSIONS = [s('a', 'waiting'), s('b', 'working'), s('c', 'starting'), s('d', 'done'), s('e', 'stuck'), s('f', 'crashed'), s('g', 'error'), s('h', 'idle')]

describe('the tally', () => {
  it('counts each session once, by its chip look; idle is not counted; kinds with none are left out', () => {
    expect(tally(SESSIONS, new Map())).toEqual([
      { kind: 'needs-you', n: 1, words: 'needs you' }, { kind: 'working', n: 2, words: 'working' }, { kind: 'done', n: 1, words: 'done' }, { kind: 'stuck', n: 3, words: 'stuck' }
    ])
    expect(tally([s('h', 'idle')], new Map())).toEqual([])
    expect(tally([], new Map())).toEqual([])
  })
  it('something waiting on you puts a session under needs you, whatever it is doing', () => {
    expect(tally(SESSIONS, new Map([['b', 2], ['d', 1]]))).toEqual([
      { kind: 'needs-you', n: 3, words: 'need you' }, { kind: 'working', n: 1, words: 'working' }, { kind: 'stuck', n: 3, words: 'stuck' }
    ])
    expect(tallyKind(s('b', 'working'), 1)).toBe('needs-you')
    expect(tallyKind(s('b', 'working'), 0)).toBe('working')
  })
  it('with no live status yet it goes by the stored state', () => {
    expect(tally([{ id: 'x', state: 'waiting', activity: null }, { id: 'y', state: 'done', activity: null }], new Map()).map((t) => t.kind)).toEqual(['needs-you', 'done'])
  })
  it('a click picks the sessions of that kind', () => {
    expect(inTally(SESSIONS, new Map(), 'stuck').map((x) => x.id)).toEqual(['e', 'f', 'g'])
    expect(inTally(SESSIONS, new Map([['h', 1]]), 'needs-you').map((x) => x.id)).toEqual(['a', 'h'])
  })
  it('the picked list stays grouped: each pick is shown with the sessions it sits under', () => {
    const tree = [s('lead', 'done'), s('kid', 'working', 'lead'), s('grandkid', 'working', 'kid'), s('other', 'done'), s('lost', 'working', 'gone')]
    const pick = tallyPick(tree, new Map(), 'working')
    expect(pick.picked).toBe(3)
    expect([...pick.ids].sort()).toEqual(['grandkid', 'kid', 'lead', 'lost'])
    expect(tallyPick(tree, new Map(), 'stuck')).toEqual({ ids: new Set(), picked: 0 })
    // A parent loop in bad data ends instead of spinning.
    expect(tallyPick([s('x', 'working', 'y'), s('y', 'working', 'x')], new Map(), 'working').picked).toBe(2)
  })
})

describe('one chip registry, reused', () => {
  const css = src('assets/ide.css')
  const LOOKS: ChipKind[] = ['needs-you', 'working', 'done', 'stuck', 'idle']
  it('the tally uses the session chips’ looks, in a fixed order, and each has its style', () => {
    expect([...TALLY_ORDER]).toEqual(['needs-you', 'working', 'done', 'stuck'])
    expect(TALLY_ORDER.filter((k) => !LOOKS.includes(k))).toEqual([])
    expect(TALLY_ORDER.filter((k) => !css.includes(`.tally-item.${k} {`))).toEqual([])
    // Each look has its own icon, and every one is drawn in ide/icons.tsx.
    expect(CHIP_ICON).toEqual({ 'needs-you': 'flag', working: 'more', done: 'check', stuck: 'alert', idle: 'pause' })
    expect(Object.values(CHIP_ICON).filter((name) => !new RegExp(`^\\s*${name}:`, 'm').test(src('ide/icons.tsx')))).toEqual([])
    expect(LOOKS.filter((k) => !css.includes(`.status-chip.${k} {`))).toEqual([])
  })
  it('a tool’s status maps onto the same five looks, each with its word', () => {
    expect(['connected', 'pending', 'needs-auth', 'failed'].map((x) => toolChip(x, 'Not checked'))).toEqual([
      { kind: 'done', word: 'Connected' }, { kind: 'working', word: 'Starting' }, { kind: 'idle', word: 'Not signed in' }, { kind: 'stuck', word: 'Failed' }
    ])
    expect(toolChip(undefined, 'Not checked')).toEqual({ kind: 'idle', word: 'Not checked' })
    expect(toolChip('timed-out', 'Not checked')).toEqual({ kind: 'stuck', word: 'Timed-out' })
  })
  it('session rows, the Needs you list, Tools and the tally all draw the one chip; no status dots are left', () => {
    expect(statusChip('waiting')).toEqual({ kind: 'needs-you', word: 'Needs you' })
    for (const file of ['ide/Sidebar.tsx', 'ide/Integrations.tsx']) {
      expect(src(file), file).toContain('<StatusChip chip=')
      expect(src(file), file).not.toContain('state-dot')
    }
    expect(src('App.tsx')).toContain('CHIP_ICON[t.kind]')
    expect(css).not.toContain('.state-dot')
    // The chip always carries an icon and a word.
    expect(src('ide/StatusChip.tsx')).toMatch(/<Icon name=\{CHIP_ICON\[chip\.kind\]\} \/><span className="status-word">\{chip\.word\}<\/span>/)
  })
})

describe('the Sessions header', () => {
  const sidebar = src('ide/Sidebar.tsx')
  it('has one action, History, with its word', () => {
    expect(sidebar).toContain(`<SideHead title="SESSIONS" actions={[{ icon: 'clock', text: 'History', title: 'History: resume an earlier conversation in this folder', onClick: resume }]} />`)
    expect(src('ide/SideHead.tsx')).toContain('<Icon name={a.icon} />{a.text}')
  })
  it('has no one-per-line view: no switch, no stored choice read, no flat path', () => {
    expect(sidebar).not.toMatch(/'flat'|'grouped'|setView\(|icon: 'list', title: 'Show every session|icon: 'tree'/)
    expect(sidebar).not.toContain(`localStorage.getItem('sessions-view')`)
    expect(sidebar).not.toContain(`localStorage.setItem('sessions-view'`)
    expect(src('ide/icons.tsx')).not.toMatch(/^\s*tree:/m)
  })
  it('New session is the one big button, in both layouts', () => {
    expect(src('App.tsx')).toContain(`{folder && view === 'sessions' && <button className="primary wide new-session-btn" data-tour="new-session"`)
    expect(sidebar).not.toContain(`tour: 'new-session'`)
  })
})

describe('the working strip', () => {
  it('shows the time as m:ss, then h:mm:ss', () => {
    expect([0, 42_000, 605_000, 3_723_000].map((ms) => elapsed(1000, 1000 + ms))).toEqual(['0:00', '0:42', '10:05', '1:02:03'])
    expect(elapsed(5000, 1000)).toBe('0:00') // a start in the future
  })
  it('names what runs: the live status line, else the newest step, else nothing', () => {
    expect(runningNow({ status: 'working', detail: 'Bash: npm test' }, 'Edit a.ts')).toBe('Bash: npm test')
    expect(runningNow({ status: 'waiting', detail: 'permission' }, 'Edit a.ts')).toBe('Edit a.ts')
    expect(runningNow({ status: 'working', detail: null }, null)).toBe(null)
    expect(runningNow(null, null)).toBe(null)
  })
  it('counts from the hooks’ start only while they report working', () => {
    expect(workingSince({ status: 'working', since: '2026-12-24T09:00:00.000Z' })).toBe(Date.parse('2026-12-24T09:00:00.000Z'))
    expect(workingSince({ status: 'waiting', since: '2026-12-24T09:00:00.000Z' })).toBe(null)
    expect(workingSince({ status: 'working', since: 'nonsense' })).toBe(null)
    expect(workingSince(null)).toBe(null)
  })
})

describe('display titles', () => {
  it('put the named words under the swipe, else the last word', () => {
    expect(markSplit('Nothing needs your sign-off', 'sign-off')).toEqual(['Nothing needs your ', 'sign-off', ''])
    expect(markSplit('Start something worth signing.', 'worth signing.')).toEqual(['Start something ', 'worth signing.', ''])
    expect(markSplit('Nothing found', 'Nothing')).toEqual(['', 'Nothing', ' found'])
    expect(markSplit('Pick a project')).toEqual(['Pick a ', 'project', ''])
    expect(markSplit('Setup')).toEqual(['', 'Setup', ''])
    expect(markSplit('You are set', 'missing')).toEqual(['You are ', 'set', ''])
  })
})

describe('notices', () => {
  it('know their kind from the key main gives them', () => {
    expect(['decision:ABC-1/2', 'review:R-1', 'approval:9', 'waiting:s1:5'].map(noticeKind)).toEqual(Array(4).fill('needs-you'))
    expect(['stuck:s1:5', 'crashed:s1:5'].map(noticeKind)).toEqual(['stuck', 'stuck'])
    expect(noticeKind('done:s1:5')).toBe('done')
  })
  it('each kind is drawn with an icon and a word', () => {
    const view = src('ide/NoticeStack.tsx')
    expect(view).toContain(`const KIND_ICON: Record<NoticeKind, 'pen' | 'alert' | 'check'> = { 'needs-you': 'pen', stuck: 'alert', done: 'check' }`)
    expect(view).toContain(`const KIND_WORD: Record<NoticeKind, string> = { 'needs-you': 'Needs you', stuck: 'Stuck', done: 'Done' }`)
  })
})

describe('the terminal’s colours', () => {
  it('come from the tokens; black is the dark end of each theme', () => {
    const token = (name: string): string => `<${name}>`
    const dark = xtermTheme(token, true)
    expect(dark).toMatchObject({ background: '<--well>', foreground: '<--ink>', cursor: '<--ink>', selectionBackground: '<--sel>', red: '<--bad>', green: '<--ok>', yellow: '<--brand-ink>', blue: '<--accent>', white: '<--ink-2>', brightBlack: '<--quiet>', brightWhite: '<--ink>' })
    expect(dark.black).toBe('<--well>')
    expect(xtermTheme(token, false).black).toBe('<--ink>')
    expect(Object.keys(dark).length).toBe(Object.keys(TERM_TOKENS).length + 1)
  })
  it('tells a dark surface from a light one, as the page computes it', () => {
    expect(isDarkColour('rgb(24, 24, 24)')).toBe(true)
    expect(isDarkColour('rgb(248, 248, 248)')).toBe(false)
    expect(isDarkColour('rgba(31 31 31 / 1)')).toBe(true)
    expect(isDarkColour('color(srgb 1 1 1)')).toBe(true) // not readable: dark, the app's first theme
  })
})

// Looks change corners, density, the rail, the dock and the "needs you" shape through rules in looks.css that name
// the app's own classes. A class renamed or dropped in the window code would make that part of a look stop applying
// without any error, so every class looks.css names must still be written in the window's code.
describe('looks.css', () => {
  const root = join(__dirname, '../../renderer/src')
  const files = (dir: string): string[] => readdirSync(join(root, dir), { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? files(join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [join(dir, e.name)] : [])
  // Class names live in string literals ('card open', "side-item", `stamp ${kind}`): only those are searched.
  const strings = files('.').flatMap((f) => src(f).match(/'[^'\n]*'|"[^"\n]*"|`[^`]*`/g) ?? []).join('\n')
  const inCode = (name: string): boolean => new RegExp(`(?<![\\w-])${name}(?![\\w-])`).test(strings)
  const classesOf = (selector: string): string[] => [...selector.matchAll(/\.([A-Za-z][\w-]*)/g)].map((m) => m[1])
  const rules = parseCss('looks.css', src('assets/looks.css'))

  // Classes no window code writes today, styled only by the app's own stylesheets. Kept short and by name: a class
  // must be in the window code, or be listed here and still be in main.css or ide.css.
  const ONLY_STYLED = ['ev']
  it('every class a selector names is one the window code still writes', () => {
    const named = [...new Set(rules.flatMap((r) => classesOf(r.selector)))]
    expect(named.length).toBeGreaterThan(80)
    expect(named.filter((c) => !inCode(c))).toEqual(ONLY_STYLED)
    const styled = new Set(['main.css', 'ide.css'].flatMap((f) => parseCss(f, src(`assets/${f}`)).flatMap((r) => classesOf(r.selector))))
    expect(ONLY_STYLED.filter((c) => !styled.has(c))).toEqual([])
    // The check itself: a class nothing writes is caught, and so is one that only looks like another.
    expect(['card', 'chat-waiting', 'status-chip', 'needs-you', 'composer-box', 'tally-item', 'flag'].filter((c) => !inCode(c))).toEqual([])
    expect(['card-gone', 'chat-waiting-old', 'composer-textarea'].filter(inCode)).toEqual([])
  })
  it('a look’s choices reach the parts look part two restyled', () => {
    const choice = (attr: string): string => rules.filter((r) => r.selector.includes(`[data-look-${attr}`)).map((r) => r.selector).join(' | ')
    // Corners: the chat box is .composer-box now; its textarea has no edge to round.
    expect(choice('corners')).toContain('.composer-box')
    expect(choice('corners')).not.toContain('.composer textarea')
    for (const part of ['.card', '.ccard', '.card .opt', '.need-notice', '.tour-card', '.working-strip', '.side-head .head-act', '.flag']) expect(choice('corners'), part).toContain(part)
    // Density: the flag's pull-back follows the tighter card; rows, the chat box and the status bar tighten too.
    for (const part of ['.flag', '.session-row', '.composer-box', '.status']) expect(choice('density'), part).toContain(part)
    // The "needs you" shape: a session's chip, the tally's item and the flag on a card.
    for (const part of ['.status-chip.needs-you', '.tally-item.needs-you', '.flag']) expect(choice('accent'), part).toContain(part)
    expect(choice('dock')).toContain('.chat .chat-waiting')
  })
})

// The end of the Sessions list: matching quiet lines, not links in two styles, and never the whole of a long list.
describe('the end of the Sessions list', () => {
  const list = src('ide/Sidebar.tsx')
  it('draws both folded lines the same way', () => {
    expect(list.match(/<FootFold /g)).toHaveLength(2)
    expect(list).not.toMatch(/removed-toggle|loose-tickets/)
  })
  it('shows a few removed sessions first, and offers Delete all only while no name is typed', () => {
    expect(list).toContain('(allRemoved ? removedShown : removedShown.slice(0, REMOVED_FIRST))')
    expect(list).toContain('{!typed && removed.length > 1 && <ConfirmAct label={`Delete all')
  })
})

// "Just talk for now": a whole line with a sentence took too much room, so it is a chip in the row of controls.
describe('the Just talk chip', () => {
  const view = src('chat/JustTalkToggle.tsx')
  it('says what it changes in its tooltip, in both states', () => {
    for (const line of Object.values(JUST_TALK_SAYS)) expect(line).toMatch(/no files.*no questions/)
    expect(JUST_TALK_SAYS.off).toMatch(/^Turn on /)
    expect(JUST_TALK_SAYS.on).toMatch(/Turn off /)
    expect(view).toContain('title={on ? JUST_TALK_SAYS.on : JUST_TALK_SAYS.off}')
  })
  it('is one switch button in the controls row, not a line of its own', () => {
    expect(view).toContain(`<button type="button" role="switch" aria-checked={on} className={'just-talk' + (on ? ' on' : '')}`)
    expect(view).not.toContain('composer-line')
    const panel = src('chat/ChatPanel.tsx')
    expect(panel.indexOf('<JustTalkToggle')).toBeGreaterThan(panel.indexOf('className="composer-bar"'))
    const css = src('assets/ide.css')
    expect(css).toContain('.composer-bar button.just-talk.on, .composer-bar button.just-talk.on:hover:not(:disabled) {')
    expect(css).not.toContain('.just-talk-line')
  })
})

