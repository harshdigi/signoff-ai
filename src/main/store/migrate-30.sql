-- v30: the agent a session runs on (SIGNOFF-49): null or 'claude' (Claude Code in a terminal) or 'antigravity'
-- (Antigravity through ACP). engine_ref: Antigravity's own conversation id, for resuming it.
ALTER TABLE sessions ADD COLUMN engine TEXT;
ALTER TABLE sessions ADD COLUMN engine_ref TEXT;
PRAGMA user_version = 30;
