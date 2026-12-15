-- v36: the watchdog's statuses and two facts from the hooks (round B).
-- crashed: Claude Code ended without its SessionEnd hook; stuck: "working" with no hook, no transcript write and no CPU
-- for a long time. mode: permission_mode from the last hook that carried it. prompt_key: a short hash of the start of
-- the last submitted prompt (never the text), to confirm a typed message arrived. Each fact has its own at_ms guard.
-- SQLite cannot change a CHECK in place: the table is made again and its rows copied.
CREATE TABLE session_activity_v36 (
  session_id TEXT PRIMARY KEY,
  status TEXT NOT NULL CHECK (status IN ('working','waiting','done','error','idle','crashed','stuck')),
  detail TEXT, since TEXT NOT NULL, updated_at TEXT NOT NULL, at_ms INTEGER NOT NULL,
  mode TEXT, mode_at_ms INTEGER, prompt_key TEXT, prompt_at_ms INTEGER
);
INSERT INTO session_activity_v36 (session_id, status, detail, since, updated_at, at_ms)
  SELECT session_id, status, detail, since, updated_at, at_ms FROM session_activity;
DROP TABLE session_activity;
ALTER TABLE session_activity_v36 RENAME TO session_activity;
PRAGMA user_version = 36;
