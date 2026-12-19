use super::*;
use reqwest::{Client, RequestBuilder};
use std::{
    collections::{BTreeMap, HashSet},
    time::Duration,
};
use tokio::sync::Notify;

mod merge;
mod resources;
static RUN: Mutex<()> = Mutex::const_new(());
static WAKE: Notify = Notify::const_new();
type Items = BTreeMap<String, Item>;

pub fn routes() -> Router<App> {
    Router::new().route("/api/joplin", get(status).post(action))
}
fn endpoint() -> Result<String> {
    let raw = setting("JOPLIN_SERVER_URL", "");
    let url = url::Url::parse(&raw).map_err(|_| err(400, "Chưa cấu hình JOPLIN_SERVER_URL"))?;
    let test = env::var("NODE_ENV").as_deref() == Ok("test")
        && url.host_str() == Some("127.0.0.1")
        && url.scheme() == "http";
    if (!test && url.scheme() != "https")
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
    {
        return Err(err(
            400,
            "Địa chỉ Joplin cần HTTPS, không chứa thông tin đăng nhập",
        ));
    }
    Ok(url.as_str().trim_end_matches('/').to_owned())
}
fn client() -> Result<Client> {
    Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(20))
        .build()
        .map_err(|_| internal())
}
fn invalid() -> Error {
    err(
        422,
        "Dữ liệu Joplin không hợp lệ hoặc không được hỗ trợ. Đã dừng đồng bộ.",
    )
}
fn network() -> Error {
    err(
        502,
        "Không kết nối được Joplin. Kiểm tra máy chủ và thử lại.",
    )
}
async fn request(builder: RequestBuilder, limit: usize) -> Result<Bytes> {
    let mut response = builder.send().await.map_err(|_| network())?;
    match response.status().as_u16() {
        200..=299 => (),
        401 | 403 => return Err(err(403, "Đăng nhập lại tài khoản Joplin.")),
        404 => return Err(err(404, "Không tìm thấy mục trên Joplin.")),
        _ => return Err(network()),
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| network())? {
        if bytes.len() + chunk.len() > limit {
            return Err(err(413, "Mục Joplin vượt giới hạn dung lượng"));
        }
        bytes.extend_from_slice(&chunk);
    }
    Ok(bytes.into())
}
async fn json_request(builder: RequestBuilder) -> Result<Value> {
    serde_json::from_slice(&request(builder, 2 * 1024 * 1024).await?).map_err(|_| invalid())
}
fn valid_id(id: &str) -> bool {
    id.len() == 32 && id.bytes().all(|byte| byte.is_ascii_hexdigit())
}

#[derive(Clone, Default)]
struct Item {
    title: String,
    body: String,
    props: BTreeMap<String, String>,
}
impl Item {
    fn field(&self, name: &str) -> &str {
        self.props.get(name).map(String::as_str).unwrap_or_default()
    }
    fn kind(&self) -> i64 {
        self.field("type_").parse().unwrap_or(0)
    }
    fn parse(id: &str, raw: &str) -> Result<Self> {
        let raw = raw.trim_end_matches('\n');
        let (main, fields) = raw.rsplit_once("\n\n").unwrap_or(("", raw));
        let (title, body) = main.split_once("\n\n").unwrap_or((main, ""));
        let mut item = Self {
            title: title.into(),
            body: body.into(),
            ..Default::default()
        };
        for line in fields.lines() {
            let (key, value) = line.split_once(':').ok_or_else(invalid)?;
            if item
                .props
                .insert(key.trim().into(), value.trim().into())
                .is_some()
            {
                return Err(invalid());
            }
        }
        if item.field("id") != id
            || !valid_id(id)
            || item.kind() == 0
            || !matches!(item.field("encryption_applied"), "" | "0")
            || !item.field("encryption_cipher_text").is_empty()
        {
            return Err(invalid());
        }
        Ok(item)
    }
    fn encode(&self) -> String {
        let fields = self
            .props
            .iter()
            .map(|(key, value)| format!("{key}: {value}"))
            .collect::<Vec<_>>()
            .join("\n");
        if self.kind() == 6 {
            return fields;
        }
        if self.body.is_empty() {
            format!("{}\n\n{fields}", self.title)
        } else {
            format!("{}\n\n{}\n\n{fields}", self.title, self.body)
        }
    }
}
struct Remote {
    http: Client,
    server: String,
    token: String,
}
impl Remote {
    fn call(&self, method: Method, path: &str) -> RequestBuilder {
        self.http
            .request(method, format!("{}/api/items/root:/{path}", self.server))
            .header("X-API-AUTH", &self.token)
    }
    async fn check(&self) -> Result<()> {
        let info = json_request(self.call(Method::GET, "info.json:/content")).await?;
        if info["e2ee"]["value"] != false || info["version"] != 3 {
            return Err(err(409, "Chỉ hỗ trợ Joplin Sync v3 không bật E2EE."));
        }
        Ok(())
    }
    async fn item(&self, id: &str) -> Result<Item> {
        let bytes = request(
            self.call(Method::GET, &format!("{id}.md:/content")),
            5 * 1024 * 1024,
        )
        .await?;
        Item::parse(id, std::str::from_utf8(&bytes).map_err(|_| invalid())?)
    }
    async fn list(&self) -> Result<BTreeMap<String, i64>> {
        let mut files = BTreeMap::new();
        let mut cursor = String::new();
        let mut seen = HashSet::new();
        loop {
            let mut req = self.call(Method::GET, ":/children");
            if !cursor.is_empty() {
                req = req.query(&[("cursor", &cursor)])
            }
            let page = json_request(req).await?;
            for file in page["items"].as_array().ok_or_else(invalid)? {
                if let Some(id) = text(&file["name"])
                    .strip_suffix(".md")
                    .filter(|id| valid_id(id))
                {
                    if files
                        .insert(id.into(), int(&file["updated_time"]))
                        .is_some()
                        || files.len() > 50000
                    {
                        return Err(invalid());
                    }
                }
            }
            if !page["has_more"].as_bool().ok_or_else(invalid)? {
                break;
            }
            cursor = text(&page["cursor"]).to_owned();
            if cursor.is_empty() || !seen.insert(cursor.clone()) || seen.len() > 2000 {
                return Err(invalid());
            }
        }
        Ok(files)
    }
}

async fn status(State(app): State<App>, headers: HeaderMap) -> Result {
    let uid = authorize(&app, &headers, false, true).await?.uid;
    with_db(app, move |db| {
        let account=one(&db.conn,"SELECT server,enabled,last_ok,last_pull,error,report,length(session)>0 AS connected FROM joplin_account WHERE user_id=?",[uid])?;
        ok(json!({"server":endpoint().ok(),"account":account,"running":RUN.try_lock().is_err()}))
    }).await
}
async fn action(State(app): State<App>, headers: HeaderMap, Json(body): Json<Value>) -> Result {
    let uid = authorize(&app, &headers, true, true).await?.uid;
    let _run = tokio::time::timeout(Duration::from_secs(10), RUN.lock())
        .await
        .map_err(|_| err(409, "Đang đồng bộ. Vui lòng chờ."))?;
    let _backup = backup::OPERATION
        .try_lock()
        .map_err(|_| err(409, "Đang sao lưu hoặc khôi phục."))?;
    if authorize(&app, &headers, true, true).await?.uid != uid {
        return Err(err(403, "Phiên đã thay đổi"));
    }
    match text(&body["action"]) {
        "connect" => {
            let server = endpoint()?;
            let email = text(&body["email"]).trim();
            let password = text(&body["password"]);
            if email.is_empty() || email.len() > 320 || password.is_empty() || password.len() > 4096
            {
                return Err(err(400, "Kiểm tra email và mật khẩu"));
            }
            let http = client()?;
            let session=json_request(http.post(format!("{server}/api/sessions")).json(&json!({"email":email,"password":password,"platform":"desktop","application":"HomeNotes"}))).await?;
            let account = text(&session["user_id"]).to_owned();
            let token = text(&session["id"]).to_owned();
            if account.is_empty() || token.is_empty() {
                return Err(invalid());
            }
            let remote = Remote {
                http,
                server: server.clone(),
                token,
            };
            remote.check().await?;
            authorize(&app, &headers, true, true).await?;
            with_db(app,move|db|{
                let encrypted=crypto::encrypt(&db.dir,remote.token.as_bytes())?;
                if db.conn.execute("INSERT INTO joplin_account(user_id,server,account,session) VALUES(?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET session=excluded.session,error=NULL,enabled=0 WHERE server=excluded.server AND account=excluded.account",params![uid,server,account,encrypted])?!=1{return Err(err(409,"Không thể thay tài khoản đã liên kết."))}
                done()
            }).await
        }
        "pause" | "disconnect" => {
            let disconnect = body["action"] == "disconnect";
            with_db(app,move|db|{db.conn.execute("UPDATE joplin_account SET enabled=0,session=CASE WHEN ? THEN '' ELSE session END WHERE user_id=?",params![disconnect,uid])?;done()}).await
        }
        "keepBoth" => {
            let id = text(&body["id"]).to_owned();
            if !valid_id(&id) {
                return Err(invalid());
            }
            with_db(app.clone(),move|db|{
                let tx=db.conn.transaction()?;
                let row=one(&tx,"SELECT report FROM joplin_account WHERE user_id=? AND enabled=1",[uid])?.ok_or_else(missing)?;
                let report:Value=serde_json::from_str(text(&row["report"])).map_err(|_|invalid())?;
                let conflict=report["divergent"].as_array().and_then(|list|list.iter().find(|item|item["id"]==id)).ok_or_else(missing)?;
                let lid=int(&conflict["local"]);
                let revision=int(&conflict["revision"]);
                if tx.execute("DELETE FROM joplin_map WHERE kind=1 AND remote_id=? AND user_id=? AND local_id=? AND baseline=?",params![id,uid,lid,text(&conflict["base"])])?!=1 || tx.execute("UPDATE notes SET title=title||' (HomeNotes)',revision=revision+1,updated_at=datetime('now') WHERE id=? AND user_id=? AND revision=?",[lid,uid,revision])?!=1 {
                    return Err(err(409,"Ghi chú đã thay đổi, hãy đồng bộ lại."))
                }
                tx.execute("DELETE FROM joplin_links WHERE user_id=? AND note_id=?",[uid,lid])?;
                tx.commit()?;Ok(())
            }).await?;
            execute(app, uid, "sync", "")
                .await
                .map(|value| send(200, value))
        }
        "preview" | "enable" | "sync" => {
            let mode = text(&body["action"]);
            let confirmation = text(&body["confirmation"]);
            if mode == "enable" && confirmation.is_empty() {
                return Err(err(400, "Cần xem trước"));
            }
            execute(app, uid, mode, confirmation)
                .await
                .map(|value| send(200, value))
        }
        _ => Err(invalid()),
    }
}

pub fn start(app: App) {
    tokio::spawn(async move {
        loop {
            tokio::select! {_=tokio::time::sleep(Duration::from_secs(60))=>{},_=WAKE.notified()=>{tokio::time::sleep(Duration::from_secs(3)).await;}}
            let Ok(_run) = RUN.try_lock() else { continue };
            let Ok(_backup) = backup::OPERATION.try_lock() else {
                continue;
            };
            let uid=with_db(app.clone(),|db|Ok(one(&db.conn,"SELECT user_id FROM joplin_account WHERE enabled=1 AND user_id=(SELECT min(id) FROM users)",[])?)).await;
            if let Ok(Some(row)) = uid {
                let _ = execute(app.clone(), int(&row["user_id"]), "sync", "").await;
            }
        }
    });
}
pub fn changed() {
    WAKE.notify_one()
}

type Cache = (String, BTreeMap<String, (i64, Item)>);
static CACHE: Mutex<Cache> = Mutex::const_new((String::new(), BTreeMap::new()));
async fn execute(app: App, uid: i64, mode: &str, confirmation: &str) -> Result<Value> {
    let result = run(&app, uid, mode, confirmation).await;
    if let Err(error) = &result {
        let message = text(&error.1["error"]).to_owned();
        with_db(app, move |db| {
            db.conn.execute(
                "UPDATE joplin_account SET error=? WHERE user_id=?",
                params![message, uid],
            )?;
            Ok(())
        })
        .await?;
    }
    result
}
async fn run(app: &App, uid: i64, mode: &str, confirmation: &str) -> Result<Value> {
    let server = endpoint()?;
    let (token, owner) = with_db(app.clone(), {
        let server = server.clone();
        let auto = mode == "sync";
        move |db| {
            let row = one(
                &db.conn,
                "SELECT * FROM joplin_account WHERE user_id=? AND server=? AND session<>''",
                params![uid, server],
            )?
            .ok_or_else(|| err(409, "Cần kết nối Joplin"))?;
            if auto && row["enabled"] != 1 {
                return Err(err(409, "Cần xem trước và bật đồng bộ"));
            }
            Ok((
                crypto::open_text(&db.dir, text(&row["session"]))?,
                format!("{server}/{uid}/{}", row["account"]),
            ))
        }
    })
    .await?;
    let remote = Remote {
        http: client()?,
        server,
        token,
    };
    remote.check().await?;
    let listing = remote.list().await?;
    let mut cache = CACHE.lock().await;
    if cache.0 != owner {
        cache.0 = owner.clone();
        cache.1.clear()
    }
    cache.1.retain(|id, _| listing.contains_key(id));
    let mut items = Items::new();
    let mut size = 0;
    for (id, stamp) in &listing {
        if *stamp <= 0 || cache.1.get(id).map(|entry| entry.0) != Some(*stamp) {
            cache.1.insert(id.clone(), (*stamp, remote.item(id).await?));
        }
        let item = &cache.1[id].1;
        size += item.encode().len();
        if size > 100 * 1024 * 1024 {
            cache.1.clear();
            return Err(err(413, "Kho Joplin vượt 100 MB văn bản"));
        }
        if matches!(item.kind(), 1 | 2 | 4 | 5 | 6) {
            items.insert(id.clone(), item.clone());
        }
    }
    drop(cache);
    let resources = resources::download(app, uid, &remote, &items).await?;
    if remote.list().await? != listing {
        return Err(err(409, "Joplin vừa thay đổi. Thử lại."));
    }
    let fingerprint = sha256(format!("{owner}{listing:?}"));
    let preview = mode == "preview";
    let enable = mode == "enable";
    let expected = confirmation.to_owned();
    let (mut report,writes,uploads)=with_db(app.clone(),move|db|{
        let tx=db.conn.transaction()?;
        let mut local=all(&tx,"SELECT id,title,content,notebook_id,deleted_at,revision FROM notes WHERE user_id=? ORDER BY id",[uid])?;
        let books=all(&tx,"SELECT id,title,parent_id FROM notebooks WHERE user_id=? ORDER BY id",[uid])?;
        let stamp=sha256(format!("{fingerprint}{}{}",json!(local),json!(books)));
        if enable && expected!=stamp{return Err(err(409,"Dữ liệu đã thay đổi. Hãy xem trước lại."))}
        let uploads=resources::prepare(&tx,uid,&db.dir,&mut local,&items)?;
        let (mut report,writes,imported)=merge::plan(&tx,uid,&items,local,books)?;
        let mut staged=resources::install(&tx,uid,&db.dir,&resources,&imported,preview)?;
        report["files"]=json!(resources.len()+uploads.len());
        if preview {report["confirmation"]=json!(stamp)} else {
            if enable {tx.execute("UPDATE joplin_account SET enabled=1 WHERE user_id=?",[uid])?;}
            if int(&report["pull"])>0 {tx.execute("UPDATE joplin_account SET last_pull=? WHERE user_id=?",params![now(),uid])?;}
            tx.commit()?;
            staged.0.clear();
        }
        Ok((report,writes,uploads))
    }).await?;
    if preview {
        return Ok(report);
    }
    if !writes.is_empty() || !uploads.is_empty() {
        remote.check().await?;
    }
    resources::upload(app, uid, &remote, uploads).await?;
    for write in writes {
        let id = &write.id;
        match (remote.item(id).await, &write.before) {
            (Ok(item), Some(old)) if item.encode() == *old => (),
            (Err(Error(404, _)), None) => (),
            (Err(error), _) => return Err(error),
            _ => return Err(err(409, "Joplin vừa thay đổi. Đã giữ nguyên bản mới.")),
        }
        let path = format!("{id}.md:/content");
        if write.hash == "detach" && write.item.kind() == 6 {
            request(
                remote.call(Method::DELETE, &format!("{id}.md:")),
                1024 * 1024,
            )
            .await?;
        } else {
            request(
                remote
                    .call(Method::PUT, &path)
                    .header("Content-Type", "application/octet-stream")
                    .body(write.item.encode()),
                1024 * 1024,
            )
            .await?;
        }
        CACHE.lock().await.1.remove(id);
        let remote_id = id.clone();
        with_db(app.clone(), move |db| {
            match write.hash.as_str() {
                "attach" => db.conn.execute(
                    "UPDATE joplin_links SET confirmed=1 WHERE user_id=? AND remote_id=?",
                    params![uid, remote_id],
                )?,
                "detach" => db.conn.execute(
                    "DELETE FROM joplin_links WHERE user_id=? AND remote_id=?",
                    params![uid, remote_id],
                )?,
                _ => db.conn.execute(
                    "UPDATE joplin_map SET baseline=? WHERE user_id=? AND remote_id=?",
                    params![write.hash, uid, remote_id],
                )?,
            };
            Ok(())
        })
        .await?;
    }
    report["finished"] = json!(now());
    let stored = report.to_string();
    with_db(app.clone(), move |db| {
        db.conn.execute(
            "UPDATE joplin_account SET error=NULL,last_ok=?,report=? WHERE user_id=?",
            params![now(), stored, uid],
        )?;
        Ok(())
    })
    .await?;
    Ok(report)
}
