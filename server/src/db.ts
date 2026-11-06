import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

export const DATA_DIR = process.env.DATA_DIR || path.resolve(process.cwd(), 'data');
export const DB_PATH = process.env.DB_PATH || path.join(DATA_DIR, 'homenotes.db');
export const ATTACH_DIR = path.join(DATA_DIR, 'attachments');

fs.mkdirSync(ATTACH_DIR, { recursive: true });

export const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');

const MIGRATIONS: string[] = [`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE,
  email TEXT,
  password_hash TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL,
  csrf_token TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  user_agent TEXT
);
CREATE TABLE IF NOT EXISTS notebooks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  parent_id INTEGER REFERENCES notebooks(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS notes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  notebook_id INTEGER REFERENCES notebooks(id) ON DELETE SET NULL,
  title TEXT NOT NULL DEFAULT 'Untitled',
  content TEXT NOT NULL DEFAULT '',
  is_pinned INTEGER NOT NULL DEFAULT 0,
  is_favorite INTEGER NOT NULL DEFAULT 0,
  deleted_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS tags (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE
);
CREATE TABLE IF NOT EXISTS note_tags (
  note_id INTEGER NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
  tag_id INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
  PRIMARY KEY (note_id, tag_id)
);
CREATE TABLE IF NOT EXISTS note_versions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  note_id INTEGER NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  content TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS attachments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  note_id INTEGER NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
  stored_name TEXT NOT NULL,
  original_name TEXT NOT NULL,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS backlinks (
  source_note_id INTEGER NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
  target_note_id INTEGER NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
  PRIMARY KEY (source_note_id, target_note_id)
);
CREATE VIRTUAL TABLE IF NOT EXISTS notes_fts USING fts5(title, content, content='notes', content_rowid='id');
CREATE TRIGGER IF NOT EXISTS notes_fts_ai AFTER INSERT ON notes BEGIN
  INSERT INTO notes_fts(rowid, title, content) VALUES (new.id, new.title, new.content);
END;
CREATE TRIGGER IF NOT EXISTS notes_fts_ad AFTER DELETE ON notes BEGIN
  INSERT INTO notes_fts(notes_fts, rowid, title, content) VALUES ('delete', old.id, old.title, old.content);
END;
CREATE TRIGGER IF NOT EXISTS notes_fts_au AFTER UPDATE ON notes BEGIN
  INSERT INTO notes_fts(notes_fts, rowid, title, content) VALUES ('delete', old.id, old.title, old.content);
  INSERT INTO notes_fts(rowid, title, content) VALUES (new.id, new.title, new.content);
END;
`];

// Migration 002 (Phase C): 2FA + Argon2id-ready schema. Users table keeps its
// password_hash column (format now argon2id; old scrypt rows are rehashed on
// successful login, see auth.ts). TOTP secrets are stored in this SQLite file:
// protect the DB file itself (permissions + encrypted backup in Phase D).
function hasColumn(table: string, col: string): boolean {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
  return cols.some((c) => c.name === col);
}
function migrate002() {
  if (!hasColumn('users', 'totp_secret')) db.exec('ALTER TABLE users ADD COLUMN totp_secret TEXT');
  if (!hasColumn('users', 'totp_pending_secret')) db.exec('ALTER TABLE users ADD COLUMN totp_pending_secret TEXT');
  if (!hasColumn('users', 'totp_enabled')) db.exec('ALTER TABLE users ADD COLUMN totp_enabled INTEGER NOT NULL DEFAULT 0');
  if (!hasColumn('users', 'totp_last_step')) db.exec('ALTER TABLE users ADD COLUMN totp_last_step INTEGER');
  db.exec(`
CREATE TABLE IF NOT EXISTS recovery_codes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code_hash TEXT NOT NULL,
  used INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS totp_challenges (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  challenge_hash TEXT NOT NULL,
  purpose TEXT NOT NULL DEFAULT 'login',
  attempts INTEGER NOT NULL DEFAULT 0,
  used INTEGER NOT NULL DEFAULT 0,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
INSERT OR IGNORE INTO settings (key, value) VALUES ('require_2fa', '0');
`);
}

// Migration 003 (v0.5): per-user ownership of notes/notebooks. Before v0.5
// notes had no owner, so ANY logged-in account could read/download every
// note and attachment. Existing rows are backfilled to the first user
// (the admin); new rows always record their creator. Attachment access is
// then checked through the owning note.
function migrate003() {
  if (!hasColumn('notes', 'user_id')) db.exec('ALTER TABLE notes ADD COLUMN user_id INTEGER REFERENCES users(id)');
  if (!hasColumn('notebooks', 'user_id')) db.exec('ALTER TABLE notebooks ADD COLUMN user_id INTEGER REFERENCES users(id)');
  const first = row<{ id: number }>('SELECT id FROM users ORDER BY id ASC LIMIT 1');
  if (first) {
    db.prepare('UPDATE notes SET user_id=? WHERE user_id IS NULL').run(first.id);
    db.prepare('UPDATE notebooks SET user_id=? WHERE user_id IS NULL').run(first.id);
  }
  db.exec(`CREATE INDEX IF NOT EXISTS idx_notes_user ON notes(user_id);
CREATE INDEX IF NOT EXISTS idx_notebooks_user ON notebooks(user_id);`);
}

// Migration 004 (Phase D): encrypted backup engine. The `settings` table
// already exists (migration 002); only the `backups` history table is new,
// plus seeded defaults for schedule/retention. Backup passphrases and
// derived keys are NEVER stored here (see backup.ts: the auto-backup key is
// stored server-key-encrypted under `backup_auto_key_enc`).
function migrate004() {
  db.exec(`CREATE TABLE IF NOT EXISTS backups (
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
CREATE INDEX IF NOT EXISTS idx_backups_created ON backups(created_at);`);
  const seed = (k: string, v: string) => {
    if (!row('SELECT value FROM settings WHERE key=?', k))
      db.prepare('INSERT INTO settings (key, value) VALUES (?,?)').run(k, v);
  };
  seed('backup_schedule', 'off');
  seed('backup_custom_minutes', '360');
  seed('backup_retention', '7');
}

// Migration 005 (Phase E): AI chat history + Homelab inventory. AI chats are
// stored per user so history survives restarts; Homelab data is admin-owned
// (single-household app, like backups). hl_status caches the LAST collected
// metrics per server with a timestamp — the UI must show its age and never
// present stale or missing data as live.
function migrate005() {
  db.exec(`CREATE TABLE IF NOT EXISTS ai_chats (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL DEFAULT 'Chat mới',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS ai_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  chat_id INTEGER NOT NULL REFERENCES ai_chats(id) ON DELETE CASCADE,
  role TEXT NOT NULL,
  content TEXT NOT NULL DEFAULT '',
  sources_json TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS hl_servers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'server',
  host TEXT NOT NULL,
  port INTEGER NOT NULL DEFAULT 22,
  ssh_user TEXT NOT NULL DEFAULT 'muse-agent',
  identity_file TEXT,
  proxy_command TEXT,
  services TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS hl_incidents (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  server_id INTEGER REFERENCES hl_servers(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'open',
  occurred_at TEXT NOT NULL DEFAULT (datetime('now')),
  resolved_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS hl_checklists (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  server_id INTEGER REFERENCES hl_servers(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS hl_checklist_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  checklist_id INTEGER NOT NULL REFERENCES hl_checklists(id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  done INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS hl_status (
  server_id INTEGER PRIMARY KEY REFERENCES hl_servers(id) ON DELETE CASCADE,
  ok INTEGER NOT NULL DEFAULT 0,
  metrics_json TEXT NOT NULL DEFAULT '{}',
  error TEXT,
  collected_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_ai_chats_user ON ai_chats(user_id);
CREATE INDEX IF NOT EXISTS idx_ai_messages_chat ON ai_messages(chat_id);
CREATE INDEX IF NOT EXISTS idx_hl_incidents_server ON hl_incidents(server_id);`);
}

// Migration 006 (AppFlowy workspace): nested pages + page icon/cover +
// properties_json for future Database/Kanban prep, and the note_templates
// table. Additive-only: every new column is nullable or has a default, so
// existing data is untouched. Guarded by column existence (not only
// user_version) because Phase E's branch independently uses version 5 for
// its own migration — on rebase both migrations must run; this one sets the
// version to 6 so the two markers do not collide.
const NOTE_TEMPLATES: { title: string; icon: string; content: string }[] = [
  {
    title: 'Ghi chú hằng ngày',
    icon: '📅',
    content: `# Ghi chú ngày {{date}}\n\n## Hôm nay làm gì\n\n- [ ] \n- [ ] \n\n## Ghi chú nhanh\n\n\n\n## Ngày mai\n\n- [ ] \n`,
  },
  {
    title: 'Nhật ký kỹ thuật',
    icon: '🔧',
    content: `# Nhật ký kỹ thuật — {{date}}\n\n## Bối cảnh\n\n\n\n## Đã làm\n\n- \n\n## Vấn đề gặp phải\n\n\n\n## Kết luận\n\n`,
  },
  {
    title: 'Tài liệu cấu hình Linux',
    icon: '🐧',
    content: `# Cấu hình: \n\n## Môi trường\n\n- OS: \n- Host: \n\n## Các bước cấu hình\n\n\`\`\`bash\n# lệnh cấu hình\n\`\`\`\n\n## Kiểm tra\n\n\`\`\`bash\n# lệnh kiểm tra\n\`\`\`\n\n## Ghi chú\n\n`,
  },
  {
    title: 'Checklist bảo trì server',
    icon: '🖥️',
    content: `# Bảo trì server — {{date}}\n\n## Kiểm tra định kỳ\n\n- [ ] CPU/RAM/disk còn đủ\n- [ ] Kiểm tra log lỗi\n- [ ] Cập nhật package hệ thống\n- [ ] Kiểm tra backup gần nhất\n- [ ] Kiểm tra chứng chỉ SSL\n- [ ] Kiểm tra container đang chạy\n\n## Ghi chú\n\n`,
  },
  {
    title: 'Biên bản sự cố',
    icon: '🚨',
    content: `# Sự cố: \n\n- **Thời gian phát hiện:** {{date}}\n- **Hệ thống ảnh hưởng:** \n- **Mức độ:** \n\n## Triệu chứng\n\n\n\n## Nguyên nhân\n\n\n\n## Cách khắc phục\n\n\n\n## Bài học / phòng ngừa\n\n- [ ] \n`,
  },
  {
    title: 'Kế hoạch công việc',
    icon: '✅',
    content: `# Kế hoạch tuần {{date}}\n\n## Mục tiêu\n\n1. \n2. \n\n## Công việc\n\n- [ ] \n- [ ] \n\n## Ưu tiên\n\n| Việc | Ưu tiên | Hạn |\n| --- | --- | --- |\n|  | Cao |  |\n`,
  },
  {
    title: 'Tài liệu dự án',
    icon: '📁',
    content: `# Dự án: \n\n## Tổng quan\n\n\n\n## Mục tiêu\n\n- \n\n## Kiến trúc\n\n\n\n## Tiến độ\n\n- [ ] \n\n## Tài liệu liên quan\n\n`,
  },
  {
    title: 'Markdown documentation',
    icon: '📝',
    content: `# Tiêu đề\n\n## Tổng quan\n\nNội dung giới thiệu ngắn gọn.\n\n## Sử dụng\n\n\`\`\`bash\n# ví dụ lệnh\n\`\`\`\n\n## Tham khảo\n\n- [Liên kết](https://example.com)\n`,
  },
];
function seedTemplates() {
  const c = row<{ n: number }>('SELECT COUNT(*) n FROM note_templates');
  if (c && c.n > 0) return;
  const stmt = db.prepare('INSERT INTO note_templates (title, icon, content) VALUES (?,?,?)');
  for (const t of NOTE_TEMPLATES) stmt.run(t.title, t.icon, t.content);
}
function migrate006() {
  db.exec('BEGIN');
  try {
    if (!hasColumn('notes', 'parent_note_id')) db.exec('ALTER TABLE notes ADD COLUMN parent_note_id INTEGER REFERENCES notes(id) ON DELETE SET NULL');
    if (!hasColumn('notes', 'icon')) db.exec('ALTER TABLE notes ADD COLUMN icon TEXT');
    if (!hasColumn('notes', 'cover_attachment_id')) db.exec('ALTER TABLE notes ADD COLUMN cover_attachment_id INTEGER REFERENCES attachments(id) ON DELETE SET NULL');
    if (!hasColumn('notes', 'sort_order')) db.exec('ALTER TABLE notes ADD COLUMN sort_order INTEGER NOT NULL DEFAULT 0');
    if (!hasColumn('notes', 'properties_json')) db.exec("ALTER TABLE notes ADD COLUMN properties_json TEXT NOT NULL DEFAULT '{}'");
    db.exec(`CREATE TABLE IF NOT EXISTS note_templates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  icon TEXT,
  content TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_notes_parent ON notes(parent_note_id);`);
    seedTemplates();
    db.exec('COMMIT');
  } catch (e) { try { db.exec('ROLLBACK'); } catch {} throw e; }
}

// Migration 007: optimistic note revisions plus indexes used on every request.
// SQLite does not create indexes automatically for foreign-key columns.
function migrate007() {
  db.exec('BEGIN');
  try {
    if (!hasColumn('notes', 'revision')) db.exec('ALTER TABLE notes ADD COLUMN revision INTEGER NOT NULL DEFAULT 1');
    db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_sessions_token_hash ON sessions(token_hash);
CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);
CREATE UNIQUE INDEX IF NOT EXISTS idx_totp_challenges_hash ON totp_challenges(challenge_hash);
CREATE INDEX IF NOT EXISTS idx_totp_challenges_expires ON totp_challenges(expires_at);
CREATE INDEX IF NOT EXISTS idx_recovery_codes_user ON recovery_codes(user_id, used);
CREATE INDEX IF NOT EXISTS idx_notes_user_live_updated ON notes(user_id, deleted_at, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_notes_user_notebook ON notes(user_id, notebook_id, deleted_at);
CREATE INDEX IF NOT EXISTS idx_note_tags_tag ON note_tags(tag_id, note_id);
CREATE INDEX IF NOT EXISTS idx_note_versions_note ON note_versions(note_id, id DESC);
CREATE INDEX IF NOT EXISTS idx_attachments_note ON attachments(note_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_backlinks_target ON backlinks(target_note_id, source_note_id);`);
    db.exec('COMMIT');
  } catch (e) { try { db.exec('ROLLBACK'); } catch {} throw e; }
}

export function migrate() {
  const current = (db.prepare("PRAGMA user_version").get() as any)?.user_version ?? 0;
  if (current < 1) {
    db.exec(MIGRATIONS[0]);
    db.exec('PRAGMA user_version = 1;');
  }
  if (current < 2) {
    migrate002();
    db.exec('PRAGMA user_version = 2;');
  }
  if (current < 3) {
    migrate003();
    db.exec('PRAGMA user_version = 3;');
  }
  if (current < 4) {
    migrate004();
    db.exec('PRAGMA user_version = 4;');
  }
  if (current < 5) {
    migrate005();
    db.exec('PRAGMA user_version = 5;');
  }
  // Migration 006 runs when its columns are missing, regardless of the
  // version marker (see comment above about the Phase E version-5
  // collision). It is idempotent: re-running on a migrated DB is a no-op.
  if (!hasColumn('notes', 'parent_note_id')) {
    migrate006();
    const cur = (db.prepare("PRAGMA user_version").get() as any)?.user_version ?? 0;
    db.exec(`PRAGMA user_version = ${Math.max(cur, 6)};`);
  }
  const latest = (db.prepare("PRAGMA user_version").get() as any)?.user_version ?? 0;
  if (latest < 7 || !hasColumn('notes', 'revision')) {
    migrate007();
    db.exec('PRAGMA user_version = 7;');
  }
}
migrate();

export function row<T>(sql: string, ...params: unknown[]): T | undefined {
  return db.prepare(sql).get(...(params as any[])) as T | undefined;
}
export function all<T>(sql: string, ...params: unknown[]): T[] {
  return db.prepare(sql).all(...(params as any[])) as T[];
}
