use super::*;
use regex::Regex;
use std::{fs, io::Write, sync::LazyLock};

static RESOURCE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"\]\(:/([0-9a-fA-F]{32})\)").unwrap());
static LOCAL: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"\]\(/api/attachments/(\d+)/download\)").unwrap());
const LIMIT: usize = 10 * 1024 * 1024;
pub(super) struct Resource {
    name: String,
    mime: String,
    data: Bytes,
}
type Files = BTreeMap<String, Resource>;

pub(super) async fn download(app: &App, uid: i64, remote: &Remote, items: &Items) -> Result<Files> {
    let existing = with_db(app.clone(), move |db| {
        all(
            &db.conn,
            "SELECT DISTINCT resource FROM joplin_files WHERE user_id=? AND confirmed=1",
            [uid],
        )
        .map_err(Into::into)
    })
    .await?;
    let mut known: HashSet<_> = existing.iter().map(|row| text(&row["resource"])).collect();
    let mut files = Files::new();
    let mut total = 0;
    for note in items
        .values()
        .filter(|item| item.kind() == 1 && item.field("share_id").is_empty())
    {
        for capture in RESOURCE.captures_iter(&note.body) {
            let id = capture.get(1).unwrap().as_str();
            if !known.insert(id) {
                continue;
            }
            let Some(item) = items
                .get(id)
                .filter(|item| item.kind() == 4 && item.field("share_id").is_empty())
            else {
                continue;
            };
            if !matches!(item.field("encryption_blob_encrypted"), "" | "0") {
                return Err(invalid());
            }
            let name = if item.title.is_empty() {
                format!("{id}.{}", item.field("file_extension"))
            } else {
                item.title.clone()
            };
            let data = request(
                remote.call(Method::GET, &format!(".resource/{id}:/content")),
                LIMIT,
            )
            .await?;
            total += data.len();
            if total > 100 * 1024 * 1024 {
                return Err(err(413, "Tổng tệp vượt 100 MB"));
            }
            let Some(mime) = files::checked_mime(&name, data.clone()) else {
                continue;
            };
            files.insert(
                id.into(),
                Resource {
                    name,
                    mime: mime.into(),
                    data,
                },
            );
        }
    }
    Ok(files)
}

pub(super) struct Staged(pub Vec<PathBuf>);
impl Drop for Staged {
    fn drop(&mut self) {
        for path in &self.0 {
            let _ = fs::remove_file(path);
        }
    }
}
pub(super) fn install(
    conn: &Connection,
    uid: i64,
    dir: &std::path::Path,
    files: &Files,
    imported: &[i64],
    preview: bool,
) -> Result<Staged> {
    let mut staged = Staged(Vec::new());
    let mut total = 0;
    for &note in imported {
        let Some(row) = one(
            conn,
            "SELECT content FROM notes WHERE user_id=? AND id=? AND instr(content,'](:/')>0",
            [uid, note],
        )?
        else {
            continue;
        };
        let body = text(&row["content"]);
        let mut updated = body.to_owned();
        for capture in RESOURCE.captures_iter(body) {
            let id = &capture[1];
            let existing = one(
                conn,
                "SELECT f.attachment_id,a.stored_name,a.original_name,a.mime,a.size,a.note_id FROM joplin_files f JOIN attachments a ON a.id=f.attachment_id JOIN notes n ON n.id=a.note_id WHERE n.user_id=?1 AND f.user_id=?1 AND f.resource=?2 ORDER BY a.note_id=?3 DESC LIMIT 1",
                params![uid, id, note],
            )?;
            let attachment = if let Some(row) =
                existing.as_ref().filter(|value| value["note_id"] == note)
            {
                int(&row["attachment_id"])
            } else {
                let (name, mime, data) = if let Some(file) = files.get(id) {
                    (file.name.clone(), file.mime.clone(), file.data.clone())
                } else if let Some(row) = existing {
                    let stored = text(&row["stored_name"]);
                    if !safe_name(stored) {
                        return Err(invalid());
                    }
                    (
                        text(&row["original_name"]).to_owned(),
                        text(&row["mime"]).to_owned(),
                        Bytes::from(fs::read(dir.join("attachments").join(stored))?),
                    )
                } else {
                    continue;
                };
                total += data.len();
                if total > 100 * 1024 * 1024 {
                    return Err(err(413, "Tổng tệp vượt 100 MB"));
                }
                let stored = format!("jp-{}", crypto::token());
                if !preview {
                    let path = dir.join("attachments").join(&stored);
                    let mut file = fs::File::create_new(&path)?;
                    staged.0.push(path);
                    file.write_all(&data)?;
                    file.sync_all()?;
                }
                conn.execute("INSERT INTO attachments(note_id,stored_name,original_name,mime,size) VALUES(?,?,?,?,?)",params![note,stored,name,mime,data.len()])?;
                let attachment = conn.last_insert_rowid();
                conn.execute(
                    "INSERT INTO joplin_files VALUES(?,?,?,1)",
                    params![uid, attachment, id],
                )?;
                attachment
            };
            updated = updated.replace(
                &capture[0],
                &format!("](/api/attachments/{attachment}/download)"),
            );
        }
        if updated != body {
            conn.execute(
                "UPDATE notes SET content=?,revision=revision+1 WHERE id=? AND user_id=?",
                params![updated, note, uid],
            )?;
        }
    }
    Ok(staged)
}

pub(super) fn prepare(
    conn: &Connection,
    uid: i64,
    dir: &std::path::Path,
    notes: &mut [Value],
    items: &Items,
) -> Result<Files> {
    let mut files = Files::new();
    let mut total = 0;
    for row in notes {
        let body = text(&row["content"]);
        if !body.contains("/api/attachments/") {
            continue;
        }
        let mut updated = body.to_owned();
        for capture in LOCAL.captures_iter(body) {
            let aid = capture[1].parse::<i64>().map_err(|_| invalid())?;
            let Some(file) = one(
                conn,
                "SELECT a.*,f.resource,f.confirmed FROM attachments a LEFT JOIN joplin_files f ON f.attachment_id=a.id AND f.user_id=? WHERE a.id=? AND a.note_id=?",
                params![uid, aid, int(&row["id"])],
            )?
            else {
                continue;
            };
            let id = if file["resource"].is_null() {
                hex::encode(crypto::random::<16>())
            } else {
                text(&file["resource"]).to_owned()
            };
            if !valid_id(&id) {
                return Err(invalid());
            }
            if !items.contains_key(&id) && file["confirmed"] != 1 && !files.contains_key(&id) {
                let stored = text(&file["stored_name"]);
                let name = text(&file["original_name"]);
                if !safe_name(stored) || name.contains(['\n', '\r']) {
                    return Err(invalid());
                }
                let data = Bytes::from(fs::read(dir.join("attachments").join(stored))?);
                total += data.len();
                if total > 100 * 1024 * 1024 {
                    return Err(err(413, "Tổng tệp vượt 100 MB"));
                }
                let mime = files::checked_mime(name, data.clone()).ok_or_else(invalid)?;
                conn.execute(
                    "INSERT OR IGNORE INTO joplin_files VALUES(?,?,?,0)",
                    params![uid, aid, id],
                )?;
                files.insert(
                    id.clone(),
                    Resource {
                        name: name.into(),
                        mime: mime.into(),
                        data,
                    },
                );
            }
            updated = updated.replace(&capture[0], &format!("](:/{id})"));
        }
        row["content"] = json!(updated);
    }
    Ok(files)
}
pub(super) async fn upload(app: &App, uid: i64, remote: &Remote, uploads: Files) -> Result<()> {
    for (id, file) in uploads {
        let mut item = Item {
            title: file.name,
            ..Default::default()
        };
        merge::stamp(&mut item, &id, 4);
        item.props.insert("mime".into(), file.mime);
        item.props
            .insert("size".into(), file.data.len().to_string());
        item.props.insert(
            "file_extension".into(),
            item.title.rsplit('.').next().unwrap_or_default().into(),
        );
        item.props
            .insert("encryption_blob_encrypted".into(), "0".into());
        for (path, data) in [
            (format!(".resource/{id}:/content"), file.data),
            (format!("{id}.md:/content"), Bytes::from(item.encode())),
        ] {
            request(
                remote
                    .call(Method::PUT, &path)
                    .header("Content-Type", "application/octet-stream")
                    .body(data),
                1024 * 1024,
            )
            .await?;
        }
        with_db(app.clone(), move |db| {
            db.conn.execute(
                "UPDATE joplin_files SET confirmed=1 WHERE user_id=? AND resource=?",
                params![uid, id],
            )?;
            Ok(())
        })
        .await?;
    }
    Ok(())
}
