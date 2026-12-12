-- Initial schema (WebsiteSpecification.md §13).  Times are ISO-8601 UTC strings.

CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS schools (
  id         INTEGER PRIMARY KEY,
  name       TEXT NOT NULL UNIQUE,
  slug       TEXT NOT NULL UNIQUE,
  active     INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS images (
  id          INTEGER PRIMARY KEY,
  sha256      TEXT NOT NULL UNIQUE,
  path        TEXT NOT NULL,
  mime        TEXT NOT NULL,
  width       INTEGER NOT NULL,
  height      INTEGER NOT NULL,
  size        INTEGER NOT NULL,
  uploaded_by INTEGER,
  created_at  TEXT NOT NULL,
  unreferenced_since TEXT
);

CREATE TABLE IF NOT EXISTS people (
  id              INTEGER PRIMARY KEY,
  school_id       INTEGER REFERENCES schools(id),
  username        TEXT NOT NULL UNIQUE
                  CHECK (length(username) BETWEEN 3 AND 10 AND username NOT GLOB '*[^a-z]*'),
  role            TEXT NOT NULL CHECK (role IN ('captain', 'student')),
  discord         TEXT,
  grade           TEXT CHECK (grade IN ('6', '7', '8', '9', '10', '11', '12', 'unc')),
  code_hash       TEXT UNIQUE,
  deleted_at      TEXT,
  prefs           TEXT NOT NULL DEFAULT '{}',
  logo_image_id   INTEGER REFERENCES images(id),
  created_at      TEXT NOT NULL,
  last_seen_at    TEXT
);
CREATE INDEX IF NOT EXISTS people_school ON people(school_id);

CREATE TABLE IF NOT EXISTS packets (
  id                 INTEGER PRIMARY KEY,
  school_id          INTEGER NOT NULL REFERENCES schools(id),
  name               TEXT NOT NULL,
  level              TEXT NOT NULL CHECK (level IN ('HS', 'MS')),
  difficulty         TEXT CHECK (difficulty IN ('RR', 'Early DE', 'Mid DE', 'Late DE')),
  print_difficulty   INTEGER NOT NULL DEFAULT 0,
  created_by         INTEGER REFERENCES people(id),
  created_at         TEXT NOT NULL,
  updated_at         TEXT NOT NULL,
  published_at       TEXT,
  first_published_at TEXT,
  audience           TEXT CHECK (audience IN ('everyone', 'chosen')),
  UNIQUE (school_id, name)
);

-- Edit access list.  A new packet gets one row for its own school; captains can narrow it
-- to chosen members and add other schools or people.
CREATE TABLE IF NOT EXISTS packet_editors (
  packet_id INTEGER NOT NULL REFERENCES packets(id) ON DELETE CASCADE,
  school_id INTEGER REFERENCES schools(id),
  person_id INTEGER REFERENCES people(id),
  CHECK ((school_id IS NULL) <> (person_id IS NULL))
);
CREATE INDEX IF NOT EXISTS packet_editors_packet ON packet_editors(packet_id);
CREATE INDEX IF NOT EXISTS packet_editors_person ON packet_editors(person_id);
CREATE INDEX IF NOT EXISTS packet_editors_school ON packet_editors(school_id);

CREATE TABLE IF NOT EXISTS packet_audience (
  packet_id INTEGER NOT NULL REFERENCES packets(id) ON DELETE CASCADE,
  school_id INTEGER REFERENCES schools(id),
  person_id INTEGER REFERENCES people(id),
  CHECK ((school_id IS NULL) <> (person_id IS NULL))
);
CREATE INDEX IF NOT EXISTS packet_audience_packet ON packet_audience(packet_id);

CREATE TABLE IF NOT EXISTS tags (
  id         INTEGER PRIMARY KEY,
  name       TEXT NOT NULL UNIQUE,
  created_by INTEGER REFERENCES people(id),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS packet_tags (
  packet_id INTEGER NOT NULL REFERENCES packets(id) ON DELETE CASCADE,
  tag_id    INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
  PRIMARY KEY (packet_id, tag_id)
);

CREATE TABLE IF NOT EXISTS questions (
  id              TEXT PRIMARY KEY,
  packet_id       INTEGER NOT NULL REFERENCES packets(id) ON DELETE CASCADE,
  position        REAL NOT NULL,
  type            TEXT NOT NULL CHECK (type IN ('TOSS-UP', 'BONUS')),
  subject         TEXT NOT NULL,
  subcategory     TEXT NOT NULL DEFAULT '',
  kind            TEXT NOT NULL CHECK (kind IN ('SA', 'MC', 'IDENTIFY', 'ORDER', 'VISUAL')),
  stem            TEXT NOT NULL DEFAULT '',
  options         TEXT NOT NULL DEFAULT '[]',
  answer          TEXT NOT NULL DEFAULT '',
  answer_text     TEXT NOT NULL DEFAULT '',
  accept          TEXT NOT NULL DEFAULT '[]',
  reject          TEXT NOT NULL DEFAULT '[]',
  notes           TEXT NOT NULL DEFAULT '',
  image_id        INTEGER REFERENCES images(id),
  parts           TEXT NOT NULL DEFAULT '[]',
  author_id       INTEGER REFERENCES people(id),
  first_edited_at TEXT,
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL,
  updated_by      INTEGER REFERENCES people(id),
  version         INTEGER NOT NULL DEFAULT 1,
  check_hash        TEXT,
  check_verdict     TEXT CHECK (check_verdict IN ('Verified', 'Minor Issues', 'Major Issues')),
  check_feedback    TEXT,
  check_type        TEXT,
  check_subject     TEXT,
  check_subcategory TEXT,
  check_also_accept TEXT,
  check_neg_bait    REAL,
  check_difficulty  TEXT,
  checked_at        TEXT,
  checked_by        INTEGER REFERENCES people(id)
);
CREATE INDEX IF NOT EXISTS questions_packet ON questions(packet_id, position);
CREATE INDEX IF NOT EXISTS questions_author ON questions(author_id, first_edited_at);

CREATE TABLE IF NOT EXISTS deleted_questions (
  id         TEXT PRIMARY KEY,
  packet_id  INTEGER,
  deleted_by INTEGER REFERENCES people(id),
  deleted_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS contributors (
  question_id TEXT NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
  person_id   INTEGER NOT NULL REFERENCES people(id),
  first_at    TEXT NOT NULL,
  PRIMARY KEY (question_id, person_id)
);

CREATE TABLE IF NOT EXISTS pdf_cache (
  packet_id     INTEGER NOT NULL REFERENCES packets(id) ON DELETE CASCADE,
  settings_hash TEXT NOT NULL,
  content_hash  TEXT NOT NULL,
  path          TEXT NOT NULL,
  size          INTEGER NOT NULL,
  created_at    TEXT NOT NULL,
  PRIMARY KEY (packet_id, settings_hash)
);

CREATE TABLE IF NOT EXISTS ai_usage (
  person_id     INTEGER NOT NULL REFERENCES people(id),
  day           TEXT NOT NULL,
  tokens        INTEGER NOT NULL DEFAULT 0,
  requests      INTEGER NOT NULL DEFAULT 0,
  last_check_at TEXT,
  PRIMARY KEY (person_id, day)
);

CREATE TABLE IF NOT EXISTS ai_model_usage (
  provider     TEXT NOT NULL,
  model        TEXT NOT NULL,
  day          TEXT NOT NULL,
  requests     INTEGER NOT NULL DEFAULT 0,
  tokens       INTEGER NOT NULL DEFAULT 0,
  last_limits  TEXT,
  PRIMARY KEY (provider, model, day)
);

CREATE TABLE IF NOT EXISTS packet_reviews (
  id           INTEGER PRIMARY KEY,
  packet_id    INTEGER NOT NULL REFERENCES packets(id) ON DELETE CASCADE,
  requested_by INTEGER NOT NULL REFERENCES people(id),
  day          TEXT NOT NULL,
  status       TEXT NOT NULL CHECK (status IN ('running', 'done', 'failed')),
  content_hash TEXT NOT NULL,
  result       TEXT,
  created_at   TEXT NOT NULL,
  finished_at  TEXT
);
CREATE INDEX IF NOT EXISTS packet_reviews_packet ON packet_reviews(packet_id, id);

CREATE TABLE IF NOT EXISTS compile_log (
  id        INTEGER PRIMARY KEY,
  person_id INTEGER REFERENCES people(id),
  at        TEXT NOT NULL,
  packets   INTEGER NOT NULL,
  seconds   REAL NOT NULL,
  cached    INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS signin_failures (ip_hash TEXT NOT NULL, at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS signin_failures_ip ON signin_failures(ip_hash, at);
