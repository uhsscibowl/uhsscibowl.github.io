-- Generate: read lists (recorded additions of whole rounds or single questions, per person) and generated packets.
CREATE TABLE IF NOT EXISTS gen_batches (id INTEGER PRIMARY KEY AUTOINCREMENT, person_id INTEGER NOT NULL, added_by INTEGER,
  created_at TEXT NOT NULL, source TEXT NOT NULL DEFAULT 'manual');
CREATE INDEX IF NOT EXISTS gen_batches_person ON gen_batches(person_id);
CREATE TABLE IF NOT EXISTS gen_read_items (batch_id INTEGER NOT NULL, set_name TEXT, round TEXT, qid TEXT);
CREATE INDEX IF NOT EXISTS gen_read_items_batch ON gen_read_items(batch_id);
CREATE TABLE IF NOT EXISTS gen_packets (id INTEGER PRIMARY KEY AUTOINCREMENT, owner_id INTEGER NOT NULL, name TEXT NOT NULL,
  created_at TEXT NOT NULL, params TEXT NOT NULL, qids TEXT NOT NULL, settings TEXT, users TEXT NOT NULL DEFAULT '[]',
  shared TEXT NOT NULL DEFAULT '[]', batches TEXT NOT NULL DEFAULT '[]');
