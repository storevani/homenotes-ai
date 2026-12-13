UPDATE notes SET user_id=(SELECT MIN(id) FROM users) WHERE user_id IS NULL;
UPDATE notebooks SET user_id=(SELECT MIN(id) FROM users) WHERE user_id IS NULL;
CREATE INDEX IF NOT EXISTS idx_notes_user ON notes(user_id);
CREATE INDEX IF NOT EXISTS idx_notebooks_user ON notebooks(user_id);
