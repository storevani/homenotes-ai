//! Administrator-only encrypted backup and restore. The SQLite connection
//! and attachment mutations are serialized by with_db; no Google request is
//! performed while that lock is held.
use super::*;
use axum::extract::{FromRequest, Multipart, Request};
use base64::{Engine, engine::general_purpose::STANDARD};
use codec::BackupKey;
use std::{fs, time::Duration};
use time::{OffsetDateTime, format_description::well_known::Rfc3339};
use tokio::sync::Notify;

mod codec;
mod drive;

const MAX_FILE: usize = 200 * 1024 * 1024;
pub(super) static OPERATION: Mutex<()> = Mutex::const_new(());
static CHANGED: Notify = Notify::const_new();

pub fn routes() -> Router<App> {
    Router::new()
        .merge(drive::routes())
        .route("/api/backup/status", get(status))
        .route("/api/backup/list", get(list))
        .route("/api/backup/recovery-key", get(recovery))
        .route("/api/backup/create", post(create))
        .route("/api/backup/{id}/download", get(download))
        .route("/api/backup/{id}/verify", post(verify))
        .route(
            "/api/backup/restore",
            post(restore).layer(DefaultBodyLimit::max(MAX_FILE + 1024 * 1024)),
        )
        .route("/api/backup/{id}", axum::routing::delete(delete))
        .route("/api/backup/settings", post(settings))
        .route("/api/backup/setup-auto", post(setup_auto))
        .route("/api/backup/auto-key/clear", post(clear_auto))
}

fn auto(db: &Database) -> Option<BackupKey> {
    let encrypted = db::get(&db.conn, "backup_auto_key_enc").ok()?;
    let salt = db::get(&db.conn, "backup_auto_salt").ok()?;
    Some(BackupKey {
        key: crypto::decrypt(&db.dir, &encrypted).ok()?.try_into().ok()?,
        salt: STANDARD.decode(salt).ok()?.try_into().ok()?,
    })
}
fn nullable(s: String) -> Value {
    if s.is_empty() {
        Value::Null
    } else {
        Value::String(s)
    }
}
fn default_string(s: String, default: &str) -> String {
    if s.is_empty() { default.into() } else { s }
}
fn retention(c: &Connection) -> Result<usize> {
    Ok(db::get(c, "backup_retention")?
        .parse::<usize>()
        .unwrap_or(7)
        .clamp(3, 100))
}
fn interval(c: &Connection) -> Result<Option<i64>> {
    let minutes = match db::get(c, "backup_schedule")?.as_str() {
        "6h" => 360,
        "daily" => 1_440,
        "weekly" => 10_080,
        "custom" => db::get(c, "backup_custom_minutes")?
            .parse::<i64>()
            .unwrap_or(360),
        _ => return Ok(None),
    };
    Ok((15..=43_200).contains(&minutes).then_some(minutes * 60))
}
async fn status(State(app): State<App>, h: HeaderMap) -> Result {
    authorize(&app, &h, false, true).await?;
    with_db(app, |db| {
        let c = &db.conn;
        let count: i64 = c.query_row("SELECT count(*) FROM backups", [], |r| r.get(0))?;
        ok(json!({
            "drive":drive::state(db)?,
            "schedule":default_string(db::get(c,"backup_schedule")?,"off"),
            "customMinutes":db::get(c,"backup_custom_minutes")?.parse::<i64>().unwrap_or(360),
            "retention":retention(c)?,
            "autoKeySet":auto(db).is_some(),
            "lastRun":nullable(db::get(c,"backup_last_run")?),
            "lastOk":nullable(db::get(c,"backup_last_ok")?),
            "lastError":nullable(db::get(c,"backup_last_error")?),
            "count":count,
        }))
    })
    .await
}

async fn list(State(app): State<App>, h: HeaderMap) -> Result {
    authorize(&app, &h, false, true).await?;
    with_db(app, |db|ok(Value::Array(all(&db.conn,"SELECT id,file_name,storage,drive_file_id,size,counts_json,checksum,status,created_at FROM backups ORDER BY created_at DESC LIMIT 100",[])?))).await
}

async fn recovery(State(app): State<App>, h: HeaderMap) -> Result {
    authorize(&app, &h, false, true).await?;
    const ALPHABET: &[u8] = b"ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    let key = crypto::random::<32>()
        .chunks_exact(4)
        .map(|group| {
            group
                .iter()
                .map(|n| ALPHABET[*n as usize % ALPHABET.len()] as char)
                .collect::<String>()
        })
        .collect::<Vec<_>>()
        .join("-");
    ok(json!({"key":key}))
}

fn locate(db: &Database, id: i64, missing_msg: &str) -> Result<(PathBuf, String)> {
    let rec = one(&db.conn, "SELECT file_name FROM backups WHERE id=?", [id])?
        .ok_or_else(|| err(404, missing_msg))?;
    let name = text(&rec["file_name"]);
    let path = db.dir.join("backups").join(name);
    if !safe_name(name)
        || !name.ends_with(".hnbak")
        || !path
            .symlink_metadata()
            .is_ok_and(|meta| meta.file_type().is_file())
    {
        return Err(err(404, "backup file missing on disk"));
    }
    Ok((path, name.into()))
}

async fn download(State(app): State<App>, h: HeaderMap, Path(id): Path<i64>) -> Result {
    authorize(&app, &h, false, true).await?;
    with_db(app, move |db| {
        let (path, name) = locate(db, id, "not found")?;
        let disposition = HeaderValue::from_str(&format!("attachment; filename=\"{name}\""))
            .map_err(|_| internal())?;
        Ok((
            [(axum::http::header::CONTENT_DISPOSITION, disposition)],
            fs::read(path)?,
        )
            .into_response())
    })
    .await
}

fn parse_json(bytes: &Bytes) -> Result<Value> {
    if bytes.is_empty() {
        return Ok(json!({}));
    }
    serde_json::from_slice(bytes).map_err(|_| err(400, "bad request"))
}

async fn verify(State(app): State<App>, h: HeaderMap, Path(id): Path<i64>, body: Bytes) -> Result {
    authorize(&app, &h, true, true).await?;
    let body = parse_json(&body)?;
    with_db(app,move |db|{
        let (path,_)=locate(db,id,"not found")?;
        let p=codec::open(&fs::read(path)?,text(&body["passphrase"]),auto(db))?;
        ok(json!({"ok":true,"manifest":p["manifest"],"fingerprint":codec::fingerprint(&p["manifest"])}))
    }).await
}

fn field_number(v: &Value, default: i64) -> Option<i64> {
    if v.is_null() {
        Some(default)
    } else if let Some(s) = v.as_str() {
        s.parse().ok()
    } else {
        v.as_i64()
    }
}
async fn settings(State(app): State<App>, h: HeaderMap, body: Bytes) -> Result {
    authorize(&app, &h, true, true).await?;
    let body = parse_json(&body)?;
    let schedule = default_string(text(&body["schedule"]).to_owned(), "off");
    if !matches!(
        schedule.as_str(),
        "off" | "6h" | "daily" | "weekly" | "custom"
    ) {
        return Err(err(400, "invalid schedule"));
    }
    let minutes = field_number(&body["customMinutes"], 360).unwrap_or(0);
    if schedule == "custom" && !(15..=43_200).contains(&minutes) {
        return Err(err(400, "custom interval must be 15..43200 minutes"));
    }
    let count = field_number(&body["retention"], 7).unwrap_or(0);
    if !(3..=100).contains(&count) {
        return Err(err(400, "retention must be 3..100 backups"));
    }
    with_db(app, move |db| {
        let tx = db.conn.transaction()?;
        db::set(&tx, "backup_schedule", &schedule)?;
        db::set(&tx, "backup_custom_minutes", &minutes.to_string())?;
        db::set(&tx, "backup_retention", &count.to_string())?;
        tx.commit()?;
        CHANGED.notify_one();
        ok(json!({"ok":true,"schedule":schedule,"customMinutes":minutes,"retention":count}))
    })
    .await
}

async fn setup_auto(State(app): State<App>, h: HeaderMap, body: Bytes) -> Result {
    authorize(&app, &h, true, true).await?;
    let body = parse_json(&body)?;
    if text(&body["passphrase"]).encode_utf16().count() < 8 {
        return Err(err(400, "passphrase must be at least 8 characters"));
    }
    with_db(app, move |db| {
        let k = BackupKey::derive(text(&body["passphrase"]), crypto::random())?;
        let enc = crypto::encrypt(&db.dir, &k.key)?;
        let tx = db.conn.transaction()?;
        db::set(&tx, "backup_auto_salt", &STANDARD.encode(k.salt))?;
        db::set(&tx, "backup_auto_key_enc", &enc)?;
        tx.commit()?;
        done()
    })
    .await
}

async fn clear_auto(State(app): State<App>, h: HeaderMap) -> Result {
    authorize(&app, &h, true, true).await?;
    with_db(app, |db| {
        db.conn.execute(
            "DELETE FROM settings WHERE key IN ('backup_auto_salt','backup_auto_key_enc')",
            [],
        )?;
        done()
    })
    .await
}

async fn restore(State(app): State<App>, req: Request) -> Result {
    let h = req.headers().clone();
    authorize(&app, &h, true, true).await?;
    let _guard = OPERATION.lock().await;
    let bad = || err(400, "bad request");
    let mut file = None;
    let mut form = json!({});
    if h.get("content-type")
        .and_then(|v| v.to_str().ok())
        .is_some_and(|s| s.starts_with("multipart/form-data"))
    {
        let mut multi = Multipart::from_request(req, &app)
            .await
            .map_err(|_| bad())?;
        while let Some(field) = multi.next_field().await.map_err(|_| bad())? {
            match field.name().unwrap_or_default() {
                "file" if file.is_none() => {
                    let bytes = field.bytes().await.map_err(|_| bad())?;
                    if bytes.len() > MAX_FILE {
                        return Err(err(400, "file too large"));
                    }
                    file = Some(bytes.to_vec());
                }
                "passphrase" | "backupId" => {
                    let name = field.name().unwrap_or_default().to_owned();
                    let value = field.text().await.map_err(|_| bad())?;
                    if value.len() > 1024 * 1024 {
                        return Err(bad());
                    }
                    form[name] = Value::String(value);
                }
                _ => return Err(bad()),
            }
        }
    } else {
        let bytes = axum::body::to_bytes(req.into_body(), 5 * 1024 * 1024)
            .await
            .map_err(|_| bad())?;
        form = parse_json(&bytes)?;
    }
    if text(&form["passphrase"]).encode_utf16().count() < 8 {
        return Err(err(400, "passphrase required (at least 8 characters)"));
    }
    // A large upload can finish after a session has been revoked.
    authorize(&app, &h, true, true).await?;
    with_db(app,move |db|{
        let bytes=if let Some(bytes)=file{bytes}
            else if let Some(id)=field_number(&form["backupId"],0).filter(|i|*i!=0){
                let (path,_)=locate(db,id,"backup not found")?;
                fs::read(path)?
            }else{return Err(err(400,"backup file or backupId required"));};
        let p=codec::open(&bytes,text(&form["passphrase"]),None)?;
        drop(bytes);
        codec::restore(db,&p).map_err(|_|err(500,"restore failed: could not replace data"))?;
        CHANGED.notify_one();
        auth::cookie(send(200,json!({"ok":true,"loggedOut":true,"counts":p["manifest"]["counts"],"fingerprint":codec::fingerprint(&p["manifest"])})),"")
    }).await
}

async fn create(State(app): State<App>, h: HeaderMap, body: Bytes) -> Result {
    let _guard = OPERATION.lock().await;
    authorize(&app, &h, true, true).await?;
    let payload = parse_json(&body)?;
    run(app, Some(text(&payload["passphrase"]).to_owned())).await
}

// Serializing creation, pruning and explicit removal prevents pruning from
// winning a race with an in-flight upload for the same entry.
async fn run(app: App, pass: Option<String>) -> Result {
    let mut record=with_db(app.clone(), move |db|{
        let key=match pass {
            Some(p) if !p.is_empty()=>BackupKey::derive(&p,crypto::random())?,
            Some(_)=>auto(db).ok_or_else(||err(400,"no passphrase given and no auto-backup key set"))?,
            None=>auto(db).ok_or_else(||err(400,"Auto backup chưa có khóa: hãy thiết lập passphrase trong Settings → Backup & Restore."))?,
        };
        codec::create(db,key)
    }).await?;
    let id = int(&record["id"]);
    let name = text(&record["fileName"]).to_owned();
    let uploaded = match drive::upload(app.clone(), &name).await {
        Ok(Some(remote)) => {
            record["driveFileId"] = json!(remote);
            with_db(app.clone(), move |db| {
                db.conn.execute(
                    "UPDATE backups SET drive_file_id=?,storage='local+drive' WHERE id=?",
                    params![remote, id],
                )?;
                Ok(())
            })
            .await?;
            true
        }
        Ok(None) => false,
        Err(_) => {
            let message = "Google Drive upload failed";
            record["driveError"] = json!(message);
            with_db(app.clone(), |db| {
                db::set(&db.conn, "backup_last_error", "Google Drive upload failed")
            })
            .await?;
            false
        }
    };
    if prune(app, uploaded).await.is_err() {
        eprintln!("Backup retention deferred");
    }
    Ok(send(201, record))
}

async fn prune(app: App, uploaded: bool) -> Result<()> {
    let (keep, history) = with_db(app.clone(), |db| {
        Ok((
            retention(&db.conn)?,
            all(
                &db.conn,
                "SELECT id,drive_file_id FROM backups ORDER BY created_at DESC,id DESC",
                [],
            )?,
        ))
    })
    .await?;
    let mut newer_remote = 0;
    for (i, row) in history.iter().enumerate() {
        let remote = text(&row["drive_file_id"]);
        if !remote.is_empty() {
            newer_remote += 1;
            // Do not discard old Drive pointers during an outage, or because
            // a series of local-only backups reached the retention limit.
            if !uploaded || newer_remote <= keep {
                continue;
            }
        }
        if i < keep {
            continue;
        }
        remove_record(app.clone(), int(&row["id"]), remote).await?;
    }
    Ok(())
}

async fn remove_record(app: App, id: i64, remote: &str) -> Result<()> {
    if !remote.is_empty() {
        drive::remove(app.clone(), remote).await?;
    }
    with_db(app, move |db| {
        let row =
            one(&db.conn, "SELECT file_name FROM backups WHERE id=?", [id])?.ok_or_else(missing)?;
        let name = text(&row["file_name"]);
        if !safe_name(name) || !name.ends_with(".hnbak") {
            return Err(internal());
        }
        let path = db.dir.join("backups").join(name);
        if let Err(e) = fs::remove_file(path)
            && e.kind() != std::io::ErrorKind::NotFound
        {
            return Err(e.into());
        }
        db.conn.execute("DELETE FROM backups WHERE id=?", [id])?;
        Ok(())
    })
    .await
}

async fn delete(State(app): State<App>, h: HeaderMap, Path(id): Path<i64>) -> Result {
    let _guard = OPERATION.lock().await;
    authorize(&app, &h, true, true).await?;
    let remote = with_db(app.clone(), move |db| {
        let b = one(
            &db.conn,
            "SELECT drive_file_id FROM backups WHERE id=?",
            [id],
        )?
        .ok_or_else(missing)?;
        let count: i64 = db
            .conn
            .query_row("SELECT COUNT(*) FROM backups", [], |r| r.get(0))?;
        if count <= 1 {
            return Err(err(400, "cannot delete the last remaining backup"));
        }
        Ok(text(&b["drive_file_id"]).to_owned())
    })
    .await?;
    remove_record(app, id, &remote).await?;
    done()
}

fn delay(c: &Connection) -> Result<Option<Duration>> {
    let Some(secs) = interval(c)? else {
        return Ok(None);
    };
    let last = db::get(c, "backup_last_run")?;
    let now = OffsetDateTime::now_utc().unix_timestamp();
    let previous = OffsetDateTime::parse(&last, &Rfc3339)
        .map(|d| d.unix_timestamp())
        .unwrap_or(now);
    Ok(Some(Duration::from_secs(
        (previous + secs - now).max(60) as u64
    )))
}

pub fn schedule(app: App) {
    tokio::spawn(async move {
        loop {
            let wait = with_db(app.clone(), |db| delay(&db.conn)).await;
            let delay = match wait {
                Ok(None) => {
                    CHANGED.notified().await;
                    continue;
                }
                Ok(Some(duration)) => duration,
                Err(_) => Duration::from_secs(60),
            };
            tokio::select! {
                _=CHANGED.notified()=>continue,
                _=tokio::time::sleep(delay)=>{},
            }
            let _guard = OPERATION.lock().await;
            if !matches!(
                with_db(app.clone(), |db| interval(&db.conn)).await,
                Ok(Some(_))
            ) {
                continue;
            }
            if let Err(e) = run(app.clone(), None).await {
                let _ = with_db(app.clone(), move |db| {
                    db::set(&db.conn, "backup_last_error", text(&e.1["error"]))
                })
                .await;
            }
        }
    });
}
