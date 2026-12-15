-- v34: Claude's work on Map β (SIGNOFF-51), reused while its input is unchanged.
-- map_claude: per project and part (explain:machine:<id>, explain:walk:<node>, map:areas, map:feature:<id>);
-- input_hash: sha1 of the exact input Claude was given; body: the checked result as JSON.
CREATE TABLE map_claude (
  project TEXT NOT NULL, part TEXT NOT NULL, input_hash TEXT NOT NULL, body TEXT NOT NULL, written_at TEXT NOT NULL,
  PRIMARY KEY (project, part)
);
-- map_ai_runs: one row per Claude run, for the usage totals. Tokens and cost are null when the run's output had none.
CREATE TABLE map_ai_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT, project TEXT NOT NULL, part TEXT NOT NULL,
  input_tokens INTEGER, output_tokens INTEGER, cost_usd REAL, ok INTEGER NOT NULL, at TEXT NOT NULL
);
CREATE INDEX map_ai_runs_project ON map_ai_runs (project);
PRAGMA user_version = 34;
