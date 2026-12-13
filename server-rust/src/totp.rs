//! Node-compatible TOTP enrollment, recovery and login challenges.
use super::*;
use crate::crypto::{encrypt, open_text, random, token};
use base64::{Engine, engine::general_purpose::STANDARD};
use data_encoding::BASE32_NOPAD;
use hmac::{Hmac, Mac};
use percent_encoding::{NON_ALPHANUMERIC, utf8_percent_encode};
use std::path::Path;
use subtle::ConstantTimeEq;
use time::OffsetDateTime;

pub fn migrate(c: &Connection, dir: &Path) -> Result<()> {
    let tx = c.unchecked_transaction()?;
    let users = all(
        &tx,
        "SELECT id,totp_secret,totp_pending_secret FROM users WHERE totp_secret IS NOT NULL OR totp_pending_secret IS NOT NULL",
        [],
    )?;
    for u in users {
        for col in ["totp_secret", "totp_pending_secret"] {
            if let Some(secret) = u[col].as_str() {
                if secret.starts_with("sk1:") {
                    open_text(dir, secret)?;
                } else {
                    let sealed = encrypt(dir, secret.as_bytes())?;
                    tx.execute(
                        &format!("UPDATE users SET {col}=? WHERE id=?"),
                        params![sealed, int(&u["id"])],
                    )?;
                }
            }
        }
    }
    db::set(&tx, "totp_secret_encryption", "sk1")?;
    tx.commit()?;
    Ok(())
}

pub fn challenge(c: &Connection, uid: i64, purpose: &str) -> Result<String> {
    let value = token();
    c.execute(
        "DELETE FROM totp_challenges WHERE user_id=? AND purpose=?",
        params![uid, purpose],
    )?;
    c.execute("INSERT INTO totp_challenges(user_id,challenge_hash,purpose,expires_at) VALUES(?,?,?,strftime('%Y-%m-%dT%H:%M:%fZ','now','+5 minutes'))",params![uid,sha256(&value),purpose])?;
    Ok(value)
}
pub fn challenged(c: &Connection, value: &str, purpose: &str) -> Result<Value> {
    one(c,"SELECT u.*,t.id AS challenge_id FROM totp_challenges t JOIN users u ON u.id=t.user_id
    WHERE t.challenge_hash=? AND t.purpose=? AND t.used=0 AND datetime(t.expires_at)>datetime('now')",[sha256(value),purpose.to_string()])?
    .ok_or_else(||err(401,"invalid or expired challenge"))
}
pub fn consume(c: &Connection, id: i64) -> Result<()> {
    c.execute("UPDATE totp_challenges SET used=1 WHERE id=?", [id])?;
    Ok(())
}
fn qr(user: &str, secret: &str) -> Result<String> {
    let name = utf8_percent_encode(user, NON_ALPHANUMERIC);
    let url = format!(
        "otpauth://totp/HomeNotes%20AI:{name}?issuer=HomeNotes%20AI&secret={secret}&algorithm=SHA1&digits=6&period=30"
    );
    let code = qrcode::QrCode::new(url).map_err(|_| err(400, "username too long"))?;
    let side = (code.width() + 8) * 5;
    let mut pixels = vec![255; side * side];
    for y in 0..code.width() {
        for x in 0..code.width() {
            if code[(x, y)] == qrcode::Color::Dark {
                for row in 0..5 {
                    let start = ((y + 4) * 5 + row) * side + (x + 4) * 5;
                    pixels[start..start + 5].fill(0);
                }
            }
        }
    }
    let mut buf = Vec::new();
    let encoder = png::Encoder::new(&mut buf, side as u32, side as u32);
    let mut png = encoder.write_header().map_err(|_| internal())?;
    png.write_image_data(&pixels).map_err(|_| internal())?;
    png.finish().map_err(|_| internal())?;
    Ok(format!("data:image/png;base64,{}", STANDARD.encode(buf)))
}
pub fn start(c: &Connection, dir: &Path, u: &Value) -> Result {
    let secret = BASE32_NOPAD.encode(&random::<20>());
    let image = qr(text(&u["username"]), &secret)?;
    c.execute(
        "UPDATE users SET totp_pending_secret=? WHERE id=?",
        params![encrypt(dir, secret.as_bytes())?, int(&u["id"])],
    )?;
    ok(json!({"secret":secret,"qrDataUrl":image}))
}
fn normalize(code: &str) -> String {
    code.chars()
        .filter(|c| *c != '-' && !c.is_whitespace())
        .collect::<String>()
        .to_ascii_uppercase()
}
pub fn step(dir: &Path, envelope: &str, code: &str, last: Option<i64>) -> Result<Option<i64>> {
    let clean = normalize(code);
    if clean.len() != 6 || envelope.is_empty() {
        return Ok(None);
    }
    let secret = open_text(dir, envelope)?;
    let Ok(bytes) = BASE32_NOPAD.decode(secret.trim_end_matches('=').as_bytes()) else {
        return Ok(None);
    };
    let current = OffsetDateTime::now_utc().unix_timestamp() / 30;
    for step in [current, current - 1, current + 1] {
        if last.is_some_and(|v| v >= step) {
            continue;
        }
        let mut mac = Hmac::<sha1::Sha1>::new_from_slice(&bytes).map_err(|_| internal())?;
        mac.update(&step.to_be_bytes());
        let raw = mac.finalize().into_bytes();
        let off = usize::from(raw[19] & 15);
        let val =
            u32::from_be_bytes(raw[off..off + 4].try_into().map_err(|_| internal())?) & 0x7fff_ffff;
        let expected = format!("{:06}", val % 1_000_000);
        if bool::from(clean.as_bytes().ct_eq(expected.as_bytes())) {
            return Ok(Some(step));
        }
    }
    Ok(None)
}
pub fn codes(c: &Connection, uid: i64) -> Result<Vec<String>> {
    const ALPHABET: &[u8] = b"ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    c.execute("DELETE FROM recovery_codes WHERE user_id=?", [uid])?;
    let mut codes = Vec::with_capacity(10);
    for _ in 0..10 {
        let raw: String = random::<12>()
            .into_iter()
            .map(|b| ALPHABET[(b % 32) as usize] as char)
            .collect();
        let code = format!("{}-{}-{}", &raw[..4], &raw[4..8], &raw[8..]);
        let salt = hex::encode(random::<16>());
        let hash = sha256(format!("{salt}:{raw}"));
        c.execute(
            "INSERT INTO recovery_codes(user_id,code_hash) VALUES(?,?)",
            params![uid, format!("sha256:{salt}:{hash}")],
        )?;
        codes.push(code);
    }
    Ok(codes)
}
pub fn proof(c: &Connection, dir: &Path, u: &Value, code: &str) -> Result<bool> {
    let uid = int(&u["id"]);
    if let Some(step) = step(
        dir,
        text(&u["totp_secret"]),
        code,
        u["totp_last_step"].as_i64(),
    )? {
        return Ok(c.execute("UPDATE users SET totp_last_step=?1 WHERE id=?2 AND (totp_last_step IS NULL OR totp_last_step<?1)",params![step,uid])?==1);
    }
    let clean = normalize(code);
    if clean.len() != 12 {
        return Ok(false);
    }
    for row in all(
        c,
        "SELECT id,code_hash FROM recovery_codes WHERE user_id=? AND used=0",
        [uid],
    )? {
        let parts: Vec<_> = text(&row["code_hash"]).split(':').collect();
        if let ["sha256", salt, hash] = parts.as_slice() {
            let digest = sha256(format!("{salt}:{clean}"));
            if bool::from(digest.as_bytes().ct_eq(hash.as_bytes())) {
                return Ok(c.execute(
                    "UPDATE recovery_codes SET used=1 WHERE id=? AND used=0",
                    [int(&row["id"])],
                )? == 1);
            }
        }
    }
    Ok(false)
}
