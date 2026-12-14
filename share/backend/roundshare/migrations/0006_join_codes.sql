-- December 2026, round 9: schools' join codes ("JOIN" + 6 letters or digits, made the first time one is shown),
-- and the other models' opinions when a check says the answer key is wrong.
ALTER TABLE schools ADD COLUMN join_code TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS schools_join ON schools(join_code);
ALTER TABLE questions ADD COLUMN check_dispute TEXT
