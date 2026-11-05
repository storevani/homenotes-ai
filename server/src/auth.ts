import crypto from 'node:crypto';
import { db, row } from './db.js';

export interface User { id: number; username: string; email: string | null; }
export interface Session { id: number; user_id: number; csrf_token: string; expires_at: string; created_at: string; user_agent: string | null; }

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt:${salt}:${hash}`;
}
export function verifyPassword(password: string, stored: string): boolean {
  const parts = stored.split(':');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const hash = crypto.scryptSync(password, parts[1], 64);
  return crypto.timingSafeEqual(hash, Buffer.from(parts[2], 'hex'));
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
    `SELECT s.*, u.username, u.email FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at > datetime('now')`,
    sha256(token));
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
