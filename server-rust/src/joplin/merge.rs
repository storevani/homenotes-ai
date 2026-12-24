use super::*;

pub(super) struct Write {
    pub id: String,
    pub before: Option<String>,
    pub item: Item,
    pub hash: String,
}
#[derive(Default)]
struct Plan {
    writes: Vec<Write>,
    pulled: usize,
    imported: Vec<i64>,
    linked: usize,
    problems: Vec<String>,
    folders: HashMap<i64, String>,
    divergent: Vec<Value>,
}
fn digest(title: &str, body: &str, parent: &str, trash: bool) -> String {
    sha256(json!([title, body, parent, trash]).to_string())
}
fn trashed(item: &Item) -> bool {
    !matches!(item.field("deleted_time"), "" | "0")
}
fn millis() -> String {
    (time::OffsetDateTime::now_utc().unix_timestamp_nanos() / 1000000).to_string()
}
pub(super) fn stamp(item: &mut Item, id: &str, kind: i64) {
    let time = now();
    for field in ["created_time", "user_created_time"] {
        item.props.entry(field.into()).or_insert(time.clone());
    }
    for field in ["updated_time", "user_updated_time"] {
        item.props.insert(field.into(), time.clone());
    }
    item.props.insert("id".into(), id.into());
    item.props.insert("type_".into(), kind.to_string());
    item.props.insert("encryption_applied".into(), "0".into());
}
fn bind(conn: &Connection, uid: i64, kind: i64, local: i64, id: &str, base: &str) -> Result<()> {
    conn.execute("INSERT INTO joplin_map(user_id,kind,local_id,remote_id,baseline) VALUES(?,?,?,?,?) ON CONFLICT(user_id,kind,local_id) DO UPDATE SET baseline=excluded.baseline WHERE remote_id=excluded.remote_id",params![uid,kind,local,id,base])?;
    Ok(())
}
impl Plan {
    fn parent(&self, id: &str) -> Result<Option<i64>> {
        if id.is_empty() {
            return Ok(None);
        }
        let local = self
            .folders
            .iter()
            .find_map(|(key, value)| (value == id).then_some(*key))
            .ok_or_else(invalid)?;
        Ok((local != 0).then_some(local))
    }
    fn pair(
        &mut self,
        conn: &Connection,
        uid: i64,
        kind: i64,
        id: &str,
        remote: Option<&Item>,
        local: Option<&Value>,
    ) -> Result<()> {
        let folder = kind == 2;
        let link = one(
            conn,
            "SELECT * FROM joplin_map WHERE user_id=? AND remote_id=?",
            params![uid, id],
        )?;
        let base = link
            .as_ref()
            .map(|row| text(&row["baseline"]))
            .unwrap_or("");
        // Only a permanent delete removes a linked note here. Leave its Joplin
        // copy in Joplin's trash and never import it again.
        if link.is_some()
            && !folder
            && local.is_none()
            && let Some(item) = remote
        {
            if trashed(item) {
                return Ok(());
            }
            let parent = item.field("parent_id");
            if digest(&item.title, &item.body, parent, false) != base {
                self.problems.push(format!(
                    "Đã xóa ở HomeNotes nhưng còn trên Joplin: {}",
                    item.title
                ));
                return Ok(());
            }
            // Deleted before its move to the trash was sent: finish that move.
            let mut gone = item.clone();
            stamp(&mut gone, id, kind);
            gone.props.insert("deleted_time".into(), millis());
            self.writes.push(Write {
                id: id.into(),
                before: Some(item.encode()),
                hash: digest(&item.title, &item.body, parent, true),
                item: gone,
            });
            return Ok(());
        }
        if link.is_some() && (local.is_none() || (remote.is_none() && !base.is_empty())) {
            self.problems.push(format!(
                "Thiếu bản gốc: {}",
                remote
                    .map(|item| item.title.as_str())
                    .or_else(|| local.map(|row| text(&row["title"])))
                    .unwrap_or(id)
            ));
            return Ok(());
        }
        if let Some(item) = remote
            && (item.kind() != kind
                || !item.field("share_id").is_empty()
                || (folder && trashed(item))
                || (!folder && !matches!(item.field("markup_language"), "" | "1")))
        {
            self.problems.push(format!("Không hỗ trợ: {}", item.title));
            return Ok(());
        }
        let mut lid = local.map(|row| int(&row["id"])).unwrap_or_default();
        let parent = if let Some(row) = local {
            let key = if folder { "parent_id" } else { "notebook_id" };
            if folder && row[key].is_null() {
                String::new()
            } else {
                let Some(parent) = self.folders.get(&int(&row[key])) else {
                    self.problems
                        .push(format!("Thiếu sổ: {}", text(&row["title"])));
                    return Ok(());
                };
                parent.clone()
            }
        } else {
            String::new()
        };
        let local_hash = local
            .map(|row| {
                digest(
                    text(&row["title"]),
                    text(&row["content"]),
                    &parent,
                    !row["deleted_at"].is_null(),
                )
            })
            .unwrap_or_default();
        let remote_hash = remote
            .map(|item| {
                digest(
                    &item.title,
                    &item.body,
                    item.field("parent_id"),
                    trashed(item),
                )
            })
            .unwrap_or_default();
        if local_hash == remote_hash {
            if base == local_hash {
                if folder {
                    self.folders.insert(lid, id.into());
                }
                return Ok(());
            }
            if link.is_none() {
                self.linked += 1;
            }
            bind(conn, uid, kind, lid, id, &local_hash)?;
        } else if local_hash == base && remote.is_some() {
            let item = remote.unwrap();
            let Ok(parent_id) = self.parent(item.field("parent_id")) else {
                self.problems
                    .push(format!("Chưa có sổ cha: {}", item.title));
                return Ok(());
            };
            if folder {
                if local.is_none() {
                    conn.execute(
                        "INSERT INTO notebooks(user_id,title,parent_id) VALUES(?,?,?)",
                        params![uid, item.title, parent_id],
                    )?;
                    lid = conn.last_insert_rowid();
                } else if lid != 0 {
                    conn.execute("UPDATE notebooks SET title=?,parent_id=?,updated_at=datetime('now') WHERE user_id=? AND id=?",params![item.title,parent_id,uid,lid])?;
                }
            } else {
                if local.is_none() {
                    conn.execute("INSERT INTO notes(user_id,title,content,notebook_id,deleted_at) VALUES(?,?,?,?,CASE WHEN ? THEN datetime('now') END)",params![uid,item.title,item.body,parent_id,trashed(item)])?;
                    lid = conn.last_insert_rowid();
                } else {
                    conn.execute("INSERT INTO note_versions(note_id,title,content) SELECT id,title,content FROM notes WHERE id=? AND user_id=?",[lid,uid])?;
                    conn.execute("UPDATE notes SET title=?,content=?,notebook_id=?,deleted_at=CASE WHEN ? THEN COALESCE(deleted_at,datetime('now')) END,revision=revision+1,updated_at=datetime('now') WHERE user_id=? AND id=?",params![item.title,item.body,parent_id,trashed(item),uid,lid])?;
                }
                notes::backlinks(conn, uid, lid, &item.body)?;
                self.imported.push(lid);
            }
            bind(conn, uid, kind, lid, id, &remote_hash)?;
            self.pulled += 1;
        } else if remote_hash == base && local.is_some() {
            let local = local.unwrap();
            let mut item = remote.cloned().unwrap_or_default();
            item.title = text(&local["title"]).into();
            item.body = text(&local["content"]).into();
            if item.title.contains(['\n', '\r']) || item.body.contains("/api/attachments/") {
                self.problems.push(format!("Cần kiểm tra: {}", item.title));
                return Ok(());
            }
            stamp(&mut item, id, kind);
            item.props.insert("parent_id".into(), parent);
            if !folder {
                item.props.insert("markup_language".into(), "1".into());
                item.props.insert(
                    "deleted_time".into(),
                    if local["deleted_at"].is_null() {
                        "0".into()
                    } else {
                        millis()
                    },
                );
            }
            bind(conn, uid, kind, lid, id, base)?;
            self.writes.push(Write {
                id: id.into(),
                before: remote.map(Item::encode),
                item,
                hash: local_hash,
            });
        } else {
            let title = remote.map(|item| item.title.as_str()).unwrap_or(id);
            self.problems.push(format!("Hai bên cùng sửa: {title}"));
            if !folder {
                self.divergent.push(json!({"id":id,"title":title,"local":lid,"revision":local.map(|row|int(&row["revision"])) ,"base":base}));
            }
        }
        if folder {
            self.folders.insert(lid, id.into());
        }
        Ok(())
    }
}

fn export_key(content: &str) -> Option<(String, String)> {
    let normalized = content.replace("\r\n", "\n");
    let (header, body) = normalized
        .strip_prefix("---\ntitle: ")?
        .split_once("\n---\n")?;
    let (title, fields) = header.split_once("\nupdated: ")?;
    let (updated, rest) = fields.split_once("\ncreated: ")?;
    let mut lines = rest.lines();
    let created = lines.next()?;
    let timestamp = |value: &str| {
        value.len() == 19
            && value.bytes().enumerate().all(|(index, byte)| match index {
                4 | 7 => byte == b'-',
                10 => byte == b' ',
                13 | 16 => byte == b':',
                _ => byte.is_ascii_digit(),
            })
    };
    if !timestamp(updated)
        || !timestamp(created)
        || title.is_empty()
        || !lines.all(|line| {
            line.split_once(": ").is_some_and(|(key, value)| {
                matches!(key, "latitude" | "longitude" | "altitude") && value.parse::<f64>().is_ok()
            })
        })
    {
        return None;
    }
    let title = title
        .strip_prefix('\'')
        .and_then(|value| value.strip_suffix('\''))
        .map(|value| value.replace("''", "'"))
        .unwrap_or_else(|| title.strip_prefix(">-\n  ").unwrap_or(title).to_owned());
    Some((title, body.trim_matches('\n').to_owned()))
}

fn reconcile_exports(
    conn: &Connection,
    uid: i64,
    items: &Items,
    notes: &mut [Value],
    books: &mut [Value],
) -> Result<()> {
    let mut candidates = HashMap::<String, Vec<&Item>>::new();
    let mut folder_counts = HashMap::new();
    for folder in items.values().filter(|item| item.kind() == 2) {
        *folder_counts
            .entry((folder.field("parent_id"), &folder.title))
            .or_insert(0usize) += 1;
    }
    for item in items.values().filter(|item| {
        item.kind() == 1
            && !trashed(item)
            && item.field("share_id").is_empty()
            && matches!(item.field("markup_language"), "" | "1")
    }) {
        let key = digest(
            &item.title,
            item.body.replace("\r\n", "\n").trim_matches('\n'),
            "",
            false,
        );
        candidates.entry(key).or_default().push(item);
    }
    let mut matches = HashMap::<String, Vec<_>>::new();
    for (index, row) in notes.iter().enumerate() {
        if !row["deleted_at"].is_null()
            || text(&row["content"]).contains("](:/")
            || text(&row["content"]).contains("/api/attachments/")
        {
            continue;
        }
        let Some((title, body)) = export_key(text(&row["content"])) else {
            continue;
        };
        let key = digest(&title, &body, "", false);
        let Some([remote]) = candidates.get(&key).map(Vec::as_slice) else {
            continue;
        };
        let mut parent = row["notebook_id"].as_i64();
        let mut remote_parent = remote.field("parent_id");
        let mut top = None;
        let mut visited = HashSet::new();
        while !remote_parent.is_empty() {
            if !visited.insert(remote_parent) {
                break;
            }
            let Some(folder) = items.get(remote_parent) else {
                break;
            };
            let Some(book) = books.iter().find(|book| book["id"].as_i64() == parent) else {
                break;
            };
            if folder.kind() != 2
                || trashed(folder)
                || folder_counts.get(&(folder.field("parent_id"), &folder.title)) != Some(&1)
                || !folder.field("share_id").is_empty()
                || book["title"] != folder.title
                || books
                    .iter()
                    .filter(|other| {
                        other["parent_id"] == book["parent_id"] && other["title"] == book["title"]
                    })
                    .count()
                    != 1
            {
                break;
            }
            top = parent;
            parent = book["parent_id"].as_i64();
            remote_parent = folder.field("parent_id");
        }
        if !remote_parent.is_empty() || top.is_none() {
            continue;
        }
        if let Some(wrapper) = parent {
            if !books.iter().any(|book| {
                book["id"] == wrapper
                    && book["parent_id"].is_null()
                    && text(&book["title"]).to_lowercase().contains("joplin")
            }) {
                continue;
            }
            let root = books
                .iter()
                .find(|book| book["id"].as_i64() == top)
                .ok_or_else(invalid)?;
            if books
                .iter()
                .any(|book| book["id"] != root["id"] && book["title"] == root["title"])
            {
                continue;
            }
        }
        matches
            .entry(key)
            .or_default()
            .push((index, *remote, parent.and(top)));
    }
    for group in matches.values() {
        let [(index, remote, promote)] = group.as_slice() else {
            continue;
        };
        if let Some(root) = promote {
            let book = books
                .iter_mut()
                .find(|book| book["id"] == *root)
                .ok_or_else(invalid)?;
            if !book["parent_id"].is_null() {
                conn.execute("UPDATE notebooks SET parent_id=NULL,updated_at=datetime('now') WHERE user_id=? AND id=?",params![uid,root])?;
                book["parent_id"] = Value::Null;
            }
        }
        let row = &mut notes[*index];
        let lid = int(&row["id"]);
        conn.execute("INSERT INTO note_versions(note_id,title,content) SELECT id,title,content FROM notes WHERE user_id=? AND id=?",[uid,lid])?;
        conn.execute("UPDATE notes SET title=?,content=?,revision=revision+1,updated_at=datetime('now') WHERE user_id=? AND id=?",params![remote.title,remote.body,uid,lid])?;
        notes::backlinks(conn, uid, lid, &remote.body)?;
        row["title"] = json!(remote.title);
        row["content"] = json!(remote.body);
    }
    Ok(())
}

pub(super) fn plan(
    conn: &Connection,
    uid: i64,
    items: &Items,
    mut notes: Vec<Value>,
    mut books: Vec<Value>,
) -> Result<(Value, Vec<Write>, Vec<i64>)> {
    let mut plan = Plan::default();
    let links = all(conn, "SELECT * FROM joplin_map WHERE user_id=?", [uid])?;
    if links.is_empty() {
        reconcile_exports(conn, uid, items, &mut notes, &mut books)?;
    }
    if notes.iter().any(|row| row["notebook_id"].is_null())
        || links
            .iter()
            .any(|link| link["kind"] == 2 && link["local_id"] == 0)
    {
        books.push(json!({"id":0,"title":"HomeNotes","parent_id":null}));
    }
    for (kind, rows) in [(2, books), (1, notes)] {
        let folder = kind == 2;
        let mut locals: BTreeMap<i64, Value> =
            rows.into_iter().map(|row| (int(&row["id"]), row)).collect();
        let mut remotes: BTreeMap<_, _> = items
            .iter()
            .filter(|(_, item)| item.kind() == kind)
            .collect();
        let mapped: HashMap<_, _> = links
            .iter()
            .filter(|row| row["kind"] == kind)
            .map(|row| (int(&row["local_id"]), text(&row["remote_id"])))
            .collect();
        while !locals.is_empty() || !remotes.is_empty() {
            let count = locals.len() + remotes.len();
            let ready: Vec<_> = remotes
                .keys()
                .filter(|id| {
                    !folder
                        || remotes[*id].field("parent_id").is_empty()
                        || plan.parent(remotes[*id].field("parent_id")).is_ok()
                })
                .copied()
                .collect();
            for id in ready {
                let item = remotes[id];
                let known = mapped
                    .iter()
                    .find_map(|(key, value)| (*value == id).then_some(*key));
                let parent = plan.parent(item.field("parent_id"));
                let matched = known.or_else(|| {
                    locals.iter().find_map(|(key, row)| {
                        let field = if folder { "parent_id" } else { "notebook_id" };
                        (!mapped.contains_key(key)
                            && row["title"] == item.title
                            && text(&row["content"]) == item.body
                            && row["deleted_at"].is_null() != trashed(item)
                            && parent
                                .as_ref()
                                .is_ok_and(|value| *value == row[field].as_i64()))
                        .then_some(*key)
                    })
                });
                if folder
                    && matched.and_then(|key| locals.get(&key)).is_some_and(|row| {
                        !row["parent_id"].is_null()
                            && !plan.folders.contains_key(&int(&row["parent_id"]))
                    })
                {
                    continue;
                }
                let local = matched.and_then(|key| locals.remove(&key));
                plan.pair(conn, uid, kind, id, Some(item), local.as_ref())?;
                remotes.remove(id);
            }
            if folder
                && remotes
                    .keys()
                    .any(|id| plan.parent(remotes[*id].field("parent_id")).is_ok())
                && count > locals.len() + remotes.len()
            {
                continue;
            }
            let ready: Vec<_> = locals
                .iter()
                .filter(|(key, row)| {
                    !mapped.get(key).is_some_and(|id| items.contains_key(*id))
                        && (!folder
                            || row["parent_id"].is_null()
                            || plan.folders.contains_key(&int(&row["parent_id"])))
                })
                .map(|(key, _)| *key)
                .collect();
            for key in ready {
                let row = locals.remove(&key).ok_or_else(invalid)?;
                let id = mapped
                    .get(&key)
                    .map(|value| value.to_string())
                    .unwrap_or_else(|| hex::encode(crypto::random::<16>()));
                plan.pair(conn, uid, kind, &id, None, Some(&row))?;
            }
            if count == locals.len() + remotes.len() {
                plan.problems
                    .push(format!("{} mục thiếu sổ cha hoặc có vòng lặp", count));
                break;
            }
        }
    }
    plan.tags(conn, uid, items)?;
    Ok((
        json!({"pull":plan.pulled,"push":plan.writes.len(),"linked":plan.linked,"conflicts":plan.problems,"divergent":plan.divergent}),
        plan.writes,
        plan.imported,
    ))
}

impl Plan {
    fn tags(&mut self, conn: &Connection, uid: i64, items: &Items) -> Result<()> {
        let note_ids = all(
            conn,
            "SELECT m.local_id,m.remote_id FROM joplin_map m JOIN notes n ON n.id=m.local_id AND n.user_id=m.user_id WHERE m.user_id=? AND m.kind=1",
            [uid],
        )?;
        let notes: HashMap<_, _> = note_ids
            .iter()
            .map(|row| (text(&row["remote_id"]), int(&row["local_id"])))
            .collect();
        let mut tags = HashMap::new();
        for (id, item) in items.iter().filter(|(_, item)| item.kind() == 5) {
            let name = item.title.trim();
            if name.is_empty() || name.chars().count() > 50 || !item.field("share_id").is_empty() {
                continue;
            }
            if !items.values().any(|link| {
                link.kind() == 6
                    && link.field("tag_id") == id
                    && notes.contains_key(link.field("note_id"))
            }) {
                continue;
            }
            conn.execute("INSERT OR IGNORE INTO tags(name) VALUES(?)", [name])?;
            let tag: i64 =
                conn.query_row("SELECT id FROM tags WHERE name=?", [name], |row| row.get(0))?;
            let old = one(
                conn,
                "SELECT local_id FROM joplin_map WHERE user_id=? AND remote_id=?",
                params![uid, id],
            )?;
            if old.is_some_and(|row| int(&row["local_id"]) != tag) {
                self.problems.push(format!("Thẻ đổi tên: {name}"));
                continue;
            }
            bind(conn, uid, 5, tag, id, "tag")?;
            tags.insert(id.as_str(), tag);
        }
        let mut changed = HashSet::new();
        for (remote_id, link) in items.iter().filter(|(_, item)| item.kind() == 6) {
            let (Some(&note), Some(&tag)) = (
                notes.get(link.field("note_id")),
                tags.get(link.field("tag_id")),
            ) else {
                continue;
            };
            let added=conn.execute("INSERT OR IGNORE INTO joplin_links(user_id,note_id,tag_id,remote_id,confirmed) VALUES(?,?,?,?,1)",params![uid,note,tag,remote_id])?;
            if added == 1 {
                if conn.execute(
                    "INSERT OR IGNORE INTO note_tags(note_id,tag_id) VALUES(?,?)",
                    [note, tag],
                )? == 1
                {
                    changed.insert(note);
                    self.pulled += 1;
                }
            } else {
                conn.execute(
                    "UPDATE joplin_links SET confirmed=1 WHERE user_id=? AND remote_id=?",
                    params![uid, remote_id],
                )?;
            }
        }
        for row in all(
            conn,
            "SELECT l.*,nt.note_id AS attached FROM joplin_links l JOIN notes n ON n.id=l.note_id AND n.user_id=l.user_id LEFT JOIN note_tags nt ON nt.note_id=l.note_id AND nt.tag_id=l.tag_id WHERE l.user_id=? AND l.confirmed=1",
            [uid],
        )? {
            let id = text(&row["remote_id"]);
            let note = int(&row["note_id"]);
            let tag = int(&row["tag_id"]);
            if let Some(item) = items.get(id) {
                if row["attached"].is_null()
                    && item.kind() == 6
                    && notes.get(item.field("note_id")) == Some(&note)
                    && tags.get(item.field("tag_id")) == Some(&tag)
                {
                    self.writes.push(Write {
                        id: id.into(),
                        before: Some(item.encode()),
                        item: item.clone(),
                        hash: "detach".into(),
                    });
                }
            } else {
                if conn.execute(
                    "DELETE FROM note_tags WHERE note_id=? AND tag_id=?",
                    [note, tag],
                )? == 1
                {
                    changed.insert(note);
                    self.pulled += 1;
                }
                conn.execute(
                    "DELETE FROM joplin_links WHERE user_id=? AND remote_id=?",
                    params![uid, id],
                )?;
            }
        }
        for id in changed {
            conn.execute("UPDATE notes SET revision=revision+1,updated_at=datetime('now') WHERE id=? AND user_id=?",[id,uid])?;
        }
        let mut scheduled = HashSet::new();
        for row in all(
            conn,
            "SELECT n.id,t.id AS tag,t.name,m.remote_id AS note_remote,l.remote_id AS link FROM notes n JOIN joplin_map m ON m.user_id=n.user_id AND m.local_id=n.id AND m.kind=1 JOIN note_tags nt ON nt.note_id=n.id JOIN tags t ON nt.tag_id=t.id LEFT JOIN joplin_links l ON l.user_id=n.user_id AND l.note_id=n.id AND l.tag_id=t.id WHERE n.user_id=? AND COALESCE(l.confirmed,0)=0",
            [uid],
        )? {
            let tag = int(&row["tag"]);
            let name = text(&row["name"]);
            if name.contains(['\r', '\n']) {
                continue;
            }
            let mapping = one(
                conn,
                "SELECT remote_id,baseline FROM joplin_map WHERE user_id=? AND kind=5 AND local_id=?",
                [uid, tag],
            )?;
            let tag_id = mapping
                .as_ref()
                .map(|row| text(&row["remote_id"]).to_owned())
                .unwrap_or_else(|| hex::encode(crypto::random::<16>()));
            if !items.contains_key(&tag_id) && mapping.is_some_and(|row| row["baseline"] != "") {
                self.problems
                    .push(format!("Thẻ không còn trên Joplin: {name}"));
                continue;
            }
            if !items.contains_key(&tag_id) && scheduled.insert(tag) {
                bind(conn, uid, 5, tag, &tag_id, "")?;
                let mut item = Item {
                    title: name.into(),
                    ..Default::default()
                };
                stamp(&mut item, &tag_id, 5);
                self.writes.push(Write {
                    id: tag_id.clone(),
                    before: None,
                    item,
                    hash: "tag".into(),
                });
            }
            let id = if row["link"].is_null() {
                hex::encode(crypto::random::<16>())
            } else {
                text(&row["link"]).into()
            };
            conn.execute("INSERT OR IGNORE INTO joplin_links(user_id,note_id,tag_id,remote_id) VALUES(?,?,?,?)",params![uid,int(&row["id"]),tag,id])?;
            let mut item = Item::default();
            stamp(&mut item, &id, 6);
            item.props
                .insert("note_id".into(), text(&row["note_remote"]).into());
            item.props.insert("tag_id".into(), tag_id);
            self.writes.push(Write {
                id,
                before: None,
                item,
                hash: "attach".into(),
            });
        }
        Ok(())
    }
}
