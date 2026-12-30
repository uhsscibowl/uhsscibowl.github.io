-- Scrims: open to anyone (a Join button) or invite only, their embed in #scrims, and cancelled ones.
ALTER TABLE scrims ADD COLUMN access TEXT NOT NULL DEFAULT 'closed';
ALTER TABLE scrims ADD COLUMN message_id TEXT;
ALTER TABLE scrims ADD COLUMN cancelled INTEGER NOT NULL DEFAULT 0;
