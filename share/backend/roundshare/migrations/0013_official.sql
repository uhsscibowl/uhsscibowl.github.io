-- Official packets: a roundshare's due date (YYYY-MM-DD) and the name's parenthetical detail ("School (detail) MM/DD/YYYY").
ALTER TABLE packets ADD COLUMN official INTEGER NOT NULL DEFAULT 0;
ALTER TABLE packets ADD COLUMN official_date TEXT;
ALTER TABLE packets ADD COLUMN name_detail TEXT NOT NULL DEFAULT '';
