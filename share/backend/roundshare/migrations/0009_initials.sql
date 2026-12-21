-- December 2026, round 16: initials (1 to 3 letters, set by captains; printed in PDFs when chosen, "NA" when unset),
-- and 20 packet reviews a day per captain while testing.
ALTER TABLE people ADD COLUMN initials TEXT;
UPDATE settings SET value = '20' WHERE key = 'review_daily_person'
