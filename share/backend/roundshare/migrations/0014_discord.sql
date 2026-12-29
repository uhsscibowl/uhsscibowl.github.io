-- Discord: a person's linked Discord user ID (no Discord usernames stored except captains', in people.discord), and each
-- packet's discussion channel with its idle and season warnings.
ALTER TABLE people ADD COLUMN discord_id TEXT;
CREATE INDEX IF NOT EXISTS people_discord ON people(discord_id);
CREATE TABLE IF NOT EXISTS packet_channels (packet_id INTEGER PRIMARY KEY, channel_id TEXT NOT NULL, created_at TEXT,
  warned_msg TEXT, warned_at TEXT, season_warned INTEGER NOT NULL DEFAULT 0);
