//! Google Drive OAuth2 and encrypted HomeNotes archive transfers. Never
//! return provider credentials, request bodies or provider errors to logs.
use super::*;
use axum::response::Html;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use reqwest::{Client, RequestBuilder};
use std::{sync::LazyLock, time::Instant};
use url::Url;

const TOKEN: &str = "https://oauth2.googleapis.com/token";
const API: &str = "https://www.googleapis.com";
const AUTH: &str = "https://accounts.google.com/o/oauth2/v2/auth";
const FOLDER: &str = "HomeNotes AI Backups";
const FOLDER_TYPE: &str = "application/vnd.google-apps.folder";
const SCOPE: &str = "https://www.googleapis.com/auth/drive.file";
struct Pending {
    uid: i64,
    expires: Instant,
    redirect: String,
    client_id: String,
}
static PENDING: LazyLock<Mutex<HashMap<String, Pending>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));

pub(super) fn routes() -> Router<App> {
    Router::new()
        .route("/api/drive/status", get(status))
        .route("/api/drive/setup", post(setup))
        .route("/api/drive/auth-url", get(auth_url))
        .route("/api/drive/callback", get(callback))
        .route("/api/drive/disconnect", post(disconnect))
}

fn stored(db: &Database, key: &str) -> Option<Value> {
    let enc = db::get(&db.conn, key).ok()?;
    serde_json::from_slice(&crypto::decrypt(&db.dir, &enc).ok()?).ok()
}
fn store(db: &Database, key: &str, value: &Value) -> Result<()> {
    let enc = crypto::encrypt(&db.dir, value.to_string().as_bytes())?;
    db::set(&db.conn, key, &enc)
}
fn save_tokens(db: &Database, tokens: &Value) -> Result<()> {
    store(db, "drive_token_enc", tokens)?;
    db::set(&db.conn, "drive_status", "connected")
}
pub(super) fn state(db: &Database) -> Result<Value> {
    Ok(json!({
        "connected":stored(db,"drive_token_enc").is_some(),
        "email":nullable(db::get(&db.conn,"drive_email")?),
        "status":default_string(db::get(&db.conn,"drive_status")?,"disconnected")
    }))
}
async fn status(State(app): State<App>, h: HeaderMap) -> Result {
    authorize(&app, &h, false, true).await?;
    with_db(app, |db| {
        let mut result = state(db)?;
        result["clientConfigured"] = json!(stored(db, "drive_client_enc").is_some());
        result["note"] = json!("Drive chưa được test với tài khoản Google thật (Phase D).");
        ok(result)
    })
    .await
}

async fn setup(State(app): State<App>, h: HeaderMap, body: Bytes) -> Result {
    let _guard = OPERATION.lock().await;
    authorize(&app, &h, true, true).await?;
    let body = parse_json(&body)?;
    let id = text(&body["clientId"]).trim();
    let secret = text(&body["clientSecret"]).trim();
    if id.is_empty() || secret.is_empty() {
        return Err(err(400, "clientId and clientSecret required"));
    }
    let client = json!({"clientId":id,"clientSecret":secret});
    with_db(app, move |db| store(db, "drive_client_enc", &client)).await?;
    PENDING.lock().await.clear();
    done()
}
async fn disconnect(State(app): State<App>, h: HeaderMap) -> Result {
    let _guard = OPERATION.lock().await;
    authorize(&app, &h, true, true).await?;
    with_db(app,|db|{
        db.conn.execute("DELETE FROM settings WHERE key IN ('drive_token_enc','drive_email','drive_status','drive_folder_id')",[])?;
        Ok(())
    }).await?;
    PENDING.lock().await.clear();
    done()
}

fn redirect_uri(h: &HeaderMap) -> Result<String> {
    let configured = setting("HOMENOTES_PUBLIC_URL", "");
    let origin = if configured.is_empty() {
        let proto = if !setting("TRUST_PROXY", "").is_empty()
            && h.get("x-forwarded-proto").and_then(|v| v.to_str().ok()) == Some("https")
        {
            "https"
        } else {
            "http"
        };
        let host = h
            .get("host")
            .and_then(|v| v.to_str().ok())
            .ok_or_else(|| err(400, "invalid host"))?;
        let authority = host
            .parse::<axum::http::uri::Authority>()
            .map_err(|_| err(400, "invalid host"))?;
        format!("{proto}://{authority}")
    } else {
        configured.trim_end_matches('/').to_owned()
    };
    Ok(format!("{origin}/api/drive/callback"))
}
async fn auth_url(State(app): State<App>, h: HeaderMap) -> Result {
    let user = authorize(&app, &h, false, true).await?;
    let client = with_db(app, |db| {
        stored(db, "drive_client_enc").ok_or_else(|| {
            err(
                400,
                "drive client not configured — save OAuth client ID/secret first",
            )
        })
    })
    .await?;
    let redirect = redirect_uri(&h)?;
    let client_id = text(&client["clientId"]).to_owned();
    let nonce = URL_SAFE_NO_PAD.encode(crypto::random::<32>());
    let mut location = Url::parse(AUTH).map_err(|_| internal())?;
    location.query_pairs_mut().extend_pairs([
        ("client_id", client_id.as_str()),
        ("redirect_uri", redirect.as_str()),
        ("response_type", "code"),
        ("scope", SCOPE),
        ("access_type", "offline"),
        ("prompt", "consent"),
        ("state", nonce.as_str()),
    ]);
    let now = Instant::now();
    let mut pending = PENDING.lock().await;
    pending.retain(|_, rec| rec.expires > now);
    pending.insert(
        nonce,
        Pending {
            uid: user.uid,
            expires: now + Duration::from_secs(600),
            redirect,
            client_id,
        },
    );
    ok(json!({"url":location.as_str()}))
}

fn html(status: StatusCode, msg: &str) -> Result {
    Ok((
        status,
        Html(format!("<p>{msg}</p><p><a href=\"/\">Về HomeNotes</a></p>")),
    )
        .into_response())
}
fn escape(v: &str) -> String {
    v.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&#39;")
}
async fn callback(State(app): State<App>, Query(q): Query<Fields>) -> Result {
    let _guard = OPERATION.lock().await;
    let invalid = || {
        html(
            StatusCode::BAD_REQUEST,
            "Google Drive authorization state không hợp lệ hoặc đã hết hạn.",
        )
    };
    let Some(flow) = PENDING
        .lock()
        .await
        .remove(q.get("state").map_or("", String::as_str))
    else {
        return invalid();
    };
    if flow.expires <= Instant::now() {
        return invalid();
    }
    let uid = flow.uid;
    let (admin, client) = with_db(app.clone(), move |db| {
        let admin = db
            .conn
            .query_row("SELECT COALESCE(min(id)=?,0) FROM users", [uid], |r| {
                r.get::<_, bool>(0)
            })?;
        Ok((admin, stored(db, "drive_client_enc")))
    })
    .await?;
    if !admin {
        return invalid();
    }
    let error = q.get("error").map_or("", String::as_str);
    let code = q.get("code").map_or("", String::as_str);
    if !error.is_empty() || code.is_empty() {
        let msg = if error.is_empty() {
            "missing code".to_owned()
        } else {
            escape(error)
        };
        return html(
            StatusCode::BAD_REQUEST,
            &format!("Google Drive authorization failed: {msg}"),
        );
    }
    let Some(client) = client else {
        return html(StatusCode::BAD_REQUEST, "Drive client chưa được cấu hình.");
    };
    if client["clientId"] != flow.client_id {
        return invalid();
    }
    let exchange = token(
        &client,
        &[
            ("code", code),
            ("grant_type", "authorization_code"),
            ("redirect_uri", &flow.redirect),
        ],
        None,
    )
    .await;
    if let Ok(tokens) = exchange {
        with_db(app, move |db| save_tokens(db, &tokens)).await?;
        return Ok(Html("<p>Đã kết nối Google Drive. Bạn có thể đóng tab này và quay lại HomeNotes → Backup &amp; Restore.</p><script>setTimeout(()=>window.close(), 1500)</script>").into_response());
    }
    with_db(app, |db| db::set(&db.conn, "drive_status", "error")).await?;
    html(
        StatusCode::INTERNAL_SERVER_ERROR,
        "Kết nối Drive thất bại. Kiểm tra cấu hình OAuth rồi thử lại.",
    )
}

fn failed() -> Error {
    err(502, "google drive request failed")
}
fn http() -> Result<Client> {
    // Isolated regression runs have no business calling a live account.
    if env::var("NODE_ENV").as_deref() == Ok("test") {
        return Err(failed());
    }
    Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .connect_timeout(Duration::from_secs(10))
        .timeout(Duration::from_secs(180))
        .build()
        .map_err(|_| failed())
}
async fn json_response(request: RequestBuilder) -> Result<Value> {
    let response = request.send().await.map_err(|_| failed())?;
    if !response.status().is_success() {
        return Err(failed());
    }
    response.json::<Value>().await.map_err(|_| failed())
}
fn millis() -> i64 {
    (OffsetDateTime::now_utc().unix_timestamp_nanos() / 1_000_000) as i64
}
async fn token(client: &Value, params: &[(&str, &str)], refresh: Option<&str>) -> Result<Value> {
    let encoded = url::form_urlencoded::Serializer::new(String::new())
        .append_pair("client_id", text(&client["clientId"]))
        .append_pair("client_secret", text(&client["clientSecret"]))
        .extend_pairs(params.iter().copied())
        .finish();
    let result = json_response(
        http()?
            .post(TOKEN)
            .header("content-type", "application/x-www-form-urlencoded")
            .body(encoded),
    )
    .await?;
    if text(&result["access_token"]).is_empty() {
        return Err(failed());
    }
    let ttl = result["expires_in"]
        .as_i64()
        .filter(|t| (1..=86400).contains(t))
        .unwrap_or(3600);
    let refresh = result["refresh_token"]
        .as_str()
        .filter(|v| !v.is_empty())
        .or(refresh);
    let mut value = json!({"access_token":result["access_token"],"expires_at":millis()+ttl*1000});
    if let Some(s) = refresh {
        value["refresh_token"] = json!(s);
    }
    Ok(value)
}
async fn access(app: App) -> Result<Option<String>> {
    let pair = with_db(app.clone(), |db| {
        Ok(stored(db, "drive_client_enc").zip(stored(db, "drive_token_enc")))
    })
    .await?;
    let Some((client, t)) = pair else {
        return Ok(None);
    };
    if millis().saturating_add(60_000) < int(&t["expires_at"]) {
        return Ok(Some(text(&t["access_token"]).into()));
    }
    let refresh = t["refresh_token"]
        .as_str()
        .filter(|v| !v.is_empty())
        .ok_or_else(failed)?;
    let fresh = token(
        &client,
        &[("refresh_token", refresh), ("grant_type", "refresh_token")],
        Some(refresh),
    )
    .await?;
    let bearer = text(&fresh["access_token"]).to_owned();
    with_db(app, move |db| save_tokens(db, &fresh)).await?;
    Ok(Some(bearer))
}
fn id_of(j: &Value) -> Result<String> {
    let id = text(&j["id"]);
    if !id.is_empty()
        && id
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'_' | b'-'))
    {
        Ok(id.to_owned())
    } else {
        Err(failed())
    }
}
async fn folder(client: &Client, api: &str, bearer: &str) -> Result<String> {
    let uri = format!("{api}/drive/v3/files");
    let find = format!("name = '{FOLDER}' and mimeType = '{FOLDER_TYPE}' and trashed = false");
    let result = json_response(
        client
            .get(&uri)
            .query(&[
                ("q", find.as_str()),
                ("fields", "files(id)"),
                ("spaces", "drive"),
            ])
            .bearer_auth(bearer),
    )
    .await?;
    if let Some(first) = result["files"].as_array().and_then(|v| v.first()) {
        return id_of(first);
    }
    let response = json_response(
        client
            .post(&uri)
            .bearer_auth(bearer)
            .json(&json!({"name":FOLDER,"mimeType":FOLDER_TYPE})),
    )
    .await?;
    id_of(&response)
}
fn multipart(name: &str, parent: &str, data: &[u8]) -> (String, Vec<u8>) {
    let boundary = format!("hnbak-{}", crypto::token());
    let meta = json!({"name":name,"parents":[parent]});
    let mut body=format!("--{boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n{meta}\r\n--{boundary}\r\nContent-Type: application/octet-stream\r\n\r\n").into_bytes();
    body.extend_from_slice(data);
    body.extend_from_slice(format!("\r\n--{boundary}--\r\n").as_bytes());
    (boundary, body)
}
pub(super) async fn upload(app: App, name: &str) -> Result<Option<String>> {
    let Some(bearer) = access(app.clone()).await? else {
        return Ok(None);
    };
    let client = http()?;
    let path = app.lock().await.dir.join("backups").join(name);
    let data = tokio::fs::read(path).await?;
    upload_bytes(&client, API, &bearer, name, data)
        .await
        .map(Some)
}

// Keep the network boundary separate so tests can use only a loopback fake.
async fn upload_bytes(
    client: &Client,
    api: &str,
    bearer: &str,
    name: &str,
    data: Vec<u8>,
) -> Result<String> {
    let parent = folder(client, api, bearer).await?;
    let expected_size = data.len();
    let checksum = sha256(&data);
    let (boundary, body) = multipart(name, &parent, &data);
    drop(data);
    let uploaded = json_response(
        client
            .post(format!(
                "{api}/upload/drive/v3/files?uploadType=multipart&fields=id,size,sha256Checksum"
            ))
            .bearer_auth(bearer)
            .header(
                "content-type",
                format!("multipart/related; boundary={boundary}"),
            )
            .body(body),
    )
    .await?;
    if text(&uploaded["size"]).parse::<usize>().ok() != Some(expected_size)
        || !text(&uploaded["sha256Checksum"]).eq_ignore_ascii_case(&checksum)
    {
        return Err(failed());
    }
    id_of(&uploaded)
}
pub(super) async fn remove(app: App, remote: &str) -> Result<()> {
    let bearer = access(app).await?.ok_or_else(failed)?;
    delete_file(&http()?, API, &bearer, remote).await
}

async fn delete_file(client: &Client, api: &str, bearer: &str, remote: &str) -> Result<()> {
    let id = id_of(&json!({"id":remote}))?;
    let response = client
        .delete(format!("{api}/drive/v3/files/{id}"))
        .bearer_auth(bearer)
        .send()
        .await
        .map_err(|_| failed())?;
    if response.status().is_success() {
        Ok(())
    } else {
        Err(failed())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    // A loopback stand-in, never a configurable provider URL in production.
    // Include arbitrary octets, not only valid UTF-8, in the encrypted part.
    const DATA: &[u8] = b"HNB1\x00\xff\x07\x12";
    async fn fake_upload(h: HeaderMap, Query(q): Query<Fields>, bytes: Bytes) -> Json<Value> {
        assert_eq!(h["authorization"], "Bearer synthetic");
        assert_eq!(q["uploadType"], "multipart");
        assert!(q["fields"].contains("sha256Checksum"));
        let boundary = h["content-type"]
            .to_str()
            .unwrap()
            .strip_prefix("multipart/related; boundary=")
            .unwrap();
        let prefix =
            format!("--{boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n");
        let mid = format!("\r\n--{boundary}\r\nContent-Type: application/octet-stream\r\n\r\n");
        let suffix = format!("\r\n--{boundary}--\r\n");
        let body = bytes
            .strip_prefix(prefix.as_bytes())
            .unwrap()
            .strip_suffix(suffix.as_bytes())
            .unwrap();
        let index = body
            .windows(mid.len())
            .position(|w| w == mid.as_bytes())
            .unwrap();
        let meta: Value = serde_json::from_slice(&body[..index]).unwrap();
        assert_eq!(meta["parents"], json!(["folder_1"]));
        let uploaded = &body[index + mid.len()..];
        assert_eq!(uploaded, DATA);
        let hash = if meta["name"] == "ok.hnbak" {
            sha256(uploaded)
        } else {
            sha256(b"bad")
        };
        Json(json!({"id":"remote-1","size":uploaded.len().to_string(),"sha256Checksum":hash}))
    }

    #[tokio::test]
    async fn drive_upload_verifies_bytes_and_delete_checks_success() {
        let app = Router::new()
            .route(
                "/drive/v3/files",
                get(|| async { Json(json!({"files":[]})) }).post(
                    |Json(m): Json<Value>| async move {
                        assert_eq!(m, json!({"name":FOLDER,"mimeType":FOLDER_TYPE}));
                        Json(json!({"id":"folder_1"}))
                    },
                ),
            )
            .route("/upload/drive/v3/files", post(fake_upload))
            .route(
                "/drive/v3/files/remote-1",
                axum::routing::delete(|| async { StatusCode::NO_CONTENT }),
            );
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let api = format!("http://{}", listener.local_addr().unwrap());
        let task = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        let client = Client::builder()
            .no_proxy()
            .timeout(Duration::from_secs(5))
            .build()
            .unwrap();
        let id = upload_bytes(&client, &api, "synthetic", "ok.hnbak", DATA.to_vec())
            .await
            .unwrap();
        assert_eq!(id, "remote-1");
        assert!(
            upload_bytes(&client, &api, "synthetic", "bad.hnbak", DATA.to_vec())
                .await
                .is_err()
        );
        delete_file(&client, &api, "synthetic", &id).await.unwrap();
        assert!(
            delete_file(&client, &api, "synthetic", "unknown")
                .await
                .is_err()
        );
        task.abort();
    }
}
