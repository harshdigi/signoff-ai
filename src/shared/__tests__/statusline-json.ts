// Signoff AI · written by harshdigi (https://github.com/harshdigi)
// SPDX-License-Identifier: FSL-1.1-ALv2

// The JSON Claude Code gives a status line command, as its documentation shows it (code.claude.com/docs/en/statusline,
// read 29 Dec 2026). No real session's JSON was seen: these are the documented fields with made-up values.
// resets_at is Unix seconds. 1791557400 is 9 Oct 2026 14:50 UTC; 1791907200 is 13 Oct 2026 16:00 UTC.
export const FIVE_HOUR_RESETS = 1791557400
export const SEVEN_DAY_RESETS = 1791907200

export type StatusJson = Record<string, unknown>
export function statusJson(session: string, o: { cost?: number | null; fiveHour?: [number, number] | null; sevenDay?: [number, number] | null; noRateLimits?: boolean; cwd?: string; durationMs?: number; apiMs?: number } = {}): StatusJson {
  const fiveHour = o.fiveHour === undefined ? [34, FIVE_HOUR_RESETS] : o.fiveHour
  const sevenDay = o.sevenDay === undefined ? [12, SEVEN_DAY_RESETS] : o.sevenDay
  const cwd = o.cwd ?? '/work/shop_service'
  return {
    cwd, session_id: session, transcript_path: `/work/.claude/projects/shop/${session}.jsonl`, version: '2.1.358',
    model: { id: 'claude-opus-5-5', display_name: 'Opus' },
    workspace: { current_dir: cwd, project_dir: cwd },
    cost: { ...(o.cost === null ? {} : { total_cost_usd: o.cost ?? 0.84 }), total_duration_ms: o.durationMs ?? 720_000, total_api_duration_ms: o.apiMs ?? 230_000, total_lines_added: 156, total_lines_removed: 23 },
    context_window: { total_input_tokens: 15234, total_output_tokens: 4521, context_window_size: 200000, used_percentage: 8, current_usage: { input_tokens: 8500, output_tokens: 1200, cache_creation_input_tokens: 5000, cache_read_input_tokens: 2000 } },
    // Absent for an API-key user, and before the first reply. Each window can be absent on its own.
    ...(o.noRateLimits ? {} : {
      rate_limits: {
        ...(fiveHour ? { five_hour: { used_percentage: fiveHour[0], resets_at: fiveHour[1] } } : {}),
        ...(sevenDay ? { seven_day: { used_percentage: sevenDay[0], resets_at: sevenDay[1] } } : {})
      }
    })
  }
}
