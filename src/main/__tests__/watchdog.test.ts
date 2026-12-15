// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { describe, expect, it } from 'vitest'
import type { SessionActivity } from '../../shared/activity'
import { endedActivity, STUCK_AFTER_MS, STUCK_CPU_PERCENT, stuckReason } from '../watchdog'

const row = (status: SessionActivity['status'], at_ms: number): SessionActivity =>
  ({ session_id: 's', status, detail: null, since: 't', updated_at: 't', at_ms, mode: null, prompt_key: null, prompt_at_ms: null })

describe('watchdog rules', () => {
  it('an end without SessionEnd is a crash; a SessionEnd (idle) or no hooks at all is not', () => {
    expect(endedActivity(row('working', 1))).toEqual({ status: 'crashed', detail: 'Claude Code ended without closing the session; it may have crashed' })
    expect(endedActivity(row('done', 1))?.status).toBe('crashed')
    expect(endedActivity(row('idle', 1))).toBeNull()
    expect(endedActivity(row('crashed', 1))).toBeNull()
    expect(endedActivity(undefined)).toBeNull()
  })

  it('stuck: working, no hook and no transcript write for STUCK_AFTER_MS, near-zero CPU and no shell running', () => {
    const now = 100 * STUCK_AFTER_MS
    const old = now - STUCK_AFTER_MS
    const quiet = { activity: row('working', old), lastActive: old, cpu: 0, shells: 0 }
    expect(stuckReason(quiet, now)).toBe('No progress for 10 min: no tool calls, no new output and no CPU use')
    expect(stuckReason({ ...quiet, activity: row('working', old + 1) }, now)).toBeNull() // a recent hook
    expect(stuckReason({ ...quiet, lastActive: old + 1 }, now)).toBeNull() // the transcript grew
    expect(stuckReason({ ...quiet, cpu: STUCK_CPU_PERCENT }, now)).toBeNull() // still computing
    expect(stuckReason({ ...quiet, cpu: null }, now)).toBeNull() // not in ps: no verdict
    expect(stuckReason({ ...quiet, shells: 1 }, now)).toBeNull() // a long build is work
    expect(stuckReason({ ...quiet, activity: row('waiting', old) }, now)).toBeNull() // waits on you
    expect(stuckReason({ ...quiet, activity: undefined }, now)).toBeNull()
  })
})
