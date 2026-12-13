use super::*;
use crypto::{password_hash, random, token, verify};
use rusqlite::TransactionBehavior::Immediate;
use std::time::{Duration, Instant};

#[derive(Default)]
pub struct Limits(HashMap<String, (u32, Instant)>);
impl Limits {
    pub fn prune(&mut self) {
        let now = Instant::now();
        self.0.retain(|_, (_, until)| *until > now);
    }
    fn check(&mut self, key: &str, step: bool) -> Result<()> {
        if let Some(&(n, until)) = self.0.get(key) {
            if until <= Instant::now() {
                self.0.remove(key);
            } else if n >= 5 {
                return Err(err(
                    429,
                    if step {
                        "too many 2fa attempts, try again in 5 minutes"
                    } else {
                        "too many attempts, try again in 5 minutes"
                    },
                ));
            }
        }
        Ok(())
    }
    fn fail(&mut self, key: String) {
        let until = Instant::now() + Duration::from_secs(300);
        let state = self.0.entry(key).or_insert((0, until));
        state.0 += 1;
        state.1 = until;
    }
}
pub(crate) fn cookie(mut response: Response, token: &str) -> Result {
    let secure = if env::var("COOKIE_SECURE").as_deref() == Ok("1") {
        "; Secure"
    } else {
        ""
    };
    let age = if token.is_empty() { 0 } else { 604800 };
    let value =
        format!("hn_session={token}; HttpOnly; Path=/; Max-Age={age}; SameSite=Lax{secure}");
    response.headers_mut().insert(
        "set-cookie",
        HeaderValue::from_str(&value).map_err(|_| internal())?,
    );
    Ok(response)
}
fn session(c: &Connection, r: &Call, u: &Value, mut body: Value) -> Result {
    let token = token();
    let csrf = hex::encode(random::<16>());
    let uid = int(&u["id"]);
    let agent = r.header("user-agent");
    c.execute(
        "INSERT INTO sessions(user_id,token_hash,csrf_token,expires_at,user_agent)
    VALUES(?,?,?,strftime('%Y-%m-%dT%H:%M:%fZ','now','+7 days'),NULLIF(?,''))",
        params![uid, sha256(&token), csrf, agent],
    )?;
    let admin = c.query_row("SELECT min(id)=? FROM users", [uid], |r| {
        r.get::<_, bool>(0)
    })?;
    body["user"] = json!({"id":uid,"username":u["username"],"isAdmin":admin});
    sync::identify(c, r, uid, &mut body["user"])?;
    body["csrfToken"] = Value::from(csrf);
    cookie(send(200, body), &token)
}
pub fn setup(db: &mut Database, r: &Call) -> Result {
    let user = text(&r.body["username"]).trim();
    let pass = text(&r.body["password"]);
    if user.encode_utf16().count() < 3 || pass.encode_utf16().count() < 8 {
        return Err(err(400, "username >=3 chars, password >=8 chars required"));
    }
    let tx = db.conn.transaction_with_behavior(Immediate)?;
    if tx.query_row("SELECT EXISTS(SELECT 1 FROM users)", [], |r| {
        r.get::<_, bool>(0)
    })? {
        return Err(err(409, "setup already done"));
    }
    let hash = password_hash(pass)?;
    tx.execute(
        "INSERT INTO users(username,password_hash) VALUES(?,?)",
        params![user, hash],
    )?;
    tx.commit()?;
    done()
}
pub fn login(db: &mut Database, r: &Call) -> Result {
    let user = text(&r.body["username"]);
    let pass = text(&r.body["password"]);
    let key = sha256(format!("login:{}:{user}", r.ip));
    db.limits.check(&key, false)?;
    let c = &db.conn;
    let Some(u) = one(c, "SELECT * FROM users WHERE username=?", [user])?
        .filter(|u| verify(pass, text(&u["password_hash"])))
    else {
        db.limits.fail(key);
        return Err(err(401, "invalid credentials"));
    };
    db.limits.0.remove(&key);
    let uid = int(&u["id"]);
    if text(&u["password_hash"]).starts_with("scrypt:") {
        c.execute(
            "UPDATE users SET password_hash=? WHERE id=?",
            params![password_hash(pass)?, uid],
        )?;
    }
    if int(&u["totp_enabled"]) != 0 {
        return ok(json!({"ok":true,"needs2fa":true,"challenge":totp::challenge(c,uid,"login")?}));
    }
    if db::get(c, "require_2fa")? == "1" {
        return ok(
            json!({"ok":true,"needsSetup2fa":true,"challenge":totp::challenge(c,uid,"enforce")?}),
        );
    }
    session(c, r, &u, json!({"ok":true}))
}
pub fn second(db: &mut Database, r: &Call) -> Result {
    let tx = db.conn.transaction_with_behavior(Immediate)?;
    let u = totp::challenged(&tx, text(&r.body["challenge"]), "login")?;
    let id = int(&u["challenge_id"]);
    if int(&u["totp_enabled"]) == 0 || u["totp_secret"].is_null() {
        totp::consume(&tx, id)?;
        tx.commit()?;
        return Err(err(401, "invalid challenge"));
    }
    let key = sha256(format!("2fa:{}:{}", r.ip, text(&u["username"])));
    db.limits.check(&key, true)?;
    if !totp::proof(&tx, &db.dir, &u, text(&r.body["code"]))? {
        db.limits.fail(key);
        tx.execute(
            "UPDATE totp_challenges SET attempts=attempts+1,used=attempts+1>=5 WHERE id=?",
            [id],
        )?;
        tx.commit()?;
        return Err(err(401, "invalid 2fa code"));
    }
    db.limits.0.remove(&key);
    totp::consume(&tx, id)?;
    let response = session(&tx, r, &u, json!({"ok":true}))?;
    tx.commit()?;
    Ok(response)
}
fn get_user(c: &Connection, id: i64) -> Result<Value> {
    one(c, "SELECT * FROM users WHERE id=?", [id])?.ok_or_else(|| err(401, "unauthorized"))
}
pub fn enroll(db: &mut Database, r: &Call) -> Result {
    let tx = db.conn.transaction_with_behavior(Immediate)?;
    let (u, sid) = match r.session(&tx) {
        Ok(ref user) => (get_user(&tx, user.uid)?, Some(user.sid)),
        Err(Error(401, _)) => {
            let unauthorized = err(401, "unauthorized");
            let u = totp::challenged(&tx, r.header("x-setup-challenge"), "enforce")
                .map_err(|_| err(401, "unauthorized"))?;
            if db::get(&tx, "require_2fa")? != "1" || int(&u["totp_enabled"]) != 0 {
                return Err(unauthorized);
            }
            (u, None)
        }
        Err(e) => return Err(e),
    };
    if r.path.ends_with("/start") {
        let response = totp::start(&tx, &db.dir, &u)?;
        tx.commit()?;
        return Ok(response);
    }
    let pending = u["totp_pending_secret"]
        .as_str()
        .ok_or_else(|| err(400, "setup not started"))?;
    let step = totp::step(&db.dir, pending, text(&r.body["code"]), None)?
        .ok_or_else(|| err(401, "invalid totp code"))?;
    let uid = int(&u["id"]);
    tx.execute("UPDATE users SET totp_secret=totp_pending_secret,totp_pending_secret=NULL,totp_enabled=1,totp_last_step=? WHERE id=?",params![step,uid])?;
    let result = json!({"ok":true,"recoveryCodes":totp::codes(&tx,uid)?});
    let response = if let Some(sid) = sid {
        tx.execute("DELETE FROM sessions WHERE user_id=? AND id<>?", [uid, sid])?;
        send(200, result)
    } else {
        totp::consume(&tx, int(&u["challenge_id"]))?;
        session(&tx, r, &u, result)?
    };
    tx.commit()?;
    Ok(response)
}
pub fn account(db: &mut Database, r: &Call, user: &Session) -> Result {
    let c = &db.conn;
    let uid = user.uid;
    match r.path.as_str() {
        "/api/logout" | "/api/logout-all" => {
            if r.path.ends_with("-all") {
                c.execute("DELETE FROM sessions WHERE user_id=?", [uid])?;
            } else {
                c.execute("DELETE FROM sessions WHERE id=?", [user.sid])?;
            }
            return cookie(done()?, "");
        }
        "/api/sessions" => {
            return ok(Value::Array(all(
                c,
                "SELECT id,created_at,expires_at,user_agent FROM sessions WHERE user_id=? ORDER BY created_at DESC",
                [uid],
            )?));
        }
        "/api/admin/require-2fa" => {
            if !user.admin {
                return Err(err(403, "admin only"));
            }
            if r.method == Method::POST {
                db::set(
                    c,
                    "require_2fa",
                    if r.body["require2fa"] == true {
                        "1"
                    } else {
                        "0"
                    },
                )?;
            }
            return ok(json!({"require2fa":db::get(c,"require_2fa")?=="1"}));
        }
        "/api/2fa/status" => {
            return ok(
                json!({"enabled":int(&get_user(c,uid)?["totp_enabled"])!=0,"require2fa":db::get(c,"require_2fa")?=="1","isAdmin":user.admin}),
            );
        }
        _ => (),
    }
    let tx = db.conn.transaction_with_behavior(Immediate)?;
    let u = get_user(&tx, uid)?;
    let enabled = int(&u["totp_enabled"]) != 0;
    let change = r.path == "/api/change-password";
    let pass = text(
        &r.body[if change {
            "currentPassword"
        } else {
            "password"
        }],
    );
    let new = text(&r.body["newPassword"]);
    if change && new.encode_utf16().count() < 8 {
        return Err(err(400, "new password must be at least 8 chars"));
    }
    if !enabled && r.path.ends_with("/regenerate") {
        return Err(err(400, "2fa not enabled"));
    }
    if !verify(pass, text(&u["password_hash"])) {
        return Err(err(
            401,
            if change {
                "current password incorrect"
            } else {
                "reauthentication failed"
            },
        ));
    }
    if enabled && !totp::proof(&tx, &db.dir, &u, text(&r.body["code"]))? {
        return Err(err(
            401,
            if change {
                "2fa code required"
            } else {
                "reauthentication failed"
            },
        ));
    }
    let response = match r.path.as_str() {
        "/api/change-password" => {
            tx.execute(
                "UPDATE users SET password_hash=? WHERE id=?",
                params![password_hash(new)?, uid],
            )?;
            tx.execute(
                "DELETE FROM sessions WHERE user_id=? AND id<>?",
                [uid, user.sid],
            )?;
            done()?
        }
        "/api/2fa/disable" => {
            tx.execute("UPDATE users SET totp_secret=NULL,totp_pending_secret=NULL,totp_enabled=0,totp_last_step=NULL WHERE id=?",[uid])?;
            tx.execute("DELETE FROM recovery_codes WHERE user_id=?", [uid])?;
            tx.execute("DELETE FROM sessions WHERE user_id=?", [uid])?;
            cookie(send(200, json!({"ok":true,"loggedOut":true})), "")?
        }
        "/api/2fa/recovery/regenerate" => send(
            200,
            json!({"ok":true,"recoveryCodes":totp::codes(&tx,uid)?}),
        ),
        _ => return Err(missing()),
    };
    tx.commit()?;
    Ok(response)
}
