// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import ELK from 'elkjs/lib/elk.bundled.js'
import { describe, expect, it } from 'vitest'
import { elkGraph, placeScene } from '../../renderer/src/ide/map-flow'
import {
  machineCaption, machinePaths, machineScene, runDelay, runMotion, runStep, RUN_START, stateRole, walkCaption, walkZoom, type Explanation, type WalkStep
} from '../../renderer/src/ide/map-run'
import type { StateMachine } from '../../renderer/src/ide/product-view'

// SIGNOFF-51: business flows drawn by role, paths through them, and the Run controls.
const at = (line: number): { file: string; line: number } => ({ file: 'app/models/concerns/parcel_state_machine.rb', line })
const ev = (name: string, from: string[], to: string, effects: StateMachine['events'][number]['effects'] = [], guard: string | null = null): StateMachine['events'][number] =>
  ({ name, at: at(1), transitions: [{ from, to, guard, at: at(2) }], effects })
const PARCEL: StateMachine = {
  id: 'Parcel', model: 'Parcel', name: null, column: 'status', file: 'app/models/concerns/parcel_state_machine.rb', line: 7,
  states: ['draft', 'pending', 'success', 'rejected', 'expired', 'partly_sent'].map((name, i) => ({ name, initial: i === 0, at: at(8 + i) })),
  events: [
    ev('submit', ['draft'], 'pending'),
    ev('partly_send', ['pending'], 'partly_sent'),
    ev('complete', ['pending', 'partly_sent'], 'success', [{ when: 'after_commit', kind: 'webhook', text: 'send_webhook_if_changed', at: at(44) }, { when: 'after_commit', kind: 'call', text: 'touch', at: at(45) }]),
    ev('reject', ['pending'], 'rejected'),
    ev('expire', ['pending'], 'expired', [], 'guard: :past_due?')
  ],
  triggers: [
    { event: 'complete', call: 'parcel.complete!', at: { file: 'app/services/bank.rb', line: 9 }, check: false, basis: 'verified', caller: { kind: 'webhook', name: 'Bank::Callback#handle', route: 'POST /api/bank/callback' }, conditions: [{ text: "if params[:paid] == 'Y'", at: { file: 'app/services/bank.rb', line: 8 } }] },
    { event: 'expire', call: 'parcel.expire!', at: { file: 'app/jobs/expiry_job.rb', line: 5 }, check: false, basis: 'verified', caller: { kind: 'job', name: 'ExpiryJob#perform', route: null }, conditions: [] }
  ],
  writes: []
}
const EX: Explanation = { writtenAt: 't', fromStore: true, items: {
  't:complete:0': { text: 'Carrier callback says SENT=Y and the code matches', cites: ['app/services/bank.rb:9'], checked: true, failed: [] },
  't:reject:0': { text: 'Compliance said no', cites: ['x.rb:1'], checked: false, failed: ['x.rb:1'] }
} }

describe('roles', () => {
  it('come from the name and whether the state has a way out', () => {
    expect(PARCEL.states.map((s) => stateRole(PARCEL, s.name))).toEqual(['initial', 'progress', 'success', 'failure', 'cancelled', 'progress'])
    const odd: StateMachine = { ...PARCEL, states: [{ name: 'new', initial: true, at: at(1) }, { name: 'archived_ok', initial: false, at: at(2) }, { name: 'shipped', initial: false, at: at(3) }], events: [ev('ship', ['new'], 'shipped'), ev('archive', ['new'], 'archived_ok')] }
    expect(odd.states.map((s) => stateRole(odd, s.name))).toEqual(['initial', 'cancelled', 'ended'])
  })
})

describe('the scene', () => {
  const s = machineScene(PARCEL, EX)
  it('states left to right by steps from the start, end states in the last column, success above failures', () => {
    expect(s.nodes.map((n) => `${n.id}@${n.column}`)).toEqual(['st:draft@0', 'st:success@3', 'st:pending@1', 'st:partly_sent@2', 'st:expired@3', 'st:rejected@3'])
  })
  it("one edge per from-state; Claude's path text when written (unchecked ones marked), else the event and its guard; side-effect badges", () => {
    expect(s.edges.map((e) => [e.id, e.label, e.inferred, e.badges])).toEqual([
      ['tr:submit:0:draft', 'submit', false, []],
      ['tr:partly_send:0:pending', 'partly send', false, []],
      ['tr:complete:0:pending', 'Carrier callback says SENT=Y and the code matches', false, ['webhook']],
      ['tr:complete:0:partly_sent', 'Carrier callback says SENT=Y and the code matches', false, ['webhook']],
      ['tr:reject:0:pending', 'Compliance said no', true, []],
      ['tr:expire:0:pending', 'expire · guard: :past_due?', false, []]
    ])
  })
  it('ELK lays it out left to right with the initial state leftmost and room for the labels', async () => {
    const g = elkGraph(s)
    expect([g.layoutOptions!['elk.direction'], g.layoutOptions!['elk.partitioning.activate'], g.edges![0].labels]).toEqual(['RIGHT', 'true', [{ text: 'submit', width: 51, height: 20 }]])
    const l = placeScene(s, await new ELK().layout(g))
    expect(Math.min(...Object.values(l.abs).map((r) => r.x))).toBe(l.abs['st:draft'].x)
  })
})

describe('paths and Run', () => {
  const s = machineScene(PARCEL, EX)
  it('every way from the start to each end state, the shortest to success named the happy path', () => {
    expect(machinePaths(s).map((p) => [p.name, p.role, p.edges])).toEqual([
      ['Happy path → success', 'success', ['tr:submit:0:draft', 'tr:complete:0:pending']],
      ['Expired', 'cancelled', ['tr:submit:0:draft', 'tr:expire:0:pending']],
      ['Rejected', 'failure', ['tr:submit:0:draft', 'tr:reject:0:pending']],
      ['Success (way 2)', 'success', ['tr:submit:0:draft', 'tr:partly_send:0:pending', 'tr:complete:0:partly_sent']]
    ])
  })
  it('a step caption: the condition in plain words, who triggers it and when, and what follows', () => {
    expect(machineCaption(PARCEL, s, 'tr:complete:0:pending')).toEqual({
      title: 'pending → success', text: 'Carrier callback says SENT=Y and the code matches', ai: EX.items['t:complete:0'], at: at(2),
      who: ["webhook: POST /api/bank/callback (when if params[:paid] == 'Y')"], effects: ['webhook: send_webhook_if_changed', 'touch']
    })
    expect(machineCaption(PARCEL, s, 'tr:expire:0:pending')).toMatchObject({ text: 'expire (guard: :past_due?)', who: ['job: ExpiryJob#perform'], ai: null })
  })
  it('controls: play, tick to the end and stop there, step, back, restart, speed; play at the end starts over', () => {
    let r = runStep(RUN_START, 'play', 3)
    r = runStep(r, 'tick', 3)
    r = runStep(r, 'tick', 3)
    expect(r).toEqual({ at: 2, playing: true, speed: 1 })
    r = runStep(r, 'tick', 3)
    expect(r).toEqual({ at: 2, playing: false, speed: 1 })
    expect(runStep(r, 'play', 3)).toEqual({ at: 0, playing: true, speed: 1 })
    expect([runStep(r, 'back', 3).at, runStep(r, 'restart', 3).at, runStep(RUN_START, 'step', 3).at, runStep(runStep(RUN_START, 'step', 1), 'step', 1).at]).toEqual([1, 0, 1, 0])
    const fast = runStep(RUN_START, 'speed', 3)
    expect([runDelay(RUN_START), runDelay(fast), runStep(fast, 'speed', 3).speed]).toEqual([1500, 750, 1])
  })
  it('reduced motion: steps still advance, the token is placed instead of moved and nothing pulses', () => {
    expect([runMotion(true), runMotion(false), runStep(runStep(RUN_START, 'play', 2), 'tick', 2).at]).toEqual([{ glide: false, pulse: false }, { glide: true, pulse: true }, 1])
  })
  it("a walkthrough step: Claude's caption when written, else the fact; shown in its own view", () => {
    const st: WalkStep = { id: 'w1', kind: 'open', node: 'map', view: { level: 'screen', node: 'session' }, fact: 'open Map β', at: { file: 'src/S.tsx', line: 4 }, symbols: [] }
    const ex: Explanation = { writtenAt: 't', fromStore: true, items: { w1: { text: 'Turn on God mode, then open the Map β tab', cites: ['src/S.tsx:4'], checked: true, failed: [] } } }
    expect([walkCaption(st, ex).text, walkCaption(st, null).text, walkCaption(st, null).title, walkZoom(st.view), walkZoom({ level: 'app' })]).toEqual([
      'Turn on God mode, then open the Map β tab', 'open Map β', 'Go to', { level: 'screen', node: 'session' }, { level: 'app' }
    ])
  })
})
