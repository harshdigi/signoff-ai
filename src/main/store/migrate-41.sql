-- v41: the app's own language servers (SIGNOFF-63).
-- A program you allowed in Settings → Languages is kept in language-server-approvals.json; its proof is kept here,
-- one row per server (kind 'language-server', ref the server's id). They are not add-on approvals, so they get a
-- kind of their own. SQLite cannot widen a CHECK in place: the table is made again and its rows are copied.
ALTER TABLE signatures RENAME TO signatures_v39;
CREATE TABLE signatures (
  kind TEXT NOT NULL CHECK (kind IN ('decision','approval','review','addon','language-server')), ref TEXT NOT NULL,
  mac TEXT NOT NULL, origin TEXT NOT NULL, signed_at TEXT NOT NULL,
  PRIMARY KEY (kind, ref)
);
INSERT INTO signatures (kind, ref, mac, origin, signed_at) SELECT kind, ref, mac, origin, signed_at FROM signatures_v39;
DROP TABLE signatures_v39;
PRAGMA user_version = 41;
