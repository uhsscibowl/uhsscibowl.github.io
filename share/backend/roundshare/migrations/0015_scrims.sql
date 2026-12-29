-- /scrim: temporary voice channels (made when they open, deleted when they close; a reminder a day in).
CREATE TABLE IF NOT EXISTS scrims (id INTEGER PRIMARY KEY AUTOINCREMENT, created_by TEXT, name TEXT NOT NULL, roles TEXT NOT NULL DEFAULT '[]',
  users TEXT NOT NULL DEFAULT '[]', opens_at TEXT NOT NULL, closes_at TEXT NOT NULL, channel_id TEXT, reminded INTEGER NOT NULL DEFAULT 0,
  done INTEGER NOT NULL DEFAULT 0, created_at TEXT);
