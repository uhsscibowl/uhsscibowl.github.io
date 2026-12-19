-- December 2026, round 12: deleted questions go to their school's Deleted packet (kind 'deleted', captains only),
-- with the time they were deleted.
ALTER TABLE questions ADD COLUMN deleted_at TEXT
