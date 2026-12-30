-- v46: a session starts in the folder you opened, wherever it works later (SIGNOFF-76).
-- sessions.start_cwd: the folder Claude is started in, each time. sessions.cwd stays the folder it works in
--   (signoff register --cwd moves that one). NULL: not known (sessions from before); cwd is used.
ALTER TABLE sessions ADD COLUMN start_cwd TEXT;
PRAGMA user_version = 46;
