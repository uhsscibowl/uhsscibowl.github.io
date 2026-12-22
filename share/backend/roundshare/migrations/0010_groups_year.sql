-- December 2026, round 17: groups of people (per school; every school has a Captains group whose members are its captains),
-- usable on edit lists and audiences; "captains" audience; the captain-started new school year; packet views;
-- AI settings and allowances come from the code only (stored copies removed); fixes found in the data.
CREATE TABLE IF NOT EXISTS people_groups (id INTEGER PRIMARY KEY AUTOINCREMENT, school_id INTEGER NOT NULL, name TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'custom', created_at TEXT, UNIQUE (school_id, name));
CREATE TABLE IF NOT EXISTS group_members (group_id INTEGER NOT NULL, person_id INTEGER NOT NULL, PRIMARY KEY (group_id, person_id));
CREATE TABLE packet_editors_new (
  packet_id INTEGER NOT NULL REFERENCES packets(id) ON DELETE CASCADE,
  school_id INTEGER REFERENCES schools(id),
  person_id INTEGER REFERENCES people(id),
  group_id INTEGER REFERENCES people_groups(id),
  CHECK ((school_id IS NOT NULL) + (person_id IS NOT NULL) + (group_id IS NOT NULL) = 1)
);
INSERT INTO packet_editors_new (packet_id, school_id, person_id) SELECT packet_id, school_id, person_id FROM packet_editors;
DROP TABLE packet_editors;
ALTER TABLE packet_editors_new RENAME TO packet_editors;
CREATE INDEX IF NOT EXISTS packet_editors_packet ON packet_editors(packet_id);
CREATE TABLE packet_audience_new (
  packet_id INTEGER NOT NULL REFERENCES packets(id) ON DELETE CASCADE,
  school_id INTEGER REFERENCES schools(id),
  person_id INTEGER REFERENCES people(id),
  group_id INTEGER REFERENCES people_groups(id),
  CHECK ((school_id IS NOT NULL) + (person_id IS NOT NULL) + (group_id IS NOT NULL) = 1)
);
INSERT INTO packet_audience_new (packet_id, school_id, person_id) SELECT packet_id, school_id, person_id FROM packet_audience;
DROP TABLE packet_audience;
ALTER TABLE packet_audience_new RENAME TO packet_audience;
CREATE INDEX IF NOT EXISTS packet_audience_packet ON packet_audience(packet_id);
CREATE INDEX IF NOT EXISTS packet_editors_person ON packet_editors(person_id);
CREATE INDEX IF NOT EXISTS packet_editors_school ON packet_editors(school_id);
INSERT OR IGNORE INTO people_groups (school_id, name, kind, created_at) SELECT id, 'Captains', 'captains', datetime('now') FROM schools;
-- every captain of every school (the "Captains" audience when publishing); school 0 stands for none
INSERT OR IGNORE INTO people_groups (school_id, name, kind, created_at) VALUES (0, 'Captains', 'allcaptains', datetime('now'));
ALTER TABLE schools ADD COLUMN new_year INTEGER;
-- this season's grades already went up automatically (July 2026): nothing to start until July 2027
UPDATE schools SET new_year = 2026;
CREATE TABLE IF NOT EXISTS packet_views (person_id INTEGER NOT NULL, packet_id INTEGER NOT NULL, at TEXT NOT NULL,
  PRIMARY KEY (person_id, packet_id));
DELETE FROM settings WHERE key IN ('warm_hours', 'ai_user_daily_tokens', 'ai_global_daily_tokens', 'review_daily_site',
  'review_daily_person', 'check_gap_seconds', 'ai_models', 'ai_order_check', 'ai_order_visual', 'ai_model_classify',
  'ai_model_review', 'allowances', 'guards', 'last_rollover_season');
UPDATE questions SET subject = 'Mathematics' WHERE subject = 'Math';
UPDATE questions SET answer = '' WHERE kind = 'MC' AND answer NOT IN ('W', 'X', 'Y', 'Z', '');
UPDATE questions SET stem = trim(stem) WHERE stem != trim(stem);
UPDATE questions SET answer = trim(answer) WHERE answer != trim(answer)
