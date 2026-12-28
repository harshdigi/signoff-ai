-- v39: add-on approvals are signed too (SIGNOFF-61, findings C1 and M8).
-- What you allowed an add-on in the app's dialog is kept in addon-approvals.json; its proof is kept here, one row per
-- add-on (kind 'addon', ref the add-on's id). The file counts only while it matches this row and the app's key.
-- SQLite cannot widen a CHECK in place, so the table is made again with the one more kind and its rows are copied.
ALTER TABLE signatures RENAME TO signatures_v37;
CREATE TABLE signatures (
  kind TEXT NOT NULL CHECK (kind IN ('decision','approval','review','addon')), ref TEXT NOT NULL,
  mac TEXT NOT NULL, origin TEXT NOT NULL, signed_at TEXT NOT NULL,
  PRIMARY KEY (kind, ref)
);
INSERT INTO signatures (kind, ref, mac, origin, signed_at) SELECT kind, ref, mac, origin, signed_at FROM signatures_v37;
DROP TABLE signatures_v37;
PRAGMA user_version = 39;
