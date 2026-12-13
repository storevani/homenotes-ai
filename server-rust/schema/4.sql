CREATE TABLE IF NOT EXISTS backups (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  file_name TEXT NOT NULL,
  storage TEXT NOT NULL DEFAULT 'local',
  drive_file_id TEXT,
  size INTEGER NOT NULL DEFAULT 0,
  counts_json TEXT NOT NULL DEFAULT '{}',
  checksum TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'ok',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_backups_created ON backups(created_at);
INSERT OR IGNORE INTO settings(key,value) VALUES ('backup_schedule','off'), ('backup_custom_minutes','360'), ('backup_retention','7');
