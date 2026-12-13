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
    let mut tasks = vec![];
    let mut stmt=c.prepare_cached("SELECT id, notebook_id, title, content, updated_at FROM notes WHERE user_id=? AND deleted_at IS NULL ORDER BY updated_at DESC")?;
    let mut rows = stmt.query([uid])?;
    while let Some(row) = rows.next()? {
        parse(&db::object(row)?, &mut tasks);
    }
    ok(Value::Array(tasks))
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
