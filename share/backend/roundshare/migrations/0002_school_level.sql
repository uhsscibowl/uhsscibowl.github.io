-- Schools have a level (HS or MS) that their packets take; checks record when they started
-- (so a packet load can show a spinner without asking the shared Dict for every question).
ALTER TABLE schools ADD COLUMN level TEXT NOT NULL DEFAULT 'HS' CHECK (level IN ('HS', 'MS'));
ALTER TABLE questions ADD COLUMN check_started_at TEXT;
