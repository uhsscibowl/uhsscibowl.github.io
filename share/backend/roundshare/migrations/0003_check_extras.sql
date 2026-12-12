-- The AI check also records which model answered, its reasoning (shown on request) and a suggested answer.
ALTER TABLE questions ADD COLUMN check_model TEXT;
ALTER TABLE questions ADD COLUMN check_thoughts TEXT;
ALTER TABLE questions ADD COLUMN check_answer TEXT;
