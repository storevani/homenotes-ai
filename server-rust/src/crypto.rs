//! Interoperable formats: sk1 (AES-256-GCM), PHC Argon2id, legacy scrypt.
use super::*;
use aes_gcm::{Aes256Gcm, KeyInit, Nonce, aead::Aead};
use argon2::{Argon2, PasswordHash, PasswordHasher, PasswordVerifier, password_hash::SaltString};
use base64::{Engine, engine::general_purpose::STANDARD};
use rand::{RngCore, rngs::OsRng};
use std::{fs, io::Write, path::Path};
use subtle::ConstantTimeEq;

pub fn random<const N: usize>() -> [u8; N] {
    let mut raw = [0; N];
    OsRng.fill_bytes(&mut raw);
    raw
}
pub fn token() -> String {
    hex::encode(random::<32>())
}

pub fn key(dir: &Path, create: bool) -> Result<[u8; 32]> {
    if let Ok(env) = env::var("HOMENOTES_SERVER_KEY")
        && !env.is_empty()
    {
        return hex::decode(env.trim())
            .map_err(|_| internal())?
            .try_into()
            .map_err(|_| internal());
    }
    let path = dir.join(".server-key");
    if create && !path.try_exists()? {
        let key = random::<32>();
        let mut options = fs::OpenOptions::new();
        options.create_new(true).write(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        let mut f = options.open(&path)?;
        f.write_all(&key)?;
        f.sync_all()?;
        return Ok(key);
    }
    fs::read(path)?.try_into().map_err(|_| internal())
}
pub fn encrypt(dir: &Path, data: &[u8]) -> Result<String> {
    let iv = random::<12>();
    let cipher = Aes256Gcm::new_from_slice(&key(dir, true)?).map_err(|_| internal())?;
    let mut encrypted = cipher
        .encrypt(Nonce::from_slice(&iv), data)
        .map_err(|_| internal())?;
    let tag = encrypted.split_off(encrypted.len() - 16);
    Ok(format!(
        "sk1:{}:{}:{}",
        STANDARD.encode(iv),
        STANDARD.encode(tag),
        STANDARD.encode(encrypted)
    ))
}
pub fn decrypt(dir: &Path, envelope: &str) -> Result<Vec<u8>> {
    let parts: Vec<_> = envelope.split(':').collect();
    let ["sk1", iv, tag, data] = parts.as_slice() else {
        return Err(internal());
    };
    let decode = |v: &str| STANDARD.decode(v).map_err(|_| internal());
    let (iv, tag, mut data) = (decode(iv)?, decode(tag)?, decode(data)?);
    if iv.len() != 12 || tag.len() != 16 {
        return Err(internal());
    }
    data.extend(tag);
    let cipher = Aes256Gcm::new_from_slice(&key(dir, false)?).map_err(|_| internal())?;
    cipher
        .decrypt(Nonce::from_slice(&iv), data.as_ref())
        .map_err(|_| internal())
}
pub fn open_text(dir: &Path, envelope: &str) -> Result<String> {
    String::from_utf8(decrypt(dir, envelope)?).map_err(|_| internal())
}

pub fn password_hash(value: &str) -> Result<String> {
    let salt = SaltString::generate(&mut OsRng);
    let params = argon2::Params::new(19456, 2, 1, Some(32)).map_err(|_| internal())?;
    let argon = Argon2::new(argon2::Algorithm::Argon2id, argon2::Version::V0x13, params);
    argon
        .hash_password(value.as_bytes(), &salt)
        .map(|v| v.to_string())
        .map_err(|_| internal())
}
pub fn verify(value: &str, stored: &str) -> bool {
    if stored.starts_with("$argon2id$") {
        return PasswordHash::new(stored).is_ok_and(|p| {
            Argon2::default()
                .verify_password(value.as_bytes(), &p)
                .is_ok()
        });
    }
    let parts: Vec<_> = stored.split(':').collect();
    if let ["scrypt", salt, hash] = parts.as_slice()
        && let Ok(expected) = hex::decode(hash)
        && expected.len() == 64
        && let Ok(params) = scrypt::Params::new(14, 8, 1, 64)
    {
        let mut actual = [0u8; 64];
        return scrypt::scrypt(value.as_bytes(), salt.as_bytes(), &params, &mut actual).is_ok()
            && bool::from(expected.ct_eq(&actual));
    }
    false
}
#[test]
fn envelope_roundtrip_and_integrity() {
    let dir = tempfile::tempdir().unwrap();
    let enc = encrypt(dir.path(), b"synthetic").unwrap();
    assert_eq!(open_text(dir.path(), &enc).unwrap(), "synthetic");
    assert!(decrypt(dir.path(), &format!("{enc}A")).is_err());
}
