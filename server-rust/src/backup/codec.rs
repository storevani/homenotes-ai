//! Portable Node-compatible HNB1 format. JSON object order is significant:
//! payloadSha256 and datasetFingerprint cover the exact JSON.stringify output.
use super::*;
use aes_gcm::{Aes256Gcm, KeyInit, Nonce, aead::Aead};
use rusqlite::{TransactionBehavior, params_from_iter, types::Value as Sql};
use std::io::Write;
use tempfile::tempdir_in;

pub(super) struct BackupKey {
    pub key: [u8; 32],
    pub salt: [u8; 16],
}

impl BackupKey {
    pub fn derive(pass: &str, salt: [u8; 16]) -> Result<Self> {
        if pass.encode_utf16().count() < 8 {
            return Err(err(400, "backup passphrase must be at least 8 characters"));
        }
        let mut key = [0; 32];
        let params = scrypt::Params::new(15, 8, 1, 32).map_err(|_| internal())?;
        scrypt::scrypt(pass.as_bytes(), &salt, &params, &mut key).map_err(|_| internal())?;
        Ok(Self { key, salt })
    }

    fn seal(&self, payload: &Value) -> Result<Vec<u8>> {
        let iv = crypto::random::<12>();
        let header = json!({"format":1,"appVersion":VERSION,"createdAt":now(),
            "kdf":{"name":"scrypt","N":32768,"r":8,"p":1,"keyLen":32},
            "salt":STANDARD.encode(self.salt),"iv":STANDARD.encode(iv)})
        .to_string();
        let cipher = Aes256Gcm::new_from_slice(&self.key).map_err(|_| internal())?;
        let data = cipher
            .encrypt(Nonce::from_slice(&iv), payload.to_string().as_bytes())
            .map_err(|_| internal())?;
        let mut out = Vec::with_capacity(8 + header.len() + data.len());
        out.extend_from_slice(b"HNB1");
        out.extend_from_slice(&(header.len() as u32).to_be_bytes());
        out.extend_from_slice(header.as_bytes());
        out.extend(data);
        Ok(out)
    }
}

pub(super) fn open(bytes: &[u8], pass: &str, auto: Option<BackupKey>) -> Result<Value> {
    if bytes.len() < 8 || &bytes[..4] != b"HNB1" {
        return Err(err(400, "not a HomeNotes backup file (bad magic)"));
    }
    let bad = || err(400, "corrupt backup header");
    let len = u32::from_be_bytes(bytes[4..8].try_into().map_err(|_| bad())?) as usize;
    if !(1..=65536).contains(&len) || bytes.len() < 8 + len + 16 {
        return Err(bad());
    }
    let h: Value = serde_json::from_slice(&bytes[8..8 + len]).map_err(|_| bad())?;
    if h["format"] != 1 || h["kdf"]["name"] != "scrypt" {
        return Err(err(
            400,
            &format!("unsupported backup format {}", h["format"]),
        ));
    }
    let field = |name: &str| STANDARD.decode(text(&h[name])).map_err(|_| bad());
    let iv: [u8; 12] = field("iv")?.try_into().map_err(|_| bad())?;
    let salt: [u8; 16] = field("salt")?.try_into().map_err(|_| bad())?;
    let (key, message) = if !pass.is_empty() {
        (
            BackupKey::derive(pass, salt)?,
            "wrong passphrase or corrupted backup file",
        )
    } else {
        (
            auto.ok_or_else(|| err(400, "passphrase required (no auto-backup key set)"))?,
            "stored backup key does not match this backup file",
        )
    };
    let cipher = Aes256Gcm::new_from_slice(&key.key).map_err(|_| internal())?;
    let plain = cipher
        .decrypt(Nonce::from_slice(&iv), &bytes[8 + len..])
        .map_err(|_| err(400, message))?;
    let payload: Value =
        serde_json::from_slice(&plain).map_err(|_| err(400, "corrupted backup payload"))?;
    verify(&payload)?;
    Ok(payload)
}

fn note_checksum(note: &Value) -> String {
    sha256(format!(
        "{}\n{}\n{}\n{}",
        note["id"],
        text(&note["title"]),
        text(&note["content"]),
        text(&note["updated_at"])
    ))
}

pub(super) fn fingerprint(m: &Value) -> String {
    let mut parts = vec![m["counts"].to_string()];
    for k in ["noteChecksums", "attachmentChecksums"] {
        for v in rows(m, k) {
            parts.push(format!("{}:{}", v["id"], text(&v["sha256"])));
        }
    }
    sha256(parts.join("\n"))
}

fn rows<'a>(v: &'a Value, k: &str) -> &'a [Value] {
    v[k].as_array().map_or(&[], Vec::as_slice)
}

const COUNTS: &[&str] = &[
    "users",
    "notebooks",
    "notes",
    "tags",
    "noteTags",
    "versions",
    "attachments",
    "recoveryCodes",
    "aiChats",
    "aiMessages",
    "hlServers",
    "hlIncidents",
    "hlChecklists",
    "hlChecklistItems",
    "templates",
];

fn check_name(name: &str) -> Result<()> {
    if !safe_name(name) {
        return Err(err(400, "invalid attachment name"));
    }
    Ok(())
}

fn decode_file(a: &Value) -> Result<Vec<u8>> {
    check_name(text(&a["stored_name"]))?;
    let mismatch = || {
        err(
            400,
            &format!(
                "verification failed: attachment content checksum mismatch (id {})",
                a["id"]
            ),
        )
    };
    let bytes = STANDARD
        .decode(text(&a["base64"]))
        .map_err(|_| mismatch())?;
    if sha256(&bytes) != text(&a["sha256"]) || a["size"].as_u64() != Some(bytes.len() as u64) {
        return Err(mismatch());
    }
    Ok(bytes)
}

fn verify(payload: &Value) -> Result<()> {
    let fail = |reason: &str| err(400, &format!("verification failed: {reason}"));
    if payload["format"] != 1 {
        return Err(fail("bad payload format"));
    }
    let m = &payload["manifest"];
    let d = &payload["data"];
    if !m.is_object() || !d.is_object() {
        return Err(fail("missing manifest/data"));
    }
    let version = payload["schemaVersion"]
        .as_u64()
        .filter(|v| *v <= 7)
        .ok_or_else(|| {
            fail(&format!(
                "backup schema version {} is newer than this app supports (7)",
                payload["schemaVersion"]
            ))
        })?;
    if sha256(d.to_string()) != text(&m["payloadSha256"]) {
        return Err(fail("payload checksum mismatch"));
    }
    for &k in COUNTS {
        let required = match k {
            "templates" => version >= 6,
            "aiChats" | "aiMessages" | "hlServers" | "hlIncidents" | "hlChecklists"
            | "hlChecklistItems" => version >= 5,
            _ => true,
        };
        if (required || !d[k].is_null()) && !d[k].is_array() {
            return Err(fail(&format!("missing array {k}")));
        }
        let count = &m["counts"][k];
        if !count.is_null() && count.as_u64() != Some(rows(d, k).len() as u64) {
            return Err(fail(&format!(
                "count mismatch for {k}: manifest {} vs data {}",
                count,
                rows(d, k).len()
            )));
        }
    }
    if !d["settings"].is_array() {
        return Err(fail("missing settings"));
    }
    for (table, checks) in [
        ("notes", "noteChecksums"),
        ("attachments", "attachmentChecksums"),
    ] {
        let checks: HashMap<i64, &str> = rows(m, checks)
            .iter()
            .map(|v| (int(&v["id"]), text(&v["sha256"])))
            .collect();
        for v in rows(d, table) {
            let wanted = checks.get(&int(&v["id"])).copied();
            if table == "notes" {
                if wanted != Some(note_checksum(v).as_str()) {
                    return Err(fail(&format!("note checksum mismatch (id {})", v["id"])));
                }
            } else {
                decode_file(v)?;
                if wanted != Some(text(&v["sha256"])) {
                    return Err(fail(&format!(
                        "attachment manifest checksum mismatch (id {})",
                        v["id"]
                    )));
                }
            }
        }
    }
    Ok(())
}

// Never accept identifiers from a backup. Table/column order mirrors the Node
// restore code, including schema 5's optional tables and schema 6's templates.
const TABLES: &[(&str, &str, &str)] = &[
    (
        "users",
        "users",
        "id,username,email,password_hash,totp_secret,totp_pending_secret,totp_enabled,totp_last_step,created_at",
    ),
    (
        "notebooks",
        "notebooks",
        "id,title,parent_id,user_id,created_at,updated_at",
    ),
    (
        "notes",
        "notes",
        "id,notebook_id,parent_note_id,title,content,icon,cover_attachment_id,sort_order,properties_json,is_pinned,is_favorite,deleted_at,user_id,revision,created_at,updated_at",
    ),
    ("tags", "tags", "id,name"),
    ("noteTags", "note_tags", "note_id,tag_id"),
    (
        "versions",
        "note_versions",
        "id,note_id,title,content,created_at",
    ),
    (
        "attachments",
        "attachments",
        "id,note_id,stored_name,original_name,mime,size,created_at",
    ),
    (
        "recoveryCodes",
        "recovery_codes",
        "id,user_id,code_hash,used,created_at",
    ),
    ("settings", "settings", "key,value"),
    (
        "templates",
        "note_templates",
        "id,title,icon,content,created_at",
    ),
    (
        "aiChats",
        "ai_chats",
        "id,user_id,title,created_at,updated_at",
    ),
    (
        "aiMessages",
        "ai_messages",
        "id,chat_id,role,content,sources_json,created_at",
    ),
    (
        "hlServers",
        "hl_servers",
        "id,name,role,host,port,ssh_user,identity_file,proxy_command,services,notes,created_at,updated_at",
    ),
    (
        "hlIncidents",
        "hl_incidents",
        "id,server_id,title,description,status,occurred_at,resolved_at,created_at",
    ),
    (
        "hlChecklists",
        "hl_checklists",
        "id,server_id,title,created_at",
    ),
    (
        "hlChecklistItems",
        "hl_checklist_items",
        "id,checklist_id,label,done,created_at",
    ),
];

fn export(db: &mut Database) -> Result<Value> {
    // with_db serializes app attachment writes. A single SQLite read transaction
    // provides one consistent snapshot including WAL, without plaintext temp DBs.
    let tx = db.conn.transaction()?;
    let version: i64 = tx.query_row("PRAGMA user_version", [], |row| row.get(0))?;
    let mut data = json!({"totpSecretStorage":"plaintext-in-encrypted-payload"});
    for &(k, table, _) in TABLES {
        let mut records = match k {
            "settings" => all(
                &tx,
                "SELECT key,value FROM settings WHERE key NOT LIKE 'drive\\_%' ESCAPE '\\' ORDER BY key",
                [],
            )?,
            "noteTags" => all(&tx, "SELECT * FROM note_tags ORDER BY note_id,tag_id", [])?,
            _ => all(&tx, &format!("SELECT * FROM {table} ORDER BY id"), [])?,
        };
        if k == "users" {
            for row in &mut records {
                for key in ["totp_secret", "totp_pending_secret"] {
                    if text(&row[key]).starts_with("sk1:") {
                        row[key] = Value::String(crypto::open_text(&db.dir, text(&row[key]))?);
                    }
                }
            }
        }
        if k == "attachments" {
            for a in &mut records {
                let name = text(&a["stored_name"]);
                check_name(name)?;
                let path = db.dir.join("attachments").join(name);
                if !path
                    .symlink_metadata()
                    .is_ok_and(|m| m.file_type().is_file())
                {
                    return Err(err(
                        400,
                        &format!(
                            "attachment file missing on disk: {} (id {})",
                            text(&a["original_name"]),
                            a["id"]
                        ),
                    ));
                }
                let bytes = fs::read(path)?;
                if a["size"].as_u64() != Some(bytes.len() as u64) {
                    return Err(err(400, "attachment size mismatch"));
                }
                a["sha256"] = Value::String(sha256(&bytes));
                a["base64"] = Value::String(STANDARD.encode(bytes));
            }
        }
        data[k] = Value::Array(records);
    }
    tx.commit()?;
    let mut counts = json!({});
    for &k in COUNTS {
        counts[k] = Value::from(rows(&data, k).len());
    }
    let note_hashes = rows(&data, "notes")
        .iter()
        .map(|n| json!({"id":n["id"],"sha256":note_checksum(n)}))
        .collect();
    let file_hashes = rows(&data, "attachments")
        .iter()
        .map(|a| json!({"id":a["id"],"sha256":a["sha256"]}))
        .collect();
    let mut manifest = json!({"schemaVersion":version,"counts":counts});
    manifest["noteChecksums"] = Value::Array(note_hashes);
    manifest["attachmentChecksums"] = Value::Array(file_hashes);
    manifest["payloadSha256"] = Value::String(sha256(data.to_string()));
    let mut payload = json!({"format":1,"appVersion":VERSION,"schemaVersion":version,"createdAt":now(),"manifest":manifest});
    payload["data"] = data;
    Ok(payload)
}

pub(super) fn create(db: &mut Database, key: BackupKey) -> Result<Value> {
    let dir = db.dir.join("backups");
    fs::create_dir_all(&dir)?;
    let payload = export(db)?;
    let bytes = key.seal(&payload)?;
    let m = &payload["manifest"];
    let stamp = now();
    let name = format!("homenotes-backup-{}.hnbak", stamp.replace([':', '.'], "-"));
    let path = dir.join(&name);
    let mut file = tempfile::NamedTempFile::new_in(&dir)?;
    file.write_all(&bytes)?;
    file.as_file().sync_all()?;
    file.persist_noclobber(&path).map_err(|_| internal())?;
    let mut metadata = || -> Result<i64> {
        let tx = db.conn.transaction()?;
        tx.execute("INSERT INTO backups (file_name, storage, size, counts_json, checksum, status) VALUES (?, 'local', ?, ?, ?, 'ok')",params![name,bytes.len() as i64,m["counts"].to_string(),text(&m["payloadSha256"])])?;
        let id = tx.last_insert_rowid();
        db::set(&tx, "backup_last_run", &stamp)?;
        db::set(&tx, "backup_last_ok", &stamp)?;
        db::set(&tx, "backup_last_error", "")?;
        tx.commit()?;
        Ok(id)
    };
    let id = metadata().inspect_err(|_| {
        let _ = fs::remove_file(path);
    })?;
    Ok(
        json!({"id":id,"fileName":name,"size":bytes.len(),"counts":m["counts"],"checksum":m["payloadSha256"],"fingerprint":fingerprint(m),"createdAt":payload["createdAt"],"driveFileId":null,"driveError":null}),
    )
}

fn bind(dir: &std::path::Path, row: &Value, col: &str) -> Result<Sql> {
    let v = &row[col];
    if matches!(col, "totp_secret" | "totp_pending_secret") {
        let plain = text(v);
        if plain.is_empty() {
            return Ok(Sql::Null);
        }
        let data = if plain.starts_with("sk1:") {
            crypto::decrypt(dir, plain)?
        } else {
            plain.as_bytes().to_vec()
        };
        return Ok(Sql::Text(crypto::encrypt(dir, &data)?));
    }
    match v {
        Value::Null => Ok(match col {
            "sort_order" => Sql::Integer(0),
            "properties_json" => Sql::Text("{}".into()),
            "revision" => Sql::Integer(1),
            _ => Sql::Null,
        }),
        Value::String(s) => Ok(Sql::Text(s.clone())),
        Value::Number(n) => n
            .as_i64()
            .map(Sql::Integer)
            .ok_or_else(|| err(400, "invalid numeric value")),
        _ => Err(err(400, "invalid backup row")),
    }
}

fn replace(c: &Connection, dir: &std::path::Path, data: &Value) -> Result<()> {
    c.execute_batch(
        "PRAGMA defer_foreign_keys=ON;
        DELETE FROM sessions; DELETE FROM totp_challenges; DELETE FROM recovery_codes;
        DELETE FROM note_versions; DELETE FROM backlinks; DELETE FROM note_tags;
        DELETE FROM tags; DELETE FROM attachments; DELETE FROM notes; DELETE FROM notebooks;
        DELETE FROM ai_messages; DELETE FROM ai_chats; DELETE FROM users;
        DELETE FROM hl_checklist_items; DELETE FROM hl_checklists;
        DELETE FROM hl_incidents; DELETE FROM hl_servers;
        DELETE FROM settings WHERE key NOT LIKE 'drive\\_%' ESCAPE '\\';",
    )?;
    if !data["templates"].is_null() {
        c.execute("DELETE FROM note_templates", [])?;
    }
    for &(k, table, cols) in TABLES {
        if rows(data, k).is_empty() {
            continue;
        }
        let fields = cols.split(',').collect::<Vec<_>>();
        let qs = vec!["?"; fields.len()].join(",");
        let mut stmt = c.prepare(&format!("INSERT INTO {table}({cols}) VALUES ({qs})"))?;
        for row in rows(data, k) {
            if !row.is_object() {
                return Err(err(400, "invalid backup row"));
            }
            if k == "settings" && text(&row["key"]).to_ascii_lowercase().starts_with("drive_") {
                continue;
            }
            let values = fields
                .iter()
                .map(|col| bind(dir, row, col))
                .collect::<Result<Vec<_>>>()?;
            stmt.execute(params_from_iter(values))?;
        }
    }
    for table in TABLES
        .iter()
        .filter(|(_, _, cols)| cols.starts_with("id,"))
        .map(|(_, table, _)| *table)
        .chain(["sessions", "totp_challenges"])
    {
        c.execute("DELETE FROM sqlite_sequence WHERE name=?", [table])?;
        c.execute(&format!("INSERT INTO sqlite_sequence(name,seq) SELECT ?,max(id) FROM {table} HAVING count(*)>0"),[table])?;
    }
    let pattern = regex::Regex::new(r"\[\[([^\]]+)\]\]").map_err(|_| internal())?;
    let mut link=c.prepare("INSERT OR IGNORE INTO backlinks(source_note_id,target_note_id) SELECT ?1,id FROM notes WHERE title=?2 AND deleted_at IS NULL AND user_id=?3 AND id<>?1 LIMIT 1")?;
    for note in rows(data, "notes") {
        for m in pattern.captures_iter(text(&note["content"])) {
            link.execute(params![
                int(&note["id"]),
                m[1].trim(),
                int(&note["user_id"])
            ])?;
        }
    }
    c.execute("INSERT INTO notes_fts(notes_fts) VALUES('rebuild')", [])?;
    if c.prepare("PRAGMA foreign_key_check")?.exists([])? {
        return Err(err(400, "invalid backup foreign keys"));
    }
    Ok(())
}

// The caller holds the same database lock used for all attachment writes.
// Verify and stage all content before replacing anything. A failed COMMIT
// restores the old directory; retain its aside if rollback itself fails.
pub(super) fn restore(db: &mut Database, payload: &Value) -> Result<()> {
    verify(payload)?;
    let d = &payload["data"];
    let staged = tempdir_in(&db.dir)?;
    let live = db.dir.join("attachments");
    for a in rows(d, "attachments") {
        let bytes = decode_file(a)?;
        let mut options = fs::OpenOptions::new();
        options.write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        let mut file = options.open(staged.path().join(text(&a["stored_name"])))?;
        file.write_all(&bytes)?;
        file.sync_all()?;
    }
    let tx = db
        .conn
        .transaction_with_behavior(TransactionBehavior::Immediate)?;
    replace(&tx, &db.dir, d)?;
    let aside = db
        .dir
        .join(format!("attachments.pre-restore-{}", crypto::token()));
    fs::rename(&live, &aside)?;
    if let Err(e) = fs::rename(staged.path(), &live) {
        fs::rename(&aside, &live)?;
        return Err(e.into());
    }
    if let Err(e) = tx.commit() {
        fs::rename(&live, staged.path())?;
        fs::rename(&aside, &live)?;
        return Err(e.into());
    }
    // Only remove this transaction's aside, never historical recovery copies.
    let _ = fs::remove_dir_all(aside);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    // Created independently with Node 24's crypto.scryptSync and AES-256-GCM
    // using a synthetic schema 4 fixture. Cross-runtime coverage for a
    // pre-templates backup and insertion-order checksums.
    const NODE_ARCHIVE: &str = "SE5CMQAAALx7ImZvcm1hdCI6MSwiYXBwVmVyc2lvbiI6IjAuNC4wIiwiY3JlYXRlZEF0IjoiMjAyMC0wNC0wMVQwMDowMDowMC4wMDBaIiwia2RmIjp7Im5hbWUiOiJzY3J5cHQiLCJOIjozMjc2OCwiciI6OCwicCI6MSwia2V5TGVuIjozMn0sInNhbHQiOiJQMGw0ZzZnYXpabDgxcjhTOGtYNnhnPT0iLCJpdiI6Ikt2U1gwazFPVXJLb2FuNksifSen819eNmkxzNwaIlNS/stM5KLdPvi8VYBAGh2rNg8PC0XaX4SeQaFSoF6hw2cj6wIPX5cejC+O0UantsWsUk77DF3HWcKByjKS/qTOU/QVc1JvBg4f7di1KCRwmbcWbbrEy8L+hrreGA2ptHBovfqhNS71E4DTzvv6uwvI8WZ4C7UEE9DRM8RN4zJW7vjgX5goyYAJs8N+C0pQTF96qVdFopym2oHYANfnM74tWcZ+NOtemZLYeeYpJHg/OaacQ+eQULHbUCPEBRov7F5LwJ5JAM7HIoeu5JcxMJVoettJaLsFM6cn68cSXSt+dDU7bfwbuJXDAVuutCT2wv/3Iru5VWai5UCUEGKYTLCiXha7IgQRVHbqxZxDmn0v4g+Nfq1/FBsmg4EL7eq4iRWbSehgsd5G1QAUfY09oScOxBIP2Pku/RP55jsrO3lIRDVz3NV/HLNlYsNOzF2C8LeitWYXKonxomD5wHXfQwzS8+rnlyowZhtqXEinvGTw+x+m54yDZ/auTDXZQFTkl9t9/yxzdIndAoH1lIegR5312n7MHuAujokj6HwWbTvAb0hlqYiOyW0kphtrR+M5ybpbpefq2XKse1XAfRaY/Y1pNu1XT9evYitQTWRz60/8TgRHjB1uO9a8gkEPBdUinKcEv4PeNWDJ0xMv6PXsWMHtpINWQez87OFn9ILg3uusRtafJAB4zC2kATc6/2cBh2GBmRsfev6EHrFU5Yl+1w==";

    #[test]
    fn node_v4_archive_and_template_defaults() {
        let bytes = STANDARD.decode(NODE_ARCHIVE).unwrap();
        let p = open(&bytes, "Synthetic Node fixture", None).unwrap();
        assert_eq!(p["data"]["settings"][0]["value"], "Đọc sao lưu");
        let temp = tempfile::tempdir().unwrap();
        let mut db = Database::open(temp.path().into(), temp.path().join("test.db")).unwrap();
        restore(&mut db, &p).unwrap();
        assert_eq!(db::get(&db.conn, "testing").unwrap(), "Đọc sao lưu");
        assert_eq!(
            all(&db.conn, "SELECT id FROM note_templates", [])
                .unwrap()
                .len(),
            8
        );
    }

    #[test]
    fn failed_restore_preserves_attachments_and_rows() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path();
        let mut db = Database::open(root.into(), root.join("test.db")).unwrap();
        db.conn.execute_batch("
            INSERT INTO users(username,password_hash) VALUES ('fixture','synthetic');
            INSERT INTO notes(title,content,user_id) VALUES ('Gốc','[[Đích]] tìm kiếm',1),('Đích','text',1);
            INSERT INTO attachments(note_id,stored_name,original_name,mime,size) VALUES (1,'sample','anh.txt','text/plain',4);
            INSERT INTO settings(key,value) VALUES ('drive_token_enc','fake');
            INSERT INTO sessions(user_id,token_hash,csrf_token,expires_at) VALUES(1,'synthetic','fixture','2100-01-01');").unwrap();
        let path = root.join("attachments/sample");
        fs::write(&path, b"keep").unwrap();
        let payload = export(&mut db).unwrap();
        assert!(!payload.to_string().contains("drive_token_enc"));
        assert!(payload["data"]["sessions"].is_null());
        let synthetic = || BackupKey {
            salt: [1; 16],
            key: [2; 32],
        };
        let mut bytes = synthetic().seal(&payload).unwrap();
        let clean = open(&bytes, "", Some(synthetic())).unwrap();
        *bytes.last_mut().unwrap() ^= 1;
        assert!(open(&bytes, "", Some(synthetic())).is_err());
        let mut invalid = clean.clone();
        invalid["data"]["attachments"][0]["note_id"] = json!(999);
        invalid["manifest"]["payloadSha256"] = json!(sha256(invalid["data"].to_string()));
        fs::write(&path, b"live").unwrap();
        db.conn
            .execute("UPDATE notes SET title='after' WHERE id=1", [])
            .unwrap();
        assert!(restore(&mut db, &invalid).is_err());
        assert_eq!(fs::read(&path).unwrap(), b"live");
        assert_eq!(
            one(&db.conn, "SELECT title FROM notes WHERE id=1", [])
                .unwrap()
                .unwrap()["title"],
            "after"
        );
        restore(&mut db, &clean).unwrap();
        assert_eq!(fs::read(&path).unwrap(), b"keep");
        assert_eq!(
            all(&db.conn, "SELECT id FROM sessions", []).unwrap().len(),
            0
        );
        assert_eq!(db::get(&db.conn, "drive_token_enc").unwrap(), "fake");
        assert_eq!(
            all(
                &db.conn,
                "SELECT * FROM backlinks WHERE target_note_id=2",
                []
            )
            .unwrap()
            .len(),
            1
        );
        assert_eq!(
            all(
                &db.conn,
                "SELECT rowid FROM notes_fts WHERE notes_fts MATCH 'kiếm'",
                []
            )
            .unwrap()
            .len(),
            1
        );
    }

    #[test]
    fn malformed_and_future_formats_are_rejected() {
        for bytes in [
            b"bad".as_slice(),
            b"HNB1\xff\xff\xff\xff",
            b"HNB1\x00\x00\x00\x0c",
        ] {
            assert_eq!(open(bytes, "unused", None).unwrap_err().0, 400);
        }
        assert_eq!(
            verify(&json!({"format":1,"schemaVersion":8,"manifest":{},"data":{}}))
                .unwrap_err()
                .0,
            400
        );
    }
}
