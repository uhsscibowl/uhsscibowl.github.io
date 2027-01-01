-- /destroy: channels set to be deleted at a time (on a ten-minute mark; the ticks cron deletes them).
CREATE TABLE channel_ends (
  channel_id TEXT PRIMARY KEY,
  ends_at TEXT NOT NULL,
  set_by TEXT
);
