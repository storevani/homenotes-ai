CREATE TABLE IF NOT EXISTS joplin_account (
 user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
 server TEXT NOT NULL, account TEXT NOT NULL, session TEXT NOT NULL,
 enabled INTEGER NOT NULL DEFAULT 0, last_ok TEXT, last_pull TEXT, error TEXT, report TEXT
);
CREATE TABLE IF NOT EXISTS joplin_map (
 user_id INTEGER NOT NULL REFERENCES joplin_account(user_id) ON DELETE CASCADE,
 kind INTEGER NOT NULL, local_id INTEGER NOT NULL, remote_id TEXT NOT NULL,
 baseline TEXT NOT NULL DEFAULT '',
 PRIMARY KEY(user_id,kind,local_id), UNIQUE(user_id,remote_id)
);
CREATE TABLE IF NOT EXISTS joplin_links (
 user_id INTEGER NOT NULL REFERENCES joplin_account(user_id) ON DELETE CASCADE,
 note_id INTEGER NOT NULL, tag_id INTEGER NOT NULL, remote_id TEXT NOT NULL,
 confirmed INTEGER NOT NULL DEFAULT 0,
 PRIMARY KEY(user_id,note_id,tag_id), UNIQUE(user_id,remote_id)
);
CREATE TABLE IF NOT EXISTS joplin_files (
 user_id INTEGER NOT NULL REFERENCES joplin_account(user_id) ON DELETE CASCADE,
 attachment_id INTEGER PRIMARY KEY REFERENCES attachments(id) ON DELETE CASCADE,
 resource TEXT NOT NULL, confirmed INTEGER NOT NULL DEFAULT 0
);
