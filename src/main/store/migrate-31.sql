-- v31: God mode beta (SIGNOFF-51), a project map that grows session by session.
-- sessions.god_mode: the session's own choice (1 on, 0 off); null follows Settings → Beta.
-- The map is keyed by repo: the main checkout's folder, so worktrees of one repo share one map.
-- source graph: read from the code graph (always verified); claude: added with signoff map add.
ALTER TABLE sessions ADD COLUMN god_mode INTEGER;
CREATE TABLE map_entities (
  id INTEGER PRIMARY KEY, repo TEXT NOT NULL, module TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('endpoint','service','table','job','client','screen','other')),
  name TEXT NOT NULL, file TEXT NOT NULL, line INTEGER, about TEXT,
  source TEXT NOT NULL CHECK (source IN ('graph','claude')),
  verified INTEGER NOT NULL DEFAULT 0,
  session_id TEXT, created_at TEXT NOT NULL,
  UNIQUE (repo, name, file)
);
CREATE INDEX map_entities_repo ON map_entities(repo, module);
CREATE TABLE map_links (
  id INTEGER PRIMARY KEY, from_id INTEGER NOT NULL REFERENCES map_entities(id), to_id INTEGER NOT NULL REFERENCES map_entities(id),
  label TEXT NOT NULL DEFAULT '', source TEXT NOT NULL CHECK (source IN ('graph','claude')),
  session_id TEXT, created_at TEXT NOT NULL,
  UNIQUE (from_id, to_id, label)
);
-- pending: the value the user asked Claude to change it to; cleared when Claude sets the property again.
CREATE TABLE map_properties (
  id INTEGER PRIMARY KEY, entity_id INTEGER NOT NULL REFERENCES map_entities(id), key TEXT NOT NULL,
  label TEXT NOT NULL, value TEXT NOT NULL, options TEXT NOT NULL DEFAULT '[]', bind TEXT,
  session_id TEXT, updated_at TEXT NOT NULL, pending TEXT,
  UNIQUE (entity_id, key)
);
-- steps: JSON list of { entity, label }. A trace is always shown as inferred.
CREATE TABLE map_traces (
  id INTEGER PRIMARY KEY, repo TEXT NOT NULL, title TEXT NOT NULL, steps TEXT NOT NULL,
  session_id TEXT, created_at TEXT NOT NULL
);
CREATE TABLE map_comments (
  id INTEGER PRIMARY KEY, entity_id INTEGER NOT NULL REFERENCES map_entities(id), author TEXT NOT NULL,
  text TEXT NOT NULL, parent_id INTEGER REFERENCES map_comments(id), resolved INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
PRAGMA user_version = 31;
