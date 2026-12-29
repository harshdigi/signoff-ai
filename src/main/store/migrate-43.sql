-- v43: factory jobs (SIGNOFF-62, step 3).
-- jobs: one run of a team setup that has stages (main/workflows.ts), for a ticket.
--   stage: the stage the app last saw the job in. It is a record, not a switch: the stage is worked out from the
--     facts each time it is read (shared/factory.ts nextStage), and only the app writes what it saw.
--   state: running (waits on a session), waiting_for_you, blocked (a fact is not known, or nothing can move it),
--     done (you accepted the result), stopped.
--   risk_areas: a JSON array of sensitive areas matched on the pieces' diffs (shared/sensitive.ts).
--   lead_session: no foreign key, so removing the session does not fail; the job then reads as stopped.
-- One job per ticket that is not done or stopped.
-- job_events: what the app saw and when. Append-only: a row is never changed.
CREATE TABLE jobs (
  id TEXT PRIMARY KEY, ticket TEXT NOT NULL, workflow TEXT NOT NULL, lead_session TEXT NOT NULL, stage TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('running','waiting_for_you','blocked','done','stopped')),
  risk_areas TEXT NOT NULL DEFAULT '[]', created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX jobs_one_per_ticket ON jobs(ticket) WHERE state NOT IN ('done','stopped');
CREATE TABLE job_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT, job TEXT NOT NULL REFERENCES jobs(id), at TEXT NOT NULL,
  stage TEXT NOT NULL, event TEXT NOT NULL, by TEXT NOT NULL, detail TEXT
);
CREATE INDEX job_events_job ON job_events(job, id);
CREATE TRIGGER job_events_append_only BEFORE UPDATE ON job_events
BEGIN SELECT RAISE(ABORT, 'job_events is append-only'); END;
PRAGMA user_version = 43;
