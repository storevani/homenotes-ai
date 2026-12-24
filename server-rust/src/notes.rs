//! Notes, notebooks, templates, versions and hierarchy. Mutations take an
//! immediate transaction before reading the existing revision/parent.
use super::*;
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use regex::Regex;
use std::{collections::HashSet, sync::LazyLock};
use tower_http::{CompressionLevel, compression::CompressionLayer};

const COLUMNS: &str =
    "n.id,n.notebook_id,n.parent_note_id,n.title,substr(n.content,1,1000) content,
 n.icon,n.cover_attachment_id,n.sort_order,n.properties_json,n.is_pinned,n.is_favorite,
 n.deleted_at,n.user_id,n.revision,n.created_at,n.updated_at";
const ACTIVE_ORDER: &str = " ORDER BY n.is_pinned DESC,n.updated_at DESC,n.id DESC LIMIT ?";
// Unary + preserves SQLite values but disables matching the global ordering
// index. Otherwise a sparse notebook could scan every live note for the user.
const NOTEBOOK_ORDER: &str = " ORDER BY +n.is_pinned DESC,n.updated_at DESC,n.id DESC LIMIT ?";
static FTS: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"[\p{L}\p{N}_]+").unwrap());
static LINK: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\[\[([^\]]+)\]\]").unwrap());
static DATE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\{\{\s*date\s*\}\}").unwrap());
pub fn clean(s: &str) -> String {
    let cleaned: String = s.trim().chars().take(200).collect();
    if cleaned.is_empty() {
        "Untitled".to_owned()
    } else {
        cleaned
    }
}
fn icon(v: &Value) -> Option<String> {
    let s = text(v).trim();
    (!s.is_empty()).then(|| s.chars().take(32).collect())
}
fn properties(v: &Value) -> Value {
    let val = if let Some(s) = v.as_str() {
        serde_json::from_str(s).unwrap_or_default()
    } else {
        v.clone()
    };
    if val.is_object() && val.to_string().encode_utf16().count() <= 10000 {
        val
    } else {
        json!({})
    }
}
fn flags(n: &mut Value) {
    for key in ["is_pinned", "is_favorite"] {
        n[key] = json!(int(&n[key]) != 0);
    }
}
pub fn serialize(c: &Connection, mut notes: Vec<Value>) -> Result<Vec<Value>> {
    let mut names = HashMap::<i64, Vec<Value>>::new();
    for chunk in notes.chunks(500) {
        let sql = format!(
            "SELECT nt.note_id,t.name FROM note_tags nt JOIN tags t ON t.id=nt.tag_id WHERE nt.note_id IN ({}) ORDER BY t.name",
            placeholders(chunk.len())
        );
        for mut item in all(
            c,
            &sql,
            rusqlite::params_from_iter(chunk.iter().map(|n| int(&n["id"]))),
        )? {
            names
                .entry(int(&item["note_id"]))
                .or_default()
                .push(item["name"].take());
        }
    }
    for n in &mut notes {
        flags(n);
        n["properties_json"] = properties(&n["properties_json"]);
        for name in ["parent_note_id", "icon", "cover_attachment_id"] {
            if n.get(name).is_none() {
                n[name] = Value::Null;
            }
        }
        n["sort_order"] = json!(int(&n["sort_order"]));
        n["revision"] = json!(int(&n["revision"]).max(1));
        n["tags"] = Value::Array(names.remove(&int(&n["id"])).unwrap_or_default());
    }
    Ok(notes)
}
fn placeholders(n: usize) -> String {
    std::iter::repeat_n("?", n).collect::<Vec<_>>().join(",")
}
pub fn note(c: &Connection, uid: i64, id: i64) -> Result<Value> {
    one(c, "SELECT * FROM notes WHERE id=? AND user_id=?", [id, uid])?.ok_or_else(missing)
}
pub fn full(c: &Connection, uid: i64, id: i64) -> Result<Value> {
    serialize(c, vec![note(c, uid, id)?])?
        .pop()
        .ok_or_else(missing)
}
pub fn backlinks(c: &Connection, uid: i64, id: i64, content: &str) -> Result<()> {
    c.execute("DELETE FROM backlinks WHERE source_note_id=?", [id])?;
    let mut stmt=c.prepare_cached("INSERT OR IGNORE INTO backlinks(source_note_id,target_note_id)
    SELECT ?1,id FROM notes WHERE title=?2 AND deleted_at IS NULL AND user_id=?3 AND id<>?1 LIMIT 1")?;
    for name in LINK
        .captures_iter(content)
        .map(|m| m.get(1).unwrap().as_str().trim())
        .collect::<HashSet<_>>()
    {
        stmt.execute(params![id, name, uid])?;
    }
    Ok(())
}
fn tags(c: &Connection, id: i64, items: &Value) -> Result<()> {
    if let Some(tags) = items.as_array() {
        c.execute("DELETE FROM note_tags WHERE note_id=?", [id])?;
        for item in tags {
            let name: String = text(item).trim().chars().take(50).collect();
            if !name.is_empty() {
                c.execute("INSERT OR IGNORE INTO tags(name) VALUES(?)", [&name])?;
                c.execute("INSERT OR IGNORE INTO note_tags(note_id,tag_id) SELECT ?,id FROM tags WHERE name=?",params![id,name])?;
            }
        }
    }
    Ok(())
}
pub fn next(c: &Connection, uid: i64, nb: Option<i64>, parent: Option<i64>) -> Result<i64> {
    Ok(c.query_row("SELECT COALESCE(MAX(sort_order),-1024)+1024 FROM notes WHERE user_id=? AND notebook_id IS ? AND parent_note_id IS ? AND deleted_at IS NULL",params![uid,nb,parent],|r|r.get(0))?)
}
pub fn prefix(q: &str) -> String {
    FTS.find_iter(q)
        .map(|m| format!("\"{}\"*", m.as_str()))
        .collect::<Vec<_>>()
        .join(" ")
}
// Put the FTS cursor on the outside of the join. With SQLite 3.50 the
// ordinary inner join can instead walk idx_notes_user_live_updated and
// start a fresh FTS query for each candidate. Keep the rowid equality,
// owner/trash constraints and projected snippet identical to Node.
fn search_sql(narrow: &str) -> String {
    format!(
        "SELECT {COLUMNS},snippet(notes_fts,-1,'','',' … ',24) search_snippet
        FROM notes_fts f CROSS JOIN notes n ON f.rowid=n.id
        WHERE notes_fts MATCH ? AND n.deleted_at IS NULL AND n.user_id=?{narrow}
        ORDER BY n.updated_at DESC,n.id DESC LIMIT ?"
    )
}

/// Position after the last row of a page. `scope` binds it to one account and
/// one set of filters, so it can never be replayed against another listing.
struct Cursor {
    pin: i64,
    time: String,
    id: i64,
}
impl Cursor {
    fn parse(raw: &str, scope: &str) -> Option<Self> {
        if raw.len() > 512 {
            return None;
        }
        let key: Value = serde_json::from_slice(&URL_SAFE_NO_PAD.decode(raw).ok()?).ok()?;
        let (pin, id) = (key["pin"].as_i64()?, key["id"].as_i64()?);
        let time = text(&key["time"]).to_owned();
        (text(&key["scope"]) == scope && matches!(pin, 0 | 1) && id > 0 && !time.is_empty())
            .then_some(Self { pin, time, id })
    }
}

fn list(c: &Connection, r: &Call, uid: i64) -> Result {
    use rusqlite::types::Value as Sql;
    let q = r.query("q").trim();
    let tag = r.query("tag");
    let filter = r.query("filter");
    let notebook = r.query("notebook_id");
    let unfiled = r.query("unfiled") == "1";
    let max = if q.is_empty() { 200 } else { 100 };
    let limit = match r.query("limit") {
        "" => max,
        raw => raw
            .parse::<i64>()
            .ok()
            .filter(|n| (1..=max).contains(n))
            .ok_or_else(|| err(400, "invalid limit"))?,
    };
    let scope = sha256(json!([uid, q, tag, notebook, unfiled, filter]).to_string());
    let cursor = match r.query("cursor") {
        "" => None,
        raw => Some(Cursor::parse(raw, &scope).ok_or_else(|| err(400, "invalid cursor"))?),
    };
    let trash = q.is_empty() && filter == "trash";
    let in_notebook = unfiled || !notebook.is_empty();
    let time = if trash { "deleted_at" } else { "updated_at" };

    // Every restriction applies before LIMIT, so a rare tag or an old note is
    // never hidden behind a page of newer notes.
    let mut narrow = String::new();
    let mut args = vec![];
    if !q.is_empty() {
        let prefix = prefix(q);
        if prefix.is_empty() {
            return ok(json!([]));
        }
        args.push(Sql::from(prefix));
    }
    args.push(Sql::from(uid));
    if q.is_empty() && !trash {
        if unfiled {
            narrow.push_str(" AND n.notebook_id IS NULL");
        } else if in_notebook {
            narrow.push_str(" AND n.notebook_id=?");
            args.push(Sql::from(notebook.parse::<i64>().unwrap_or_default()));
        }
        match filter {
            "favorites" => narrow.push_str(" AND n.is_favorite=1"),
            "pinned" => narrow.push_str(" AND n.is_pinned=1"),
            _ => (),
        }
    }
    if !tag.is_empty() {
        narrow.push_str(
            " AND n.id IN (SELECT nt.note_id FROM note_tags nt JOIN tags t ON t.id=nt.tag_id WHERE t.name=?)",
        );
        args.push(Sql::from(tag.to_owned()));
    }
    if let Some(key) = cursor {
        if q.is_empty() && !trash {
            narrow.push_str(if in_notebook {
                " AND (+n.is_pinned,n.updated_at,n.id)<(?,?,?)"
            } else {
                " AND (n.is_pinned,n.updated_at,n.id)<(?,?,?)"
            });
            args.push(Sql::from(key.pin));
        } else {
            narrow.push_str(&format!(" AND (n.{time},n.id)<(?,?)"));
        }
        args.extend([Sql::from(key.time), Sql::from(key.id)]);
    }
    let sql = if !q.is_empty() {
        search_sql(&narrow)
    } else if trash {
        format!(
            "SELECT {COLUMNS} FROM notes n WHERE n.deleted_at IS NOT NULL AND n.user_id=?{narrow} ORDER BY n.deleted_at DESC,n.id DESC LIMIT ?"
        )
    } else {
        let order = if in_notebook {
            NOTEBOOK_ORDER
        } else {
            ACTIVE_ORDER
        };
        format!(
            "SELECT {COLUMNS} FROM notes n WHERE n.deleted_at IS NULL AND n.user_id=?{narrow}{order}"
        )
    };
    // One extra row tells whether another page exists.
    args.push(Sql::from(limit + 1));
    let mut rows = all(c, &sql, rusqlite::params_from_iter(args))?;
    let more = rows.len() as i64 > limit;
    rows.truncate(limit as usize);
    let next = rows.last().filter(|_| more).map(|last| {
        let key = json!({"scope":scope,"pin":last["is_pinned"],"time":last[time],"id":last["id"]});
        URL_SAFE_NO_PAD.encode(key.to_string())
    });
    let mut response = send(200, Value::Array(serialize(c, rows)?));
    if let Some(next) = next.and_then(|v| HeaderValue::from_str(&v).ok()) {
        response.headers_mut().insert("x-next-cursor", next);
    }
    Ok(response)
}
fn read(c: &Connection, r: &Call, uid: i64) -> Result {
    let id = r.id("id");
    let items = match r.path.as_str() {
        "/api/notebooks" => all(
            c,
            "SELECT * FROM notebooks WHERE user_id=? ORDER BY title",
            [uid],
        )?,
        "/api/templates" => all(c, "SELECT * FROM note_templates ORDER BY title", [])?,
        "/api/tags" => all(
            c,
            "SELECT t.name,COUNT(n.id) count FROM tags t JOIN note_tags nt ON nt.tag_id=t.id JOIN notes n ON n.id=nt.note_id WHERE n.user_id=? GROUP BY t.id ORDER BY t.name",
            [uid],
        )?,
        "/api/notes" => return list(c, r, uid),
        "/api/trash" => all(
            c,
            "SELECT id FROM notes WHERE deleted_at IS NOT NULL AND user_id=? ORDER BY id",
            [uid],
        )?,
        "/api/notes/tree" => {
            let mut items = all(
                c,
                "SELECT id,notebook_id,parent_note_id,title,icon,sort_order,is_pinned,is_favorite,updated_at FROM notes WHERE deleted_at IS NULL AND user_id=? ORDER BY sort_order,id LIMIT 20000",
                [uid],
            )?;
            for n in &mut items {
                flags(n);
            }
            items
        }
        "/api/notes/{id}" => return ok(full(c, uid, id)?),
        path => {
            let n = note(c, uid, id)?;
            match path {
                "/api/notes/{id}/ancestors" => {
                    let mut seen = HashSet::new();
                    let mut chain = vec![];
                    let mut cur = Some(n);
                    while let Some(v) = cur {
                        if !seen.insert(int(&v["id"])) {
                            break;
                        }
                        chain.push(json!({"id":v["id"],"title":v["title"],"icon":v["icon"]}));
                        let Some(pid) = v["parent_note_id"].as_i64() else {
                            break;
                        };
                        cur = one(
                            c,
                            "SELECT id,title,icon,parent_note_id FROM notes WHERE id=? AND user_id=?",
                            [pid, uid],
                        )?;
                    }
                    chain.reverse();
                    chain
                }
                "/api/notes/{id}/versions" => all(
                    c,
                    "SELECT id,title,content,created_at FROM note_versions WHERE note_id=? ORDER BY id DESC LIMIT 50",
                    [id],
                )?,
                "/api/notes/{id}/backlinks" => serialize(
                    c,
                    all(
                        c,
                        "SELECT n.id,n.title,n.updated_at FROM backlinks b JOIN notes n ON n.id=b.source_note_id WHERE b.target_note_id=? AND n.deleted_at IS NULL AND n.user_id=?",
                        [id, uid],
                    )?,
                )?,
                "/api/notes/{id}/attachments" => all(
                    c,
                    "SELECT * FROM attachments WHERE note_id=? ORDER BY created_at DESC",
                    [id],
                )?,
                "/api/notes/{id}/export" => {
                    return Ok((
                        [
                            ("content-type", "text/markdown; charset=utf-8".to_owned()),
                            (
                                "content-disposition",
                                format!("attachment; filename=\"{id}.md\""),
                            ),
                        ],
                        markdown(&n),
                    )
                        .into_response());
                }
                _ => return Err(missing()),
            }
        }
    };
    ok(Value::Array(items))
}
pub fn markdown(n: &Value) -> String {
    format!("# {}\n\n{}\n", text(&n["title"]), text(&n["content"]))
}
fn notebook(c: &Connection, uid: i64, v: &Value, reason: &str) -> Result<Option<i64>> {
    if v.is_null() {
        return Ok(None);
    }
    let id = int(v);
    if one(
        c,
        "SELECT id FROM notebooks WHERE id=? AND user_id=?",
        [id, uid],
    )?
    .is_none()
    {
        return Err(err(400, reason));
    }
    Ok(Some(id))
}
fn books(c: &Connection, r: &Call, uid: i64) -> Result {
    let b = &r.body;
    let title = clean(text(&b["title"]));
    let creating = r.method == Method::POST;
    let id = if creating {
        let parent = notebook(c, uid, &b["parent_id"], "parent not found")?;
        c.execute(
            "INSERT INTO notebooks(title,parent_id,user_id) VALUES(?,?,?)",
            params![title, parent, uid],
        )?;
        c.last_insert_rowid()
    } else {
        let id = r.id("id");
        if one(
            c,
            "SELECT id FROM notebooks WHERE id=? AND user_id=?",
            [id, uid],
        )?
        .is_none()
        {
            return Err(missing());
        }
        if r.method == Method::DELETE {
            c.execute("DELETE FROM notebooks WHERE id=? AND user_id=?", [id, uid])?;
            return done();
        }
        c.execute(
            "UPDATE notebooks SET title=?,updated_at=datetime('now') WHERE id=? AND user_id=?",
            params![title, id, uid],
        )?;
        id
    };
    Ok(send(
        if creating { 201 } else { 200 },
        one(
            c,
            "SELECT * FROM notebooks WHERE id=? AND user_id=?",
            [id, uid],
        )?
        .ok_or_else(missing)?,
    ))
}
fn template(c: &Connection, r: &Call, uid: i64) -> Result {
    if r.method == Method::DELETE {
        c.execute("DELETE FROM note_templates WHERE id=?", [r.id("id")])?;
        return done();
    }
    let b = &r.body;
    let source = if !b["fromNoteId"].is_null() {
        one(
            c,
            "SELECT * FROM notes WHERE user_id=? AND id=?",
            [uid, int(&b["fromNoteId"])],
        )?
        .ok_or_else(|| err(404, "source note not found"))?
    } else {
        b.clone()
    };
    let title = clean(if text(&b["title"]).is_empty() {
        text(&source["title"])
    } else {
        text(&b["title"])
    });
    c.execute(
        "INSERT INTO note_templates(title,icon,content) VALUES(?,?,?)",
        params![
            title,
            icon(b.get("icon").unwrap_or(&source["icon"])),
            text(&source["content"])
        ],
    )?;
    Ok(send(
        201,
        one(
            c,
            "SELECT * FROM note_templates WHERE id=?",
            [c.last_insert_rowid()],
        )?
        .ok_or_else(missing)?,
    ))
}
fn parent_notebook(c: &Connection, uid: i64, id: i64) -> Result<Option<i64>> {
    let parent = one(
        c,
        "SELECT notebook_id FROM notes WHERE user_id=? AND id=? AND deleted_at IS NULL",
        [uid, id],
    )?
    .ok_or_else(|| err(400, "parent note not found"))?;
    Ok(parent["notebook_id"].as_i64())
}
fn parent_id(v: &Value) -> Option<i64> {
    (!v.is_null()).then(|| int(v))
}
fn create(c: &Connection, r: &Call, uid: i64) -> Result {
    let mut b = r.body.clone();
    if r.path == "/api/notes/from-template" {
        let t = one(
            c,
            "SELECT * FROM note_templates WHERE id=?",
            [int(&b["templateId"])],
        )?
        .ok_or_else(|| err(404, "template not found"))?;
        let today = time::OffsetDateTime::now_utc().date().to_string();
        b = json!({"title":if text(&b["title"]).is_empty(){&t["title"]}else{&b["title"]},"icon":t["icon"],"content":DATE.replace_all(text(&t["content"]),today.as_str()),"notebook_id":b["notebook_id"],"parent_note_id":b["parent_note_id"]});
    }
    let mut nb = notebook(c, uid, &b["notebook_id"], "notebook not found")?;
    let parent = parent_id(&b["parent_note_id"]);
    if let Some(p) = parent {
        nb = parent_notebook(c, uid, p)?;
    }
    let sort = match b["sort_order"].as_i64() {
        Some(x) => x,
        None => next(c, uid, nb, parent)?,
    };
    let content = text(&b["content"]);
    c.execute("INSERT INTO notes(notebook_id,parent_note_id,title,content,icon,sort_order,properties_json,user_id) VALUES(?,?,?,?,?,?,?,?)",params![nb,parent,clean(text(&b["title"])),content,icon(&b["icon"]),sort,properties(&b["properties_json"]).to_string(),uid])?;
    let id = c.last_insert_rowid();
    tags(c, id, &b["tags"])?;
    backlinks(c, uid, id, content)?;
    Ok(send(201, full(c, uid, id)?))
}
fn subtree(c: &Connection, uid: i64, id: i64, purge: bool) -> Result<Vec<i64>> {
    let mut stmt=c.prepare_cached("WITH RECURSIVE sub(id) AS (
    SELECT ?1 UNION SELECT n.id FROM notes n JOIN sub ON n.parent_note_id=sub.id WHERE n.user_id=?2 AND (NOT ?3 OR n.deleted_at IS NOT NULL))
    SELECT id FROM sub")?;
    Ok(stmt
        .query_map(params![id, uid, purge], |r| r.get(0))?
        .collect::<rusqlite::Result<_>>()?)
}
fn move_children(c: &Connection, uid: i64, id: i64, nb: Option<i64>) -> Result<()> {
    c.execute("WITH RECURSIVE sub(id) AS (SELECT ?1 UNION SELECT n.id FROM notes n JOIN sub ON n.parent_note_id=sub.id WHERE n.user_id=?2)
        UPDATE notes SET notebook_id=?3 WHERE id<>?1 AND id IN (SELECT id FROM sub)",params![id,uid,nb])?;
    Ok(())
}
fn insertion_order(
    c: &Connection,
    b: &Value,
    uid: i64,
    id: i64,
    nb: Option<i64>,
    parent: Option<i64>,
) -> Result<i64> {
    let items = all(
        c,
        "SELECT id,sort_order FROM notes WHERE user_id=? AND notebook_id IS ? AND parent_note_id IS ? AND deleted_at IS NULL AND id<>? ORDER BY sort_order,id",
        params![uid, nb, parent, id],
    )?;
    let pos = |field: &str| items.iter().position(|n| n["id"] == b[field]);
    let at = |i: usize| int(&items[i]["sort_order"]);
    Ok(match (pos("before_id"), pos("after_id")) {
        (Some(i), Some(j)) if at(j).saturating_sub(at(i)) < 2 => {
            for (idx, n) in items.iter().enumerate() {
                c.execute(
                    "UPDATE notes SET sort_order=? WHERE id=?",
                    [(idx as i64 + 1) * 1024, int(&n["id"])],
                )?;
            }
            (i + j + 2) as i64 * 512
        }
        (Some(i), Some(j)) => ((at(i) as i128 + at(j) as i128).div_euclid(2)) as i64,
        (Some(i), None) => at(i).saturating_sub(if at(i) <= 512 { 1024 } else { 512 }),
        (None, Some(i)) => at(i).saturating_add(1024),
        _ => items
            .last()
            .map_or(0, |n| int(&n["sort_order"]).saturating_add(1024)),
    })
}
fn update(c: &Connection, r: &Call, uid: i64, old: &Value) -> Result {
    let id = int(&old["id"]);
    let b = &r.body;
    let drag = r.path.ends_with("/move");
    if !drag
        && let Some(expected) = b.get("expected_revision")
        && expected.as_i64() != old["revision"].as_i64()
    {
        return Err(Error(
            409,
            json!({"error":"note changed in another tab or device","code":"NOTE_CONFLICT","current":full(c,uid,id)?}),
        ));
    }
    let get = |name: &str| b.get(name).unwrap_or(&old[name]);
    let change_parent = b.get("parent_note_id").is_some() || drag;
    let mut parent = parent_id(if change_parent {
        &b["parent_note_id"]
    } else {
        &old["parent_note_id"]
    });
    let mut nb = if drag && parent.is_some() {
        None
    } else {
        notebook(c, uid, get("notebook_id"), "notebook not found")?
    };
    if let Some(pid) = parent {
        let inherited = parent_notebook(c, uid, pid)?;
        if subtree(c, uid, id, false)?.contains(&pid) {
            return Err(err(
                400,
                "cannot move a page into itself or its own descendant",
            ));
        }
        if change_parent {
            nb = inherited;
        } else if nb != inherited {
            parent = None;
        }
    }
    let change_book = nb != old["notebook_id"].as_i64();
    if drag {
        let order = insertion_order(c, b, uid, id, nb, parent)?;
        c.execute("UPDATE notes SET parent_note_id=?,notebook_id=?,sort_order=?,updated_at=datetime('now') WHERE id=?",params![parent,nb,order,id])?;
    } else {
        let cover = parent_id(get("cover_attachment_id"));
        if let Some(att) = cover
            && one(
                c,
                "SELECT id FROM attachments WHERE id=? AND note_id=?",
                [att, id],
            )?
            .is_none()
        {
            return Err(err(400, "cover attachment not found on this note"));
        }
        let order = if change_book || parent != old["parent_note_id"].as_i64() {
            next(c, uid, nb, parent)?
        } else {
            b["sort_order"].as_i64().unwrap_or(int(&old["sort_order"]))
        };
        let title = clean(text(get("title")));
        let content = text(get("content"));
        if title != text(&old["title"]) || content != text(&old["content"]) {
            c.execute("INSERT INTO note_versions(note_id,title,content) SELECT id,title,content FROM notes WHERE id=?",[id])?;
        }
        let props = b
            .get("properties_json")
            .map(|v| properties(v).to_string())
            .unwrap_or_else(|| text(&old["properties_json"]).to_owned());
        let flag = |key: &str| get(key).as_bool().unwrap_or_else(|| int(get(key)) != 0);
        c.execute("UPDATE notes SET notebook_id=?,parent_note_id=?,title=?,content=?,icon=?,cover_attachment_id=?,sort_order=?,properties_json=?,is_pinned=?,is_favorite=?,revision=revision+1,updated_at=datetime('now') WHERE id=?",
            params![nb,parent,title,content,icon(get("icon")),cover,order,props,flag("is_pinned"),flag("is_favorite"),id])?;
        tags(c, id, &b["tags"])?;
        if content != text(&old["content"]) {
            backlinks(c, uid, id, content)?;
        }
    }
    if change_book {
        move_children(c, uid, id, nb)?;
    }
    ok(full(c, uid, id)?)
}

/// Delete notes for good; `files` receives the attachments to unlink after commit.
fn erase(c: &Connection, ids: &[i64], files: &mut Vec<String>) -> Result<()> {
    for batch in ids.chunks(500) {
        let marks = placeholders(batch.len());
        files.extend(
            all(
                c,
                &format!("SELECT stored_name FROM attachments WHERE note_id IN ({marks})"),
                rusqlite::params_from_iter(batch),
            )?
            .into_iter()
            .map(|v| text(&v["stored_name"]).to_string()),
        );
        c.execute(
            &format!("DELETE FROM notes WHERE id IN ({marks})"),
            rusqlite::params_from_iter(batch),
        )?;
    }
    Ok(())
}
/// Delete exactly the notes the user confirmed, skipping any restored since.
fn empty_trash(c: &Connection, r: &Call, uid: i64, files: &mut Vec<String>) -> Result {
    let asked: HashSet<i64> = r.body["ids"]
        .as_array()
        .and_then(|list| list.iter().map(Value::as_i64).collect())
        .ok_or_else(|| err(400, "ids required"))?;
    let ids: Vec<i64> = all(
        c,
        "SELECT id FROM notes WHERE deleted_at IS NOT NULL AND user_id=?",
        [uid],
    )?
    .iter()
    .map(|row| int(&row["id"]))
    .filter(|id| asked.contains(id))
    .collect();
    erase(c, &ids, files)?;
    ok(json!({"ok":true,"deleted":ids.len()}))
}
fn branch(c: &Connection, r: &Call, uid: i64, n: &Value, files: &mut Vec<String>) -> Result {
    let id = int(&n["id"]);
    let restore = r.path.ends_with("/restore");
    let purge = r.method == Method::DELETE;
    if purge && n["deleted_at"].is_null() {
        return ok(json!({"ok":true,"deleted":0}));
    }
    if restore
        && let Some(parent) = n["parent_note_id"].as_i64()
        && one(
            c,
            "SELECT id FROM notes WHERE id=? AND user_id=? AND deleted_at IS NULL",
            [parent, uid],
        )?
        .is_none()
    {
        let order = next(c, uid, n["notebook_id"].as_i64(), None)?;
        c.execute(
            "UPDATE notes SET parent_note_id=NULL,sort_order=? WHERE id=?",
            [order, id],
        )?;
    }
    // Gather IDs first: FK updates during purge must not affect traversal.
    let ids = subtree(c, uid, id, purge)?;
    if purge {
        erase(c, &ids, files)?;
        return ok(json!({"ok":true,"deleted":ids.len()}));
    }
    for batch in ids.chunks(500) {
        let marks = placeholders(batch.len());
        let sql = if restore {
            "UPDATE notes SET deleted_at=NULL"
        } else {
            "UPDATE notes SET deleted_at=datetime('now')"
        };
        c.execute(
            &format!("{sql} WHERE id IN ({marks})"),
            rusqlite::params_from_iter(batch),
        )?;
    }
    let key = if restore { "restored" } else { "trashed" };
    ok(json!({"ok":true,(key):ids.len()}))
}
fn restore_version(c: &Connection, r: &Call, uid: i64, id: i64) -> Result {
    let version = one(
        c,
        "SELECT title,content FROM note_versions WHERE id=? AND note_id=?",
        [r.id("vid"), id],
    )?
    .ok_or_else(missing)?;
    c.execute("INSERT INTO note_versions(note_id,title,content) SELECT id,title,content FROM notes WHERE id=?",[id])?;
    let content = text(&version["content"]);
    c.execute("UPDATE notes SET title=?,content=?,revision=revision+1,updated_at=datetime('now') WHERE id=?",params![text(&version["title"]),content,id])?;
    backlinks(c, uid, id, content)?;
    ok(full(c, uid, id)?)
}

pub fn handle(db: &mut Database, r: &Call, uid: i64) -> Result {
    if r.method == Method::GET {
        return read(&db.conn, r, uid);
    }
    let tx = db
        .conn
        .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    let mut files = Vec::new();
    let result = match r.path.as_str() {
        "/api/notebooks" | "/api/notebooks/{id}" => books(&tx, r, uid),
        "/api/templates" | "/api/templates/{id}" => template(&tx, r, uid),
        "/api/notes" | "/api/notes/from-template" => create(&tx, r, uid),
        "/api/trash" => empty_trash(&tx, r, uid, &mut files),
        _ => {
            let id = r.id("id");
            let old = note(&tx, uid, id)?;
            match r.route() {
                ("POST", "/api/notes/{id}/move") | ("PUT", "/api/notes/{id}") => {
                    update(&tx, r, uid, &old)
                }
                ("POST", "/api/notes/{id}/versions/{vid}/restore") => {
                    restore_version(&tx, r, uid, id)
                }
                ("POST", "/api/notes/{id}/trash" | "/api/notes/{id}/restore")
                | ("DELETE", "/api/notes/{id}") => branch(&tx, r, uid, &old, &mut files),
                _ => Err(missing()),
            }
        }
    }?;
    tx.commit()?;
    joplin::changed();
    for file in files {
        if safe_name(&file) {
            let _ = std::fs::remove_file(db.dir.join("attachments").join(file));
        }
    }
    Ok(result)
}
pub fn routes() -> Router<App> {
    use axum::routing::{delete, put};
    Router::new()
        .route("/api/notebooks", get(api).post(api))
        .route("/api/notebooks/{id}", put(api).delete(api))
        .route("/api/tags", get(api))
        .route("/api/templates", get(api).post(api))
        .route("/api/templates/{id}", delete(api))
        .route("/api/notes", get(api).post(api))
        .route("/api/notes/from-template", post(api))
        .route("/api/notes/tree", get(api))
        .route("/api/trash", get(api).delete(api))
        .route("/api/notes/{id}", get(api).put(api).delete(api))
        .route("/api/notes/{id}/ancestors", get(api))
        .route("/api/notes/{id}/versions", get(api))
        .route("/api/notes/{id}/versions/{vid}/restore", post(api))
        .route("/api/notes/{id}/backlinks", get(api))
        .route("/api/notes/{id}/move", post(api))
        .route("/api/notes/{id}/trash", post(api))
        .route("/api/notes/{id}/restore", post(api))
        .route("/api/notes/{id}/export", get(api))
        // Lists are repetitive JSON; the fastest level already shrinks them
        // several times. Responses without other secrets only (not /api/me).
        .layer(
            CompressionLayer::new()
                .gzip(true)
                .quality(CompressionLevel::Fastest),
        )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn prefix_search_drives_from_fts_without_changing_the_top_100() {
        let d = tempfile::tempdir().unwrap();
        let db = Database::open(d.path().to_owned(), d.path().join("search.db")).unwrap();
        let c = &db.conn;
        c.execute_batch("INSERT INTO users(username,password_hash) VALUES ('one','test'),('other','test');
            WITH RECURSIVE seq(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM seq WHERE i<1000)
            INSERT INTO notes(title,content,user_id,updated_at)
            SELECT 'Kiem tra '||i,'Nội dung tìm kiếm. '||i,1,datetime('2000-01-01','+'||i||' seconds') FROM seq;
            INSERT INTO notes(title,user_id,deleted_at) VALUES ('Kiem foreign',2,NULL),('Kiem deleted',1,datetime('now'));").unwrap();
        let query = prefix("ki");
        let sql = search_sql("");
        let plan = all(
            c,
            &format!("EXPLAIN QUERY PLAN {sql}"),
            params![query, 1, 100],
        )
        .unwrap();
        // Guard against repeated rowid-constrained MATCH probes, without
        // asserting planner-specific numeric cost or the exact index name.
        assert!(
            text(&plan[0]["detail"]).contains("VIRTUAL TABLE"),
            "{plan:?}"
        );
        let old = format!(
            "SELECT {COLUMNS},snippet(notes_fts,-1,'','',' … ',24) search_snippet
            FROM notes n JOIN notes_fts f ON f.rowid=n.id
            WHERE notes_fts MATCH ? AND n.deleted_at IS NULL AND n.user_id=?
            ORDER BY n.updated_at DESC LIMIT 100"
        );
        let rows = all(c, &sql, params![query, 1, 100]).unwrap();
        let reference = all(c, &old, params![query, 1]).unwrap();
        assert_eq!(rows.len(), 100);
        assert_eq!(rows[0]["id"], 1000);
        assert_eq!(rows[99]["id"], 901);
        assert!(text(&rows[0]["search_snippet"]).contains("Kiem"));
        assert_eq!(rows, reference);
        assert!(prefix("!@#").is_empty());
    }

    #[test]
    fn existing_v7_notes_keep_the_same_first_page_without_a_sort() {
        use rusqlite::StatementStatus;

        let dir = tempfile::tempdir().unwrap();
        let open = || Database::open(dir.path().to_owned(), dir.path().join("page.db")).unwrap();
        let query = format!(
            "SELECT {COLUMNS} FROM notes n WHERE n.deleted_at IS NULL AND n.user_id=?{ACTIVE_ORDER}"
        );
        let page = |c: &Connection| {
            let mut stmt = c.prepare(&query).unwrap();
            let rows = stmt
                .query_map([1, 200], db::object)
                .unwrap()
                .collect::<rusqlite::Result<Vec<_>>>()
                .unwrap();
            (
                rows,
                stmt.get_status(StatementStatus::Sort),
                stmt.get_status(StatementStatus::VmStep),
            )
        };
        let db = open();
        // Simulate an existing v7 database with ties across the page boundary.
        db.conn
            .execute_batch(
                "DROP INDEX idx_notes_active_page;
             INSERT INTO users(username,password_hash) VALUES ('owner','test'),('other','test');
             INSERT INTO notebooks(user_id,title) VALUES (1,'sparse');
             WITH RECURSIVE seq(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM seq WHERE i<2000)
             INSERT INTO notes(user_id,title,content,notebook_id,is_pinned,updated_at)
             SELECT 1,'Title '||i,'Ghi chú',CASE WHEN i%500=0 THEN 1 END,i%13=0,
                    datetime('2000-01-01','+'||(i%3)||' seconds') FROM seq;
             INSERT INTO notes(user_id,title,is_pinned,deleted_at) VALUES
               (2,'other',1,NULL),(1,'deleted',1,datetime('now'));",
            )
            .unwrap();
        let (before, _, steps_before) = page(&db.conn);
        drop(db);
        let db = open();
        let (after, sorts, steps_after) = page(&db.conn);
        assert_eq!(after.len(), 200);
        assert_eq!(after, before);
        assert_eq!(sorts, 0);
        assert!(steps_after < steps_before);
        let notebook = format!(
            "EXPLAIN QUERY PLAN SELECT {COLUMNS} FROM notes n
             WHERE n.deleted_at IS NULL AND n.user_id=? AND n.notebook_id=?{NOTEBOOK_ORDER}"
        );
        let plan = all(&db.conn, &notebook, [1, 1, 200]).unwrap();
        assert!(
            plan.iter()
                .any(|p| text(&p["detail"]).contains("notebook_id=?")),
            "{plan:?}"
        );
    }
}
