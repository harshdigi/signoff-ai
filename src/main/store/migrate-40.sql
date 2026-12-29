-- v40: the requirement and the result (SIGNOFF-62, step 1).
-- requirements: what you asked for, per plan (a ticket key, else a session id); one row per version.
--   decision: the card that carries this version. A version counts once you approved that card in the app.
--   out_of_scope: a JSON array of strings.
-- requirement_criteria: what done means, numbered from 1 within a version. There is no status column: a criterion's
--   status is worked out from its test cases each time it is read (shared/requirement.ts criterionStatus).
-- test_cases.criterion: the criterion a case proves; criterion_version: the requirement version it was tied in.
--   Both NULL: not tied to a criterion (every case from before this version).
-- test_cases.verified_session: the session that recorded the status; NULL: you did, or the row is older.
CREATE TABLE requirements (
  plan TEXT NOT NULL, version INTEGER NOT NULL, goal TEXT NOT NULL, out_of_scope TEXT NOT NULL DEFAULT '[]',
  decision TEXT NOT NULL REFERENCES decisions(id), created_at TEXT NOT NULL,
  PRIMARY KEY (plan, version)
);
CREATE UNIQUE INDEX requirements_decision ON requirements(decision);
CREATE TABLE requirement_criteria (
  plan TEXT NOT NULL, version INTEGER NOT NULL, idx INTEGER NOT NULL, text TEXT NOT NULL,
  PRIMARY KEY (plan, version, idx),
  FOREIGN KEY (plan, version) REFERENCES requirements(plan, version)
);
ALTER TABLE test_cases ADD COLUMN criterion INTEGER;
ALTER TABLE test_cases ADD COLUMN criterion_version INTEGER;
ALTER TABLE test_cases ADD COLUMN verified_session TEXT;
PRAGMA user_version = 40;
