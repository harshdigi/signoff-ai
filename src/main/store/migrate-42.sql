-- v42: the gate and the review loop of a team (SIGNOFF-62, step 2).
-- gate_runs: one row per gate command the app ran for a piece (a team member's session), on one commit.
--   repo: the repo whose gate commands ran. sha: the commit the worktree was on. output: the last lines printed.
--   A run counts only when the app sealed it (signatures, kind 'gate', ref: the row's id) and only for its sha.
-- hand_overs: each time a piece that edits code was handed over (signoff done), with the commit and what the gate said.
--   gate: 'green', or 'not set' (the repo had no gate command, so nothing ran).
-- review_findings: what the reviewer found on a piece, and the implementer's reply.
--   piece: the implementer's session. round: the round it was raised or last sent in. line NULL: the whole file.
--   elsewhere: why the file counts although the piece did not change it. sent_at NULL: not sent to the implementer yet.
--   escalation: the card that put it to you. ruling: what you ruled on it there.
CREATE TABLE gate_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT NOT NULL, repo TEXT NOT NULL, sha TEXT NOT NULL,
  label TEXT NOT NULL, command TEXT NOT NULL, status TEXT NOT NULL CHECK (status IN ('passed', 'failed', 'error')),
  output TEXT NOT NULL DEFAULT '', started_at TEXT NOT NULL, ended_at TEXT NOT NULL
);
CREATE INDEX gate_runs_session ON gate_runs(session_id, sha);
CREATE TABLE hand_overs (
  id INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT NOT NULL, sha TEXT NOT NULL,
  gate TEXT NOT NULL CHECK (gate IN ('green', 'not set')), at TEXT NOT NULL
);
CREATE INDEX hand_overs_session ON hand_overs(session_id);
CREATE TABLE review_findings (
  id INTEGER PRIMARY KEY AUTOINCREMENT, piece TEXT NOT NULL, reviewer TEXT NOT NULL, round INTEGER NOT NULL,
  file TEXT NOT NULL, line INTEGER, text TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'open' CHECK (state IN ('open', 'fixed', 'disputed', 'closed', 'withdrawn')),
  reply TEXT, elsewhere TEXT, sent_at TEXT, escalation TEXT, ruling TEXT,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE INDEX review_findings_piece ON review_findings(piece);
-- signatures: the app seals each gate run (kind 'gate'). SQLite cannot widen a CHECK in place, so the table is
--   made again with the one more kind and its rows are copied, as v39 and v41 did.
ALTER TABLE signatures RENAME TO signatures_v41;
CREATE TABLE signatures (
  kind TEXT NOT NULL CHECK (kind IN ('decision','approval','review','addon','language-server','gate')), ref TEXT NOT NULL,
  mac TEXT NOT NULL, origin TEXT NOT NULL, signed_at TEXT NOT NULL,
  PRIMARY KEY (kind, ref)
);
INSERT INTO signatures (kind, ref, mac, origin, signed_at) SELECT kind, ref, mac, origin, signed_at FROM signatures_v41;
DROP TABLE signatures_v41;
PRAGMA user_version = 42;
