//! User-initiated AI requests. Only short SQLite operations execute under
//! the shared DB lock; neither provider I/O nor SSE holds it.
use super::*;
use axum::{Extension, body::Body};
use futures_util::{Stream, StreamExt};
use std::{
    convert::Infallible,
    time::{Duration, Instant},
};

const OLLAMA_BASE: &str = "http://127.0.0.1:11434";
const OPENAI_BASE: &str = "https://api.openai.com/v1";
const NOT_APPROVED: &str = "9router chưa được phê duyệt — chưa triển khai";
const LIMIT_ERROR: &str = "quá nhiều yêu cầu AI, thử lại sau 10 phút";
const WINDOW: Duration = Duration::from_secs(600);
const RUN_SYSTEM: &str = "Bạn là trợ lý ghi chú trong HomeNotes AI. Trả lời bằng tiếng Việt trừ khi người dùng yêu cầu dịch.";
const CHAT_SYSTEM: &str = "Bạn là trợ lý ghi chú trong HomeNotes AI. Chỉ trả lời dựa trên các nguồn ghi chú được cung cấp; với mỗi ý quan trọng, ghi rõ nguồn là ghi chú nào. Nếu không đủ thông tin, hãy nói rõ là không tìm thấy trong ghi chú. Trả lời bằng tiếng Việt.";

pub fn routes() -> Router<App> {
    Router::new()
        .route("/api/ai/config", get(config).post(update_config))
        .route("/api/ai/test", post(check_provider))
        .route("/api/ai/run", post(run))
        .route("/api/ai/chat", post(chat))
        .route("/api/ai/chats", get(chats))
        .route("/api/ai/chats/{id}", get(chat_detail).delete(delete_chat))
        .layer(Extension(Limits::default()))
}

#[derive(Clone, Default)]
struct Limits(Arc<std::sync::Mutex<HashMap<i64, (u8, Instant)>>>);
impl Limits {
    fn check(&self, uid: i64, consume: bool) -> Result<()> {
        let mut counts = self.0.lock().map_err(|_| internal())?;
        let now = Instant::now();
        counts.retain(|_, (_, until)| *until > now);
        if counts.get(&uid).is_some_and(|(count, _)| *count >= 20) {
            return Err(err(429, LIMIT_ERROR));
        }
        if consume {
            let until = now + WINDOW;
            let entry = counts.entry(uid).or_insert((0, until));
            entry.0 += 1;
            entry.1 = until;
        }
        Ok(())
    }
}

fn body(input: &Bytes) -> Result<Value> {
    if input.is_empty() {
        return Ok(json!({}));
    }
    serde_json::from_slice(input).map_err(|_| err(400, "bad request"))
}
fn default_to<'a>(v: &'a str, fallback: &'a str) -> &'a str {
    if v.is_empty() { fallback } else { v }
}
fn id(v: &Value) -> i64 {
    v.as_i64()
        .or_else(|| text(v).parse().ok())
        .unwrap_or_default()
}
// Match the TypeScript limits and charsSent units without splitting UTF-8.
fn cut(s: &str, units: usize) -> &str {
    let mut left = units;
    for (index, ch) in s.char_indices() {
        if ch.len_utf16() > left {
            return &s[..index];
        }
        left -= ch.len_utf16();
    }
    s
}

struct Settings {
    provider: String,
    ollama_base: String,
    ollama_model: String,
    openai_base: String,
    openai_model: String,
    encrypted: String,
}
impl Settings {
    fn read(c: &Connection) -> Result<Self> {
        Ok(Self {
            provider: default_to(&db::get(c, "ai_provider")?, "ollama").to_owned(),
            ollama_base: default_to(&db::get(c, "ai_ollama_base")?, OLLAMA_BASE).to_owned(),
            ollama_model: db::get(c, "ai_ollama_model")?,
            openai_base: default_to(&db::get(c, "ai_openai_base")?, OPENAI_BASE).to_owned(),
            openai_model: db::get(c, "ai_openai_model")?,
            encrypted: db::get(c, "ai_openai_key_enc")?,
        })
    }
    fn public(&self, admin: bool) -> Value {
        let note = match self.provider.as_str() {
            "openai" => "Provider remote: nội dung gửi đi sẽ rời khỏi server này.",
            "ollama" => "Provider local (Ollama): nội dung không rời khỏi máy chủ.",
            _ => "Fake provider — chỉ dùng cho test, không phải AI thật.",
        };
        json!({"provider":self.provider,"ollamaBase":self.ollama_base,"ollamaModel":self.ollama_model,
            "openaiBase":self.openai_base,"openaiModel":self.openai_model,"openaiKeySet":!self.encrypted.is_empty(),
            "isAdmin":admin,"note":note})
    }
}

async fn config(State(app): State<App>, headers: HeaderMap) -> Result {
    let session = authorize(&app, &headers, false, false).await?;
    with_db(app, move |db| {
        ok(Settings::read(&db.conn)?.public(session.admin))
    })
    .await
}
fn http_base(s: &str) -> bool {
    reqwest::Url::parse(s).is_ok_and(|u| matches!(u.scheme(), "http" | "https") && u.has_host())
}
async fn update_config(State(app): State<App>, headers: HeaderMap, input: Bytes) -> Result {
    authorize(&app, &headers, true, true).await?;
    let b = body(&input)?;
    with_db(app, move |db| {
        let provider = text(&b["provider"]);
        match provider {
            "9router" => return Err(err(400, NOT_APPROVED)),
            "ollama" | "openai" | "fake" => (),
            _ => return Err(err(400, "provider phải là ollama, openai hoặc fake")),
        }
        let ollama = default_to(text(&b["ollamaBase"]), OLLAMA_BASE).trim();
        let openai = default_to(text(&b["openaiBase"]), OPENAI_BASE).trim();
        if !http_base(ollama) || !http_base(openai) {
            return Err(err(400, "base URL phải là http(s)"));
        }
        let tx = db.conn.transaction()?;
        for (k, v) in [
            ("ai_provider", provider),
            ("ai_ollama_base", ollama),
            ("ai_ollama_model", cut(text(&b["ollamaModel"]).trim(), 100)),
            ("ai_openai_base", openai),
            ("ai_openai_model", cut(text(&b["openaiModel"]).trim(), 100)),
        ] {
            db::set(&tx, k, v)?;
        }
        let key = text(&b["openaiKey"]);
        if b["clearKey"] == true {
            tx.execute("DELETE FROM settings WHERE key='ai_openai_key_enc'", [])?;
        } else if !key.is_empty() {
            db::set(
                &tx,
                "ai_openai_key_enc",
                &crypto::encrypt(&db.dir, key.as_bytes())?,
            )?;
        }
        let mut output = Settings::read(&tx)?.public(true);
        output["ok"] = json!(true);
        tx.commit()?;
        ok(output)
    })
    .await
}

// Do not derive Debug/Serialize: provider settings can contain credentials.
enum Provider {
    Ollama {
        base: String,
        model: String,
    },
    OpenAi {
        base: String,
        model: String,
        key: String,
    },
    Fake {
        model: String,
    },
}
type ProviderResult<T> = std::result::Result<T, String>;
impl Provider {
    fn read(db: &Database) -> Result<Self> {
        let s = Settings::read(&db.conn)?;
        match s.provider.as_str() {
            "9router" => Err(err(400, NOT_APPROVED)),
            "ollama" => Ok(Self::Ollama {
                base: s.ollama_base,
                model: s.ollama_model,
            }),
            "openai" => Ok(Self::OpenAi {
                base: s.openai_base,
                model: s.openai_model,
                key: crypto::open_text(&db.dir, &s.encrypted).unwrap_or_default(),
            }),
            "fake" => Ok(Self::Fake {
                model: s.ollama_model,
            }),
            _ => Err(err(400, "AI provider chưa cấu hình")),
        }
    }
    fn name(&self) -> &'static str {
        match self {
            Self::OpenAi { .. } => "openai",
            Self::Ollama { .. } => "ollama",
            Self::Fake { .. } => "fake",
        }
    }
    fn label(&self) -> &'static str {
        match self {
            Self::OpenAi { .. } => "OpenAI-compatible (remote)",
            Self::Ollama { .. } => "Ollama (local)",
            Self::Fake { .. } => "Fake (chỉ dùng cho test)",
        }
    }
    fn model(&self) -> &str {
        match self {
            Self::OpenAi { model, .. } | Self::Ollama { model, .. } | Self::Fake { model } => model,
        }
    }
    fn remote(&self) -> bool {
        matches!(self, Self::OpenAi { .. })
    }

    fn request(&self, test: bool, timeout: u64) -> ProviderResult<reqwest::RequestBuilder> {
        let (base, path, key) = match self {
            Self::Ollama { base, model } => {
                if !test && model.trim().is_empty() {
                    return Err(
                        "Chưa chọn Ollama model — hãy chọn model đã pull sẵn (vd llama3.1:8b)"
                            .into(),
                    );
                }
                (base, if test { "/api/tags" } else { "/api/chat" }, None)
            }
            Self::OpenAi { base, model, key } => {
                if !test && model.trim().is_empty() {
                    return Err("Chưa chọn model cho provider OpenAI-compatible".into());
                }
                if key.is_empty() {
                    return Err(if test {
                        "Chưa cấu hình API key"
                    } else {
                        "Chưa cấu hình API key cho provider OpenAI-compatible"
                    }
                    .into());
                }
                (
                    base,
                    if test { "/models" } else { "/chat/completions" },
                    Some(key),
                )
            }
            Self::Fake { .. } => return Err("Fake provider không dùng mạng".into()),
        };
        let base = base.trim().trim_end_matches('/');
        if !http_base(base) {
            return Err("base URL phải là http(s)".into());
        }
        let client = reqwest::Client::builder()
            .timeout(Duration::from_secs(timeout))
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .map_err(transport_error)?;
        let url = format!("{base}{path}");
        let builder = if test {
            client.get(url)
        } else {
            client.post(url)
        };
        Ok(if let Some(k) = key {
            builder.bearer_auth(k)
        } else {
            builder
        })
    }
    async fn models(&self) -> ProviderResult<Value> {
        if matches!(self, Self::Fake { .. }) {
            return Ok(
                json!({"ok":true,"models":[],"note":"Fake provider luôn sẵn sàng (chỉ dùng cho test)."}),
            );
        }
        let r = self
            .request(true, 8)?
            .send()
            .await
            .map_err(transport_error)?;
        if !r.status().is_success() {
            return Err(format!("HTTP {}", r.status().as_u16()));
        }
        let reply = r.json::<Value>().await.map_err(transport_error)?;
        let (list, key) = if self.remote() {
            ("data", "id")
        } else {
            ("models", "name")
        };
        let models = reply[list]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|m| m[key].as_str())
            .filter(|s| !s.is_empty())
            .collect::<Vec<_>>();
        Ok(json!({"ok":true,"models":models}))
    }
    async fn send(&self, messages: &Value, stream: bool) -> ProviderResult<reqwest::Response> {
        let r = self
            .request(false, if stream { 120 } else { 60 })?
            .json(&json!({"model":self.model(),"messages":messages,"stream":stream}))
            .send()
            .await
            .map_err(transport_error)?;
        if !r.status().is_success() {
            // Don't reflect upstream response bodies (may contain submitted secrets or notes).
            let label = if self.remote() { "Provider" } else { "Ollama" };
            return Err(format!("{label} trả lỗi HTTP {}", r.status().as_u16()));
        }
        Ok(r)
    }
    async fn reply(&self, messages: &Value) -> ProviderResult<String> {
        if matches!(self, Self::Fake { .. }) {
            return Ok(fake_reply(text(&messages[1]["content"])));
        }
        let response = self.send(messages, false).await?;
        let invalid = if self.remote() {
            "Provider trả về response không đúng định dạng"
        } else {
            "Ollama trả về response không đúng định dạng"
        };
        let data = response
            .json::<Value>()
            .await
            .map_err(|_| invalid.to_owned())?;
        let content = if self.remote() {
            &data["choices"][0]["message"]["content"]
        } else {
            &data["message"]["content"]
        };
        content
            .as_str()
            .map(str::to_owned)
            .ok_or_else(|| invalid.to_owned())
    }
    fn deltas<'a>(
        &'a self,
        messages: &'a Value,
    ) -> impl Stream<Item = ProviderResult<String>> + Send + 'a {
        async_stream::try_stream! {
            if matches!(self,Self::Fake{..}){
                let full=fake_reply(text(&messages[1]["content"]));
                let first=cut(&full,full.encode_utf16().count().div_ceil(2));
                yield first.to_owned();
                yield full[first.len()..].to_owned();
            } else {
                let mut response=self.send(messages,true).await?;
                let mut buffer=Vec::new();
                // Keep incomplete UTF-8 sequences in raw bytes until a complete line arrives.
                loop {
                    let next=response.chunk().await.map_err(transport_error)?;
                    let end=next.is_none();
                    let chunk=next.as_deref().unwrap_or(b"\n");
                    let mut start=0;
                    for (index,b) in chunk.iter().enumerate() {
                        if *b!=b'\n' {continue;}
                        buffer.extend_from_slice(&chunk[start..index]);
                        let (delta,done)=parse_line(self.remote(),&buffer)?;
                        buffer.clear();
                        if let Some(delta)=delta {yield delta;}
                        if done {return;}
                        start=index+1;
                    }
                    buffer.extend_from_slice(&chunk[start..]);
                    if end {break;}
                }
            }
        }
    }
}
fn transport_error(e: reqwest::Error) -> String {
    if e.is_timeout() {
        "This operation was aborted"
    } else {
        "fetch failed"
    }
    .to_owned()
}
fn parse_line(remote: bool, raw: &[u8]) -> ProviderResult<(Option<String>, bool)> {
    let line = std::str::from_utf8(raw).unwrap_or_default().trim();
    let payload = if remote {
        let Some(data) = line.strip_prefix("data:") else {
            return Ok((None, false));
        };
        if data.trim() == "[DONE]" {
            return Ok((None, true));
        }
        data.trim()
    } else {
        line
    };
    let Ok(frame) = serde_json::from_str::<Value>(payload) else {
        return Ok((None, false));
    };
    if !frame["error"].is_null() {
        return Err("Provider trả lỗi khi truyền nội dung".into());
    }
    let (content, done) = if remote {
        (&frame["choices"][0]["delta"]["content"], false)
    } else {
        (&frame["message"]["content"], frame["done"] == true)
    };
    Ok((
        content
            .as_str()
            .filter(|s| !s.is_empty())
            .map(str::to_owned),
        done,
    ))
}
async fn check_provider(State(app): State<App>, headers: HeaderMap) -> Result {
    authorize(&app, &headers, true, true).await?;
    let provider = with_db(app, |db| Provider::read(db)).await?;
    ok(provider
        .models()
        .await
        .unwrap_or_else(|error| json!({"ok":false,"models":[],"error":error})))
}

fn fake_reply(prompt: &str) -> String {
    let after = |key: &str| prompt.split(key).nth(1);
    if let Some(body) = after("[ACTION:summarize]") {
        let re = regex::Regex::new(r"\[NOTE:[^\]]*\]").unwrap();
        let stripped = re.replace_all(body, "");
        let line = stripped.trim().split('\n').next().unwrap_or_default();
        return format!("Tóm tắt: {}", cut(default_to(line, "ghi chú trống"), 200));
    }
    if prompt.contains("[ACTION:spellcheck]") {
        return "Chính tả: không phát hiện lỗi chính tả trong đoạn văn bản đã gửi.".into();
    }
    for (tag, prefix) in [
        ("[ACTION:rewrite]", ""),
        ("[ACTION:translate:en]", "[EN] "),
        ("[ACTION:translate:vi]", "[VI] "),
    ] {
        if let Some(body) = after(tag) {
            return format!("{prefix}{}", cut(body.trim(), 500));
        }
    }
    if let Some(body) = after("[ACTION:checklist]") {
        let result = body
            .trim()
            .split('\n')
            .filter(|line| !line.is_empty())
            .take(5)
            .map(|line| {
                format!(
                    "- [ ] {}",
                    line.strip_prefix(['-', '*'])
                        .map(str::trim_start)
                        .unwrap_or(line)
                )
            })
            .collect::<Vec<_>>();
        return if result.is_empty() {
            "- [ ] Việc cần làm".into()
        } else {
            result.join("\n")
        };
    }
    if let Some(body) = after("[ACTION:log]") {
        let found = body
            .split('\n')
            .find(|line| {
                let line = line.to_ascii_lowercase();
                ["error", "fail", "exception", "timeout"]
                    .iter()
                    .any(|k| line.contains(k))
            })
            .unwrap_or("không thấy dòng lỗi rõ ràng");
        return format!(
            "Phân tích log: phát hiện vấn đề ở dòng: \"{}\". Gợi ý: kiểm tra lại dòng này và các dòng xung quanh.",
            cut(found.trim(), 200)
        );
    }
    if let Some(body) = after("[ACTION:compose]") {
        return format!(
            "# Nội dung được tạo\n\n{}\n\n- [ ] Hoàn thiện thông tin\n- [ ] Kiểm tra và xác nhận",
            body.trim()
        );
    }
    if let Some((_, sources)) = prompt.split_once("[SOURCES]")
        && let Some((names, _)) = sources.split_once("[/SOURCES]")
    {
        let names = names
            .split('\n')
            .filter_map(|l| l.split_once("Nguồn: ").map(|(_, s)| s.trim()))
            .filter(|s| !s.is_empty())
            .collect::<Vec<_>>();
        return if names.is_empty() {
            "Không tìm thấy ghi chú liên quan trong kho ghi chú của bạn.".into()
        } else {
            format!(
                "Dựa trên các ghi chú của bạn ({}): nội dung liên quan đã được tổng hợp từ {} nguồn.",
                names.join(", "),
                names.len()
            )
        };
    }
    format!("Đã nhận: {}", cut(prompt, 120))
}

fn note(c: &Connection, uid: i64, nid: i64) -> Result<Option<Value>> {
    Ok(one(
        c,
        "SELECT id,title,content FROM notes WHERE id=? AND user_id=?",
        [nid, uid],
    )?)
}

fn action_messages(c: &Connection, uid: i64, b: &Value) -> Result<(Value, usize)> {
    let action = text(&b["action"]);
    let note_id = id(&b["noteId"]);
    let mut title = String::new();
    let content = match action {
        "log" => {
            let s = cut(text(&b["text"]), 20_000);
            if s.trim().is_empty() {
                return Err(err(400, "chưa có log để phân tích"));
            }
            s.to_owned()
        }
        "compose" => {
            let s = cut(text(&b["text"]).trim(), 8_000);
            if s.is_empty() {
                return Err(err(400, "chưa có mô tả nội dung cần tạo"));
            }
            s.to_owned()
        }
        "summarize" | "spellcheck" | "rewrite" | "translate" | "checklist" => {
            let note = note(c, uid, note_id)?.ok_or_else(missing)?;
            title = text(&note["title"]).to_owned();
            let s = b["text"]
                .as_str()
                .map(|s| cut(s, 50_000))
                .unwrap_or_else(|| text(&note["content"]));
            if s.trim().is_empty() && action != "translate" {
                return Err(err(400, "ghi chú trống"));
            }
            s.to_owned()
        }
        _ => return Err(err(400, "action không hợp lệ")),
    };
    let prompt = match action {
        "summarize" => format!(
            "Tóm tắt ngắn gọn ghi chú sau bằng tiếng Việt, giữ lại ý chính và các dữ kiện quan trọng. Trả lời bằng Markdown.\n\n[ACTION:summarize]\n[NOTE:{title}]\n{content}"
        ),
        "spellcheck" => format!(
            "Kiểm tra chính tả và ngữ pháp đoạn văn sau (tiếng Việt), liệt kê lỗi và bản sửa. Không thay đổi ý nghĩa.\n\n[ACTION:spellcheck]\n{content}"
        ),
        "rewrite" => format!(
            "Viết lại đoạn văn sau cho mạch lạc, rõ ràng hơn, giữ nguyên ý và giọng điệu. Trả về chỉ bản viết lại.\n\n[ACTION:rewrite]\n{content}"
        ),
        "translate" => {
            let (language, tag) = if default_to(text(&b["targetLang"]), "en") == "en" {
                ("tiếng Anh", "en")
            } else {
                ("tiếng Việt", "vi")
            };
            format!(
                "Dịch đoạn văn sau sang {language}, giữ nguyên định dạng Markdown.\n\n[ACTION:translate:{tag}]\n{content}"
            )
        }
        "checklist" => format!(
            "Trích xuất các việc cần làm từ ghi chú sau thành checklist Markdown (mỗi dòng \"- [ ] ...\").\n\n[ACTION:checklist]\n[NOTE:{title}]\n{content}"
        ),
        "log" => format!(
            "Phân tích log sau, tóm tắt lỗi chính và gợi ý khắc phục, bằng tiếng Việt.\n\n[ACTION:log]\n{content}"
        ),
        "compose" => format!(
            "Tạo nội dung Markdown hoàn chỉnh theo mô tả sau. Nếu người dùng yêu cầu biểu mẫu, hãy tạo cấu trúc rõ ràng với tiêu đề, trường điền, bảng hoặc checklist phù hợp. Không giải thích quá trình; chỉ trả về nội dung cuối cùng để chèn vào ghi chú.\n\n[ACTION:compose]\n{content}"
        ),
        _ => return Err(err(400, "action không hợp lệ")),
    };
    Ok((
        json!([{"role":"system","content":RUN_SYSTEM},{"role":"user","content":prompt}]),
        content.encode_utf16().count(),
    ))
}
fn ai_error(s: String) -> Error {
    err(502, &format!("AI lỗi: {}", cut(&s, 300)))
}

async fn run(
    State(app): State<App>,
    Extension(limits): Extension<Limits>,
    headers: HeaderMap,
    input: Bytes,
) -> Result {
    let uid = authorize(&app, &headers, true, false).await?.uid;
    let b = body(&input)?;
    let (provider, messages, len) = with_db(app, move |db| {
        limits.check(uid, false)?;
        let (messages, len) = action_messages(&db.conn, uid, &b)?;
        let provider = Provider::read(db)?;
        limits.check(uid, true)?;
        Ok((provider, messages, len))
    })
    .await?;
    let result = provider.reply(&messages).await.map_err(ai_error)?;
    ok(
        json!({"ok":true,"result":result,"provider":provider.name(),"providerLabel":provider.label(),
        "remote":provider.remote(),"model":provider.model(),"charsSent":len}),
    )
}

fn sources(c: &Connection, uid: i64, b: &Value, message: &str) -> Result<Vec<Value>> {
    let mode = text(&b["mode"]);
    if mode == "current" && id(&b["noteId"]) != 0 {
        return Ok(note(c, uid, id(&b["noteId"]))?.into_iter().collect());
    }
    if mode == "selected"
        && let Some(ids) = b["noteIds"].as_array()
    {
        let mut out = Vec::new();
        for requested in ids.iter().take(10) {
            if let Some(n) = note(c, uid, id(requested))? {
                out.push(n);
            }
        }
        return Ok(out);
    }
    // RAG uses exact terms joined by OR and rank, not the notes prefix/AND query.
    let terms = message
        .replace(['"', '*'], " ")
        .split_whitespace()
        .map(|term| format!("\"{term}\""))
        .collect::<Vec<_>>();
    if terms.is_empty() {
        return Ok(vec![]);
    }
    Ok(all(
        c,
        "SELECT n.id,n.title,n.content FROM notes n JOIN notes_fts f ON f.rowid=n.id
          WHERE notes_fts MATCH ? AND n.deleted_at IS NULL AND n.user_id=? ORDER BY rank LIMIT 5",
        params![terms.join(" OR "), uid],
    )
    .unwrap_or_default())
}

struct Chat {
    uid: i64,
    chat_id: i64,
    messages: Value,
    sources: Value,
    provider: Provider,
}
impl Chat {
    fn start(db: &mut Database, uid: i64, b: &Value, limits: &Limits) -> Result<Self> {
        limits.check(uid, false)?;
        let message = cut(text(&b["message"]).trim(), 4000);
        if message.is_empty() {
            return Err(err(400, "chưa có câu hỏi"));
        }
        let notes = sources(&db.conn, uid, b, message)?;
        let context = if notes.is_empty() {
            "(không tìm thấy ghi chú liên quan)".to_owned()
        } else {
            notes
                .iter()
                .map(|n| {
                    format!(
                        "Nguồn: {}\n{}",
                        text(&n["title"]),
                        cut(text(&n["content"]), 2000)
                    )
                })
                .collect::<Vec<_>>()
                .join("\n---\n")
        };
        let prompt = format!("[SOURCES]\n{context}\n[/SOURCES]\n\nCâu hỏi: {message}");
        let messages =
            json!([{"role":"system","content":CHAT_SYSTEM},{"role":"user","content":prompt}]);
        let sources = Value::Array(
            notes
                .iter()
                .map(|n| json!({"id":n["id"],"title":n["title"]}))
                .collect(),
        );
        let provider = Provider::read(db)?;
        limits.check(uid, true)?;
        let tx = db.conn.transaction()?;
        let mut chat_id = id(&b["chatId"]);
        if chat_id != 0 {
            if one(
                &tx,
                "SELECT id FROM ai_chats WHERE id=? AND user_id=?",
                [chat_id, uid],
            )?
            .is_none()
            {
                return Err(err(404, "chat not found"));
            }
        } else {
            tx.execute(
                "INSERT INTO ai_chats(user_id,title) VALUES(?,?)",
                params![uid, cut(message, 60)],
            )?;
            chat_id = tx.last_insert_rowid();
        }
        tx.execute(
            "INSERT INTO ai_messages(chat_id,role,content) VALUES(?,'user',?)",
            params![chat_id, message],
        )?;
        tx.execute(
            "UPDATE ai_chats SET updated_at=datetime('now') WHERE id=?",
            [chat_id],
        )?;
        tx.commit()?;
        Ok(Self {
            uid,
            chat_id,
            messages,
            sources,
            provider,
        })
    }
    async fn save(&self, app: App, reply: String) -> Result<()> {
        let uid = self.uid;
        let cid = self.chat_id;
        let meta = self.sources.to_string();
        with_db(app,move|db|{
            let tx=db.conn.transaction()?;
            // Re-check ownership because a user may delete the chat while streaming.
            if tx.execute("UPDATE ai_chats SET updated_at=datetime('now') WHERE id=? AND user_id=?",[cid,uid])?!=1 {
                return Err(err(404,"chat not found"));
            }
            tx.execute("INSERT INTO ai_messages(chat_id,role,content,sources_json) VALUES(?,'assistant',?,?)",
                       params![cid,reply,meta])?;
            tx.commit()?;
            Ok(())
        }).await
    }
    fn stream(self, app: App) -> Response {
        let stream = async_stream::stream! {
            let deltas=self.provider.deltas(&self.messages);
            futures_util::pin_mut!(deltas);
            let mut full=String::new();
            while let Some(item)=deltas.next().await {
                match item {
                    Ok(delta)=>{
                        full.push_str(&delta);
                        yield event(json!({"delta":delta}));
                    },
                    Err(error)=>{
                        yield event(ai_error(error).1);
                        return;
                    }
                }
            }
            if self.save(app,full).await.is_err() {
                yield event(json!({"error":"AI lỗi: không thể lưu câu trả lời"}));
                return;
            }
            yield event(json!({"done":true,"chatId":self.chat_id,"sources":self.sources,
                   "provider":self.provider.name(),"remote":self.provider.remote()}));
        };
        (
            [
                ("content-type", "text/event-stream"),
                ("cache-control", "no-cache"),
                ("connection", "keep-alive"),
            ],
            Body::from_stream(stream),
        )
            .into_response()
    }
}

fn event(v: Value) -> std::result::Result<String, Infallible> {
    Ok(format!("data: {v}\n\n"))
}

async fn chat(
    State(app): State<App>,
    Extension(limits): Extension<Limits>,
    headers: HeaderMap,
    input: Bytes,
) -> Result {
    let uid = authorize(&app, &headers, true, false).await?.uid;
    let b = body(&input)?;
    let stream = b["stream"] == true;
    let chat = with_db(app.clone(), move |db| Chat::start(db, uid, &b, &limits)).await?;
    if stream {
        return Ok(chat.stream(app));
    }
    let provider = &chat.provider;
    let reply = provider.reply(&chat.messages).await.map_err(ai_error)?;
    chat.save(app, reply.clone()).await?;
    ok(
        json!({"ok":true,"chatId":chat.chat_id,"reply":reply,"sources":chat.sources,
              "provider":provider.name(),"providerLabel":provider.label(),"remote":provider.remote(),"model":provider.model()}),
    )
}
async fn chats(State(app): State<App>, headers: HeaderMap) -> Result {
    let uid = authorize(&app, &headers, false, false).await?.uid;
    with_db(app,move|db|{
        ok(Value::Array(all(&db.conn,"SELECT id,title,created_at,updated_at FROM ai_chats WHERE user_id=? ORDER BY updated_at DESC LIMIT 50",[uid])?))
    }).await
}
async fn chat_detail(State(app): State<App>, headers: HeaderMap, Path(id): Path<String>) -> Result {
    let uid = authorize(&app, &headers, false, false).await?.uid;
    let cid = id.parse::<i64>().unwrap_or_default();
    with_db(app,move|db|{
        let mut chat=one(&db.conn,"SELECT * FROM ai_chats WHERE id=? AND user_id=?",[cid,uid])?.ok_or_else(missing)?;
        let mut messages=all(&db.conn,"SELECT id,role,content,sources_json,created_at FROM ai_messages WHERE chat_id=? ORDER BY id ASC",[cid])?;
        for m in &mut messages {
            m["sources"]=serde_json::from_str(text(&m["sources_json"])).unwrap_or(json!([]));
        }
        chat["messages"]=Value::Array(messages);
        ok(chat)
    }).await
}
async fn delete_chat(State(app): State<App>, headers: HeaderMap, Path(id): Path<String>) -> Result {
    let uid = authorize(&app, &headers, true, false).await?.uid;
    let cid = id.parse::<i64>().unwrap_or_default();
    with_db(app, move |db| {
        db.conn
            .execute("DELETE FROM ai_chats WHERE id=? AND user_id=?", [cid, uid])?;
        done()
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::body::to_bytes;
    use std::net::{Ipv4Addr, SocketAddr};

    fn fixture() -> (tempfile::TempDir, Database) {
        let dir = tempfile::tempdir().unwrap();
        let db = Database::open(dir.path().to_owned(), dir.path().join("test.db")).unwrap();
        db.conn
            .execute_batch(
                "
        INSERT INTO users (id,username,password_hash) VALUES(1,'one','none'),(2,'two','none');
        INSERT INTO notes(id,user_id,title,content,deleted_at) VALUES
            (1,1,'Mây','Vườn xanh',NULL),
            (2,2,'Foreign','Vườn xanh',NULL),
            (3,1,'Deleted','Vườn xanh',datetime('now'));",
            )
            .unwrap();
        db::set(&db.conn, "ai_provider", "fake").unwrap();
        (dir, db)
    }

    #[test]
    fn limiter_is_per_user_and_window_expires() {
        let limits = Limits::default();
        for _ in 0..20 {
            limits.check(4, true).unwrap();
        }
        assert_eq!(limits.check(4, true).unwrap_err().0, 429);
        limits.check(5, true).unwrap();
        limits.0.lock().unwrap().get_mut(&4).unwrap().1 = Instant::now();
        limits.check(4, true).unwrap();
    }

    #[test]
    fn action_ownership_draft_and_fake_responses() {
        let (_tmp, db) = fixture();
        let action = |b: Value| action_messages(&db.conn, 1, &b);
        assert_eq!(
            action(json!({"action":"rewrite","noteId":2,"text":"foreign"}))
                .unwrap_err()
                .0,
            404
        );
        for (kind, expected) in [
            ("summarize", "Tóm tắt: Vườn xanh"),
            ("spellcheck", "Chính tả:"),
            ("rewrite", "Vườn xanh"),
            ("translate", "[EN] Vườn xanh"),
            ("checklist", "- [ ] [NOTE:Mây]\n- [ ] Vườn xanh"),
            ("log", "Phân tích log:"),
            ("compose", "# Nội dung được tạo"),
        ] {
            let (messages, _) =
                action(json!({"action":kind,"noteId":1,"text":"Vườn xanh"})).unwrap();
            assert!(fake_reply(text(&messages[1]["content"])).starts_with(expected));
        }
        let (m, len) = action(json!({"action":"rewrite","noteId":1,"text":"Bản nháp 🗒"})).unwrap();
        assert_eq!(len, "Bản nháp 🗒".encode_utf16().count());
        assert_eq!(fake_reply(text(&m[1]["content"])), "Bản nháp 🗒");
        assert_eq!(cut("á🎉", 2), "á");
    }

    #[tokio::test]
    async fn scoped_rag_stream_matches_persisted_reply() {
        let (_tmp, mut db) = fixture();
        for b in [
            json!({"mode":"search"}),
            json!({"mode":"selected","noteIds":[2,1]}),
        ] {
            let found = sources(&db.conn, 1, &b, "Vườn nomatch").unwrap();
            assert_eq!(found.len(), 1);
            assert_eq!(found[0]["id"], 1);
        }
        let limits = Limits::default();
        let chat = Chat::start(&mut db, 1, &json!({"message":"Vườn xanh"}), &limits).unwrap();
        let cid = chat.chat_id;
        assert!(matches!(
            Chat::start(
                &mut db,
                2,
                &json!({"message":"other","chatId":cid}),
                &limits
            ),
            Err(Error(404, _))
        ));
        let app = Arc::new(Mutex::new(db));
        let reply = chat.stream(app.clone());
        assert_eq!(reply.headers()["content-type"], "text/event-stream");
        assert_eq!(reply.headers()["cache-control"], "no-cache");
        let raw = to_bytes(reply.into_body(), 8192).await.unwrap();
        let events: Vec<Value> = std::str::from_utf8(&raw)
            .unwrap()
            .lines()
            .filter_map(|line| line.strip_prefix("data: "))
            .map(|v| serde_json::from_str(v).unwrap())
            .collect();
        assert_eq!(events.len(), 3);
        assert_eq!(
            events[2],
            json!({"done":true,"chatId":cid,"sources":[{"id":1,"title":"Mây"}],"provider":"fake","remote":false})
        );
        let db = app.lock().await;
        let persisted = all(
            &db.conn,
            "SELECT role,content,sources_json FROM ai_messages WHERE chat_id=? ORDER BY id",
            [cid],
        )
        .unwrap();
        assert_eq!(persisted.len(), 2);
        assert_eq!(
            persisted[1]["content"],
            format!("{}{}", text(&events[0]["delta"]), text(&events[1]["delta"]))
        );
        assert_eq!(
            persisted[1]["sources_json"],
            events[2]["sources"].to_string()
        );
    }

    #[tokio::test]
    async fn local_provider_fixtures_cover_chunked_sse_ndjson_and_sanitized_errors() {
        let mock = Router::new()
            .route(
                "/api/tags",
                get(|| async { Json(json!({"models":[{"name":"local-only"}]})) }),
            )
            .route(
                "/models",
                get(|| async { Json(json!({"data":[{"id":"compat-only"}]})) }),
            )
            .route("/api/chat", post(mock_chat))
            .route("/chat/completions", post(mock_chat));
        let listener = tokio::net::TcpListener::bind(SocketAddr::from((Ipv4Addr::LOCALHOST, 0)))
            .await
            .unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let server = tokio::spawn(async move { axum::serve(listener, mock).await.unwrap() });
        let messages = json!([{"role":"user","content":"synthetic"}]);
        for provider in [
            Provider::Ollama {
                base: base.clone(),
                model: "local-only".into(),
            },
            Provider::OpenAi {
                base: base.clone(),
                model: "compat-only".into(),
                key: "test-key".into(),
            },
        ] {
            assert_eq!(
                provider.models().await.unwrap()["models"][0],
                provider.model()
            );
            assert_eq!(provider.reply(&messages).await.unwrap(), "Chào!");
            let stream = provider.deltas(&messages);
            futures_util::pin_mut!(stream);
            assert_eq!(stream.next().await.unwrap().unwrap(), "Chào");
            assert_eq!(stream.next().await.unwrap().unwrap(), "!");
            assert!(stream.next().await.is_none());
        }
        let bad = Provider::OpenAi {
            base,
            model: "unavailable".into(),
            key: "test-key".into(),
        };
        assert_eq!(
            bad.reply(&messages).await.unwrap_err(),
            "Provider trả lỗi HTTP 503"
        );
        server.abort();
    }
    async fn mock_chat(headers: HeaderMap, Json(body): Json<Value>) -> Response {
        let remote = body["model"] != "local-only";
        if remote {
            assert_eq!(headers["authorization"], "Bearer test-key");
        }
        if body["model"] == "unavailable" {
            return (
                StatusCode::SERVICE_UNAVAILABLE,
                "test-key must not be reflected",
            )
                .into_response();
        }
        if body["stream"] != true {
            return Json(if remote {
                json!({"choices":[{"message":{"content":"Chào!"}}]})
            } else {
                json!({"message":{"content":"Chào!"}})
            })
            .into_response();
        }
        let text = if remote {
            "data: {\"choices\":[{\"delta\":{\"content\":\"Chào\"}}]}\r\n\r\ndata: {\"choices\":[{\"delta\":{\"content\":\"!\"}}]}\n\ndata: [DONE]\n\n"
        } else {
            "{\"message\":{\"content\":\"Chào\"}}\n{\"message\":{\"content\":\"!\"},\"done\":true}"
        };
        let split = text.find('à').unwrap() + 1;
        let parts = [&text.as_bytes()[..split], &text.as_bytes()[split..]];
        Body::from_stream(futures_util::stream::iter(
            parts.into_iter().map(Ok::<_, Infallible>),
        ))
        .into_response()
    }

    #[tokio::test]
    async fn authenticated_http_flow_keeps_config_private_and_chats_scoped() {
        let (_tmp, db) = fixture();
        for uid in [1, 2] {
            db.conn.execute("INSERT INTO sessions(user_id,token_hash,csrf_token,expires_at) VALUES(?,?,?,datetime('now','+1 hour'))",params![uid,sha256(format!("synthetic-session-{uid}")),"synthetic-csrf"]).unwrap();
        }
        let app = Arc::new(Mutex::new(db));
        let router = routes().with_state(app.clone());
        let listener = tokio::net::TcpListener::bind((Ipv4Addr::LOCALHOST, 0))
            .await
            .unwrap();
        let base = format!("http://{}/api/ai", listener.local_addr().unwrap());
        let server = tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });
        let client = reqwest::Client::builder().no_proxy().build().unwrap();
        let req = |method: Method, path: &str, uid: i64| {
            client
                .request(method, format!("{base}/{path}"))
                .header("cookie", format!("hn_session=synthetic-session-{uid}"))
                .header("x-csrf-token", "synthetic-csrf")
        };
        let cfg = json!({"provider":"fake","openaiKey":"synthetic-api-key"});
        let r = req(Method::POST, "config", 1)
            .json(&cfg)
            .send()
            .await
            .unwrap();
        assert!(r.status().is_success());
        let saved = r.json::<Value>().await.unwrap();
        assert_eq!(saved["openaiKeySet"], true);
        assert!(!saved.to_string().contains("synthetic-api-key"));
        let enc = db::get(&app.lock().await.conn, "ai_openai_key_enc").unwrap();
        assert!(enc.starts_with("sk1:"));
        assert_eq!(
            crypto::open_text(&app.lock().await.dir, &enc).unwrap(),
            "synthetic-api-key"
        );
        let public = req(Method::GET, "config", 2)
            .send()
            .await
            .unwrap()
            .json::<Value>()
            .await
            .unwrap();
        assert_eq!(public["isAdmin"], false);
        assert_eq!(public["openaiKeySet"], true);
        assert!(!public.to_string().contains("synthetic-api-key"));
        let test = req(Method::POST, "test", 1)
            .send()
            .await
            .unwrap()
            .json::<Value>()
            .await
            .unwrap();
        assert_eq!(test["ok"], true);

        let run = req(Method::POST, "run", 1)
            .json(&json!({"noteId":1,"action":"summarize"}))
            .send()
            .await
            .unwrap()
            .json::<Value>()
            .await
            .unwrap();
        assert_eq!(run["result"], "Tóm tắt: Vườn xanh");
        let current = req(Method::POST, "chat", 1)
            .json(&json!({"noteId":1,"mode":"current","message":"Nguồn?"}))
            .send()
            .await
            .unwrap()
            .json::<Value>()
            .await
            .unwrap();
        assert_eq!(current["sources"], json!([{"id":1,"title":"Mây"}]));
        let cid = current["chatId"].as_i64().unwrap();
        let path = format!("chats/{cid}");
        let stream = req(Method::POST, "chat", 1)
            .json(&json!({"chatId":cid,"message":"xanh","stream":true}))
            .send()
            .await
            .unwrap();
        assert_eq!(stream.headers()["content-type"], "text/event-stream");
        assert!(stream.text().await.unwrap().contains("\"done\":true"));
        let history = req(Method::GET, &path, 1)
            .send()
            .await
            .unwrap()
            .json::<Value>()
            .await
            .unwrap();
        assert_eq!(history["messages"].as_array().unwrap().len(), 4);
        assert_eq!(history["messages"][3]["sources"], current["sources"]);
        assert_eq!(
            req(Method::GET, "chats", 2)
                .send()
                .await
                .unwrap()
                .json::<Value>()
                .await
                .unwrap(),
            json!([])
        );
        assert!(
            req(Method::DELETE, &path, 1)
                .send()
                .await
                .unwrap()
                .status()
                .is_success()
        );
        assert_eq!(
            req(Method::GET, &path, 1).send().await.unwrap().status(),
            StatusCode::NOT_FOUND
        );
        let cleared = req(Method::POST, "config", 1)
            .json(&json!({"provider":"fake","clearKey":true}))
            .send()
            .await
            .unwrap()
            .json::<Value>()
            .await
            .unwrap();
        assert_eq!(cleared["openaiKeySet"], false);
        server.abort();
    }
}
