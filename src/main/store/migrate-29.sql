-- v29: what a review's change affects outside its diff, from the code graph (SIGNOFF-46-GRAPH/D1). JSON
-- { files: [{ file, via }], more, note }, or null when no graph was used.
ALTER TABLE reviews ADD COLUMN impact TEXT;
PRAGMA user_version = 29;
