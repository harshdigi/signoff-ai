-- v44: what Claude Code itself reports about a session's cost and the plan's limits (SIGNOFF-62/D4).
-- session_usage: readings of the JSON Claude Code gives the status line command the app sets for the sessions it
--   starts (signoff hook statusline, main/usage-facts.ts).
--   Kept sparsely: the first and the latest reading of each stretch (shared/session-usage.ts keepAs), so the latest
--     row of a session is written over by the next reading while the numbers only move on.
--   NULL: the JSON did not have that number. An absent number is never stored as 0.
--   at: when the app took the reading. cost_usd: Claude Code's estimate at list price, a running total.
--   duration_ms, api_duration_ms: wall clock and time waiting for the API, as reported.
--   *_pct: 0 to 100. *_resets_at: Unix seconds, as reported.
--   Removed with its session.
CREATE TABLE session_usage (
  id INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  at TEXT NOT NULL, model_id TEXT, cost_usd REAL, duration_ms INTEGER, api_duration_ms INTEGER,
  five_hour_pct REAL, five_hour_resets_at INTEGER, seven_day_pct REAL, seven_day_resets_at INTEGER
);
CREATE INDEX session_usage_session ON session_usage(session_id, id);
PRAGMA user_version = 44;
