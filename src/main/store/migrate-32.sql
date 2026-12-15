-- v32: Map β zoom levels (SIGNOFF-51). Claude can suggest where else a change could fit; the user accepts or dismisses.
-- status: accepted (every existing row), suggested (signoff map add --suggested), dismissed (hidden from the map).
-- reason: why Claude suggested it.
ALTER TABLE map_entities ADD COLUMN status TEXT NOT NULL DEFAULT 'accepted' CHECK (status IN ('accepted','suggested','dismissed'));
ALTER TABLE map_entities ADD COLUMN reason TEXT;
PRAGMA user_version = 32;
