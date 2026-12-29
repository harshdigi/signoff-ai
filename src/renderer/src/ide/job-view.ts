// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import type { BoardState, Session } from '../board/types'
import { CHIP_ICON, type ChipKind } from './session-list'

// A factory job as the window sees it (SIGNOFF-62, step 3). Types mirror JobStrip in src/shared/jobs.ts (the renderer
// can't import code that reads the store); the name is from the strip the chip replaced. The main process works the
// stage out; nothing here decides one.
// Plain module (tests use it): the hook that asks main is in use-job.ts.
export type StageStatus = 'done' | 'current' | 'to come'
export type JobState = 'running' | 'waiting_for_you' | 'blocked' | 'done' | 'stopped' | 'paused'
export type JobStrip = {
  id: string; ticket: string; setup: string; state: JobState
  lead: { session: string; name: string }
  stages: { id: string; name: string; needs: string; status: StageStatus }[]
  waits: { on: string; lines: string[]; card: string | null } | null
  notRunning: { session: string; name: string }[]
  risk: string[]; lenses: string[]
}

// The job's state: its word, and the status chip look and icon that say it (ide.css .status-chip, ide/icons.tsx).
// Never colour alone. Paused and Stopped share Idle's quiet look; each has its own icon and word.
export type StateChip = { word: string; kind: ChipKind; icon: 'more' | 'flag' | 'alert' | 'pause' | 'check' | 'stop' }
export const STATE_CHIP: Record<JobState, StateChip> = {
  running: { word: 'Running', kind: 'working', icon: CHIP_ICON.working }, waiting_for_you: { word: 'Waits for you', kind: 'needs-you', icon: CHIP_ICON['needs-you'] },
  blocked: { word: 'Blocked', kind: 'stuck', icon: CHIP_ICON.stuck }, paused: { word: 'Paused', kind: 'idle', icon: CHIP_ICON.idle },
  done: { word: 'Done', kind: 'done', icon: CHIP_ICON.done }, stopped: { word: 'Stopped', kind: 'idle', icon: 'stop' }
}

// ---- the chip (a session's tab row) ---------------------------------------------------------------------------
// The chip's words: the setup, how far the job is, where, and a note when it waits for you or is blocked.
// - Done, Stopped and Paused say the state in place of the stage ("Feature · Done").
// - A job with no current stage (its setup lost its stages) says its state the same way.
// short: what a narrow tab row drops, in this order: 1 the setup's name, 2 the stage's name, 3 the note, 4 every
// word (the icon and the look still say the state; the tooltip and the screen reader's name keep the words).
export type ChipShort = 0 | 1 | 2 | 3 | 4
export const CHIP_SHORTS: readonly ChipShort[] = [0, 1, 2, 3, 4]
const SHORTEST: ChipShort = 4
export function chipText(j: JobStrip, short: ChipShort): string {
  if (short === SHORTEST) return ''
  const word = STATE_CHIP[j.state].word
  const at = j.stages.findIndex((st) => st.status === 'current')
  const setup = short < 1 ? [j.setup] : []
  if (at < 0 || j.state === 'paused' || j.state === 'done' || j.state === 'stopped') return [...setup, word].join(' · ')
  const noted = j.state === 'waiting_for_you' || j.state === 'blocked'
  return [...setup, `${at + 1} of ${j.stages.length}`, ...(short < 2 ? [j.stages[at].name] : []), ...(noted && short < 3 ? [word.toLowerCase()] : [])].join(' · ')
}
// The longest form that adds no line to the tab row. rowHeight: the row's height with that form shown.
export function fitShort(rowHeight: (short: ChipShort) => number): ChipShort {
  const least = rowHeight(SHORTEST)
  for (const short of CHIP_SHORTS) if (rowHeight(short) <= least) return short
  return SHORTEST
}
// The card a click on the chip opens: only while the job waits for you. null: the click opens the panel.
export const chipCard = (j: JobStrip): string | null => (j.state === 'waiting_for_you' ? j.waits?.card ?? null : null)
// The chip for a screen reader: the whole text whatever the row shows, and what a click does.
export const chipLabel = (j: JobStrip): string => `Job: ${chipText(j, 0).split(' · ').join(', ')}. ${chipCard(j) ? `Open the card ${chipCard(j)}` : 'Show the stages'}`

// The chip's tooltip: its whole text (the row may show less), the job's id, and the one line below.
export const chipTitle = (j: JobStrip): string => `${chipText(j, 0)}. ${j.id}. ${waitsLine(j)}`.trim()

// The one line: what the job waits for and on whom.
export function waitsLine(j: JobStrip): string {
  if (j.state === 'done') return 'You accepted the result.'
  if (j.state === 'stopped') return 'Nothing moves. A session can lead the setup again; the job then picks up from what is recorded.'
  const more = j.waits && j.waits.lines.length > 1 ? ` (and ${j.waits.lines.length - 1} more)` : ''
  const waits = j.waits ? `Waits on ${j.waits.on}: ${j.waits.lines[0]}${more}` : ''
  if (j.state === 'paused') return `${pausedLine(j)} ${waits}`.trim()
  return waits
}
const pausedLine = (j: JobStrip): string => `Paused: sessions not running (${j.notRunning.map((s) => s.name).join(', ')}). Nothing restarts by itself.`

// ---- the panel the chip opens -------------------------------------------------------------------------------------
// Everything about the job, top to bottom. Plain lines: JobChip.tsx only lays them out.
// - stages: a done stage and the current one carry a chip (the current one says the job's state); null: still to come.
// - waits: what it waits for and on whom. One missing thing reads as one line; more are listed under it.
// - lenses: what the review looks through; the risk areas pick them.
export type PanelStage = { n: number; name: string; needs: string; status: StageStatus; chip: StateChip | null; word: string }
export type JobPanel = {
  setup: string; id: string; lead: string; state: StateChip
  stages: PanelStage[]
  paused: string | null
  waits: string | null; missing: string[]
  card: string | null
  risk: string | null; lenses: string | null
  canStop: boolean; canResume: boolean
}
const TO_COME = 'To come'
export function panelOf(j: JobStrip): JobPanel {
  const ended = j.state === 'done' || j.state === 'stopped'
  const lines = j.waits?.lines ?? []
  return {
    setup: j.setup, id: j.id, lead: `Led by ${j.lead.name}`, state: STATE_CHIP[j.state],
    stages: j.stages.map((st, i) => {
      const chip = st.status === 'done' ? STATE_CHIP.done : st.status === 'current' ? STATE_CHIP[j.state] : null
      return { n: i + 1, name: st.name, needs: st.needs, status: st.status, chip, word: chip ? chip.word : TO_COME }
    }),
    paused: j.state === 'paused' ? pausedLine(j) : null,
    waits: ended ? waitsLine(j) : !j.waits ? null : lines.length === 1 ? `Waits on ${j.waits.on}: ${lines[0]}` : `Waits on ${j.waits.on}:`,
    missing: ended || lines.length === 1 ? [] : lines,
    card: j.waits?.card ?? null,
    risk: j.risk.length ? `Risk: ${j.risk.join(', ')}` : null,
    lenses: j.lenses.length ? `Review lenses: ${j.lenses.join(', ')}` : null,
    canStop: !ended, canResume: j.state === 'paused'
  }
}

// What on the board a job's stage is worked out from. When any of it changes, the chip asks main again.
// The gate, the findings and whether sessions run are not on the board: those are polled (use-job.ts).
export const jobInputs = (b: BoardState, s: Session): string => JSON.stringify([
  s.ticket, s.workflow, s.parent_id,
  // A gate card counts whatever its ticket: the session that sets up a repo's checks posts it under its own.
  b.decisions.filter((d) => d.ticket === s.ticket || d.kind === 'gate-setup').map((d) => [d.id, d.status, d.answer]),
  b.tests.filter((t) => t.plan === s.ticket).map((t) => [t.idx, t.status, t.verified_by, t.criterion, t.criterion_version]),
  b.sessions.filter((x) => x.ticket === s.ticket).map((x) => [x.id, x.role, x.parent_id, x.workflow, x.archived, x.state, x.pending])
])
