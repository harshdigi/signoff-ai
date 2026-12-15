-- v28: sensitive reviews (SIGNOFF-44-REVIEW/D1-D3). sensitive: JSON list of the areas a review touches and why
-- (rule hits and Claude's own reasons), null when none. checks: JSON list of the area checklist and Claude's
-- assumptions, each open, ticked or answered; a sensitive review cannot be accepted while one is open.
ALTER TABLE reviews ADD COLUMN sensitive TEXT;
ALTER TABLE reviews ADD COLUMN checks TEXT;
PRAGMA user_version = 28;
