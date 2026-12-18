-- December 2026, round 11: packet-order warnings ignored for a packet (a JSON list of kinds and single warnings).
ALTER TABLE packets ADD COLUMN ignored TEXT NOT NULL DEFAULT '[]'
