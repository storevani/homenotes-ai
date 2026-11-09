import crypto from 'node:crypto';
import { TOTP, Secret } from 'otpauth';
import QRCode from 'qrcode';
import { db, row, all } from './db.js';
import { sha256 } from './auth.js';
import { decryptWithServerKey, encryptWithServerKey } from './server-key.js';

export const TOTP_ISSUER = 'HomeNotes AI';
export const TOTP_PERIOD_SECONDS = 30;
export const RECOVERY_CODE_COUNT = 10;

export function encryptTotpSecret(secretBase32: string): string {
  if (secretBase32.startsWith('sk1:')) return secretBase32;
  return encryptWithServerKey(Buffer.from(secretBase32, 'utf8'));
}

export function decryptTotpSecret(storedSecret: string): string {
  if (!storedSecret.startsWith('sk1:')) return storedSecret;
  return decryptWithServerKey(storedSecret).toString('utf8');
}

export function migrateTotpSecrets(): number {
  const users = all<{ id: number; totp_secret: string | null; totp_pending_secret: string | null }>(
    'SELECT id, totp_secret, totp_pending_secret FROM users WHERE totp_secret IS NOT NULL OR totp_pending_secret IS NOT NULL',
  );
  let changed = 0;
  db.exec('BEGIN IMMEDIATE');
  try {
    const update = db.prepare('UPDATE users SET totp_secret=?, totp_pending_secret=? WHERE id=?');
    for (const user of users) {
      const active = user.totp_secret ? encryptTotpSecret(user.totp_secret) : null;
      const pending = user.totp_pending_secret ? encryptTotpSecret(user.totp_pending_secret) : null;
      if (active !== user.totp_secret || pending !== user.totp_pending_secret) {
        update.run(active, pending, user.id);
        changed++;
      }
      if (active) decryptTotpSecret(active);
      if (pending) decryptTotpSecret(pending);
    }
    db.prepare("INSERT INTO settings (key, value) VALUES ('totp_secret_encryption','sk1') ON CONFLICT(key) DO UPDATE SET value=excluded.value").run();
    db.exec('COMMIT');
    return changed;
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch {}
    throw error;
  }
}

// ---- TOTP (RFC 6238, via otpauth) ----
// Never log the secret, the otpauth URL, a code, or recovery codes.
export function generateTotpSecret(): string {
  return new Secret().base32;
}
export function totpUrl(username: string, secretBase32: string): string {
  const totp = new TOTP({
    issuer: TOTP_ISSUER,
    label: username,
    secret: Secret.fromBase32(secretBase32),
    algorithm: 'SHA1',
    digits: 6,
    period: TOTP_PERIOD_SECONDS,
  });
  return totp.toString();
}
export async function totpQrDataUrl(username: string, secretBase32: string): Promise<string> {
  return QRCode.toDataURL(totpUrl(username, secretBase32));
}
/**
 * Verify a 6-digit code against a secret. Accepts window +/-1 step for clock
 * skew, but rejects any step at or below lastStep (replay protection).
 * Returns the accepted time-step, or null.
 */
export function verifyTotpCode(secretBase32: string, code: string, lastStep: number | null): number | null {
  const clean = String(code || '').replace(/[\s-]/g, '');
  if (!/^\d{6}$/.test(clean)) return null;
  let totp: TOTP;
  try {
    totp = new TOTP({
      issuer: TOTP_ISSUER,
      label: 'verify',
      secret: Secret.fromBase32(secretBase32),
      algorithm: 'SHA1',
      digits: 6,
      period: TOTP_PERIOD_SECONDS,
    });
  } catch {
    return null;
  }
  const delta = totp.validate({ token: clean, window: 1 });
  if (delta === null) return null;
  const step = Math.floor(Date.now() / 1000 / TOTP_PERIOD_SECONDS) + delta;
  if (lastStep !== null && step <= lastStep) return null; // replay
  return step;
}

// ---- Recovery codes (one-time, only hashes stored) ----
// Format: 12 chars, 3 groups of 4, alphabet without ambiguous 0/1/I/O.
// Hash format: sha256:<salt-hex>:<hash-hex> of (salt + ':' + normalized code).
const RC_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export function generateRecoveryCode(): string {
  const bytes = crypto.randomBytes(12);
  let out = '';
  for (let i = 0; i < 12; i++) {
    out += RC_ALPHABET[bytes[i] % RC_ALPHABET.length];
    if (i === 3 || i === 7) out += '-';
  }
  return out;
}
export function normalizeRecoveryCode(code: string): string {
  return String(code || '').replace(/[\s-]/g, '').toUpperCase();
}
function hashRecoveryCode(code: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = sha256(`${salt}:${normalizeRecoveryCode(code)}`);
  return `sha256:${salt}:${hash}`;
}
function recoveryCodeMatches(code: string, stored: string): boolean {
  const parts = stored.split(':');
  if (parts.length !== 3 || parts[0] !== 'sha256') return false;
  const hash = sha256(`${parts[1]}:${normalizeRecoveryCode(code)}`);
  const a = Buffer.from(hash, 'hex');
  const b = Buffer.from(parts[2], 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
export function createRecoveryCodes(userId: number): string[] {
  // Caller wraps in a transaction together with deleting old codes.
  db.prepare('DELETE FROM recovery_codes WHERE user_id=?').run(userId);
  const codes: string[] = [];
  for (let i = 0; i < RECOVERY_CODE_COUNT; i++) {
    const code = generateRecoveryCode();
    codes.push(code);
    db.prepare('INSERT INTO recovery_codes (user_id, code_hash) VALUES (?,?)').run(userId, hashRecoveryCode(code));
  }
  return codes;
}
/** Consume a recovery code if it exists and is unused. Returns true on success. */
export function consumeRecoveryCode(userId: number, code: string): boolean {
  const rows = all<{ id: number; code_hash: string }>(
    'SELECT id, code_hash FROM recovery_codes WHERE user_id=? AND used=0',
    userId,
  );
  for (const r of rows) {
    if (recoveryCodeMatches(code, r.code_hash)) {
      db.prepare('UPDATE recovery_codes SET used=1 WHERE id=?').run(r.id);
      return true;
    }
  }
  return false;
}

// ---- Short-lived login / setup challenges ----
// Only the SHA-256 hash of the challenge token is stored; the token itself
// is returned once to the client and never logged.
export interface Challenge {
  id: number;
  user_id: number;
  purpose: string;
  attempts: number;
  used: number;
  expires_at: string;
}
export function createChallenge(userId: number, purpose: 'login' | 'enforce'): string {
  db.prepare('DELETE FROM totp_challenges WHERE user_id=? AND purpose=?').run(userId, purpose);
  const token = crypto.randomBytes(32).toString('hex');
  const expires = new Date(Date.now() + 5 * 60 * 1000).toISOString();
  db.prepare('INSERT INTO totp_challenges (user_id, challenge_hash, purpose, expires_at) VALUES (?,?,?,?)')
    .run(userId, sha256(token), purpose, expires);
  return token;
}
export function getChallenge(token: string, purpose: 'login' | 'enforce'): Challenge | null {
  if (!token) return null;
  const c = row<Challenge>(
    `SELECT * FROM totp_challenges WHERE challenge_hash=? AND purpose=? AND used=0 AND expires_at > datetime('now')`,
    sha256(token),
    purpose,
  );
  return c || null;
}
export function consumeChallenge(id: number) {
  db.prepare('UPDATE totp_challenges SET used=1 WHERE id=?').run(id);
}
export function failChallenge(id: number) {
  db.prepare('UPDATE totp_challenges SET attempts=attempts+1 WHERE id=?').run(id);
  const c = row<{ attempts: number }>('SELECT attempts FROM totp_challenges WHERE id=?', id);
  if (c && c.attempts >= 5) db.prepare('UPDATE totp_challenges SET used=1 WHERE id=?').run(id);
}
export function getSetting(key: string): string | null {
  const r = row<{ value: string }>('SELECT value FROM settings WHERE key=?', key);
  return r ? r.value : null;
}
export function setSetting(key: string, value: string) {
  db.prepare('INSERT INTO settings (key, value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key, value);
}
