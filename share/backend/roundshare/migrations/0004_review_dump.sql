-- December 2026, round 7: dismissed suggestions and check overrides on questions, the prompt each AI call used,
-- each school's Dump packet, PDF snapshots of published packets, configurable packet reviews and AI imports.
ALTER TABLE questions ADD COLUMN dismissed TEXT NOT NULL DEFAULT '[]';
ALTER TABLE questions ADD COLUMN check_override TEXT;
ALTER TABLE questions ADD COLUMN check_prompt TEXT;
ALTER TABLE packets ADD COLUMN kind TEXT;
ALTER TABLE packets ADD COLUMN snapshot TEXT;
ALTER TABLE packet_reviews ADD COLUMN settings TEXT;
ALTER TABLE packet_reviews ADD COLUMN prompt TEXT;
ALTER TABLE ai_usage ADD COLUMN heavy INTEGER NOT NULL DEFAULT 0;
CREATE TABLE IF NOT EXISTS ai_prompts (
  hash       TEXT PRIMARY KEY,
  text       TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS packets_kind ON packets(school_id, kind)
