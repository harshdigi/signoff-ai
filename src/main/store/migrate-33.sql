-- v33: Map β product view (SIGNOFF-51) kept between opens and app restarts.
-- product_models: the reader's model per checkout. project: the main checkout (worktrees of one repo share it);
-- checkout: the folder read. stamp: HEAD + the reader's files (path, size, mtime); a different stamp means rebuild.
-- model: JSON, without Claude's notes (they are attached on every open).
CREATE TABLE product_models (
  project TEXT NOT NULL, checkout TEXT NOT NULL, reader TEXT NOT NULL, stamp TEXT NOT NULL, model TEXT NOT NULL, built_at TEXT NOT NULL,
  PRIMARY KEY (project, checkout)
);
-- product_layouts: node places per project and view (level + focus), from ELK and from dragging. layout: JSON.
CREATE TABLE product_layouts (
  project TEXT NOT NULL, view TEXT NOT NULL, layout TEXT NOT NULL, updated_at TEXT NOT NULL,
  PRIMARY KEY (project, view)
);
-- map_version: moves on every write to the map tables, so the window can tell map changes from other board changes.
-- Bumped, or put back at 1 when Start fresh emptied it. Not INSERT OR REPLACE: an upsert outside (ON CONFLICT DO
-- UPDATE) overrides a trigger's conflict handling, and that insert then fails.
CREATE TABLE map_version (id INTEGER PRIMARY KEY CHECK (id = 1), n INTEGER NOT NULL);
INSERT INTO map_version (id, n) VALUES (1, 0);
CREATE TRIGGER map_entities_ins AFTER INSERT ON map_entities BEGIN UPDATE map_version SET n = n + 1 WHERE id = 1; INSERT INTO map_version (id, n) SELECT 1, 1 WHERE NOT EXISTS (SELECT 1 FROM map_version WHERE id = 1); END;
CREATE TRIGGER map_entities_upd AFTER UPDATE ON map_entities BEGIN UPDATE map_version SET n = n + 1 WHERE id = 1; INSERT INTO map_version (id, n) SELECT 1, 1 WHERE NOT EXISTS (SELECT 1 FROM map_version WHERE id = 1); END;
CREATE TRIGGER map_entities_del AFTER DELETE ON map_entities BEGIN UPDATE map_version SET n = n + 1 WHERE id = 1; INSERT INTO map_version (id, n) SELECT 1, 1 WHERE NOT EXISTS (SELECT 1 FROM map_version WHERE id = 1); END;
CREATE TRIGGER map_links_ins AFTER INSERT ON map_links BEGIN UPDATE map_version SET n = n + 1 WHERE id = 1; INSERT INTO map_version (id, n) SELECT 1, 1 WHERE NOT EXISTS (SELECT 1 FROM map_version WHERE id = 1); END;
CREATE TRIGGER map_links_upd AFTER UPDATE ON map_links BEGIN UPDATE map_version SET n = n + 1 WHERE id = 1; INSERT INTO map_version (id, n) SELECT 1, 1 WHERE NOT EXISTS (SELECT 1 FROM map_version WHERE id = 1); END;
CREATE TRIGGER map_links_del AFTER DELETE ON map_links BEGIN UPDATE map_version SET n = n + 1 WHERE id = 1; INSERT INTO map_version (id, n) SELECT 1, 1 WHERE NOT EXISTS (SELECT 1 FROM map_version WHERE id = 1); END;
CREATE TRIGGER map_properties_ins AFTER INSERT ON map_properties BEGIN UPDATE map_version SET n = n + 1 WHERE id = 1; INSERT INTO map_version (id, n) SELECT 1, 1 WHERE NOT EXISTS (SELECT 1 FROM map_version WHERE id = 1); END;
CREATE TRIGGER map_properties_upd AFTER UPDATE ON map_properties BEGIN UPDATE map_version SET n = n + 1 WHERE id = 1; INSERT INTO map_version (id, n) SELECT 1, 1 WHERE NOT EXISTS (SELECT 1 FROM map_version WHERE id = 1); END;
CREATE TRIGGER map_properties_del AFTER DELETE ON map_properties BEGIN UPDATE map_version SET n = n + 1 WHERE id = 1; INSERT INTO map_version (id, n) SELECT 1, 1 WHERE NOT EXISTS (SELECT 1 FROM map_version WHERE id = 1); END;
CREATE TRIGGER map_traces_ins AFTER INSERT ON map_traces BEGIN UPDATE map_version SET n = n + 1 WHERE id = 1; INSERT INTO map_version (id, n) SELECT 1, 1 WHERE NOT EXISTS (SELECT 1 FROM map_version WHERE id = 1); END;
CREATE TRIGGER map_traces_upd AFTER UPDATE ON map_traces BEGIN UPDATE map_version SET n = n + 1 WHERE id = 1; INSERT INTO map_version (id, n) SELECT 1, 1 WHERE NOT EXISTS (SELECT 1 FROM map_version WHERE id = 1); END;
CREATE TRIGGER map_traces_del AFTER DELETE ON map_traces BEGIN UPDATE map_version SET n = n + 1 WHERE id = 1; INSERT INTO map_version (id, n) SELECT 1, 1 WHERE NOT EXISTS (SELECT 1 FROM map_version WHERE id = 1); END;
CREATE TRIGGER map_comments_ins AFTER INSERT ON map_comments BEGIN UPDATE map_version SET n = n + 1 WHERE id = 1; INSERT INTO map_version (id, n) SELECT 1, 1 WHERE NOT EXISTS (SELECT 1 FROM map_version WHERE id = 1); END;
CREATE TRIGGER map_comments_upd AFTER UPDATE ON map_comments BEGIN UPDATE map_version SET n = n + 1 WHERE id = 1; INSERT INTO map_version (id, n) SELECT 1, 1 WHERE NOT EXISTS (SELECT 1 FROM map_version WHERE id = 1); END;
CREATE TRIGGER map_comments_del AFTER DELETE ON map_comments BEGIN UPDATE map_version SET n = n + 1 WHERE id = 1; INSERT INTO map_version (id, n) SELECT 1, 1 WHERE NOT EXISTS (SELECT 1 FROM map_version WHERE id = 1); END;
PRAGMA user_version = 33;
