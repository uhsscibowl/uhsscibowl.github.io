-- December 2026, round 8: every active school gets its Dump packet now (they used to be made on first use),
-- and all AI results so far are erased (the check prompt changed): checks, packet reviews and stored prompts.
UPDATE packets SET name = name || ' (old)' WHERE lower(name) = 'dump' AND kind IS NULL;
INSERT INTO packets (school_id, name, level, kind, created_at, updated_at)
  SELECT id, 'Dump', COALESCE(level, 'HS'), 'dump', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  FROM schools WHERE active = 1 AND id NOT IN (SELECT school_id FROM packets WHERE kind = 'dump' AND school_id IS NOT NULL);
INSERT INTO packet_editors (packet_id, school_id)
  SELECT id, school_id FROM packets WHERE kind = 'dump' AND id NOT IN (SELECT packet_id FROM packet_editors);
UPDATE questions SET check_hash = NULL, check_verdict = NULL, check_feedback = NULL, check_type = NULL, check_subject = NULL,
  check_subcategory = NULL, check_also_accept = NULL, check_neg_bait = NULL, check_difficulty = NULL, checked_at = NULL,
  checked_by = NULL, check_started_at = NULL, check_model = NULL, check_thoughts = NULL, check_answer = NULL,
  check_override = NULL, check_prompt = NULL;
DELETE FROM packet_reviews;
DELETE FROM ai_prompts
