// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { join } from '../../shared/path'
import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'
import { statusChip, type SessionStatus } from '../../renderer/src/ide/session-list'

// A session row's status chip: every status has a look and a word, and every look has its style.
const STATUSES: SessionStatus[] = ['starting', 'working', 'waiting', 'done', 'error', 'idle', 'crashed', 'stuck']

describe('session status chip', () => {
  it('gives each status its look and its word', () => {
    expect(Object.fromEntries(STATUSES.map((s) => [s, statusChip(s)]))).toEqual({
      starting: { kind: 'working', word: 'Starting' },
      working: { kind: 'working', word: 'Working' },
      waiting: { kind: 'needs-you', word: 'Needs you' },
      done: { kind: 'done', word: 'Done' },
      error: { kind: 'stuck', word: 'Error' },
      idle: { kind: 'idle', word: 'Idle' },
      crashed: { kind: 'stuck', word: 'Crashed' },
      stuck: { kind: 'stuck', word: 'Stuck' }
    })
  })

  it('every look has a rule in ide.css', () => {
    const css = readFileSync(join(__dirname, '../../renderer/src/assets/ide.css'), 'utf8')
    const looks = [...new Set(STATUSES.map((s) => statusChip(s).kind))].sort()
    expect(looks.filter((k) => !css.includes(`.status-chip.${k} {`))).toEqual([])
    expect(looks).toEqual(['done', 'idle', 'needs-you', 'stuck', 'working'])
  })
})
