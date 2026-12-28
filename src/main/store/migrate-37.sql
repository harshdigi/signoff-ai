-- v37: proof that an answer was made in the app (SIGNOFF-61, finding H5).
-- One row per signed answer: kind (decision, approval, review), ref (its id), mac (an HMAC made with the app's own key).
-- origin: window (you answered in the app), dialog (you confirmed a terminal answer in the app), standing (an
-- "allow for this chat" you signed covers it), grandfathered (answered before this version; signed once, at the update).
-- The key is never stored here: a row written by anything but the app does not verify.
CREATE TABLE signatures (
  kind TEXT NOT NULL CHECK (kind IN ('decision','approval','review')), ref TEXT NOT NULL,
  mac TEXT NOT NULL, origin TEXT NOT NULL, signed_at TEXT NOT NULL,
  PRIMARY KEY (kind, ref)
);
PRAGMA user_version = 37;
