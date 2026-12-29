-- v38: fire fighting is opt-in per monitor (SIGNOFF-61, security review M6).
-- An incident starts a Claude session by itself only when the watch says so (firefight = 1). New watches: off.
-- Watches from before this version started one on any incident, so they keep doing it and show the box ticked.
-- A change watch never started one (its own session is told instead), so it stays off.
-- The review request (notify) was already per watch and off unless ticked: nothing to change there.
ALTER TABLE monitors ADD COLUMN firefight INTEGER NOT NULL DEFAULT 0;
UPDATE monitors SET firefight = 1 WHERE kind = 'pr';
PRAGMA user_version = 38;
