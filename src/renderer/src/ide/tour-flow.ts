// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2

// The first-run walkthrough, kept out of the components so it can be tested.
// - Seven steps; Next, Back and Skip tour on every one. Skip or the last Next closes it for good (tourDone).
// - A step points at screen parts marked data-tour="…"; the first one on screen is lit, else the card sits centred.
export type TourStepId = 'setup' | 'project' | 'session' | 'watch' | 'decision' | 'review' | 'done'
// targets: data-tour names, in order of preference; 'decision' and 'review' get the sample's id (decision:TOUR/1).
// missing: said on the card when none of them is on screen.
// simpleText: the text in the Simple layout (Show advanced tools off), only where a step names a place it moved.
export type TourStep = { id: TourStepId; title: string; text: string[]; simpleText?: string[]; targets: string[]; missing: string }

export const FIRST_MESSAGE = 'Explain what this project does, in 5 short points.'

export const TOUR_STEPS: TourStep[] = [
  { id: 'setup', title: 'Setup', text: ['Check that Claude Code, your sign-in, git and the session engine are ready.'], targets: [], missing: '' },
  { id: 'project', title: 'Pick a project', text: ['Open a folder you work in.', 'Or use the sample project. It is a tiny git repo made for this tour.'], targets: ['pick-project'], missing: 'A project is open. Press Next.' },
  { id: 'session', title: 'Start your first session', text: ['We typed a first message for you. Press Send.', 'This starts a real Claude session. It uses one short turn of tokens.'], targets: ['composer', 'new-session'], missing: 'Open a project and trust it to see the message box.' },
  { id: 'watch', title: 'Watch it work', text: ['Your session is in the list. Its chip and the grey line show what it does now.', 'Working, a tool name like Read, Needs you, or Done.'], targets: ['active-session', 'new-session'], missing: 'Open Sessions (the first icon on the left) to see this.' },
  { id: 'decision', title: 'Answer your first question', text: ['Claude asks you here when it needs a choice.', 'This one is a sample. Pick an option to sign it off.'], targets: ['decision', 'decisions'], missing: 'Open Needs you on the left, then its list button, to see this.' },
  { id: 'review', title: 'Review your first change', text: ['Claude shows changes here before they count.', 'This one is a sample. Press Sign off all, or ask for a change on a file. Nothing changes in your project.'], targets: ['review', 'decisions'], missing: 'Open Needs you on the left, then its list button, to see this.' },
  { id: 'done', title: 'You are set', text: ['Each session has its tabs: Ship, Story, Monitor and more.', 'Run, Teams, Skills and Tools are under More on the left.', 'The “Claude asks” chip on a session sets how much Claude asks you.', 'Reopen this guide from Help → Walkthrough.'],
    simpleText: ['Needs you, on the left, lists what waits on you.', 'Each session has Chat, Changes, Questions, Tests and Terminal. Ship, Story and the rest are under More ▸.', 'The “Claude asks” chip on a session sets how much Claude asks you.', 'Search is ⌘K. For Run, Teams, Skills and Tools, turn on “Show advanced tools” in Settings.', 'Reopen this guide from Help → Walkthrough.'],
    targets: [], missing: '' }
]
export const stepText = (step: TourStep, layout: 'simple' | 'pro'): string[] => (layout === 'simple' && step.simpleText) || step.text
// The data-tour names to look for at a step: the sample decision and review are marked with their ids.
export const stepTargets = (step: TourStep, ids: { decision: string | null; review: string | null }): string[] =>
  step.targets.flatMap((t) => (t === 'decision' || t === 'review' ? (ids[t] ? [`${t}:${ids[t]}`] : []) : [t]))
export const LAST_STEP = TOUR_STEPS.length - 1
export const stepIndex = (id: TourStepId): number => TOUR_STEPS.findIndex((s) => s.id === id)

// ---- state ------------------------------------------------------------------------------------------------------
// open false: the tour is closed. finished: it closed by Skip or the last Next (saved as tourDone).
export type TourState = { at: number; open: boolean; finished: boolean }
export type TourAction = 'next' | 'back' | 'skip'
export const TOUR_CLOSED: TourState = { at: 0, open: false, finished: false }

export function tourStep(s: TourState, a: TourAction): TourState {
  if (!s.open) return s
  if (a === 'skip') return { ...s, open: false, finished: true }
  if (a === 'back') return { ...s, at: Math.max(0, s.at - 1) }
  return s.at >= LAST_STEP ? { ...s, open: false, finished: true } : { ...s, at: s.at + 1 }
}
// First start: once per install. Setup ready: it starts at Pick a project.
export const firstRun = (tourDone: boolean, setupOk: boolean): TourState =>
  tourDone ? TOUR_CLOSED : { at: setupOk ? stepIndex('project') : stepIndex('setup'), open: true, finished: false }
// Help → Walkthrough: from Start your first session, or from Setup when it is not ready.
export const reopen = (setupOk: boolean): TourState => ({ at: setupOk ? stepIndex('session') : stepIndex('setup'), open: true, finished: false })

// ---- targets ----------------------------------------------------------------------------------------------------
export type Rect = { top: number; left: number; width: number; height: number }
// rectsOf(name): the rects of the elements marked data-tour=name. The first with a size wins, in the step's order.
export function findTarget(names: string[], rectsOf: (name: string) => Rect[]): { name: string; rect: Rect } | null {
  for (const name of names) {
    const rect = rectsOf(name).find((r) => r.width > 0 && r.height > 0)
    if (rect) return { name, rect }
  }
  return null
}

// Where the card goes: under the target when it fits, else above, else beside; kept inside the window.
// No target: centred.
export const CARD = { w: 340, h: 180, gap: 12 }
export function cardPlace(target: Rect | null, view: { width: number; height: number }): { top: number; left: number } {
  const clampLeft = (x: number): number => Math.min(Math.max(8, x), Math.max(8, view.width - CARD.w - 8))
  const clampTop = (y: number): number => Math.min(Math.max(8, y), Math.max(8, view.height - CARD.h - 8))
  if (!target) return { top: clampTop((view.height - CARD.h) / 2), left: clampLeft((view.width - CARD.w) / 2) }
  const below = target.top + target.height + CARD.gap
  if (below + CARD.h <= view.height) return { top: below, left: clampLeft(target.left) }
  const above = target.top - CARD.gap - CARD.h
  if (above >= 0) return { top: above, left: clampLeft(target.left) }
  const right = target.left + target.width + CARD.gap
  return { top: clampTop(target.top), left: right + CARD.w <= view.width ? right : clampLeft(target.left - CARD.gap - CARD.w) }
}

// ---- keys -------------------------------------------------------------------------------------------------------
// Esc skips, → or Enter goes on, ← goes back. Keys typed in a text box or on a button are left to it.
export function tourKey(key: string, inField: boolean, onButton: boolean): TourAction | null {
  if (inField) return null
  if (key === 'Escape') return 'skip'
  if (key === 'ArrowRight' || (key === 'Enter' && !onButton)) return 'next'
  if (key === 'ArrowLeft') return 'back'
  return null
}
