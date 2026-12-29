-- v45: a review is updated in place (SIGNOFF-67).
-- reviews.version: 1 when posted, one more each time its session proposes it again. Signing off names the version you
--   looked at, so a version that arrived meanwhile is never signed unseen.
-- reviews.removed: a JSON array of files the version before had and this one does not; NULL: none.
-- review_changes.version: the review version in which this file's diff last changed.
ALTER TABLE reviews ADD COLUMN version INTEGER NOT NULL DEFAULT 1;
ALTER TABLE reviews ADD COLUMN removed TEXT;
ALTER TABLE review_changes ADD COLUMN version INTEGER NOT NULL DEFAULT 1;
PRAGMA user_version = 45;
