import crypto from 'node:crypto';
import argon2 from 'argon2';
import { db, row } from './db.js';

export interface User { id: number; username: string; email: string | null; }
export interface Session { id: number; user_id: number; csrf_token: string; expires_at: string; created_at: string; user_agent: string | null; }

// Argon2id parameters (OWASP first-choice profile for interactive login):
// 19 MiB memory, 2 iterations, 1 lane (keeps a small single container responsive).
export const ARGON2_OPTIONS: Parameters<typeof argon2.hash>[1] = { type: argon2.argon2id, memoryCost: 19456, timeCost: 2, parallelism: 1 };

export async function hashPassword(password: string): Promise<string> {
  return argon2.hash(password, ARGON2_OPTIONS);
}

function verifyScrypt(password: string, stored: string): boolean {
  try {
    const parts = stored.split(':');
    if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
    const hash = crypto.scryptSync(password, parts[1], 64);
    const expected = Buffer.from(parts[2], 'hex');
    return hash.length === expected.length && crypto.timingSafeEqual(hash, expected);
  } catch {
    return false;
  }
}

/**
 * Verify a password against a stored hash.
 * - `$argon2id$...` rows: Argon2id (Phase C+).
 * - `scrypt:...` rows: Phase B legacy format. A successful scrypt login sets
 *   needsRehash=true so the caller upgrades the row to Argon2id in the same
 *   request. Scrypt is a compatibility path only, not a choice for new
 *   passwords, and is slated for removal once no scrypt rows remain.
 */
export async function verifyPassword(
  password: string,
  stored: string,
): Promise<{ ok: boolean; needsRehash: boolean }> {
  if (stored.startsWith('$argon2id$')) {
    try {
      return { ok: await argon2.verify(stored, password), needsRehash: false };
    } catch {
      return { ok: false, needsRehash: false };
    }
  }
  return { ok: verifyScrypt(password, stored), needsRehash: true };
}

export function sha256(s: string): string { return crypto.createHash('sha256').update(s).digest('hex'); }

export function createSession(userId: number, userAgent: string | undefined) {
  const token = crypto.randomBytes(32).toString('hex');
  const csrf = crypto.randomBytes(16).toString('hex');
  const expires = new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString();
  db.prepare('INSERT INTO sessions (user_id, token_hash, csrf_token, expires_at, user_agent) VALUES (?,?,?,?,?)')
    .run(userId, sha256(token), csrf, expires, userAgent || null);
  return { token, csrf, expires };
}
export function getSession(token: string | undefined): { user: User; session: Session } | null {
  if (!token) return null;
  const s = row<Session & { username: string; email: string | null }>(
    `SELECT s.*, u.username, u.email FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at > ?`,
    sha256(token), new Date().toISOString());
  if (!s) return null;
  return { user: { id: s.user_id, username: s.username, email: s.email }, session: s };
}
export function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}
