use super::*;
use axum::{
    body::Body,
    extract::{FromRequest, Multipart, Request},
    routing::delete,
};
use percent_encoding::{NON_ALPHANUMERIC, utf8_percent_encode};
use regex::Regex;
use std::{
    fs::{self, File},
    io::{Seek, Write},
    path::Path as FsPath,
    sync::LazyLock,
};
use tokio_util::io::ReaderStream;
use zip::{ZipWriter, write::SimpleFileOptions};

const MIB: usize = 1024 * 1024;
pub fn routes() -> Router<App> {
    Router::new()
        .route("/api/notes/{id}/attachments", get(api).post(upload))
        .route("/api/import", post(upload))
        .layer(DefaultBodyLimit::max(11 * MIB))
        .route(
            "/api/import/folder",
            post(upload).layer(DefaultBodyLimit::max(100 * MIB)),
        )
        .route("/api/attachments/{id}/download", get(attachment))
        .route("/api/attachments/{id}", delete(attachment))
        .route("/api/export/all", get(export))
        .route("/api/export/zip", get(export))
}

struct Upload {
    name: String,
    data: Bytes,
}
pub(super) fn checked_mime(name: &str, data: Bytes) -> Option<&'static str> {
    if !safe_name(name) || name.len() > 255 || data.len() > 10 * MIB {
        return None;
    }
    kind(&Upload {
        name: name.into(),
        data,
    })
}
fn kind(f: &Upload) -> Option<&'static str> {
    let bytes = &f.data[..];
    let ext = FsPath::new(&f.name)
        .extension()?
        .to_str()?
        .to_ascii_lowercase();
    let (allowed, mime): (&[&str], _) = if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        (&["png"], "image/png")
    } else if bytes.starts_with(b"\xff\xd8\xff") {
        (&["jpg", "jpeg"], "image/jpeg")
    } else if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") {
        (&["gif"], "image/gif")
    } else if bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WEBP") {
        (&["webp"], "image/webp")
    } else if bytes.starts_with(b"%PDF-") {
        (&["pdf"], "application/pdf")
    } else if !bytes.contains(&0) && ext == "md" {
        (&["md"], "text/markdown")
    } else if !bytes.contains(&0) {
        (&["txt"], "text/plain")
    } else {
        return None;
    };
    allowed.contains(&ext.as_str()).then_some(mime)
}
fn invalid() -> Error {
    err(400, "invalid upload")
}
fn large() -> Error {
    err(400, "file too large")
}
fn too_many() -> Error {
    err(413, "folder import exceeds 100MB")
}
async fn upload(
    State(app): State<App>,
    path: MatchedPath,
    Path(ids): Path<Fields>,
    headers: HeaderMap,
    request: Request,
) -> Result {
    let user = authorize(&app, &headers, true, false).await?;
    let uid = user.uid;
    let folder = path.as_str() == "/api/import/folder";
    let mut files = Vec::new();
    let mut paths = None;
    if folder
        && headers
            .get("content-length")
            .and_then(|v| v.to_str().ok()?.parse::<usize>().ok())
            .is_some_and(|n| n > 100 * MIB)
    {
        return Err(too_many());
    }
    if headers
        .get("content-type")
        .and_then(|v| v.to_str().ok())
        .is_some_and(|s| s.starts_with("multipart/form-data"))
    {
        let mut form = Multipart::from_request(request, &app)
            .await
            .map_err(|_| invalid())?;
        let upload_error = |e: axum::extract::multipart::MultipartError| {
            if e.status() == StatusCode::PAYLOAD_TOO_LARGE {
                if folder { too_many() } else { large() }
            } else {
                invalid()
            }
        };
        while let Some(mut field) = form.next_field().await.map_err(upload_error)? {
            let name = field.name().unwrap_or_default().to_owned();
            if folder && name == "paths" && field.file_name().is_none() {
                if paths.is_some() {
                    return Err(invalid());
                }
                let data = field.bytes().await.map_err(upload_error)?;
                if data.len() > 2 * MIB {
                    return Err(invalid());
                }
                paths = Some(data);
                continue;
            }
            if name != if folder { "files" } else { "file" }
                || files.len() >= if folder { 1000 } else { 1 }
            {
                return Err(invalid());
            }
            let name = field
                .file_name()
                .and_then(|s| s.rsplit(['/', '\\']).next())
                .filter(|n| safe_name(n))
                .ok_or_else(invalid)?
                .to_owned();
            let max = if folder { 5 * MIB } else { 10 * MIB };
            let mut bytes = Vec::new();
            while let Some(chunk) = field.chunk().await.map_err(upload_error)? {
                if bytes.len() + chunk.len() > max {
                    return Err(large());
                }
                bytes.extend_from_slice(&chunk);
            }
            files.push(Upload {
                name,
                data: bytes.into(),
            });
        }
    }
    // Authenticate again when receiving a long upload could have overlapped
    // session revocation. Do not publish bytes or touch SQLite until validated.
    authorize(&app, &headers, true, false).await?;
    with_db(app, move |db| {
        if folder {
            return import_folder(&mut db.conn, uid, files, paths);
        }
        let file = files.pop();
        if path.as_str() == "/api/import" {
            return import(&mut db.conn, uid, file);
        }
        let id = ids
            .get("id")
            .and_then(|s| s.parse().ok())
            .unwrap_or_default();
        save(db, uid, id, file)
    })
    .await
}
fn safe_file(name: &str, max: usize) -> String {
    static INVALID: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"[^a-zA-Z0-9._-]+").unwrap());
    INVALID.replace_all(name, "_").chars().take(max).collect()
}
fn save(db: &Database, uid: i64, id: i64, file: Option<Upload>) -> Result {
    let f =
        file.ok_or_else(|| err(400, "file required (png/jpg/gif/webp/pdf/txt/md, max 10MB)"))?;
    if one(
        &db.conn,
        "SELECT id FROM notes WHERE id=? AND user_id=?",
        [id, uid],
    )?
    .is_none()
    {
        return Err(err(404, "note not found"));
    }
    let mime = kind(&f).ok_or_else(|| err(400, "file content or extension is not allowed"))?;
    let name: String = f.name.chars().take(255).collect();
    let stored = format!(
        "{}-{}-{}",
        time::OffsetDateTime::now_utc().unix_timestamp_nanos() / 1_000_000,
        hex::encode(crypto::random::<8>()),
        safe_file(&name, 210)
    );
    let path = db.dir.join("attachments").join(&stored);
    let mut file = File::create_new(&path)?;
    let result = (|| -> Result {
        file.write_all(&f.data)?;
        file.sync_all()?;
        let tx = db.conn.unchecked_transaction()?;
        tx.execute("INSERT INTO attachments(note_id,stored_name,original_name,mime,size) VALUES(?,?,?,?,?)",params![id,stored,name,mime,f.data.len()])?;
        let value = one(
            &tx,
            "SELECT * FROM attachments WHERE id=?",
            [tx.last_insert_rowid()],
        )?
        .ok_or_else(missing)?;
        tx.commit()?;
        Ok(send(201, value))
    })();
    if result.is_err() {
        let _ = fs::remove_file(path);
    }
    result
}
fn download(file: File, mime: &str, name: &str) -> Result {
    let size = file.metadata()?.len();
    let stream = ReaderStream::new(tokio::fs::File::from_std(file));
    let mut response = Body::from_stream(stream).into_response();
    let headers = response.headers_mut();
    let mut disposition = format!("attachment; filename=\"{}\"", safe_file(name, 255));
    if safe_file(name, 255) != name {
        disposition.push_str(&format!(
            "; filename*=UTF-8''{}",
            utf8_percent_encode(name, NON_ALPHANUMERIC)
        ))
    }
    headers.insert(
        "content-disposition",
        HeaderValue::from_str(&disposition).map_err(|_| internal())?,
    );
    headers.insert(
        "content-type",
        HeaderValue::from_str(mime).map_err(|_| internal())?,
    );
    headers.insert("content-length", size.into());
    Ok(response)
}
async fn attachment(
    State(app): State<App>,
    method: Method,
    headers: HeaderMap,
    Path(id): Path<i64>,
) -> Result {
    let write = method == Method::DELETE;
    let user = authorize(&app, &headers, write, false).await?;
    with_db(app,move|db|{
        let Some(row)=one(&db.conn,"SELECT a.* FROM attachments a JOIN notes n ON n.id=a.note_id WHERE a.id=? AND n.user_id=?",[id,user.uid])?else{return if write{done()}else{Err(missing())}};
        let stored=text(&row["stored_name"]);
        if !safe_name(stored){return Err(err(400,"bad path"))}
        let path=db.dir.join("attachments").join(stored);
        if write{
            db.conn.execute("DELETE FROM attachments WHERE id=?",[id])?;
            let _=fs::remove_file(path);return done()
        }
        if path.is_symlink(){return Err(missing())}
        let mime=text(&row["mime"]);
        let mime=match mime{"text/plain"=>"text/plain; charset=UTF-8","text/markdown"=>"text/markdown; charset=UTF-8",v=>v};
        download(File::open(path).map_err(|_|missing())?,mime,text(&row["original_name"]))
    }).await
}
fn import(c: &mut Connection, uid: i64, file: Option<Upload>) -> Result {
    let f = file.ok_or_else(|| err(400, "only .md/.txt files"))?;
    let Some((name, ext)) = f.name.rsplit_once('.') else {
        return Err(err(400, "only valid .md/.txt files"));
    };
    if !["md", "txt"].contains(&ext.to_ascii_lowercase().as_str()) || f.data.contains(&0) {
        return Err(err(400, "only valid .md/.txt files"));
    }
    let name = if name.is_empty() { "Imported" } else { name };
    let content = String::from_utf8_lossy(&f.data);
    let tx = c.transaction()?;
    tx.execute(
        "INSERT INTO notes(title,content,user_id) VALUES(?,?,?)",
        params![name.chars().take(200).collect::<String>(), &*content, uid],
    )?;
    let id = tx.last_insert_rowid();
    notes::backlinks(&tx, uid, id, &content)?;
    let value = notes::full(&tx, uid, id)?;
    tx.commit()?;
    Ok(send(201, value))
}
fn import_folder(c: &mut Connection, uid: i64, files: Vec<Upload>, paths: Option<Bytes>) -> Result {
    if files.is_empty() {
        return Err(err(400, "at least one Markdown file is required"));
    }
    let paths: Value = serde_json::from_slice(paths.as_deref().unwrap_or(b"[]"))
        .map_err(|_| err(400, "invalid folder paths"))?;
    let paths = paths
        .as_array()
        .filter(|p| p.len() == files.len())
        .ok_or_else(|| err(400, "folder paths do not match uploaded files"))?;
    let mut entries = Vec::with_capacity(files.len());
    for (f, path) in files.iter().zip(paths) {
        let path = text(path).replace('\\', "/");
        let parts: Vec<_> = path.split('/').map(str::to_owned).collect();
        if parts.len() < 2
            || path.encode_utf16().count() > 1200
            || parts.iter().any(|s| !safe_name(s))
        {
            return Err(err(400, "invalid relative path"));
        }
        let invalid = || err(400, "only valid UTF-8 .md files are allowed");
        if !path.to_ascii_lowercase().ends_with(".md") || f.data.contains(&0) {
            return Err(invalid());
        }
        let content = std::str::from_utf8(&f.data)
            .map_err(|_| invalid())?
            .trim_start_matches('\u{feff}');
        entries.push((parts, content));
    }
    entries.sort_by(|a, b| a.0.cmp(&b.0));
    let root = entries[0].0[0].clone();
    if entries.iter().any(|v| v.0[0] != root) {
        return Err(err(400, "all files must come from one selected folder"));
    }
    let tx = c.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    let base = notes::clean(&root);
    let mut title = base.clone();
    let mut suffix = 2;
    while one(
        &tx,
        "SELECT id FROM notebooks WHERE user_id=? AND parent_id IS NULL AND title=?",
        params![uid, title],
    )?
    .is_some()
    {
        let end = format!(" ({suffix})");
        title = base.chars().take(200 - end.len()).collect::<String>() + &end;
        suffix += 1;
    }
    tx.execute(
        "INSERT INTO notebooks(title,user_id) VALUES(?,?)",
        params![title, uid],
    )?;
    let root_id = tx.last_insert_rowid();
    let mut notebooks = HashMap::from([(root.clone(), root_id)]);
    let mut created = Vec::new();
    for (parts, content) in entries {
        let mut parent = root_id;
        let mut path = root.clone();
        for part in &parts[1..parts.len() - 1] {
            path.push('/');
            path.push_str(part);
            if let Some(id) = notebooks.get(&path) {
                parent = *id;
                continue;
            }
            tx.execute(
                "INSERT INTO notebooks(title,parent_id,user_id) VALUES(?,?,?)",
                params![notes::clean(part), parent, uid],
            )?;
            parent = tx.last_insert_rowid();
            notebooks.insert(path.clone(), parent);
        }
        let name = &parts[parts.len() - 1];
        let title = notes::clean(&name[..name.len() - 3]);
        let order = notes::next(&tx, uid, Some(parent), None)?;
        tx.execute(
            "INSERT INTO notes(notebook_id,title,content,sort_order,user_id) VALUES(?,?,?,?,?)",
            params![parent, title, content, order, uid],
        )?;
        created.push((tx.last_insert_rowid(), content));
    }
    for &(id, content) in &created {
        notes::backlinks(&tx, uid, id, content)?;
    }
    let first = notes::full(&tx, uid, created[0].0)?;
    tx.commit()?;
    Ok(send(
        201,
        json!({"rootNotebookId":root_id,"rootTitle":title,"notebooksCreated":notebooks.len(),"notesCreated":created.len(),"firstNote":first}),
    ))
}
async fn export(State(app): State<App>, headers: HeaderMap, path: MatchedPath) -> Result {
    let user = authorize(&app, &headers, false, false).await?;
    with_db(app,move|db|{
        let c=&db.conn;
        if path.as_str()=="/api/export/all"{
            let rows=all(c,"SELECT * FROM notes WHERE deleted_at IS NULL AND user_id=?",[user.uid])?;
            let mut response=send(200,json!({"app":"homenotes-ai","version":VERSION,"exportedAt":now(),"notes":notes::serialize(c,rows)?}));
            response.headers_mut().insert("content-disposition",HeaderValue::from_static("attachment; filename=\"homenotes-export.json\""));
            return Ok(response)
        }
        // Stream the completed tempfile; large attachments never reside together in memory.
        let mut archive=ZipWriter::new(tempfile::tempfile()?);
        let options=SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
        let mut stmt=c.prepare("SELECT id,title,content FROM notes WHERE deleted_at IS NULL AND user_id=?")?;
        let rows=stmt.query_map([user.uid],db::object)?;
        let clean=Regex::new(r"[^a-zA-Z0-9_-]+").unwrap();
        let mut used=std::collections::HashSet::new();
        for row in rows{
            let n=row?;
            let id=int(&n["id"]);
            let name:String=clean.replace_all(text(&n["title"]),"_").chars().take(60).collect();
            archive.start_file(format!("{id}-{name}.md"),options).map_err(|_|internal())?;
            archive.write_all(notes::markdown(&n).as_bytes())?;
            for att in all(c,"SELECT * FROM attachments WHERE note_id=?",[id])?{
                let stored=text(&att["stored_name"]);
                let path=db.dir.join("attachments").join(stored);
                if !safe_name(stored)||path.is_symlink()||!path.is_file(){continue;}
                let original=safe_file(text(&att["original_name"]),80);
                let mut name=format!("attachments/{id}-{original}");
                if !used.insert(name.clone()){name=format!("attachments/{id}-{}-{original}",int(&att["id"]));}
                archive.start_file(name,options).map_err(|_|internal())?;
                std::io::copy(&mut File::open(path)?,&mut archive)?;
            }
        }
        let mut file=archive.finish().map_err(|_|internal())?;
        file.rewind()?;
        download(file,"application/zip","homenotes-export.zip")
    }).await
}
