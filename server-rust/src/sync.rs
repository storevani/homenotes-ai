//! Authenticated, repeatable keyset traversal of one account's full note text.
//! No browser can specify an owner. A changed snapshot invalidates every
//! outstanding cursor; clients stage all pages before replacing a good copy.
use super::*;
use hmac::{Hmac, Mac};
use rusqlite::OptionalExtension;
use std::sync::LazyLock;

const MAX_ROWS: usize = 100;
const PAGE_TEXT_BYTES: usize = 2 * 1024 * 1024;
static CURSOR_KEY: LazyLock<[u8; 32]> = LazyLock::new(crypto::random);

#[derive(Debug)]
struct Stamp {
    scope: String,
    snapshot: String,
    total: i64,
}

fn stamp(c: &Connection, uid: i64) -> Result<Stamp> {
    let read = || {
        c.prepare_cached("SELECT scope,stamp,total FROM device_sync_state WHERE user_id=?")?
            .query_row([uid], |row| {
                Ok(Stamp {
                    scope: row.get(0)?,
                    snapshot: row.get(1)?,
                    total: row.get(2)?,
                })
            })
            .optional()
    };
    if let Some(existing) = read()? {
        return Ok(existing);
    }
    c.execute(
        "INSERT OR IGNORE INTO device_sync_state(user_id,scope,stamp,total)
         VALUES (?1,?2,lower(hex(randomblob(16))),(SELECT count(*) FROM notes WHERE user_id=?1))",
        params![uid, crypto::token()],
    )?;
    read()?.ok_or_else(internal)
}

// Older callers (including the Node interoperability suite) keep the exact
// /me and login shape. Never use username/id alone for a cached draft.
pub fn identify(c: &Connection, r: &Call, uid: i64, user: &mut Value) -> Result<()> {
    if r.header("x-homenotes-sync") == "1" {
        user["syncScope"] = Value::String(stamp(c, uid)?.scope);
        if user["isAdmin"] == true {
            user["joplinSync"] = Value::Bool(true);
        }
    }
    Ok(())
}

pub fn check_scope(c: &Connection, r: &Call, uid: i64) -> Result<()> {
    if r.headers.contains_key("x-homenotes-sync-scope")
        && r.header("x-homenotes-sync-scope") != stamp(c, uid)?.scope
    {
        return Err(Error(
            412,
            json!({"error":"account changed","code":"SYNC_SCOPE_CHANGED"}),
        ));
    }
    Ok(())
}

fn restart() -> Error {
    Error(
        409,
        json!({"error":"restart sync from the first page","code":"SYNC_RESTART"}),
    )
}

impl Stamp {
    // The process key expires in-flight cursors on restart. Scope and snapshot
    // remain durable so an unchanged finished copy needs no retransmission.
    fn mac(&self, id: i64, seen: i64) -> Hmac<Sha256> {
        let mut mac = Hmac::<Sha256>::new_from_slice(&CURSOR_KEY[..]).expect("32 byte key");
        mac.update(self.scope.as_bytes());
        mac.update(self.snapshot.as_bytes());
        mac.update(&id.to_be_bytes());
        mac.update(&seen.to_be_bytes());
        mac
    }
    fn encode(&self, id: i64, seen: i64) -> String {
        format!(
            "{id}.{seen}.{}",
            hex::encode(self.mac(id, seen).finalize().into_bytes())
        )
    }
    fn decode(&self, cursor: Option<&String>) -> Result<(i64, i64)> {
        let Some(raw) = cursor else { return Ok((0, 0)) };
        let invalid = || err(400, "invalid sync cursor");
        if raw.len() > 110 {
            return Err(invalid());
        }
        let mut fields = raw.split('.');
        let id: i64 = fields
            .next()
            .and_then(|v| v.parse().ok())
            .ok_or_else(invalid)?;
        let seen: i64 = fields
            .next()
            .and_then(|v| v.parse().ok())
            .ok_or_else(invalid)?;
        let tag = fields
            .next()
            .and_then(|v| hex::decode(v).ok())
            .ok_or_else(invalid)?;
        if fields.next().is_some() || id <= 0 || seen <= 0 || tag.len() != 32 {
            return Err(invalid());
        }
        self.mac(id, seen)
            .verify_slice(&tag)
            .map_err(|_| restart())?;
        Ok((id, seen))
    }
}

fn page(c: &Connection, r: &Call, user: &Session) -> Result<Value> {
    let s = stamp(c, user.uid)?;
    let mut out = json!({"scope":s.scope,"snapshot":s.snapshot,"total":s.total,
        "userId":user.uid,"username":user.row["username"]});
    if r.path == "/api/sync/status" {
        return Ok(out);
    }
    let limit = r
        .query
        .get("limit")
        .map_or(Some(MAX_ROWS), |v| v.parse().ok())
        .filter(|v| (1..=MAX_ROWS).contains(v))
        .ok_or_else(|| err(400, "limit must be 1..100"))?;
    let (after, seen) = s.decode(r.query.get("cursor"))?;
    // idx_notes_user is ordered by (user_id, rowid). Stop at the first
    // whole-note boundary after the text target; a single large note must
    // still fit by itself. Fetch one extra id to check the final count.
    let mut stmt =
        c.prepare_cached("SELECT * FROM notes WHERE user_id=? AND id>? ORDER BY id LIMIT ?")?;
    let mut rows = stmt.query(params![user.uid, after, limit + 1])?;
    let mut notes = Vec::with_capacity(limit);
    let mut bytes = 0;
    let mut last = after;
    let mut more = false;
    while let Some(row) = rows.next()? {
        if notes.len() == limit || bytes >= PAGE_TEXT_BYTES {
            more = true;
            break;
        }
        let n = db::object(row)?;
        last = int(&n["id"]);
        bytes += text(&n["title"]).len() + text(&n["content"]).len();
        notes.push(n);
    }
    let count = seen + notes.len() as i64;
    if (more && count >= s.total) || (!more && count != s.total) {
        return Err(restart());
    }
    out["nextCursor"] = if more {
        Value::String(s.encode(last, count))
    } else {
        Value::Null
    };
    out["notes"] = Value::Array(notes::serialize(c, notes)?);
    Ok(out)
}

pub fn read(c: &Connection, r: &Call, user: &Session) -> Result {
    // One read transaction covers status, notes and their tags. Never keep a
    // lock or SQL transaction open while waiting for a client to ask for more.
    let tx = c.unchecked_transaction()?;
    let out = page(&tx, r, user)?;
    tx.commit()?;
    ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn fixture() -> (tempfile::TempDir, Database) {
        let dir = tempfile::tempdir().unwrap();
        let db = Database::open(dir.path().into(), dir.path().join("sample.db")).unwrap();
        db.conn
            .execute_batch(
                "
          INSERT INTO users(username,password_hash) VALUES ('alice','fixture'),('bob','fixture');
          INSERT INTO notes(id,user_id,title) VALUES (1,1,'one'),(2,2,'two'),(3,1,'three');
          INSERT INTO tags(name) VALUES ('before');
        ",
            )
            .unwrap();
        (dir, db)
    }

    #[test]
    fn tag_only_and_hierarchy_updates_invalidate_only_affected_accounts() {
        let (_dir, db) = fixture();
        let c = &db.conn;
        let a = stamp(c, 1).unwrap();
        let b = stamp(c, 2).unwrap();
        assert_eq!((a.total, b.total), (2, 1));
        let mut old = a.snapshot;
        for change in [
            "INSERT INTO note_tags VALUES(1,1)",
            "UPDATE tags SET name='after' WHERE id=1",
            "UPDATE note_tags SET note_id=3 WHERE note_id=1",
            "DELETE FROM note_tags WHERE note_id=3",
            "UPDATE notes SET parent_note_id=1 WHERE id=3",
            "UPDATE notes SET deleted_at=datetime('now') WHERE id=3",
            "UPDATE notes SET deleted_at=NULL WHERE id=3",
        ] {
            c.execute(change, []).unwrap();
            let next = stamp(c, 1).unwrap();
            assert_ne!(next.snapshot, old);
            assert_eq!(next.scope, a.scope);
            assert_eq!(next.total, 2);
            assert_eq!(stamp(c, 2).unwrap().snapshot, b.snapshot);
            old = next.snapshot;
        }
        c.execute(
            "UPDATE notes SET user_id=2,parent_note_id=NULL WHERE id=3",
            [],
        )
        .unwrap();
        assert_eq!(stamp(c, 1).unwrap().total, 1);
        assert_eq!(stamp(c, 2).unwrap().total, 2);
        assert_ne!(stamp(c, 2).unwrap().snapshot, b.snapshot);
    }

    #[test]
    fn rollback_preserves_scope_recreated_account_rotates_it() {
        let (_dir, db) = fixture();
        let c = &db.conn;
        let before = stamp(c, 1).unwrap();
        let reset = "
            DELETE FROM notes WHERE user_id=1;
            DELETE FROM users WHERE id=1;
            INSERT INTO users(id,username,password_hash) VALUES(1,'alice','fixture')";
        let tx = c.unchecked_transaction().unwrap();
        tx.execute_batch(reset).unwrap();
        assert_ne!(stamp(&tx, 1).unwrap().scope, before.scope);
        tx.rollback().unwrap();
        let after = stamp(c, 1).unwrap();
        assert_eq!(after.scope, before.scope);
        assert_eq!(after.snapshot, before.snapshot);
        c.execute_batch(reset).unwrap();
        assert_ne!(stamp(c, 1).unwrap().scope, before.scope);
        assert_eq!(stamp(c, 1).unwrap().total, 0);
    }

    #[test]
    fn long_note_never_truncated_or_split_and_incomplete_page_fails_closed() {
        let (_dir, db) = fixture();
        let c = &db.conn;
        let user = Session {
            uid: 1,
            sid: 1,
            admin: true,
            row: json!({"username":"alice"}),
        };
        let mut r = Call {
            method: Method::GET,
            path: "/api/sync/notes".into(),
            ids: Fields::new(),
            query: Fields::new(),
            headers: HeaderMap::new(),
            body: Value::Null,
            ip: String::new(),
        };
        let body = "nội dung ".repeat(PAGE_TEXT_BYTES / 8);
        c.execute("UPDATE notes SET content=? WHERE id=1", [&body])
            .unwrap();
        let first = page(c, &r, &user).unwrap();
        assert_eq!(first["notes"].as_array().unwrap().len(), 1);
        assert_eq!(first["notes"][0]["content"], body);
        r.query
            .insert("cursor".into(), text(&first["nextCursor"]).into());
        let last = page(c, &r, &user).unwrap();
        assert_eq!(last["notes"][0]["id"], 3);
        assert!(last["nextCursor"].is_null());
        c.execute("UPDATE device_sync_state SET total=3 WHERE user_id=1", [])
            .unwrap();
        assert_eq!(page(c, &r, &user).unwrap_err().0, 409);
    }
}
