-- v35: live session status, reported by the plugin's hooks (signoff hook activity <event>).
-- status: working | waiting | done | error | idle; detail: short label (the current tool, or what it waits on you for).
-- since: when this status began (for "waiting for 3 min"); at_ms: when the hook ran, so a late async hook never
-- overwrites a newer one. No foreign key: a hook must never fail because the session row is not there yet.
CREATE TABLE session_activity (
  session_id TEXT PRIMARY KEY,
  status TEXT NOT NULL CHECK (status IN ('working','waiting','done','error','idle')),
  detail TEXT, since TEXT NOT NULL, updated_at TEXT NOT NULL, at_ms INTEGER NOT NULL
);
PRAGMA user_version = 35;
