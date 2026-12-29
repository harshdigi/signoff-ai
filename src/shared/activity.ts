// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { createHash } from 'crypto'
import type Database from 'better-sqlite3'

// Live session status, reported by the plugin's hooks (resources/decision-protocol/hooks/hooks.json).
// - Each hook writes one row per session (session_activity, migrate-35.sql); the app reads it on a store change.
// - Only this file and better-sqlite3: the hook bundle (out/cli/hook-activity.cjs) stays small, so it starts fast.
// crashed and stuck come from the app's watchdog (watchdog.ts), not from a hook.
export type ActivityStatus = 'working' | 'waiting' | 'done' | 'error' | 'idle' | 'crashed' | 'stuck'
export type Activity = { status: ActivityStatus; detail: string | null }
// mode: permission_mode from the last hook that carried it; prompt_key: promptKey of the last submitted prompt.
export type SessionActivity = Activity & {
  session_id: string; since: string; updated_at: string; at_ms: number
  mode: string | null; prompt_key: string | null; prompt_at_ms: number | null
}

// The hook input fields read here (Claude Code hook JSON on stdin). Anything else is ignored.
// - permission_mode: on most events (UserPromptSubmit, PostToolUse, Stop, SubagentStop), not on Notification,
//   StopFailure or SessionEnd (code.claude.com/docs/en/hooks). prompt: UserPromptSubmit only.
export type ActivityHookInput = {
  session_id?: string; hook_event_name?: string; tool_name?: unknown; tool_input?: unknown; notification_type?: unknown
  permission_mode?: unknown; prompt?: unknown
}

// How much of a prompt's start is compared to confirm a typed message arrived. Only a hash of it is stored.
export const PROMPT_KEY_CHARS = 40
export const promptKey = (text: string): string =>
  createHash('sha256').update(text.replace(/\s+/g, ' ').trim().slice(0, PROMPT_KEY_CHARS)).digest('hex').slice(0, 16)

export const ACTIVITY_EVENTS = ['UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'Notification', 'Stop', 'SubagentStop', 'StopFailure', 'SessionEnd'] as const
export type ActivityEvent = (typeof ACTIVITY_EVENTS)[number]

const DETAIL_MAX = 60
// The tool input field that names what a tool works on. Never content fields (content, new_string, old_string).
const TOOL_TARGET: Record<string, string> = {
  Bash: 'command', Read: 'file_path', Edit: 'file_path', Write: 'file_path', MultiEdit: 'file_path', NotebookEdit: 'notebook_path',
  Grep: 'pattern', Glob: 'pattern', WebFetch: 'url', WebSearch: 'query', Task: 'description', Agent: 'description', Skill: 'skill'
}
const PATH_FIELDS = new Set(['file_path', 'notebook_path'])
// Tools that put a question to you in the terminal: the session waits on you while they run.
const ASKS: Record<string, string> = { AskUserQuestion: 'a question', ExitPlanMode: 'plan approval' }
// Notification types (Claude Code's notification_type) that mean Claude is asking you something. Others (auth_success,
// new ones) change nothing. idle_prompt is not one: Claude sends it when a finished turn has sat idle for a while, so
// it reads as done, not as waiting on you.
const NOTIFIED: Record<string, string> = { permission_prompt: 'permission', elicitation_dialog: 'a question' }

// Hides what may be a secret in a command line: NAME=value for secret-like names, URL credentials and query strings,
// long token-like words. Then the first line only, cut to DETAIL_MAX.
export function safeCommand(text: string): string {
  const line = text.split('\n')[0].trim()
  const masked = line
    .replace(/\b([A-Za-z_]*(?:token|secret|key|pass(?:word)?|auth|credential)[A-Za-z_]*)=("[^"]*"|'[^']*'|\S+)/gi, '$1=…')
    .replace(/(\w+:\/\/)[^\s/@]+@/g, '$1')
    .replace(/(\w+:\/\/[^\s?]+)\?\S*/g, '$1?…')
    .replace(/\b(?:bearer|basic)\s+\S+/gi, (m) => m.split(/\s+/)[0] + ' …')
    .replace(/[A-Za-z0-9+/_=-]{32,}/g, '…')
  return cut(masked)
}

const cut = (s: string): string => (s.length > DETAIL_MAX ? s.slice(0, DETAIL_MAX - 1) + '…' : s)

// "Bash: npm test", "Edit: chat.ts", or just the tool's name when it has no short target.
export function toolLabel(tool: unknown, input: unknown): string {
  const name = typeof tool === 'string' && tool ? tool : 'a tool'
  const field = TOOL_TARGET[name]
  const raw = field && input && typeof input === 'object' ? (input as Record<string, unknown>)[field] : undefined
  if (typeof raw !== 'string' || !raw.trim()) return cut(name)
  const target = PATH_FIELDS.has(field) ? raw.split('/').pop()! : safeCommand(raw)
  return cut(`${name}: ${target}`)
}

// What a hook event says about the session. null: nothing to record (e.g. an unknown notification type).
export function activityOf(event: string, input: ActivityHookInput): Activity | null {
  switch (event) {
    case 'UserPromptSubmit': return { status: 'working', detail: null }
    case 'PreToolUse': {
      const asks = typeof input.tool_name === 'string' ? ASKS[input.tool_name] : undefined
      return asks ? { status: 'waiting', detail: asks } : { status: 'working', detail: toolLabel(input.tool_name, input.tool_input) }
    }
    case 'PostToolUse': return { status: 'working', detail: null }
    case 'SubagentStop': return { status: 'working', detail: null }
    case 'Notification': {
      if (input.notification_type === 'idle_prompt') return { status: 'done', detail: null }
      const what = typeof input.notification_type === 'string' ? NOTIFIED[input.notification_type] : undefined
      return what ? { status: 'waiting', detail: what } : null
    }
    case 'Stop': return { status: 'done', detail: null }
    case 'StopFailure': return { status: 'error', detail: 'the turn ended with an error' }
    case 'SessionEnd': return { status: 'idle', detail: null }
    default: return null
  }
}

// One write. A hook that ran earlier than the stored one (async hooks can finish out of order) changes nothing.
// since moves only when the status changes, so "waiting for 3 min" counts from the first waiting hook.
export function recordActivity(db: Database.Database, session: string, a: Activity, atMs: number): void {
  const at = new Date(atMs).toISOString()
  db.prepare(`INSERT INTO session_activity (session_id, status, detail, since, updated_at, at_ms) VALUES (@session, @status, @detail, @at, @at, @atMs)
    ON CONFLICT(session_id) DO UPDATE SET
      since = CASE WHEN status = excluded.status THEN since ELSE excluded.since END,
      status = excluded.status, detail = excluded.detail, updated_at = excluded.updated_at, at_ms = excluded.at_ms
    WHERE excluded.at_ms >= session_activity.at_ms`).run({ session, status: a.status, detail: a.detail, at, atMs })
}

export function readActivity(db: Database.Database): SessionActivity[] {
  return db.prepare('SELECT session_id, status, detail, since, updated_at, at_ms, mode, prompt_key, prompt_at_ms FROM session_activity').all() as SessionActivity[]
}

export function readSessionActivity(db: Database.Database, session: string): SessionActivity | undefined {
  return db.prepare('SELECT session_id, status, detail, since, updated_at, at_ms, mode, prompt_key, prompt_at_ms FROM session_activity WHERE session_id = ?').get(session) as SessionActivity | undefined
}

// Mode and prompt have their own at_ms guards: a status hook that ran later must not drop an earlier prompt's key.
function recordHookFacts(db: Database.Database, session: string, input: ActivityHookInput, event: string, atMs: number): void {
  if (typeof input.permission_mode === 'string' && /^[A-Za-z]{1,32}$/.test(input.permission_mode)) {
    db.prepare('UPDATE session_activity SET mode = ?, mode_at_ms = ? WHERE session_id = ? AND (mode_at_ms IS NULL OR mode_at_ms <= ?)')
      .run(input.permission_mode, atMs, session, atMs)
  }
  if (event === 'UserPromptSubmit' && typeof input.prompt === 'string') {
    db.prepare('UPDATE session_activity SET prompt_key = ?, prompt_at_ms = ? WHERE session_id = ? AND (prompt_at_ms IS NULL OR prompt_at_ms <= ?)')
      .run(promptKey(input.prompt), atMs, session, atMs)
  }
}

// The whole hook: parse, map, write. Returns what it recorded (null: nothing). Throws on bad input; callers fail open.
export function runActivityHook(db: Database.Database, event: string, stdin: string, atMs: number): Activity | null {
  const input = JSON.parse(stdin || '{}') as ActivityHookInput
  if (!input.session_id) throw new Error('hook input has no session_id')
  const a = activityOf(event, input)
  if (a) recordActivity(db, input.session_id, a, atMs)
  recordHookFacts(db, input.session_id, input, event, atMs)
  return a
}
