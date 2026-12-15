// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { mkdtempSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { describe, expect, it } from 'vitest'
import { openStore } from '../../main/store'
import { activityOf, promptKey, readActivity, recordActivity, runActivityHook, safeCommand, toolLabel } from '../activity'

const store = (): ReturnType<typeof openStore> => openStore(join(mkdtempSync(join(tmpdir(), 'activity-')), 'board.db'))

describe('hook status', () => {
  it('maps each hook event to a status', () => {
    expect([
      activityOf('UserPromptSubmit', {}),
      activityOf('PreToolUse', { tool_name: 'Edit', tool_input: { file_path: '/repo/src/main/chat.ts', old_string: 'secret body', new_string: 'x' } }),
      activityOf('PreToolUse', { tool_name: 'AskUserQuestion', tool_input: { questions: [] } }),
      activityOf('PreToolUse', { tool_name: 'ExitPlanMode', tool_input: {} }),
      activityOf('PostToolUse', { tool_name: 'Edit' }),
      activityOf('SubagentStop', {}),
      activityOf('Notification', { notification_type: 'permission_prompt' }),
      activityOf('Notification', { notification_type: 'idle_prompt' }),
      activityOf('Notification', { notification_type: 'elicitation_dialog' }),
      activityOf('Notification', { notification_type: 'auth_success' }),
      activityOf('Notification', {}),
      activityOf('Stop', {}),
      activityOf('StopFailure', {}),
      activityOf('SessionEnd', {}),
      activityOf('SomethingNew', {})
    ]).toEqual([
      { status: 'working', detail: null },
      { status: 'working', detail: 'Edit: chat.ts' },
      { status: 'waiting', detail: 'a question' },
      { status: 'waiting', detail: 'plan approval' },
      { status: 'working', detail: null },
      { status: 'working', detail: null },
      { status: 'waiting', detail: 'permission' },
      { status: 'done', detail: null },
      { status: 'waiting', detail: 'a question' },
      null, null,
      { status: 'done', detail: null },
      { status: 'error', detail: 'the turn ended with an error' },
      { status: 'idle', detail: null },
      null
    ])
  })

  it('tool labels are short and never carry secrets or file contents', () => {
    expect(toolLabel('Bash', { command: 'npm test' })).toBe('Bash: npm test')
    expect(toolLabel('Write', { file_path: '/a/b/notes.md', content: 'TOKEN=abc' })).toBe('Write: notes.md')
    expect(toolLabel('mcp__x__y', { anything: 1 })).toBe('mcp__x__y')
    expect(toolLabel(undefined, undefined)).toBe('a tool')
    expect(safeCommand('API_TOKEN=abc123 GITHUB_PASSWORD="p w" npm run deploy')).toBe('API_TOKEN=… GITHUB_PASSWORD=… npm run deploy')
    expect(safeCommand('curl -H "Authorization: Bearer xyz" https://user:pw@api.example.com/v1?key=1')).toBe('curl -H "Authorization: Bearer … https://api.example.com/v1…') // credentials, token and query gone; cut at 60
    expect(safeCommand('echo ' + 'a'.repeat(40))).toBe('echo …')
    expect(safeCommand('git status\nrm -rf /')).toBe('git status')
    expect(toolLabel('Bash', { command: 'x'.repeat(20) + ' ' + 'y '.repeat(40) }).length).toBe(60)
  })

  it('keeps one row per session; since moves only on a new status; an older hook never overwrites a newer one', () => {
    const db = store()
    recordActivity(db, 's1', { status: 'waiting', detail: 'permission' }, 1000)
    recordActivity(db, 's1', { status: 'waiting', detail: 'a question' }, 5000)
    expect(readActivity(db)).toEqual([{ session_id: 's1', status: 'waiting', detail: 'a question', since: new Date(1000).toISOString(), updated_at: new Date(5000).toISOString(), at_ms: 5000, mode: null, prompt_key: null, prompt_at_ms: null }])
    recordActivity(db, 's1', { status: 'working', detail: 'Bash: ls' }, 4000) // finished late
    expect(readActivity(db)[0]).toMatchObject({ status: 'waiting', detail: 'a question' })
    recordActivity(db, 's1', { status: 'done', detail: null }, 6000)
    expect(readActivity(db)[0]).toMatchObject({ status: 'done', since: new Date(6000).toISOString() })
  })

  it('runActivityHook needs a session id and records nothing for events it does not map', () => {
    const db = store()
    expect(() => runActivityHook(db, 'Stop', '{}', 1)).toThrow('hook input has no session_id')
    expect(runActivityHook(db, 'Notification', JSON.stringify({ session_id: 's1', notification_type: 'auth_success' }), 1)).toBeNull()
    expect(readActivity(db)).toEqual([])
  })

  it('records permission_mode from any hook that carries it, and a hash of the prompt start, each with its own order guard', () => {
    const db = store()
    const hook = (event: string, input: Record<string, unknown>, at: number): void => void runActivityHook(db, event, JSON.stringify({ session_id: 's1', ...input }), at)
    hook('UserPromptSubmit', { permission_mode: 'plan', prompt: 'Fix the   login\nbug please' }, 1000)
    hook('PreToolUse', { tool_name: 'Read' }, 3000) // no permission_mode: the last one stays
    hook('PostToolUse', { permission_mode: 'acceptEdits' }, 2000) // ran before the PreToolUse, finished after
    expect(readActivity(db)[0]).toMatchObject({ status: 'working', detail: 'Read', mode: 'acceptEdits', prompt_key: promptKey('Fix the login bug please'), prompt_at_ms: 1000 })
    hook('UserPromptSubmit', { prompt: 'older prompt' }, 500)
    expect(readActivity(db)[0]).toMatchObject({ mode: 'acceptEdits', prompt_at_ms: 1000 })
    hook('Stop', { permission_mode: 'not a mode!' }, 4000)
    expect(readActivity(db)[0].mode).toBe('acceptEdits')
    // The prompt text itself is never stored.
    expect(JSON.stringify(db.prepare('SELECT * FROM session_activity').all())).not.toContain('login')
  })

  it('a prompt key compares the first 40 characters, whitespace folded', () => {
    expect(promptKey('a  b\n c' + 'x'.repeat(50))).toBe(promptKey('a b c' + 'x'.repeat(35) + 'different tail'))
    expect(promptKey('hello')).not.toBe(promptKey('hullo'))
  })
})
