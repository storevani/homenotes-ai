use super::*;
use regex::Regex;
use std::sync::LazyLock;
static TASK: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^\s*(?:[-+*]|[0-9]+[.)])\s+\[([ xX])\]\s+(.+?)\s*$").unwrap());
fn parse(note: &Value, output: &mut Vec<Value>) {
    let mut fence = None;
    for (idx, line) in text(&note["content"]).lines().enumerate() {
        let clean = line.trim_start();
        if clean.starts_with("```") || clean.starts_with("~~~") {
            let marker = clean.as_bytes()[0];
            if fence.is_none() {
                fence = Some(marker)
            } else if fence == Some(marker) {
                fence = None
            }
            continue;
        }
        if fence.is_none()
            && let Some(m) = TASK.captures(line)
        {
            output.push(json!({"noteId":note["id"],"noteTitle":note["title"],"notebookId":note["notebook_id"],
                "updatedAt":note["updated_at"],"line":idx+1,"checked":&m[1]!=" ","text":m[2].trim()}));
        }
    }
}
pub fn list(c: &Connection, uid: i64) -> Result {
    ok(Value::Array(collect(c, uid)?))
}
fn collect(c: &Connection, uid: i64) -> Result<Vec<Value>> {
    let mut tasks = vec![];
    let mut stmt=c.prepare_cached("SELECT id, notebook_id, title, content, updated_at FROM notes WHERE user_id=? AND deleted_at IS NULL ORDER BY updated_at DESC")?;
    let mut rows = stmt.query([uid])?;
    while let Some(row) = rows.next()? {
        // A Markdown checkbox always contains '['. Check SQLite's borrowed
        // content before allocating a JSON object for a note without tasks.
        if matches!(row.get_ref(3)?, rusqlite::types::ValueRef::Text(bytes) if !bytes.contains(&b'['))
        {
            continue;
        }
        parse(&db::object(row)?, &mut tasks);
    }
    Ok(tasks)
}
#[test]
fn skips_fences_and_keeps_line_numbers() {
    let mut tasks = vec![];
    parse(
        &json!({"id":42,"content":"- [X] công việc\r\n~~~\n  2. [ ] bỏ qua\n~~~\n 3) [ ] sau"}),
        &mut tasks,
    );
    assert_eq!(tasks.len(), 2);
    assert_eq!(tasks[0]["checked"], true);
    assert_eq!(tasks[1]["line"], 5);
}

#[test]
fn fast_path_preserves_owner_fences_and_order() {
    let c = Connection::open_in_memory().unwrap();
    c.execute_batch("CREATE TABLE notes(id INTEGER,notebook_id INTEGER,title TEXT,content TEXT,updated_at INTEGER,user_id INTEGER,deleted_at INTEGER);
        INSERT INTO notes VALUES
        (1,NULL,'plain','Chỉ văn bản',6,1,NULL),
        (2,NULL,'code','~~~
- [ ] sample
~~~',5,1,NULL),
        (3,2,'done','Mở đầu
1. [X] xong',4,1,NULL),
        (4,NULL,'other','- [ ] other',3,2,NULL),
        (5,NULL,'trash','- [ ] old',2,1,1),
        (6,NULL,'todo','+ [ ] chờ',1,1,NULL);").unwrap();
    let tasks = collect(&c, 1).unwrap();
    assert_eq!(tasks.len(), 2);
    assert_eq!(
        tasks[0],
        json!({"noteId":3,"notebookId":2,"noteTitle":"done","updatedAt":4,"line":2,"checked":true,"text":"xong"})
    );
    assert_eq!(tasks[1]["noteId"], 6);
}
