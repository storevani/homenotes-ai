use super::*;
use rusqlite::{OptionalExtension, Params, Row, types::ValueRef};
use std::{fs, time::Duration};

pub struct Database {
    pub conn: Connection,
    pub dir: PathBuf,
    pub limits: auth::Limits,
}
impl Database {
    pub fn open(
        dir: PathBuf,
        path: PathBuf,
    ) -> std::result::Result<Self, Box<dyn std::error::Error>> {
        fs::create_dir_all(dir.join("attachments"))?;
        let mut conn = Connection::open(path)?;
        conn.busy_timeout(Duration::from_secs(5))?;
        let version = conn.query_row("PRAGMA user_version", [], |r| r.get::<_, i64>(0))?;
        if !(0..=7).contains(&version) {
            return Err("Unsupported HomeNotes schema; refusing to downgrade".into());
        }
        if version==0 && conn.query_row("SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'",[],|r|r.get::<_,i64>(0))?!=0 {
            return Err("Refusing to initialize a non-empty, unversioned database".into());
        }
        conn.execute_batch("PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;")?;
        migrate(&mut conn)?;
        conn.prepare("SELECT revision FROM notes JOIN notes_fts ON notes_fts.rowid=notes.id WHERE notes_fts MATCH ?")?;
        totp::migrate(&conn, &dir)
            .map_err(|_| "Failed to migrate or verify encrypted TOTP secrets")?;
        let mut db = Self {
            conn,
            dir,
            limits: auth::Limits::default(),
        };
        db.cleanup()
            .map_err(|_| "Failed to clean up expired sessions")?;
        Ok(db)
    }
    pub fn cleanup(&mut self) -> Result<()> {
        self.conn.execute_batch("DELETE FROM sessions WHERE datetime(expires_at)<=datetime('now');DELETE FROM totp_challenges WHERE used=1 OR datetime(expires_at)<=datetime('now');")?;
        self.limits.prune();
        Ok(())
    }
}
// Use the same user_version and guarded column additions as server/src/db.ts.
// All changes, including template seeds, commit together.
fn column(c: &Connection, table: &str, col: &str) -> rusqlite::Result<bool> {
    c.query_row(
        "SELECT EXISTS(SELECT 1 FROM pragma_table_info(?) WHERE name=?)",
        [table, col],
        |r| r.get(0),
    )
}
fn add(c: &Connection, table: &str, declarations: &[&str]) -> rusqlite::Result<()> {
    for decl in declarations {
        if !column(c, table, decl.split_whitespace().next().unwrap())? {
            c.execute_batch(&format!("ALTER TABLE {table} ADD COLUMN {decl}"))?;
        }
    }
    Ok(())
}
fn migrate(c: &mut Connection) -> rusqlite::Result<()> {
    let tx = c.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    let version: i64 = tx.query_row("PRAGMA user_version", [], |r| r.get(0))?;
    if version < 1 {
        tx.execute_batch(include_str!("../schema/1.sql"))?;
    }
    if version < 2 {
        add(
            &tx,
            "users",
            &[
                "totp_secret TEXT",
                "totp_pending_secret TEXT",
                "totp_enabled INTEGER NOT NULL DEFAULT 0",
                "totp_last_step INTEGER",
            ],
        )?;
        tx.execute_batch(include_str!("../schema/2.sql"))?;
    }
    if version < 3 {
        for name in ["notes", "notebooks"] {
            add(&tx, name, &["user_id INTEGER REFERENCES users(id)"])?;
        }
        tx.execute_batch(include_str!("../schema/3.sql"))?;
    }
    if version < 4 {
        tx.execute_batch(include_str!("../schema/4.sql"))?;
    }
    if version < 5 {
        tx.execute_batch(include_str!("../schema/5.sql"))?;
    }
    if version < 6 || !column(&tx, "notes", "parent_note_id")? {
        add(
            &tx,
            "notes",
            &[
                "parent_note_id INTEGER REFERENCES notes(id) ON DELETE SET NULL",
                "icon TEXT",
                "cover_attachment_id INTEGER REFERENCES attachments(id) ON DELETE SET NULL",
                "sort_order INTEGER NOT NULL DEFAULT 0",
                "properties_json TEXT NOT NULL DEFAULT '{}'",
            ],
        )?;
        tx.execute_batch(include_str!("../schema/6.sql"))?;
    }
    if version < 7 || !column(&tx, "notes", "revision")? {
        add(&tx, "notes", &["revision INTEGER NOT NULL DEFAULT 1"])?;
        tx.execute_batch(include_str!("../schema/7.sql"))?;
        tx.pragma_update(None, "user_version", 7)?;
    }
    // Additive for existing v7 files too. A user’s first page can now stop
    // after 200 live rows in display order, instead of sorting every note.
    // The id breaks timestamp ties, giving page cursors one exact order.
    tx.execute_batch(
        "CREATE INDEX IF NOT EXISTS idx_notes_active_page
         ON notes(user_id, is_pinned DESC, updated_at DESC, id DESC) WHERE deleted_at IS NULL;
         DROP INDEX IF EXISTS idx_notes_active_pin_recent;",
    )?;
    // Optional device-sync metadata is additive, Node v7 remains readable.
    tx.execute_batch(include_str!("../schema/device-sync.sql"))?;
    tx.execute_batch(include_str!("../schema/joplin.sql"))?;
    tx.prepare("SELECT user_id,scope,stamp,total FROM device_sync_state")?;
    tx.commit()
}
pub fn object(row: &Row<'_>) -> rusqlite::Result<Value> {
    let mut fields = serde_json::Map::new();
    for (i, name) in row.as_ref().column_names().into_iter().enumerate() {
        let v = match row.get_ref(i)? {
            ValueRef::Null => Value::Null,
            ValueRef::Integer(i) => Value::from(i),
            ValueRef::Real(f) => Value::from(f),
            ValueRef::Text(_) => Value::from(row.get::<_, String>(i)?),
            ValueRef::Blob(_) => {
                return Err(rusqlite::Error::InvalidColumnType(
                    i,
                    name.to_string(),
                    rusqlite::types::Type::Blob,
                ));
            }
        };
        fields.insert(name.to_owned(), v);
    }
    Ok(Value::Object(fields))
}
pub fn one(c: &Connection, sql: &str, p: impl Params) -> rusqlite::Result<Option<Value>> {
    c.prepare_cached(sql)?.query_row(p, object).optional()
}
pub fn all(c: &Connection, sql: &str, p: impl Params) -> rusqlite::Result<Vec<Value>> {
    c.prepare_cached(sql)?.query_map(p, object)?.collect()
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn schema_and_fts_survive_restart() {
        let d = tempfile::tempdir().unwrap();
        let dir = d.path().to_owned();
        let p = dir.join("test.db");
        let db = Database::open(dir.clone(), p.clone()).unwrap();
        db.conn
            .execute(
                "INSERT INTO notes(title,content) VALUES ('Ghi chú','Từ khóa')",
                [],
            )
            .unwrap();
        drop(db);
        let db = Database::open(dir, p).unwrap();
        assert_eq!(
            one(&db.conn, "SELECT count(*) n FROM note_templates", [])
                .unwrap()
                .unwrap()["n"],
            8
        );
        assert_eq!(
            one(
                &db.conn,
                "SELECT count(*) n FROM notes_fts WHERE notes_fts MATCH 'kho*'",
                []
            )
            .unwrap()
            .unwrap()["n"],
            1
        );
        assert!(
            all(&db.conn, "PRAGMA foreign_key_check", [])
                .unwrap()
                .is_empty()
        );
    }
    #[test]
    fn newer_schema_not_downgraded() {
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("future.db");
        let c = Connection::open(&p).unwrap();
        c.pragma_update(None, "user_version", 8).unwrap();
        assert!(Database::open(d.path().to_owned(), p).is_err());
        assert_eq!(
            c.query_row("PRAGMA user_version", [], |r| r.get::<_, i64>(0))
                .unwrap(),
            8
        );
    }
}
pub fn get(c: &Connection, key: &str) -> Result<String> {
    Ok(
        c.query_row("SELECT value FROM settings WHERE key=?", [key], |r| {
            r.get(0)
        })
        .optional()?
        .unwrap_or_default(),
    )
}
pub fn set(c: &Connection, key: &str, value: &str) -> Result<()> {
    c.execute("INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",[key,value])?;
    Ok(())
}
