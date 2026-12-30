// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { join } from '../../shared/path'
import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'
import { declared, pairContrast, parseCss, themeTokens, THEMES } from '../../shared/css-tokens'
import { CHIP_SHORTS, chipCard, chipLabel, chipText, chipTitle, fitShort, panelOf, STATE_CHIP, waitsLine, type ChipShort, type JobState, type JobStrip } from '../../renderer/src/ide/job-view'

// The job chip in a session's tab row, and the panel it opens (SIGNOFF-62): what they say for a job, in every state.
// Pure: the job is what main answers job:get with (job-watch.test.ts has that side, on a real store).
const NAMES = ['Requirement', 'Build', 'Gate', 'Review', 'Verify', 'Result']
// A Feature job at stage `at` (1 to 6); 7: every stage done; 0: none is current.
const job = (state: JobState, at: number, more: Partial<JobStrip> = {}): JobStrip => ({
  id: 'ABC-12/J1', ticket: 'ABC-12', setup: 'Feature', state, lead: { session: 'lead', name: 'Gift cards' },
  stages: NAMES.map((name, i) => ({ id: name.toLowerCase(), name, needs: `What ${name} needs.`, status: i + 1 < at || at === 7 ? 'done' : i + 1 === at ? 'current' : 'to come' })),
  waits: null, notRunning: [], risk: [], lenses: ['code'], ...more
})
const onTeam = { on: 'the implementer', lines: ['The checks have not run on "API" yet.'], card: null }
const onYou = { on: 'you', lines: ['The gate card ABC-12/D5 waits for your approval: the checks for the repo of "API".'], card: 'ABC-12/D5' }
const onApp = { on: 'the app', lines: ['The gate on "API" is not known.', 'The gate on "Page" is not known.'], card: null }
const STATES: Record<JobState, JobStrip> = {
  running: job('running', 3, { waits: onTeam }),
  waiting_for_you: job('waiting_for_you', 3, { waits: onYou }),
  blocked: job('blocked', 3, { waits: onApp }),
  paused: job('paused', 3, { waits: onTeam, notRunning: [{ session: 'api', name: 'API' }, { session: 'page', name: 'Page' }] }),
  done: job('done', 7),
  stopped: job('stopped', 3)
}
const forms = (j: JobStrip): string[] => CHIP_SHORTS.map((short) => chipText(j, short))

describe('the job chip', () => {
  it('running: the setup, how far it is and where, at each of the six stages', () => {
    expect(NAMES.map((_, i) => chipText(job('running', i + 1, { waits: onTeam }), 0))).toEqual([
      'Feature · 1 of 6 · Requirement', 'Feature · 2 of 6 · Build', 'Feature · 3 of 6 · Gate', 'Feature · 4 of 6 · Review', 'Feature · 5 of 6 · Verify', 'Feature · 6 of 6 · Result'
    ])
  })

  it('each state has its words: waiting for you and blocked are said, done, stopped and paused stand in for the stage', () => {
    expect(Object.fromEntries(Object.entries(STATES).map(([k, j]) => [k, chipText(j, 0)]))).toEqual({
      running: 'Feature · 3 of 6 · Gate',
      waiting_for_you: 'Feature · 3 of 6 · Gate · waits for you',
      blocked: 'Feature · 3 of 6 · Gate · blocked',
      paused: 'Feature · Paused',
      done: 'Feature · Done',
      stopped: 'Feature · Stopped'
    })
    // A job whose setup lost its stages has no current stage: it says its state.
    expect(chipText(job('blocked', 0, { stages: [] }), 0)).toBe('Feature · Blocked')
  })

  it('each state has a look and an icon of its own kind, never colour alone', () => {
    expect(STATE_CHIP).toEqual({
      running: { word: 'Running', kind: 'working', icon: 'more' },
      waiting_for_you: { word: 'Waits for you', kind: 'needs-you', icon: 'flag' },
      blocked: { word: 'Blocked', kind: 'stuck', icon: 'alert' },
      paused: { word: 'Paused', kind: 'idle', icon: 'pause' },
      done: { word: 'Done', kind: 'done', icon: 'check' },
      stopped: { word: 'Stopped', kind: 'idle', icon: 'stop' }
    })
    // Two states that share a look differ in icon and word.
    const said = Object.values(STATE_CHIP).map((c) => `${c.kind} ${c.icon} ${c.word}`)
    expect(new Set(said).size).toBe(said.length)
    expect(new Set(Object.values(STATE_CHIP).map((c) => c.icon)).size).toBe(6)
    // Every look has its rule, every icon is drawn.
    const css = readFileSync(join(__dirname, '../../renderer/src/assets/ide.css'), 'utf8')
    const icons = readFileSync(join(__dirname, '../../renderer/src/ide/icons.tsx'), 'utf8')
    expect(Object.values(STATE_CHIP).filter((c) => !css.includes(`.status-chip.${c.kind} {`) || !icons.includes(`\n  ${c.icon}: <`)).map((c) => c.word)).toEqual([])
  })

  it('a narrow row drops the setup\'s name, then the stage\'s name, then the note, then every word (the icon stays)', () => {
    expect(forms(STATES.running)).toEqual(['Feature · 3 of 6 · Gate', '3 of 6 · Gate', '3 of 6', '3 of 6', ''])
    expect(forms(STATES.waiting_for_you)).toEqual(['Feature · 3 of 6 · Gate · waits for you', '3 of 6 · Gate · waits for you', '3 of 6 · waits for you', '3 of 6', ''])
    expect(forms(STATES.blocked)).toEqual(['Feature · 3 of 6 · Gate · blocked', '3 of 6 · Gate · blocked', '3 of 6 · blocked', '3 of 6', ''])
    expect(forms(STATES.paused)).toEqual(['Feature · Paused', 'Paused', 'Paused', 'Paused', ''])
    expect(forms(STATES.done)).toEqual(['Feature · Done', 'Done', 'Done', 'Done', ''])
    expect(forms(STATES.stopped)).toEqual(['Feature · Stopped', 'Stopped', 'Stopped', 'Stopped', ''])
  })

  it('shows the longest form that adds no line to the tab row', () => {
    // The row is one line (33) while the form fits, two (60) once it does not.
    const row = (fits: ChipShort) => (short: ChipShort): number => (short >= fits ? 33 : 60)
    expect(CHIP_SHORTS.map((fits) => fitShort(row(fits)))).toEqual([0, 1, 2, 3, 4])
    // A row that is two lines whatever the chip says (the tabs alone fill it): the whole text stays.
    expect(fitShort(() => 60)).toBe(0)
    // Never a form that adds a line the shortest would not.
    expect(fitShort((short) => (short === 4 ? 60 : 87))).toBe(4)
  })

  it('a click opens the card only while it waits for you; in every other state it opens the panel', () => {
    expect(Object.fromEntries(Object.entries(STATES).map(([k, j]) => [k, chipCard(j)]))).toEqual({ running: null, waiting_for_you: 'ABC-12/D5', blocked: null, paused: null, done: null, stopped: null })
    // A card named while the job does not wait for you is not what the click opens.
    expect(chipCard(job('running', 3, { waits: { ...onTeam, card: 'ABC-12/D2' } }))).toBe(null)
    // Waiting for you with no card to open: the panel.
    expect(chipCard(job('waiting_for_you', 3, { waits: { ...onYou, card: null } }))).toBe(null)
    expect(chipCard(job('waiting_for_you', 3))).toBe(null)
  })

  it('names itself for a screen reader with the whole text, whatever the row shows', () => {
    expect([chipLabel(STATES.waiting_for_you), chipLabel(STATES.running), chipLabel(STATES.done)]).toEqual([
      'Job: Feature, 3 of 6, Gate, waits for you. Open the card ABC-12/D5', 'Job: Feature, 3 of 6, Gate. Show the stages', 'Job: Feature, Done. Show the stages'
    ])
  })

  it('its tooltip has the whole text, the job\'s id and the one line', () => {
    expect([chipTitle(STATES.running), chipTitle(STATES.done), chipTitle(job('running', 3))]).toEqual([
      'Feature · 3 of 6 · Gate. ABC-12/J1. Waits on the implementer: The checks have not run on "API" yet.', 'Feature · Done. ABC-12/J1. You accepted the result.', 'Feature · 3 of 6 · Gate. ABC-12/J1.'
    ])
  })

  it('the one line: what it waits for and on whom', () => {
    expect(Object.fromEntries(Object.entries(STATES).map(([k, j]) => [k, waitsLine(j)]))).toEqual({
      running: 'Waits on the implementer: The checks have not run on "API" yet.',
      waiting_for_you: 'Waits on you: The gate card ABC-12/D5 waits for your approval: the checks for the repo of "API".',
      blocked: 'Waits on the app: The gate on "API" is not known. (and 1 more)',
      paused: 'Paused: sessions not running (API, Page). Nothing restarts by itself. Waits on the implementer: The checks have not run on "API" yet.',
      done: 'You accepted the result.',
      stopped: 'Nothing moves. A session can lead the setup again; the job then picks up from what is recorded.'
    })
  })

  it('the idle look (paused, stopped) reads at 4.5:1 on its own fill, in both themes', () => {
    const assets = join(__dirname, '../../renderer/src/assets')
    const rules = ['main.css', 'ide.css'].flatMap((f) => parseCss(f, readFileSync(join(assets, f), 'utf8')))
    const tokens = themeTokens(rules)
    const [fill, text] = [declared(rules, '.status-chip.job-chip.idle', 'background'), declared(rules, '.status-chip.job-chip.idle', 'color')]
    expect([fill, text]).toEqual(['var(--panel)', 'var(--quiet)'])
    for (const theme of THEMES) expect(pairContrast(tokens[theme], fill!, text!), theme).toBeGreaterThanOrEqual(4.5)
  })
})

describe('the job chip\'s panel', () => {
  const stageWords = (j: JobStrip): string[] => panelOf(j).stages.map((st) => `${st.n}. ${st.name}: ${st.word}`)
  it('the head: the setup, the job\'s id, who leads it, the state', () => {
    const p = panelOf(STATES.running)
    expect([p.setup, p.id, p.lead, p.state]).toEqual(['Feature', 'ABC-12/J1', 'Led by Gift cards', { word: 'Running', kind: 'working', icon: 'more' }])
  })

  it('the stages top to bottom: done, the current one with the job\'s state, to come', () => {
    expect(stageWords(STATES.running)).toEqual(['1. Requirement: Done', '2. Build: Done', '3. Gate: Running', '4. Review: To come', '5. Verify: To come', '6. Result: To come'])
    expect(Object.fromEntries(Object.entries(STATES).map(([k, j]) => [k, stageWords(j)[2]]))).toEqual({
      running: '3. Gate: Running', waiting_for_you: '3. Gate: Waits for you', blocked: '3. Gate: Blocked', paused: '3. Gate: Paused', done: '3. Gate: Done', stopped: '3. Gate: Stopped'
    })
    expect(stageWords(STATES.done)).toEqual(NAMES.map((name, i) => `${i + 1}. ${name}: Done`))
    // The word comes with a look and an icon; a stage to come is plain.
    expect(panelOf(STATES.blocked).stages.map((st) => st.chip?.kind ?? null)).toEqual(['done', 'done', 'stuck', null, null, null])
    expect(panelOf(STATES.running).stages[2]).toEqual({ n: 3, name: 'Gate', needs: 'What Gate needs.', status: 'current', chip: STATE_CHIP.running, word: 'Running' })
  })

  it('what it waits for and on whom, the card, and what you can do, for each state', () => {
    const lines = (j: JobStrip): unknown => { const p = panelOf(j); return { paused: p.paused, waits: p.waits, missing: p.missing, card: p.card, canStop: p.canStop, canResume: p.canResume } }
    expect(Object.fromEntries(Object.entries(STATES).map(([k, j]) => [k, lines(j)]))).toEqual({
      running: { paused: null, waits: 'Waits on the implementer: The checks have not run on "API" yet.', missing: [], card: null, canStop: true, canResume: false },
      waiting_for_you: { paused: null, waits: 'Waits on you: The gate card ABC-12/D5 waits for your approval: the checks for the repo of "API".', missing: [], card: 'ABC-12/D5', canStop: true, canResume: false },
      // More than one missing thing: each on its own line under the sentence.
      blocked: { paused: null, waits: 'Waits on the app:', missing: ['The gate on "API" is not known.', 'The gate on "Page" is not known.'], card: null, canStop: true, canResume: false },
      paused: { paused: 'Paused: sessions not running (API, Page). Nothing restarts by itself.', waits: 'Waits on the implementer: The checks have not run on "API" yet.', missing: [], card: null, canStop: true, canResume: true },
      done: { paused: null, waits: 'You accepted the result.', missing: [], card: null, canStop: false, canResume: false },
      stopped: { paused: null, waits: 'Nothing moves. A session can lead the setup again; the job then picks up from what is recorded.', missing: [], card: null, canStop: false, canResume: false }
    })
    // Nothing to wait for and not ended (not a state main sends today): no line, and Stop is still there.
    expect(lines(job('running', 3))).toEqual({ paused: null, waits: null, missing: [], card: null, canStop: true, canResume: false })
  })

  it('risk areas and review lenses, when there are any', () => {
    expect([panelOf(STATES.running).risk, panelOf(STATES.running).lenses]).toEqual([null, 'Review lenses: code'])
    const risky = panelOf(job('running', 4, { risk: ['Payments and money', 'Database changes'], lenses: ['code', 'security', 'data'] }))
    expect([risky.risk, risky.lenses]).toEqual(['Risk: Payments and money, Database changes', 'Review lenses: code, security, data'])
    expect(panelOf(job('running', 4, { lenses: [] })).lenses).toBe(null)
  })
})
