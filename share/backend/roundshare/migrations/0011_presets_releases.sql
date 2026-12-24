-- PDF presets for a school and for each tag (by name, lowercase; '' is the school's own), the settings a packet was
-- published with, and releases: a captain lets people of their own school read a packet another school published.
CREATE TABLE IF NOT EXISTS pdf_presets (school_id INTEGER NOT NULL, tag TEXT NOT NULL DEFAULT '', settings TEXT NOT NULL,
  updated_by INTEGER, updated_at TEXT, PRIMARY KEY (school_id, tag));
ALTER TABLE packets ADD COLUMN pdf_settings TEXT;
CREATE TABLE IF NOT EXISTS packet_releases (packet_id INTEGER NOT NULL, by_school INTEGER NOT NULL, school_id INTEGER, person_id INTEGER,
  group_id INTEGER, released_by INTEGER, created_at TEXT,
  CHECK ((school_id IS NOT NULL) + (person_id IS NOT NULL) + (group_id IS NOT NULL) = 1));
CREATE INDEX IF NOT EXISTS packet_releases_packet ON packet_releases(packet_id);
