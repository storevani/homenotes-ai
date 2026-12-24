mod ai;
mod auth;
mod backup;
mod crypto;
mod db;
mod files;
mod joplin;
mod notes;
mod proxy;
mod sync;
mod tasks;
mod totp;

use axum::{
    Json, Router,
    body::Bytes,
    extract::{ConnectInfo, DefaultBodyLimit, MatchedPath, Path, Query, State},
    http::{HeaderMap, HeaderValue, Method, StatusCode, Uri},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::{get, post},
};
use db::{Database, all, one};
use rusqlite::{Connection, params};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{collections::HashMap, env, net::SocketAddr, path::PathBuf, sync::Arc};
use tokio::sync::Mutex;
use tower_http::services::ServeDir;

const VERSION: &str = env!("CARGO_PKG_VERSION");
type App = Arc<Mutex<Database>>;
type Result<T = Response> = std::result::Result<T, Error>;
type Fields = HashMap<String, String>;

#[derive(Debug)]
struct Error(u16, Value);
fn err(status: u16, reason: &str) -> Error {
    Error(status, json!({"error":reason}))
}
fn missing() -> Error {
    err(404, "not found")
}
fn internal() -> Error {
    err(500, "server error")
}
impl From<rusqlite::Error> for Error {
    fn from(_: rusqlite::Error) -> Self {
        internal()
    }
}
impl From<std::io::Error> for Error {
    fn from(_: std::io::Error) -> Self {
        internal()
    }
}
impl IntoResponse for Error {
    fn into_response(self) -> Response {
        send(self.0, self.1)
    }
}
fn send(code: u16, body: Value) -> Response {
    (
        StatusCode::from_u16(code).unwrap_or(StatusCode::INTERNAL_SERVER_ERROR),
        Json(body),
    )
        .into_response()
}
fn ok(body: Value) -> Result {
    Ok(send(200, body))
}
fn done() -> Result {
    ok(json!({"ok":true}))
}
fn text(v: &Value) -> &str {
    v.as_str().unwrap_or_default()
}
fn int(v: &Value) -> i64 {
    v.as_i64().unwrap_or_default()
}
fn sha256(value: impl AsRef<[u8]>) -> String {
    hex::encode(Sha256::digest(value.as_ref()))
}

struct Call {
    method: Method,
    path: String,
    ids: Fields,
    query: Fields,
    headers: HeaderMap,
    body: Value,
    ip: String,
}
impl Call {
    fn header(&self, name: &str) -> &str {
        self.headers
            .get(name)
            .and_then(|h| h.to_str().ok())
            .unwrap_or_default()
    }
    fn route(&self) -> (&str, &str) {
        (self.method.as_str(), &self.path)
    }
    fn id(&self, key: &str) -> i64 {
        self.ids
            .get(key)
            .and_then(|v| v.parse().ok())
            .unwrap_or_default()
    }
    fn query(&self, key: &str) -> &str {
        self.query.get(key).map(String::as_str).unwrap_or_default()
    }
    fn session(&self, c: &Connection) -> Result<Session> {
        let token = self
            .header("cookie")
            .split(';')
            .filter_map(|s| s.trim().split_once('='))
            .find(|(k, _)| *k == "hn_session")
            .map(|(_, v)| v)
            .unwrap_or_default();
        let unauthorized = || err(401, "unauthorized");
        if token.is_empty() {
            return Err(unauthorized());
        }
        let session=one(c,"SELECT s.id,s.user_id,s.csrf_token,u.username,u.email,(u.id=(SELECT min(id) FROM users)) AS admin
        FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND datetime(s.expires_at)>datetime('now')",[sha256(token)])?.ok_or_else(unauthorized)?;
        if self.method != Method::GET
            && self.method != Method::HEAD
            && (self.header("x-csrf-token").is_empty()
                || self.header("x-csrf-token") != text(&session["csrf_token"]))
        {
            return Err(err(403, "csrf"));
        }
        sync::check_scope(c, self, int(&session["user_id"]))?;
        Ok(Session {
            uid: int(&session["user_id"]),
            sid: int(&session["id"]),
            admin: int(&session["admin"]) != 0,
            row: session,
        })
    }
}
struct Session {
    uid: i64,
    sid: i64,
    admin: bool,
    row: Value,
}

// Queue outside spawn_blocking, not on a Tokio worker. SQL and its transaction
// run to completion even if the HTTP connection closes mid-request.
async fn with_db<T: Send + 'static>(
    app: App,
    operation: impl FnOnce(&mut Database) -> Result<T> + Send + 'static,
) -> Result<T> {
    let mut db = app.lock_owned().await;
    tokio::task::spawn_blocking(move || operation(&mut db))
        .await
        .map_err(|_| internal())?
}
fn now() -> String {
    time::OffsetDateTime::now_utc()
        .format(&time::macros::format_description!(
            "[year]-[month]-[day]T[hour]:[minute]:[second].[subsecond digits:3]Z"
        ))
        .expect("UTC timestamp")
}
fn safe_name(name: &str) -> bool {
    !name.is_empty() && name != "." && name != ".." && !name.contains(['/', '\\', '\0'])
}
async fn authorize(app: &App, headers: &HeaderMap, write: bool, admin: bool) -> Result<Session> {
    let req = Call {
        method: if write { Method::POST } else { Method::GET },
        headers: headers.clone(),
        path: String::new(),
        ids: Fields::new(),
        query: Fields::new(),
        body: Value::Null,
        ip: String::new(),
    };
    with_db(app.clone(), move |db| {
        let user = req.session(&db.conn)?;
        if admin && !user.admin {
            return Err(err(403, "admin only"));
        }
        Ok(user)
    })
    .await
}
async fn health(State(app): State<App>) -> Response {
    let ready = with_db(app, |db| {
        db.conn.query_row("SELECT 1", [], |_| Ok(()))?;
        Ok(())
    })
    .await
    .is_ok();
    let mut reply = send(
        if ready { 200 } else { 503 },
        json!({"ok":ready,"db":if ready{"sqlite"}else{"unavailable"},"version":VERSION}),
    );
    if env::var("NODE_ENV").as_deref() == Ok("test")
        && let Ok(value) = env::var("HOMENOTES_TEST_NONCE")
        && !value.is_empty()
        && let Ok(header) = HeaderValue::from_str(&value)
    {
        reply
            .headers_mut()
            .insert("x-homenotes-test-instance", header);
    }
    reply
}
#[allow(clippy::too_many_arguments)]
async fn api(
    State(app): State<App>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    method: Method,
    path: MatchedPath,
    Path(ids): Path<Fields>,
    Query(query): Query<Fields>,
    headers: HeaderMap,
    bytes: Bytes,
) -> Result {
    let body = if bytes.is_empty() {
        json!({})
    } else {
        let mime = headers
            .get("content-type")
            .and_then(|v| v.to_str().ok())
            .unwrap_or_default()
            .split(';')
            .next()
            .unwrap_or("");
        if mime.trim() != "application/json" {
            return Err(err(400, "bad request"));
        }
        serde_json::from_slice(&bytes).map_err(|_| err(400, "bad request"))?
    };
    let method = if method == Method::HEAD {
        Method::GET
    } else {
        method
    };
    let req = Call {
        method,
        path: path.as_str().to_owned(),
        ids,
        query,
        headers,
        body,
        ip: peer.ip().to_string(),
    };
    with_db(app, move |db| dispatch(db, &req)).await
}
fn dispatch(db: &mut Database, r: &Call) -> Result {
    let c = &db.conn;
    if r.path == "/api/setup-status" {
        let count: i64 = c.query_row("SELECT COUNT(*) FROM users", [], |r| r.get(0))?;
        return ok(json!({"needsSetup":count==0}));
    }
    match r.path.as_str() {
        "/api/setup" => return auth::setup(db, r),
        "/api/login" => return auth::login(db, r),
        "/api/login/2fa" => return auth::second(db, r),
        "/api/2fa/setup/start" | "/api/2fa/setup/verify" => return auth::enroll(db, r),
        _ => (),
    }
    let user = r.session(c)?;
    match r.route() {
        ("GET", "/api/me") => {
            let mut identity = json!({"id":user.uid,"username":user.row["username"],"email":user.row["email"],"isAdmin":user.admin});
            sync::identify(c, r, user.uid, &mut identity)?;
            ok(json!({"user":identity,"csrfToken":user.row["csrf_token"]}))
        }
        ("GET", "/api/sync/status" | "/api/sync/notes") => sync::read(c, r, &user),
        ("GET", "/api/tasks") => tasks::list(c, user.uid),
        (
            _,
            "/api/logout"
            | "/api/logout-all"
            | "/api/change-password"
            | "/api/sessions"
            | "/api/admin/require-2fa"
            | "/api/2fa/status"
            | "/api/2fa/disable"
            | "/api/2fa/recovery/regenerate",
        ) => auth::account(db, r, &user),
        _ => notes::handle(db, r, user.uid),
    }
}

async fn secure(mut req: axum::extract::Request, next: Next) -> Response {
    if let Some(ConnectInfo(peer)) = req.extensions().get::<ConnectInfo<SocketAddr>>().copied() {
        let ip = proxy::forwarded(
            peer.ip(),
            req.headers_mut(),
            setting("TRUST_PROXY", "").trim(),
        );
        req.extensions_mut()
            .insert(ConnectInfo(SocketAddr::new(ip, peer.port())));
    }
    let api = req.uri().path().starts_with("/api/");
    let hashed = req.uri().path().starts_with("/assets/");
    let mut response = next.run(req).await;
    let success = response.status().is_success();
    let h = response.headers_mut();
    for (name, value) in [
        ("x-content-type-options", "nosniff"),
        ("x-frame-options", "SAMEORIGIN"),
        ("referrer-policy", "strict-origin-when-cross-origin"),
        (
            "permissions-policy",
            "camera=(), microphone=(), geolocation=()",
        ),
        ("cross-origin-opener-policy", "same-origin"),
        ("cross-origin-resource-policy", "same-origin"),
        ("x-robots-tag", "noindex, nofollow"),
        (
            "content-security-policy",
            "default-src 'self'; base-uri 'self'; connect-src 'self'; font-src 'self' data:; form-action 'self'; frame-ancestors 'self'; frame-src 'none'; img-src 'self' data: blob:; manifest-src 'self'; media-src 'self' blob:; object-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; worker-src 'self' blob:",
        ),
    ] {
        h.insert(name, HeaderValue::from_static(value));
    }
    if api {
        h.entry("cache-control")
            .or_insert(HeaderValue::from_static("no-store"));
    } else if success {
        // Vite puts a content hash in every /assets/ name: a changed file is a
        // new URL, so browsers never need to ask about an old one again.
        h.entry("cache-control")
            .or_insert(HeaderValue::from_static(if hashed {
                "public, max-age=31536000, immutable"
            } else {
                "public, max-age=0"
            }));
    }
    match h.get("content-type").and_then(|v| v.to_str().ok()) {
        Some("application/json") => {
            h.insert(
                "content-type",
                HeaderValue::from_static("application/json; charset=utf-8"),
            );
        }
        Some("text/html" | "text/html; charset=utf-8") => {
            h.insert(
                "content-type",
                HeaderValue::from_static("text/html; charset=UTF-8"),
            );
        }
        _ => (),
    }
    response
}
async fn fallback(uri: Uri) -> Response {
    if uri.path() == "/api" || uri.path().starts_with("/api/") {
        return missing().into_response();
    }
    if !uri.path().contains('.')
        && let Ok(html) = tokio::fs::read("dist-client/index.html").await
    {
        return axum::response::Html(html).into_response();
    }
    (StatusCode::NOT_FOUND, "Not found").into_response()
}
fn routes() -> Router<App> {
    Router::new()
        .merge(notes::routes())
        .merge(files::routes())
        .merge(ai::routes())
        .merge(backup::routes())
        .merge(joplin::routes())
        .route("/api/health", get(health))
        .route("/api/setup-status", get(api))
        .route("/api/setup", post(api))
        .route("/api/login", post(api))
        .route("/api/login/2fa", post(api))
        .route("/api/logout", post(api))
        .route("/api/logout-all", post(api))
        .route("/api/sessions", get(api))
        .route("/api/change-password", post(api))
        .route("/api/2fa/status", get(api))
        .route("/api/2fa/setup/start", post(api))
        .route("/api/2fa/setup/verify", post(api))
        .route("/api/2fa/disable", post(api))
        .route("/api/2fa/recovery/regenerate", post(api))
        .route("/api/admin/require-2fa", get(api).post(api))
        .route("/api/me", get(api))
        .route("/api/sync/status", get(api))
        .route("/api/sync/notes", get(api))
        .route("/api/tasks", get(api))
        .fallback_service(
            // The build writes .br/.gz next to each text asset, so serving a
            // compressed file costs no CPU per request.
            ServeDir::new("dist-client")
                .precompressed_br()
                .precompressed_gzip()
                .fallback(get(fallback)),
        )
        .layer(DefaultBodyLimit::max(5 * 1024 * 1024))
        .layer(middleware::from_fn(secure))
}
async fn shutdown() {
    #[cfg(unix)]
    {
        let mut term = tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())
            .expect("signal handler");
        tokio::select! {_ = tokio::signal::ctrl_c()=>(), _ = term.recv()=>()}
    }
    #[cfg(not(unix))]
    let _ = tokio::signal::ctrl_c().await;
}
fn setting(name: &str, default: &str) -> String {
    env::var(name)
        .ok()
        .filter(|v| !v.is_empty())
        .unwrap_or_else(|| default.to_owned())
}
#[tokio::main]
async fn main() -> std::result::Result<(), Box<dyn std::error::Error>> {
    let port = setting("PORT", "3000").parse::<u16>()?;
    let host = setting("HOST", "127.0.0.1");
    let dir = PathBuf::from(setting("DATA_DIR", "data"));
    let path = env::var("DB_PATH")
        .ok()
        .filter(|s| !s.is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| dir.join("homenotes.db"));
    let db = Arc::new(Mutex::new(Database::open(dir, path)?));
    backup::schedule(db.clone());
    joplin::start(db.clone());
    let cleanup = db.clone();
    tokio::spawn(async move {
        loop {
            tokio::time::sleep(std::time::Duration::from_secs(3600)).await;
            if with_db(cleanup.clone(), Database::cleanup).await.is_err() {
                eprintln!("Session cleanup failed");
            }
        }
    });
    let listener = tokio::net::TcpListener::bind((host.as_str(), port)).await?;
    println!("HomeNotes listening on {}", listener.local_addr()?);
    axum::serve(
        listener,
        routes()
            .with_state(db.clone())
            .into_make_service_with_connect_info::<SocketAddr>(),
    )
    .with_graceful_shutdown(shutdown())
    .await?;
    db.lock()
        .await
        .conn
        .execute_batch("PRAGMA wal_checkpoint(TRUNCATE)")?;
    Ok(())
}
