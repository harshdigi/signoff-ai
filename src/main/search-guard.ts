// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2
import { homedir } from '../shared/path'
import { namedByUser, searchesTooWide, TOO_WIDE } from '../shared/search-limit'
import { tailChatLines } from './transcript'

type HookInput = { tool_name?: string; tool_input?: Record<string, unknown>; cwd?: string; transcript_path?: string }

// How far back your own messages are read for a folder you named.
const LINES_READ = 400

// The PreToolUse hook's answer: why a search is stopped, or null (it runs). Only on macOS, which asks per folder, and only
// in sessions the app started: in your own terminal, macOS asks in the terminal's name.
export function searchStopped(stdin: string, startedByApp: boolean, platform: NodeJS.Platform = process.platform, home = homedir()): string | null {
  if (platform !== 'darwin' || !startedByApp) return null
  const h = JSON.parse(stdin || '{}') as HookInput
  if (!h.tool_name || !h.cwd) return null
  const folder = searchesTooWide({ tool: h.tool_name, input: h.tool_input ?? {}, cwd: h.cwd, home })
  if (!folder) return null
  const prompts = h.transcript_path ? tailChatLines(h.transcript_path, LINES_READ).lines.flatMap((l) => (l.type === 'prompt' ? [l.text] : [])) : []
  return namedByUser(folder, prompts, home) ? null : TOO_WIDE(folder, h.cwd)
}
