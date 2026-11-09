import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import * as archiver from 'archiver';
import multer from 'multer';
import { db, row, all, ATTACH_DIR, DATA_DIR } from './db.js';
import { hashPassword, verifyPassword, createSession, getSession, parseCookies, sha256 } from './auth.js';
import {
  generateTotpSecret, totpQrDataUrl, verifyTotpCode, createRecoveryCodes,
  consumeRecoveryCode, createChallenge, getChallenge, consumeChallenge, failChallenge,
  getSetting, setSetting,
} from './totp.js';
import {
  BACKUP_DIR, APP_VERSION, createBackupFromKey, createBackupFromPassphrase,
  decryptBackupFile, decryptBackupFileWithKey, verifyPayload,
  restoreFromPayload, generateRecoveryKey, deriveBackupKey, encryptWithServerKey,
  decryptWithServerKey, datasetFingerprint,
} from './backup.js';
import { GoogleDriveProvider, driveAuthUrl, exchangeDriveCode } from './drive.js';
import type { DriveTokens } from './drive.js';
import {
  OllamaProvider, OpenAICompatibleProvider, FakeProvider, checkOllama, checkOpenAI,
  buildProvider, type AIProvider, type AISettings, type ChatMessage,
} from './ai.js';
import { collectServer, normalizeProxyJump, type HLServer, type HLMetrics } from './homelab.js';

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '127.0.0.1';
const app = express();
const trustProxy = String(process.env.TRUST_PROXY || '').trim();
if (trustProxy) app.set('trust proxy', trustProxy === '1' ? 1 : trustProxy);
app.disable('x-powered-by');
app.use(express.json({ limit: '5mb' }));
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  res.setHeader('Content-Security-Policy', [
    "default-src 'self'",
    "base-uri 'self'",
    "connect-src 'self'",
    "font-src 'self' data:",
    "form-action 'self'",
    "frame-ancestors 'self'",
    "frame-src 'none'",
    "img-src 'self' data: blob:",
    "manifest-src 'self'",
    "media-src 'self' blob:",
    "object-src 'none'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "worker-src 'self' blob:",
  ].join('; '));
  if (req.path.startsWith('/api/')) res.setHeader('Cache-Control', 'no-store');
  next();
});

// ---- helpers ----
function log(msg: string, extra: Record<string, unknown> = {}) {
  console.log(JSON.stringify({ ts: new Date().toISOString(), msg, ...extra }));
}
function escapeHtml(value: unknown): string {
  return String(value ?? '').replace(/[&<>'"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' })[c]!);
}
function cookies(res: any, name: string, value: string, maxAge: number) {
  // Secure chỉ bật khi COOKIE_SECURE=1 (deploy sau HTTPS/Traefik). Mặc định TẮT:
  // cookie Secure bị trình duyệt từ chối qua HTTP thuần (vd. IP LAN 192.168.x.x),
  // khiến phiên đăng nhập mất ngay sau khi login và mọi API trả 401 (v0.8.1).
  const secure = process.env.COOKIE_SECURE === '1' ? '; Secure' : '';
  res.setHeader('Set-Cookie', `${name}=${encodeURIComponent(value)}; HttpOnly; Path=/; Max-Age=${maxAge}; SameSite=Lax${secure}`);
}
function clearCookie(res: any, name: string) {
  const secure = process.env.COOKIE_SECURE === '1' ? '; Secure' : '';
  res.setHeader('Set-Cookie', `${name}=; HttpOnly; Path=/; Max-Age=0; SameSite=Lax${secure}`);
}
type Authed = { user: { id: number; username: string; email: string | null }; session: any };
function requireAuth(req: any, res: any, next: any) {
  const auth = getSession(parseCookies(req.headers.cookie).hn_session);
  if (!auth) return res.status(401).json({ error: 'unauthorized' });
  (req as any).auth = auth as Authed;
  next();
}
function requireCsrf(req: any, res: any, next: any) {
  const token = req.headers['x-csrf-token'];
  if (!token || token !== (req as any).auth.session.csrf_token) return res.status(403).json({ error: 'csrf' });
  next();
}
// login rate limit: 5 failed attempts / 5 min per key
const loginFails = new Map<string, { count: number; until: number }>();
function loginBlocked(key: string): boolean {
  const e = loginFails.get(key);
  if (e && Date.now() >= e.until) { loginFails.delete(key); return false; }
  return !!e && e.count >= 5;
}
// 2FA-step rate limit: 5 failed attempts / 5 min per IP+user (in-memory, as in Phase B)
const twoFaFails = new Map<string, { count: number; until: number }>();
function twoFaBlocked(key: string): boolean {
  const e = twoFaFails.get(key);
  if (e && Date.now() >= e.until) { twoFaFails.delete(key); return false; }
  return !!e && e.count >= 5;
}
function recordTwoFaFail(key: string) {
  const prev = twoFaFails.get(key);
  const e = !prev || Date.now() >= prev.until ? { count: 0, until: Date.now() + 5 * 60 * 1000 } : prev;
  e.count += 1; e.until = Date.now() + 5 * 60 * 1000; twoFaFails.set(key, e);
}
function cleanupExpiredAuthRows() {
  db.prepare("DELETE FROM sessions WHERE expires_at <= datetime('now')").run();
  db.prepare("DELETE FROM totp_challenges WHERE expires_at <= datetime('now') OR used=1").run();
  const now = Date.now();
  for (const [key, rec] of loginFails) if (rec.until <= now) loginFails.delete(key);
  for (const [key, rec] of twoFaFails) if (rec.until <= now) twoFaFails.delete(key);
}
cleanupExpiredAuthRows();
setInterval(cleanupExpiredAuthRows, 60 * 60 * 1000).unref();
// The first-created user is the admin for the require-2FA policy (single-household app).
function isAdmin(userId: number): boolean {
  const first = row<{ id: number }>('SELECT id FROM users ORDER BY id ASC LIMIT 1');
  return !!first && first.id === userId;
}
function require2faEnabled(): boolean {
  return getSetting('require_2fa') === '1';
}
function noteTags(noteId: number): string[] {
  return all<{ name: string }>('SELECT t.name FROM tags t JOIN note_tags nt ON nt.tag_id=t.id WHERE nt.note_id=? ORDER BY t.name', noteId).map(r => r.name);
}
function setTags(noteId: number, tags: string[]) {
  db.prepare('DELETE FROM note_tags WHERE note_id=?').run(noteId);
  for (const raw of tags) {
    const name = String(raw).trim().slice(0, 50);
    if (!name) continue;
    db.prepare('INSERT OR IGNORE INTO tags (name) VALUES (?)').run(name);
    const t = row<{ id: number }>('SELECT id FROM tags WHERE name=?', name)!;
    db.prepare('INSERT OR IGNORE INTO note_tags (note_id, tag_id) VALUES (?,?)').run(noteId, t.id);
  }
}
function refreshBacklinks(noteId: number, content: string, userId?: number) {
  db.prepare('DELETE FROM backlinks WHERE source_note_id=?').run(noteId);
  const names = [...new Set([...content.matchAll(/\[\[([^\]]+)\]\]/g)].map(m => m[1].trim()))];
  for (const name of names) {
    // Backlinks only resolve inside the same owner's notes.
    const target = userId !== undefined
      ? row<{ id: number }>('SELECT id FROM notes WHERE title=? AND deleted_at IS NULL AND user_id=?', name, userId)
      : row<{ id: number }>('SELECT id FROM notes WHERE title=? AND deleted_at IS NULL', name);
    if (target && target.id !== noteId) db.prepare('INSERT OR IGNORE INTO backlinks VALUES (?,?)').run(noteId, target.id);
  }
}
// Ownership helpers (v0.5): a note/notebook belongs to exactly one user.
// Missing or foreign rows look like 404 so existence is not leaked.
function noteOf(userId: number, noteId: number): any | undefined {
  return row<any>('SELECT * FROM notes WHERE id=? AND user_id=?', noteId, userId);
}
function notebookOf(userId: number, notebookId: number): any | undefined {
  return row<any>('SELECT * FROM notebooks WHERE id=? AND user_id=?', notebookId, userId);
}
function attachmentOf(userId: number, attId: number): any | undefined {
  return row<any>('SELECT a.* FROM attachments a JOIN notes n ON n.id=a.note_id WHERE a.id=? AND n.user_id=?', attId, userId);
}
function buildFtsPrefixQuery(value: string): string {
  return (value.match(/[\p{L}\p{N}_]+/gu) || [])
    .map((token) => `"${token.replace(/"/g, '""')}"*`)
    .join(' ');
}
function serializeNote(n: any) {
  return { ...serializeNoteBase(n), tags: noteTags(n.id) };
}
function serializeNotes(notes: any[]): any[] {
  if (notes.length === 0) return [];
  const tagsByNote = new Map<number, string[]>();
  const ids = notes.map((n) => Number(n.id));
  const placeholders = ids.map(() => '?').join(',');
  for (const r of all<{ note_id: number; name: string }>(`SELECT nt.note_id, t.name FROM note_tags nt JOIN tags t ON t.id=nt.tag_id WHERE nt.note_id IN (${placeholders}) ORDER BY t.name`, ...ids)) {
    const names = tagsByNote.get(r.note_id) || [];
    names.push(r.name);
    tagsByNote.set(r.note_id, names);
  }
  return notes.map((n) => ({ ...serializeNoteBase(n), tags: tagsByNote.get(Number(n.id)) || [] }));
}
function serializeNoteBase(n: any) {
  let props: Record<string, unknown> = {};
  try { const p = JSON.parse(n.properties_json || '{}'); if (p && typeof p === 'object' && !Array.isArray(p)) props = p; } catch {}
  return {
    ...n, is_pinned: !!n.is_pinned, is_favorite: !!n.is_favorite,
    parent_note_id: n.parent_note_id ?? null, icon: n.icon ?? null,
    cover_attachment_id: n.cover_attachment_id ?? null, sort_order: n.sort_order ?? 0,
    revision: Number(n.revision || 1), properties_json: props,
  };
}
function cleanTitle(t: unknown): string { return String(t ?? '').trim().slice(0, 200) || 'Untitled'; }
function cleanIcon(v: unknown): string | null {
  const s = String(v ?? '').trim().slice(0, 32);
  return s || null;
}
function cleanProperties(v: unknown): string {
  // Extended metadata for future Database/Kanban prep. Relational data
  // (parent, notebook, tags) stays in proper schema columns — never here.
  if (v === undefined || v === null) return '{}';
  let obj: any = v;
  if (typeof v === 'string') { try { obj = JSON.parse(v); } catch { return '{}'; } }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return '{}';
  const s = JSON.stringify(obj);
  return s.length > 10000 ? '{}' : s;
}
// Nested pages (AppFlowy workspace): a note may have a parent note.
// True when `newParentId` is the note itself or one of its descendants —
// moving there would create a cycle, so the API must reject it.
function wouldCycle(userId: number, noteId: number, newParentId: number | null): boolean {
  if (newParentId === null || newParentId === undefined) return false;
  if (newParentId === noteId) return true;
  const sub = all<{ id: number }>(`WITH RECURSIVE sub(id) AS (
    SELECT ? UNION ALL SELECT n.id FROM notes n JOIN sub s ON n.parent_note_id=s.id WHERE n.user_id=?
  ) SELECT id FROM sub`, noteId, userId).map(r => r.id);
  return sub.includes(newParentId);
}
// All ids in the subtree rooted at `noteId` (itself included), any trash state.
function subtreeIds(userId: number, noteId: number): number[] {
  return all<{ id: number }>(`WITH RECURSIVE sub(id) AS (
    SELECT ? UNION ALL SELECT n.id FROM notes n JOIN sub s ON n.parent_note_id=s.id WHERE n.user_id=?
  ) SELECT id FROM sub`, noteId, userId).map(r => r.id);
}
// Next sort_order among siblings (children of `parentId` in one notebook),
// spaced by 1024 so drag-drop moves can land between two siblings.
function nextSortOrder(userId: number, notebookId: number | null, parentId: number | null): number {
  const r = row<{ m: number | null }>(
    'SELECT MAX(sort_order) m FROM notes WHERE user_id=? AND notebook_id IS ? AND parent_note_id IS ? AND deleted_at IS NULL',
    userId, notebookId, parentId);
  return (r?.m ?? -1024) + 1024;
}
function noteParentChain(userId: number, noteId: number): { id: number; title: string; icon: string | null }[] {
  const chain: { id: number; title: string; icon: string | null }[] = [];
  let cur: number | null = noteId;
  const seen = new Set<number>();
  while (cur !== null && !seen.has(cur)) {
    seen.add(cur);
    const r: any = row('SELECT id, title, icon, parent_note_id FROM notes WHERE id=? AND user_id=?', cur, userId);
    if (!r) break;
    chain.unshift({ id: r.id, title: r.title, icon: r.icon ?? null });
    cur = r.parent_note_id ?? null;
  }
  return chain;
}

// ---- public ----
app.get('/api/health', (_req, res) => {
  try {
    row('SELECT 1 ok');
    res.json({ ok: true, version: APP_VERSION, db: 'sqlite' });
  } catch {
    res.status(503).json({ ok: false, version: APP_VERSION, db: 'unavailable' });
  }
});
app.get('/api/setup-status', (_req, res) => {
  const c = row<{ n: number }>('SELECT COUNT(*) n FROM users')!;
  res.json({ needsSetup: c.n === 0 });
});
app.post('/api/setup', async (req, res) => {
  const { username, password } = req.body || {};
  if (typeof username !== 'string' || username.trim().length < 3 || typeof password !== 'string' || password.length < 8)
    return res.status(400).json({ error: 'username >=3 chars, password >=8 chars required' });
  const passwordHash = await hashPassword(password);
  let userId = 0;
  db.exec('BEGIN IMMEDIATE');
  try {
    const c = row<{ n: number }>('SELECT COUNT(*) n FROM users')!;
    if (c.n !== 0) {
      db.exec('ROLLBACK');
      return res.status(409).json({ error: 'setup already done' });
    }
    const r = db.prepare('INSERT INTO users (username, password_hash) VALUES (?,?)').run(username.trim(), passwordHash);
    userId = Number(r.lastInsertRowid);
    db.exec('COMMIT');
  } catch (e) { try { db.exec('ROLLBACK'); } catch {} throw e; }
  log('admin setup created', { userId });
  res.json({ ok: true });
});
app.post('/api/login', async (req, res) => {
  const { username, password } = req.body || {};
  const key = `${req.ip}:${String(username || '')}`;
  if (loginBlocked(key)) return res.status(429).json({ error: 'too many attempts, try again in 5 minutes' });
  const u = row<any>('SELECT * FROM users WHERE username=?', String(username || ''));
  const v = u ? await verifyPassword(String(password || ''), u.password_hash) : { ok: false, needsRehash: false };
  if (!u || !v.ok) {
    const prev = loginFails.get(key);
    const e = !prev || Date.now() >= prev.until ? { count: 0, until: Date.now() + 5 * 60 * 1000 } : prev;
    e.count += 1; e.until = Date.now() + 5 * 60 * 1000; loginFails.set(key, e);
    return res.status(401).json({ error: 'invalid credentials' });
  }
  loginFails.delete(key);
  // Transparent upgrade: a legacy scrypt row that just authenticated is
  // rehashed to Argon2id in the same request. Scrypt is never written anew.
  if (v.needsRehash) {
    try { db.prepare('UPDATE users SET password_hash=? WHERE id=?').run(await hashPassword(String(password || '')), u.id); } catch {}
  }
  if (u.totp_enabled) {
    // Step 1 only: no full session yet. The challenge is single-use, 5 min.
    const challenge = createChallenge(u.id, 'login');
    return res.json({ ok: true, needs2fa: true, challenge });
  }
  if (require2faEnabled()) {
    // Policy on, user not enrolled yet: force the setup flow before any session.
    const challenge = createChallenge(u.id, 'enforce');
    return res.json({ ok: true, needsSetup2fa: true, challenge });
  }
  const s = createSession(u.id, req.headers['user-agent']);
  cookies(res, 'hn_session', s.token, 7 * 24 * 3600);
  res.json({ ok: true, user: { id: u.id, username: u.username, isAdmin: isAdmin(u.id) }, csrfToken: s.csrf });
});
// Step 2 of login: TOTP code or one-time recovery code, bound to a challenge.
app.post('/api/login/2fa', async (req, res) => {
  const { challenge, code } = req.body || {};
  const ch = getChallenge(String(challenge || ''), 'login');
  if (!ch) return res.status(401).json({ error: 'invalid or expired challenge' });
  const u = row<any>('SELECT * FROM users WHERE id=?', ch.user_id);
  if (!u || !u.totp_enabled || !u.totp_secret) { consumeChallenge(ch.id); return res.status(401).json({ error: 'invalid challenge' }); }
  const key = `${req.ip}:${u.username}`;
  if (twoFaBlocked(key)) return res.status(429).json({ error: 'too many 2fa attempts, try again in 5 minutes' });
  const step = verifyTotpCode(u.totp_secret, String(code || ''), u.totp_last_step);
  if (step !== null) {
    db.exec('BEGIN');
    try {
      db.prepare('UPDATE users SET totp_last_step=? WHERE id=?').run(step, u.id);
      consumeChallenge(ch.id);
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
    twoFaFails.delete(key);
    const s = createSession(u.id, req.headers['user-agent']);
    cookies(res, 'hn_session', s.token, 7 * 24 * 3600);
    return res.json({ ok: true, user: { id: u.id, username: u.username, isAdmin: isAdmin(u.id) }, csrfToken: s.csrf });
  }
  // Recovery code path (one-time; consumed on success, never reusable).
  let recovered = false;
  db.exec('BEGIN');
  try {
    recovered = consumeRecoveryCode(u.id, String(code || ''));
    if (recovered) consumeChallenge(ch.id);
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  if (recovered) {
    twoFaFails.delete(key);
    const s = createSession(u.id, req.headers['user-agent']);
    cookies(res, 'hn_session', s.token, 7 * 24 * 3600);
    return res.json({ ok: true, user: { id: u.id, username: u.username, isAdmin: isAdmin(u.id) }, csrfToken: s.csrf });
  }
  recordTwoFaFail(key);
  failChallenge(ch.id);
  return res.status(401).json({ error: 'invalid 2fa code' });
});
app.get('/api/me', requireAuth, (req, res) => {
  const a = (req as any).auth as Authed;
  res.json({ user: { ...a.user, isAdmin: isAdmin(a.user.id) }, csrfToken: a.session.csrf_token });
});
app.post('/api/logout', requireAuth, requireCsrf, (req, res) => {
  db.prepare('DELETE FROM sessions WHERE id=?').run((req as any).auth.session.id);
  clearCookie(res, 'hn_session'); res.json({ ok: true });
});
app.post('/api/logout-all', requireAuth, requireCsrf, (req, res) => {
  db.prepare('DELETE FROM sessions WHERE user_id=?').run((req as any).auth.user.id);
  clearCookie(res, 'hn_session'); res.json({ ok: true });
});
app.get('/api/sessions', requireAuth, (req, res) => {
  const a = (req as any).auth as Authed;
  res.json(all('SELECT id, created_at, expires_at, user_agent FROM sessions WHERE user_id=? ORDER BY created_at DESC', a.user.id));
});

// ---- 2FA (Phase C) ----
// Auth for setup endpoints: either a full session (requireAuth) or, for the
// forced-enrollment flow, a valid 'enforce' challenge (no session yet).
function enforceUser(req: any): any | null {
  const token = req.headers['x-setup-challenge'];
  if (!token) return null;
  const ch = getChallenge(String(token), 'enforce');
  if (!ch) return null;
  const u = row<any>('SELECT * FROM users WHERE id=?', ch.user_id);
  if (!u || u.totp_enabled || !require2faEnabled()) return null;
  return { user: u, challenge: ch };
}
function setupAuth(req: any, res: any, next: any) {
  // Full-session path: session cookie + CSRF, like other mutations.
  const auth = getSession(parseCookies(req.headers.cookie).hn_session);
  if (auth) {
    const token = req.headers['x-csrf-token'];
    if (!token || token !== (auth as any).session.csrf_token) return res.status(403).json({ error: 'csrf' });
    (req as any).auth = auth;
    return next();
  }
  // Forced-enrollment path: no session yet; the short-lived enforce
  // challenge token (header X-Setup-Challenge) is the bearer.
  const e = enforceUser(req);
  if (e) { (req as any).enforce = e; return next(); }
  return res.status(401).json({ error: 'unauthorized' });
}
function setupUserId(req: any): number {
  return (req as any).auth ? (req as any).auth.user.id : (req as any).enforce.user.id;
}
app.get('/api/2fa/status', requireAuth, (req, res) => {
  const a = (req as any).auth as Authed;
  const u = row<any>('SELECT totp_enabled FROM users WHERE id=?', a.user.id)!;
  res.json({ enabled: !!u.totp_enabled, require2fa: require2faEnabled(), isAdmin: isAdmin(a.user.id) });
});
// Start setup: generates a PENDING secret. It is stored on the user row but
// is never accepted for login until setup/verify succeeds and it is promoted.
app.post('/api/2fa/setup/start', setupAuth, async (req, res) => {
  const userId = setupUserId(req);
  const u = row<any>('SELECT username FROM users WHERE id=?', userId)!;
  const secret = generateTotpSecret();
  db.prepare('UPDATE users SET totp_pending_secret=? WHERE id=?').run(secret, userId);
  const qr = await totpQrDataUrl(u.username, secret);
  // The secret is shown once by the UI; the server never logs it.
  res.json({ secret, qrDataUrl: qr });
});
app.post('/api/2fa/setup/verify', setupAuth, async (req, res) => {
  const userId = setupUserId(req);
  const { code } = req.body || {};
  const u = row<any>('SELECT * FROM users WHERE id=?', userId)!;
  if (!u.totp_pending_secret) return res.status(400).json({ error: 'setup not started' });
  const step = verifyTotpCode(u.totp_pending_secret, String(code || ''), null);
  if (step === null) return res.status(401).json({ error: 'invalid totp code' });
  let codes: string[] = [];
  db.exec('BEGIN');
  try {
    db.prepare('UPDATE users SET totp_secret=totp_pending_secret, totp_pending_secret=NULL, totp_enabled=1, totp_last_step=? WHERE id=?').run(step, userId);
    codes = createRecoveryCodes(userId);
    if (!(req as any).enforce) {
      // Enabling 2FA keeps the current session, drops all others.
      db.prepare('DELETE FROM sessions WHERE user_id=? AND id<>?').run(userId, (req as any).auth.session.id);
    }
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  if ((req as any).enforce) {
    consumeChallenge((req as any).enforce.challenge.id);
    const s = createSession(userId, req.headers['user-agent']);
    cookies(res, 'hn_session', s.token, 7 * 24 * 3600);
    return res.json({ ok: true, recoveryCodes: codes, user: { id: userId, username: u.username, isAdmin: isAdmin(userId) }, csrfToken: s.csrf });
  }
  res.json({ ok: true, recoveryCodes: codes });
});
// Shared re-authentication for sensitive 2FA changes: password AND a
// currently valid TOTP code or an unused recovery code.
async function reauthOk(userId: number, password: string, code: string): Promise<boolean> {
  const u = row<any>('SELECT * FROM users WHERE id=?', userId);
  if (!u) return false;
  const v = await verifyPassword(String(password || ''), u.password_hash);
  if (!v.ok) return false;
  if (!u.totp_enabled) return true;
  const step = u.totp_secret ? verifyTotpCode(u.totp_secret, String(code || ''), u.totp_last_step) : null;
  if (step !== null) {
    db.prepare('UPDATE users SET totp_last_step=? WHERE id=?').run(step, userId);
    return true;
  }
  return consumeRecoveryCode(userId, String(code || ''));
}
app.post('/api/2fa/disable', requireAuth, requireCsrf, async (req, res) => {
  const a = (req as any).auth as Authed;
  const { password, code } = req.body || {};
  if (!(await reauthOk(a.user.id, String(password || ''), String(code || ''))))
    return res.status(401).json({ error: 'reauthentication failed' });
  db.exec('BEGIN');
  try {
    db.prepare('UPDATE users SET totp_secret=NULL, totp_pending_secret=NULL, totp_enabled=0, totp_last_step=NULL WHERE id=?').run(a.user.id);
    db.prepare('DELETE FROM recovery_codes WHERE user_id=?').run(a.user.id);
    db.prepare('DELETE FROM sessions WHERE user_id=?').run(a.user.id);
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  // All sessions (including this one) are revoked: the UI returns to login.
  clearCookie(res, 'hn_session');
  res.json({ ok: true, loggedOut: true });
});
app.post('/api/2fa/recovery/regenerate', requireAuth, requireCsrf, async (req, res) => {
  const a = (req as any).auth as Authed;
  const { password, code } = req.body || {};
  const u = row<any>('SELECT totp_enabled FROM users WHERE id=?', a.user.id)!;
  if (!u.totp_enabled) return res.status(400).json({ error: '2fa not enabled' });
  if (!(await reauthOk(a.user.id, String(password || ''), String(code || ''))))
    return res.status(401).json({ error: 'reauthentication failed' });
  let codes: string[] = [];
  db.exec('BEGIN');
  try { codes = createRecoveryCodes(a.user.id); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; }
  res.json({ ok: true, recoveryCodes: codes });
});
app.post('/api/change-password', requireAuth, requireCsrf, async (req, res) => {
  const a = (req as any).auth as Authed;
  const { currentPassword, newPassword, code } = req.body || {};
  if (typeof newPassword !== 'string' || newPassword.length < 8)
    return res.status(400).json({ error: 'new password must be at least 8 chars' });
  const u = row<any>('SELECT * FROM users WHERE id=?', a.user.id)!;
  const v = await verifyPassword(String(currentPassword || ''), u.password_hash);
  if (!v.ok) return res.status(401).json({ error: 'current password incorrect' });
  if (u.totp_enabled) {
    // A password change under 2FA also requires a fresh TOTP/recovery proof.
    const step = u.totp_secret ? verifyTotpCode(u.totp_secret, String(code || ''), u.totp_last_step) : null;
    if (step !== null) db.prepare('UPDATE users SET totp_last_step=? WHERE id=?').run(step, u.id);
    else if (!consumeRecoveryCode(u.id, String(code || ''))) return res.status(401).json({ error: '2fa code required' });
  }
  db.exec('BEGIN');
  try {
    db.prepare('UPDATE users SET password_hash=? WHERE id=?').run(await hashPassword(newPassword), u.id);
    db.prepare('DELETE FROM sessions WHERE user_id=? AND id<>?').run(u.id, a.session.id);
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  res.json({ ok: true });
});
app.get('/api/admin/require-2fa', requireAuth, (req, res) => {
  const a = (req as any).auth as Authed;
  if (!isAdmin(a.user.id)) return res.status(403).json({ error: 'admin only' });
  res.json({ require2fa: require2faEnabled() });
});
app.post('/api/admin/require-2fa', requireAuth, requireCsrf, (req, res) => {
  const a = (req as any).auth as Authed;
  if (!isAdmin(a.user.id)) return res.status(403).json({ error: 'admin only' });
  setSetting('require_2fa', req.body?.require2fa ? '1' : '0');
  res.json({ require2fa: require2faEnabled() });
});

// ---- notebooks (scoped to the caller, v0.5) ----
app.get('/api/notebooks', requireAuth, (req, res) => {
  const a = (req as any).auth as Authed;
  res.json(all('SELECT * FROM notebooks WHERE user_id=? ORDER BY title', a.user.id));
});
app.post('/api/notebooks', requireAuth, requireCsrf, (req, res) => {
  const a = (req as any).auth as Authed;
  const title = cleanTitle(req.body?.title);
  const parentId = req.body?.parent_id ?? null;
  if (parentId !== null && !notebookOf(a.user.id, parentId)) return res.status(400).json({ error: 'parent not found' });
  const r = db.prepare('INSERT INTO notebooks (title, parent_id, user_id) VALUES (?,?,?)').run(title, parentId, a.user.id);
  res.status(201).json(row('SELECT * FROM notebooks WHERE id=?', Number(r.lastInsertRowid)));
});
app.put('/api/notebooks/:id', requireAuth, requireCsrf, (req, res) => {
  const a = (req as any).auth as Authed;
  const id = Number(req.params.id);
  if (!notebookOf(a.user.id, id)) return res.status(404).json({ error: 'not found' });
  db.prepare('UPDATE notebooks SET title=?, updated_at=datetime(\'now\') WHERE id=?').run(cleanTitle(req.body?.title), id);
  const n = row('SELECT * FROM notebooks WHERE id=?', id); if (!n) return res.status(404).json({ error: 'not found' });
  res.json(n);
});
app.delete('/api/notebooks/:id', requireAuth, requireCsrf, (req, res) => {
  const a = (req as any).auth as Authed;
  const id = Number(req.params.id);
  if (!notebookOf(a.user.id, id)) return res.status(404).json({ error: 'not found' });
  db.prepare('UPDATE notes SET notebook_id=NULL WHERE notebook_id=? AND user_id=?').run(id, a.user.id);
  db.prepare('UPDATE notebooks SET parent_id=NULL WHERE parent_id=? AND user_id=?').run(id, a.user.id);
  db.prepare('DELETE FROM notebooks WHERE id=?').run(id);
  res.json({ ok: true });
});

// ---- templates (AppFlowy workspace) ----
// Templates are a shared library for this single-household app (no per-user
// scoping by design — see docs/APPFLOWY-SURVEY.md §4). Content is plain
// Markdown, so templates never depend on the block editor.
function fillTemplate(content: string): string {
  const today = new Date().toISOString().slice(0, 10);
  return String(content || '').replace(/\{\{\s*date\s*\}\}/g, today);
}
app.get('/api/templates', requireAuth, (_req, res) => {
  res.json(all('SELECT * FROM note_templates ORDER BY title'));
});
app.post('/api/templates', requireAuth, requireCsrf, (req, res) => {
  const a = (req as any).auth as Authed;
  let title = cleanTitle(req.body?.title);
  let icon = cleanIcon(req.body?.icon);
  let content = String(req.body?.content || '');
  if (req.body?.fromNoteId !== undefined && req.body?.fromNoteId !== null) {
    const src = noteOf(a.user.id, Number(req.body.fromNoteId));
    if (!src) return res.status(404).json({ error: 'source note not found' });
    title = cleanTitle(req.body?.title || src.title);
    if (req.body?.icon === undefined) icon = cleanIcon(src.icon);
    content = src.content;
  }
  if (!title) return res.status(400).json({ error: 'title required' });
  const r = db.prepare('INSERT INTO note_templates (title, icon, content) VALUES (?,?,?)').run(title, icon, content);
  res.status(201).json(row('SELECT * FROM note_templates WHERE id=?', Number(r.lastInsertRowid)));
});
app.delete('/api/templates/:id', requireAuth, requireCsrf, (req, res) => {
  db.prepare('DELETE FROM note_templates WHERE id=?').run(Number(req.params.id));
  res.json({ ok: true });
});
// Create a note from a template: {{date}} is filled with today's date.
app.post('/api/notes/from-template', requireAuth, requireCsrf, (req, res) => {
  const a = (req as any).auth as Authed;
  const t = row<any>('SELECT * FROM note_templates WHERE id=?', Number(req.body?.templateId));
  if (!t) return res.status(404).json({ error: 'template not found' });
  let nbId = req.body?.notebook_id ?? null;
  if (nbId !== null && !notebookOf(a.user.id, nbId)) return res.status(400).json({ error: 'notebook not found' });
  const parentId = req.body?.parent_note_id ?? null;
  let parent: any = null;
  if (parentId !== null && parentId !== undefined) {
    parent = noteOf(a.user.id, Number(parentId));
    if (!parent || parent.deleted_at) return res.status(400).json({ error: 'parent note not found' });
    nbId = parent.notebook_id;
  }
  const title = cleanTitle(req.body?.title || t.title);
  const content = fillTemplate(t.content);
  const so = nextSortOrder(a.user.id, nbId, parentId ?? null);
  const r = db.prepare('INSERT INTO notes (notebook_id, parent_note_id, title, content, icon, sort_order, user_id) VALUES (?,?,?,?,?,?,?)')
    .run(nbId, parentId ?? null, title, content, cleanIcon(t.icon), so, a.user.id);
  const id = Number(r.lastInsertRowid);
  refreshBacklinks(id, content, a.user.id);
  res.status(201).json(serializeNote(row('SELECT * FROM notes WHERE id=?', id)));
});

// ---- notes (scoped to the caller, v0.5) ----
const NOTE_LIST_COLUMNS = `n.id, n.notebook_id, n.parent_note_id, n.title, substr(n.content,1,1000) content,
  n.icon, n.cover_attachment_id, n.sort_order, n.properties_json, n.is_pinned, n.is_favorite,
  n.deleted_at, n.user_id, n.revision, n.created_at, n.updated_at`;
app.get('/api/notes', requireAuth, (req, res) => {
  const a = (req as any).auth as Authed;
  const q = String(req.query.q || '').trim();
  const tag = String(req.query.tag || '');
  const notebook = req.query.notebook_id ? Number(req.query.notebook_id) : null;
  const unfiled = req.query.unfiled === '1';
  const filter = String(req.query.filter || ''); // favorites | pinned | trash | recent
  let notes: any[];
  if (q) {
    const ftsQuery = buildFtsPrefixQuery(q);
    notes = ftsQuery
      ? all(`SELECT ${NOTE_LIST_COLUMNS}, snippet(notes_fts, -1, '', '', ' … ', 24) search_snippet
          FROM notes n JOIN notes_fts f ON f.rowid=n.id
          WHERE notes_fts MATCH ? AND n.deleted_at IS NULL AND n.user_id=?
          ORDER BY n.updated_at DESC LIMIT 100`, ftsQuery, a.user.id)
      : [];
  } else if (filter === 'trash') {
    notes = all(`SELECT ${NOTE_LIST_COLUMNS} FROM notes n WHERE n.deleted_at IS NOT NULL AND n.user_id=? ORDER BY n.deleted_at DESC LIMIT 200`, a.user.id);
  } else {
    let sql = `SELECT ${NOTE_LIST_COLUMNS} FROM notes n WHERE n.deleted_at IS NULL AND n.user_id=?`;
    const params: any[] = [a.user.id];
    if (unfiled) sql += ' AND n.notebook_id IS NULL';
    else if (notebook !== null) { sql += ' AND n.notebook_id=?'; params.push(notebook); }
    if (filter === 'favorites') sql += ' AND n.is_favorite=1';
    if (filter === 'pinned') sql += ' AND n.is_pinned=1';
    sql += ' ORDER BY n.is_pinned DESC, n.updated_at DESC LIMIT 200';
    notes = all(sql, ...params);
  }
  let out = serializeNotes(notes);
  if (tag) out = out.filter(n => n.tags.includes(tag));
  res.json(out);
});
// Lightweight tree payload for the sidebar + breadcrumbs: all live notes.
// Registered BEFORE /api/notes/:id — Express matches in order, and :id
// would otherwise swallow the literal "tree" segment.
app.get('/api/notes/tree', requireAuth, (req, res) => {
  const a = (req as any).auth as Authed;
  res.json(all(`SELECT id, notebook_id, parent_note_id, title, icon, sort_order, is_pinned, is_favorite, updated_at
    FROM notes WHERE deleted_at IS NULL AND user_id=? ORDER BY sort_order ASC, id ASC LIMIT 1000`, a.user.id)
    .map((n: any) => ({ ...n, is_pinned: !!n.is_pinned, is_favorite: !!n.is_favorite })));
});
app.get('/api/notes/:id/ancestors', requireAuth, (req, res) => {
  const a = (req as any).auth as Authed;
  const id = Number(req.params.id);
  if (!noteOf(a.user.id, id)) return res.status(404).json({ error: 'not found' });
  res.json(noteParentChain(a.user.id, id));
});
app.get('/api/tags', requireAuth, (req, res) => {
  const a = (req as any).auth as Authed;
  res.json(all(`SELECT t.name, COUNT(n.id) count FROM tags t
    JOIN note_tags nt ON nt.tag_id=t.id JOIN notes n ON n.id=nt.note_id
    WHERE n.user_id=? GROUP BY t.id ORDER BY t.name`, a.user.id));
});
app.post('/api/notes', requireAuth, requireCsrf, (req, res) => {
  const a = (req as any).auth as Authed;
  let nbId = req.body?.notebook_id ?? null;
  if (nbId !== null && !notebookOf(a.user.id, nbId)) return res.status(400).json({ error: 'notebook not found' });
  // Nested page: the parent must exist, belong to the caller and not be
  // trashed. The child inherits the parent's notebook (server-enforced) so
  // notebook filtering and the sidebar tree stay consistent.
  const parentId = req.body?.parent_note_id ?? null;
  let parent: any = null;
  if (parentId !== null && parentId !== undefined) {
    parent = noteOf(a.user.id, Number(parentId));
    if (!parent || parent.deleted_at) return res.status(400).json({ error: 'parent note not found' });
    nbId = parent.notebook_id;
  }
  const so = Number.isInteger(req.body?.sort_order) ? req.body.sort_order : nextSortOrder(a.user.id, nbId, parentId ?? null);
  const r = db.prepare('INSERT INTO notes (notebook_id, parent_note_id, title, content, icon, sort_order, properties_json, user_id) VALUES (?,?,?,?,?,?,?,?)')
    .run(nbId, parentId ?? null, cleanTitle(req.body?.title), String(req.body?.content || ''), cleanIcon(req.body?.icon), so, cleanProperties(req.body?.properties_json), a.user.id);
  const id = Number(r.lastInsertRowid);
  setTags(id, Array.isArray(req.body?.tags) ? req.body.tags : []);
  refreshBacklinks(id, String(req.body?.content || ''), a.user.id);
  res.status(201).json(serializeNote(row('SELECT * FROM notes WHERE id=?', id)));
});
app.get('/api/notes/:id', requireAuth, (req, res) => {
  const a = (req as any).auth as Authed;
  const n = noteOf(a.user.id, Number(req.params.id));
  if (!n) return res.status(404).json({ error: 'not found' });
  res.json(serializeNote(n));
});
app.put('/api/notes/:id', requireAuth, requireCsrf, (req, res) => {
  const a = (req as any).auth as Authed;
  const id = Number(req.params.id);
  const old = noteOf(a.user.id, id);
  if (!old) return res.status(404).json({ error: 'not found' });
  const expectedRevision = req.body?.expected_revision;
  if (expectedRevision !== undefined && (!Number.isInteger(expectedRevision) || Number(expectedRevision) !== Number(old.revision || 1))) {
    return res.status(409).json({ error: 'note changed in another tab or device', code: 'NOTE_CONFLICT', current: serializeNote(old) });
  }
  let nbId = req.body?.notebook_id !== undefined ? req.body.notebook_id : old.notebook_id;
  if (nbId !== null && nbId !== undefined && !notebookOf(a.user.id, nbId)) return res.status(400).json({ error: 'notebook not found' });
  // Nested pages: re-parenting is cycle-safe, the parent must exist and not
  // be trashed; when the client explicitly changes the parent, the note
  // follows its new parent's notebook. But an explicit notebook_id on its
  // own must be respected: a nested note moved to another notebook is
  // detached to that notebook's root (a child cannot live in a different
  // notebook than its parent, or it would vanish from the sidebar tree).
  const parentChanged = req.body?.parent_note_id !== undefined;
  let parentId = parentChanged ? req.body.parent_note_id : old.parent_note_id;
  if (parentId !== null && parentId !== undefined) {
    const parent = noteOf(a.user.id, Number(parentId));
    if (!parent || parent.deleted_at) return res.status(400).json({ error: 'parent note not found' });
    if (wouldCycle(a.user.id, id, Number(parentId))) return res.status(400).json({ error: 'cannot move a page into itself or its own descendant' });
    parentId = Number(parentId);
    if (parentChanged) nbId = parent.notebook_id;
    else if (nbId !== parent.notebook_id) parentId = null;
  } else parentId = null;
  // Cover must be one of this note's own attachments (or null to remove).
  let coverId = req.body?.cover_attachment_id !== undefined ? req.body.cover_attachment_id : old.cover_attachment_id;
  if (coverId !== null && coverId !== undefined) {
    const att = attachmentOf(a.user.id, Number(coverId));
    if (!att || att.note_id !== id) return res.status(400).json({ error: 'cover attachment not found on this note' });
    coverId = Number(coverId);
  } else coverId = null;
  const title = req.body?.title !== undefined ? cleanTitle(req.body.title) : old.title;
  const content = req.body?.content !== undefined ? String(req.body.content) : old.content;
  const icon = req.body?.icon !== undefined ? cleanIcon(req.body.icon) : (old.icon ?? null);
  // A move to a new notebook/parent lands at the end of its new siblings.
  const locationChanged = nbId !== old.notebook_id || parentId !== old.parent_note_id;
  const sortOrder = locationChanged ? nextSortOrder(a.user.id, nbId, parentId)
    : (Number.isInteger(req.body?.sort_order) ? req.body.sort_order : old.sort_order);
  const propsJson = req.body?.properties_json !== undefined ? cleanProperties(req.body.properties_json) : (old.properties_json ?? '{}');
  db.exec('BEGIN');
  try {
    if (content !== old.content || title !== old.title) db.prepare('INSERT INTO note_versions (note_id, title, content) VALUES (?,?,?)').run(id, old.title, old.content);
    db.prepare(`UPDATE notes SET notebook_id=?, parent_note_id=?, title=?, content=?, icon=?, cover_attachment_id=?, sort_order=?, properties_json=?, is_pinned=?, is_favorite=?, revision=revision+1, updated_at=datetime('now') WHERE id=?`)
      .run(nbId, parentId, title, content, icon, coverId, sortOrder, propsJson,
        req.body?.is_pinned !== undefined ? (req.body.is_pinned ? 1 : 0) : old.is_pinned,
        req.body?.is_favorite !== undefined ? (req.body.is_favorite ? 1 : 0) : old.is_favorite, id);
    // Moving a page to another notebook moves its whole subtree with it,
    // so children do not stay orphaned in the old notebook.
    if (nbId !== old.notebook_id) {
      const sub = subtreeIds(a.user.id, id).filter(x => x !== id);
      if (sub.length) db.prepare(`UPDATE notes SET notebook_id=? WHERE id IN (${sub.map(() => '?').join(',')})`).run(nbId, ...sub);
    }
    if (Array.isArray(req.body?.tags)) setTags(id, req.body.tags);
    if (content !== old.content) refreshBacklinks(id, content, a.user.id);
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  res.json(serializeNote(row('SELECT * FROM notes WHERE id=?', id)));
});
// Move a page (drag-drop / "Move to"): new parent + position between two
// siblings. sort_order is recomputed server-side with midpoint spacing; when
// siblings run out of integer gap they are renormalized to 1024 steps.
app.post('/api/notes/:id/move', requireAuth, requireCsrf, (req, res) => {
  const a = (req as any).auth as Authed;
  const id = Number(req.params.id);
  const n = noteOf(a.user.id, id);
  if (!n) return res.status(404).json({ error: 'not found' });
  const parentId = req.body?.parent_note_id ?? null;
  let nbId = n.notebook_id;
  if (parentId !== null && parentId !== undefined) {
    const parent = noteOf(a.user.id, Number(parentId));
    if (!parent || parent.deleted_at) return res.status(400).json({ error: 'parent note not found' });
    if (wouldCycle(a.user.id, id, Number(parentId))) return res.status(400).json({ error: 'cannot move a page into itself or its own descendant' });
    nbId = parent.notebook_id; // re-parenting: follow the new parent
  } else if (req.body?.notebook_id !== undefined) {
    // Move to the root of an explicit notebook (or to no-notebook when null).
    // Without notebook_id, a root move stays in the current notebook.
    const target = req.body.notebook_id;
    if (target !== null && !notebookOf(a.user.id, target)) return res.status(400).json({ error: 'notebook not found' });
    nbId = target === null ? null : Number(target);
  }
  const beforeId = req.body?.before_id ?? null;
  const afterId = req.body?.after_id ?? null;
  const siblings = all<{ id: number; sort_order: number }>(
    'SELECT id, sort_order FROM notes WHERE user_id=? AND notebook_id IS ? AND parent_note_id IS ? AND deleted_at IS NULL AND id<>? ORDER BY sort_order ASC, id ASC',
    a.user.id, nbId, parentId ?? null, id);
  const orderOf = (nid: number | null): number | null => {
    if (nid === null || nid === undefined) return null;
    const s = siblings.find(x => x.id === Number(nid));
    return s ? s.sort_order : null;
  };
  const beforeOrder = orderOf(beforeId);
  const afterOrder = orderOf(afterId);
  let newOrder: number;
  db.exec('BEGIN');
  try {
    if (beforeOrder !== null && afterOrder !== null) {
      if (afterOrder - beforeOrder < 2) {
        siblings.forEach((s, i) => db.prepare('UPDATE notes SET sort_order=? WHERE id=?').run((i + 1) * 1024, s.id));
        const b2 = beforeId !== null ? (siblings.findIndex(x => x.id === Number(beforeId)) + 1) * 1024 : null;
        const a2 = afterId !== null ? (siblings.findIndex(x => x.id === Number(afterId)) + 1) * 1024 : null;
        newOrder = b2 !== null && a2 !== null ? Math.floor((b2 + a2) / 2) : (b2 ?? 0) + 512;
      } else newOrder = Math.floor((beforeOrder + afterOrder) / 2);
    } else if (beforeOrder !== null) newOrder = beforeOrder - 512 <= 0 ? beforeOrder - 1024 : beforeOrder - 512;
    else if (afterOrder !== null) newOrder = afterOrder + 1024;
    else newOrder = (siblings.length ? Math.max(...siblings.map(s => s.sort_order)) : -1024) + 1024;
    db.prepare('UPDATE notes SET parent_note_id=?, notebook_id=?, sort_order=?, updated_at=datetime(\'now\') WHERE id=?')
      .run(parentId ?? null, nbId, newOrder, id);
    // Moving a page to another notebook moves its whole subtree with it.
    if (nbId !== n.notebook_id) {
      const sub = subtreeIds(a.user.id, id).filter(x => x !== id);
      if (sub.length) db.prepare(`UPDATE notes SET notebook_id=? WHERE id IN (${sub.map(() => '?').join(',')})`).run(nbId, ...sub);
    }
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  res.json(serializeNote(row('SELECT * FROM notes WHERE id=?', id)));
});
app.post('/api/notes/:id/trash', requireAuth, requireCsrf, (req, res) => {
  const a = (req as any).auth as Authed;
  const id = Number(req.params.id);
  if (!noteOf(a.user.id, id)) return res.status(404).json({ error: 'not found' });
  // Nested pages: trashing a parent moves the whole subtree to trash, so
  // the tree stays intact and can be restored together.
  const ids = subtreeIds(a.user.id, id);
  db.prepare(`UPDATE notes SET deleted_at=datetime('now') WHERE id IN (${ids.map(() => '?').join(',')})`).run(...ids);
  res.json({ ok: true, trashed: ids.length });
});
app.post('/api/notes/:id/restore', requireAuth, requireCsrf, (req, res) => {
  const a = (req as any).auth as Authed;
  const id = Number(req.params.id);
  if (!noteOf(a.user.id, id)) return res.status(404).json({ error: 'not found' });
  // Restoring a parent restores its whole subtree (including pages that
  // were individually trashed before the parent — documented behaviour).
  const ids = subtreeIds(a.user.id, id);
  db.prepare(`UPDATE notes SET deleted_at=NULL WHERE id IN (${ids.map(() => '?').join(',')})`).run(...ids);
  res.json({ ok: true, restored: ids.length });
});
app.delete('/api/notes/:id', requireAuth, requireCsrf, (req, res) => {
  const a = (req as any).auth as Authed;
  const id = Number(req.params.id);
  const n = noteOf(a.user.id, id);
  if (!n) return res.status(404).json({ error: 'not found' });
  // Original semantics: permanent delete is a no-op unless the note is
  // already in trash (the UI only offers it from trash).
  if (!n.deleted_at) return res.json({ ok: true, deleted: 0 });
  // Permanent delete removes the whole subtree and their attachment files.
  const ids = subtreeIds(a.user.id, id);
  const atts = all<any>(`SELECT stored_name FROM attachments WHERE note_id IN (${ids.map(() => '?').join(',')})`, ...ids);
  db.prepare(`DELETE FROM notes WHERE id IN (${ids.map(() => '?').join(',')})`).run(...ids);
  for (const a2 of atts) { try { fs.unlinkSync(path.join(ATTACH_DIR, a2.stored_name)); } catch {} }
  res.json({ ok: true, deleted: ids.length });
});
app.get('/api/notes/:id/versions', requireAuth, (req, res) => {
  const a = (req as any).auth as Authed;
  if (!noteOf(a.user.id, Number(req.params.id))) return res.status(404).json({ error: 'not found' });
  res.json(all('SELECT id, title, content, created_at FROM note_versions WHERE note_id=? ORDER BY id DESC LIMIT 50', Number(req.params.id)));
});
app.post('/api/notes/:id/versions/:vid/restore', requireAuth, requireCsrf, (req, res) => {
  const a = (req as any).auth as Authed;
  const id = Number(req.params.id);
  if (!noteOf(a.user.id, id)) return res.status(404).json({ error: 'not found' });
  const v = row<any>('SELECT * FROM note_versions WHERE id=? AND note_id=?', Number(req.params.vid), id);
  if (!v) return res.status(404).json({ error: 'not found' });
  const old = row<any>('SELECT * FROM notes WHERE id=?', id)!;
  db.prepare('INSERT INTO note_versions (note_id, title, content) VALUES (?,?,?)').run(old.id, old.title, old.content);
  db.prepare(`UPDATE notes SET title=?, content=?, revision=revision+1, updated_at=datetime('now') WHERE id=?`).run(v.title, v.content, old.id);
  refreshBacklinks(old.id, v.content, a.user.id);
  res.json(serializeNote(row('SELECT * FROM notes WHERE id=?', old.id)));
});
app.get('/api/notes/:id/backlinks', requireAuth, (req, res) => {
  const a = (req as any).auth as Authed;
  if (!noteOf(a.user.id, Number(req.params.id))) return res.status(404).json({ error: 'not found' });
  res.json(all('SELECT n.id, n.title, n.updated_at FROM backlinks b JOIN notes n ON n.id=b.source_note_id WHERE b.target_note_id=? AND n.deleted_at IS NULL AND n.user_id=?', Number(req.params.id), a.user.id).map(serializeNote));
});

// ---- attachments ----
function detectedAttachmentType(filePath: string, originalName: string): string | null {
  const data = fs.readFileSync(filePath);
  const ext = path.extname(originalName).toLowerCase();
  if (data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return ext === '.png' ? 'image/png' : null;
  if (data.length >= 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return ['.jpg', '.jpeg'].includes(ext) ? 'image/jpeg' : null;
  if (['GIF87a', 'GIF89a'].includes(data.subarray(0, 6).toString('ascii'))) return ext === '.gif' ? 'image/gif' : null;
  if (data.subarray(0, 4).toString('ascii') === 'RIFF' && data.subarray(8, 12).toString('ascii') === 'WEBP') return ext === '.webp' ? 'image/webp' : null;
  if (data.subarray(0, 5).toString('ascii') === '%PDF-') return ext === '.pdf' ? 'application/pdf' : null;
  if (['.txt', '.md'].includes(ext) && !data.includes(0)) return ext === '.md' ? 'text/markdown' : 'text/plain';
  return null;
}
const attachmentUpload = multer({ storage: multer.diskStorage({ destination: ATTACH_DIR, filename: (_req, file, cb) => cb(null, `${Date.now()}-${crypto.randomBytes(8).toString('hex')}-${path.basename(file.originalname).replace(/[^a-zA-Z0-9._-]/g, '_')}`) }), limits: { fileSize: 10 * 1024 * 1024, files: 1 } });
const importUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024, files: 1 } });
const folderImportUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 1000, fields: 2, fieldSize: 2 * 1024 * 1024 },
});
app.post('/api/notes/:id/attachments', requireAuth, requireCsrf, attachmentUpload.single('file'), (req, res) => {
  const a = (req as any).auth as Authed;
  const noteId = Number(req.params.id);
  const f = (req as any).file;
  if (!f) return res.status(400).json({ error: 'file required (png/jpg/gif/webp/pdf/txt/md, max 10MB)' });
  if (!noteOf(a.user.id, noteId)) { try { fs.unlinkSync(f.path); } catch {} return res.status(404).json({ error: 'note not found' }); }
  const mime = detectedAttachmentType(f.path, f.originalname);
  if (!mime) { try { fs.unlinkSync(f.path); } catch {} return res.status(400).json({ error: 'file content or extension is not allowed' }); }
  const r = db.prepare('INSERT INTO attachments (note_id, stored_name, original_name, mime, size) VALUES (?,?,?,?,?)').run(noteId, f.filename, path.basename(f.originalname).slice(0, 255), mime, f.size);
  res.status(201).json(row('SELECT * FROM attachments WHERE id=?', Number(r.lastInsertRowid)));
});
app.get('/api/notes/:id/attachments', requireAuth, (req, res) => {
  const a = (req as any).auth as Authed;
  if (!noteOf(a.user.id, Number(req.params.id))) return res.status(404).json({ error: 'not found' });
  res.json(all('SELECT * FROM attachments WHERE note_id=? ORDER BY created_at DESC', Number(req.params.id)));
});
app.get('/api/attachments/:id/download', requireAuth, (req, res) => {
  const a = (req as any).auth as Authed;
  // v0.5: an attachment is only downloadable by the owner of its note.
  const att = attachmentOf(a.user.id, Number(req.params.id));
  if (!att) return res.status(404).json({ error: 'not found' });
  const full = path.join(ATTACH_DIR, path.basename(att.stored_name));
  if (!full.startsWith(ATTACH_DIR)) return res.status(400).json({ error: 'bad path' });
  res.download(full, att.original_name);
});
app.delete('/api/attachments/:id', requireAuth, requireCsrf, (req, res) => {
  const a = (req as any).auth as Authed;
  const att = attachmentOf(a.user.id, Number(req.params.id));
  if (att) { db.prepare('DELETE FROM attachments WHERE id=?').run(att.id); try { fs.unlinkSync(path.join(ATTACH_DIR, path.basename(att.stored_name))); } catch {} }
  res.json({ ok: true });
});

// ---- import / export ----
app.post('/api/import', requireAuth, requireCsrf, importUpload.single('file'), (req, res) => {
  const a = (req as any).auth as Authed;
  const f = (req as any).file; if (!f) return res.status(400).json({ error: 'only .md/.txt files' });
  const ext = path.extname(f.originalname).toLowerCase();
  if (!['.md', '.txt'].includes(ext) || f.buffer.includes(0)) return res.status(400).json({ error: 'only valid .md/.txt files' });
  const content = f.buffer.toString('utf8');
  const title = path.basename(f.originalname).replace(/\.(md|txt)$/i, '') || 'Imported';
  const r = db.prepare('INSERT INTO notes (title, content, user_id) VALUES (?,?,?)').run(title.slice(0, 200), content, a.user.id);
  const id = Number(r.lastInsertRowid); refreshBacklinks(id, content, a.user.id);
  res.status(201).json(serializeNote(row('SELECT * FROM notes WHERE id=?', id)));
});
app.post('/api/import/folder', requireAuth, requireCsrf, (req, res, next) => {
  const contentLength = Number(req.headers['content-length'] || 0);
  if (contentLength > 100 * 1024 * 1024) return res.status(413).json({ error: 'folder import exceeds 100MB' });
  folderImportUpload.array('files', 1000)(req, res, (uploadError) => {
    if (uploadError) return next(uploadError);
    const a = (req as any).auth as Authed;
    const files = ((req as any).files || []) as Express.Multer.File[];
    if (files.length === 0) return res.status(400).json({ error: 'at least one Markdown file is required' });

    let rawPaths: unknown;
    try { rawPaths = JSON.parse(String(req.body?.paths || '[]')); }
    catch { return res.status(400).json({ error: 'invalid folder paths' }); }
    if (!Array.isArray(rawPaths) || rawPaths.length !== files.length) return res.status(400).json({ error: 'folder paths do not match uploaded files' });

    const entries: { file: Express.Multer.File; parts: string[]; content: string }[] = [];
    const decoder = new TextDecoder('utf-8', { fatal: true });
    for (let i = 0; i < files.length; i++) {
      const rawPath = String(rawPaths[i] || '').replace(/\\/g, '/');
      if (!rawPath || rawPath.startsWith('/') || rawPath.includes('\0') || rawPath.length > 1200) return res.status(400).json({ error: 'invalid relative path' });
      const parts = rawPath.split('/');
      if (parts.length < 2 || parts.some(part => !part || part === '.' || part === '..')) return res.status(400).json({ error: 'invalid relative path' });
      if (path.posix.extname(parts.at(-1)!).toLowerCase() !== '.md' || files[i].buffer.includes(0)) return res.status(400).json({ error: 'only valid UTF-8 .md files are allowed' });
      let content: string;
      try { content = decoder.decode(files[i].buffer); }
      catch { return res.status(400).json({ error: 'only valid UTF-8 .md files are allowed' }); }
      entries.push({ file: files[i], parts, content });
    }

    const firstRoot = entries[0].parts[0];
    if (!entries.every(entry => entry.parts[0] === firstRoot)) return res.status(400).json({ error: 'all files must come from one selected folder' });

    let rootTitle = cleanTitle(firstRoot);
    const baseTitle = rootTitle;
    let suffix = 2;
    while (row('SELECT id FROM notebooks WHERE user_id=? AND parent_id IS NULL AND title=?', a.user.id, rootTitle)) {
      const suffixText = ` (${suffix++})`;
      rootTitle = `${baseTitle.slice(0, 200 - suffixText.length)}${suffixText}`;
    }

    const notebookByPath = new Map<string, number>();
    const createdNotes: { id: number; content: string }[] = [];
    let rootNotebookId = 0;
    try {
      db.exec('BEGIN IMMEDIATE');
      const root = db.prepare('INSERT INTO notebooks (title, parent_id, user_id) VALUES (?,NULL,?)').run(rootTitle, a.user.id);
      rootNotebookId = Number(root.lastInsertRowid);
      notebookByPath.set(firstRoot, rootNotebookId);

      for (const entry of entries.sort((left, right) => left.parts.join('/').localeCompare(right.parts.join('/'), 'vi'))) {
        let parentId = rootNotebookId;
        let currentPath = firstRoot;
        for (const segment of entry.parts.slice(1, -1)) {
          currentPath += `/${segment}`;
          const knownId = notebookByPath.get(currentPath);
          if (knownId) { parentId = knownId; continue; }
          const inserted = db.prepare('INSERT INTO notebooks (title, parent_id, user_id) VALUES (?,?,?)')
            .run(cleanTitle(segment), parentId, a.user.id);
          parentId = Number(inserted.lastInsertRowid);
          notebookByPath.set(currentPath, parentId);
        }
        const fileName = entry.parts.at(-1)!;
        const title = cleanTitle(fileName.slice(0, -path.posix.extname(fileName).length));
        const sortOrder = nextSortOrder(a.user.id, parentId, null);
        const inserted = db.prepare('INSERT INTO notes (notebook_id, title, content, sort_order, user_id) VALUES (?,?,?,?,?)')
          .run(parentId, title, entry.content, sortOrder, a.user.id);
        createdNotes.push({ id: Number(inserted.lastInsertRowid), content: entry.content });
      }
      for (const note of createdNotes) refreshBacklinks(note.id, note.content, a.user.id);
      db.exec('COMMIT');
    } catch (error) {
      try { db.exec('ROLLBACK'); } catch {}
      return next(error);
    }

    const firstNote = createdNotes.length ? serializeNote(row('SELECT * FROM notes WHERE id=?', createdNotes[0].id)) : null;
    res.status(201).json({
      rootNotebookId,
      rootTitle,
      notebooksCreated: notebookByPath.size,
      notesCreated: createdNotes.length,
      firstNote,
    });
  });
});
app.get('/api/notes/:id/export', requireAuth, (req, res) => {
  const a = (req as any).auth as Authed;
  const n = noteOf(a.user.id, Number(req.params.id));
  if (!n) return res.status(404).json({ error: 'not found' });
  res.setHeader('Content-Disposition', `attachment; filename="${n.id}.md"`);
  res.type('text/markdown').send(`# ${n.title}\n\n${n.content}\n`);
});
app.get('/api/export/all', requireAuth, (req, res) => {
  const a = (req as any).auth as Authed;
  const notes = all<any>('SELECT * FROM notes WHERE deleted_at IS NULL AND user_id=?', a.user.id).map(serializeNote);
  res.setHeader('Content-Disposition', 'attachment; filename="homenotes-export.json"');
  res.json({ app: 'homenotes-ai', version: APP_VERSION, exportedAt: new Date().toISOString(), notes });
});
app.get('/api/export/zip', requireAuth, (req, res) => {
  const a = (req as any).auth as Authed;
  const notes = all<any>('SELECT * FROM notes WHERE deleted_at IS NULL AND user_id=?', a.user.id);
  res.setHeader('Content-Disposition', 'attachment; filename="homenotes-export.zip"');
  const archive = new (archiver as any).ZipArchive({ zlib: { level: 9 } });
  archive.pipe(res);
  for (const n of notes) {
    archive.append(`# ${n.title}\n\n${n.content}\n`, { name: `${n.id}-${String(n.title).replace(/[^a-zA-Z0-9-_]+/g, '_').slice(0, 60)}.md` });
    // v0.5: include the note's attachments so an export is a real backup of content.
    for (const att of all<any>('SELECT * FROM attachments WHERE note_id=?', n.id)) {
      const full = path.join(ATTACH_DIR, path.basename(att.stored_name));
      if (fs.existsSync(full)) {
        const safeName = String(att.original_name).replace(/[^a-zA-Z0-9._-]+/g, '_').slice(0, 80) || 'file';
        archive.file(full, { name: `attachments/${n.id}-${safeName}` });
      }
    }
  }
  archive.finalize();
});

// ---- encrypted backup (Phase D) ----
// Backups contain EVERY user's data, so all backup endpoints are admin-only
// (first-created user). The passphrase is used transiently in memory and is
// never stored, logged, or included in a backup file.
function requireAdmin(req: any, res: any, next: any) {
  const a = (req as any).auth as Authed;
  if (!isAdmin(a.user.id)) return res.status(403).json({ error: 'admin only' });
  next();
}
function getAutoKey(): { key: Buffer; salt: Buffer } | null {
  const enc = getSetting('backup_auto_key_enc');
  const saltB64 = getSetting('backup_auto_salt');
  if (!enc || !saltB64) return null;
  try { return { key: decryptWithServerKey(enc), salt: Buffer.from(saltB64, 'base64') }; } catch { return null; }
}
function insertBackupRow(rec: { fileName: string; size: number; manifest: any }, storage: string, driveFileId: string | null = null): number {
  const r = db.prepare('INSERT INTO backups (file_name, storage, drive_file_id, size, counts_json, checksum, status) VALUES (?,?,?,?,?,?,?)')
    .run(rec.fileName, storage, driveFileId, rec.size, JSON.stringify(rec.manifest.counts), rec.manifest.payloadSha256, 'ok');
  return Number(r.lastInsertRowid);
}
function getDriveClient(): { clientId: string; clientSecret: string } | null {
  const enc = getSetting('drive_client_enc');
  if (!enc) return null;
  try { return JSON.parse(decryptWithServerKey(enc).toString('utf8')); } catch { return null; }
}
function getDriveTokens(): DriveTokens | null {
  const enc = getSetting('drive_token_enc');
  if (!enc) return null;
  try { return JSON.parse(decryptWithServerKey(enc).toString('utf8')) as DriveTokens; } catch { return null; }
}
function saveDriveTokens(t: DriveTokens) {
  setSetting('drive_token_enc', encryptWithServerKey(Buffer.from(JSON.stringify(t), 'utf8')));
  setSetting('drive_status', 'connected');
}
function getDriveProvider(): GoogleDriveProvider | null {
  const client = getDriveClient();
  if (!client || !getDriveTokens()) return null;
  return new GoogleDriveProvider(client.clientId, client.clientSecret, getDriveTokens, saveDriveTokens);
}
function driveRedirectUri(req: any): string {
  const base = (process.env.HOMENOTES_PUBLIC_URL || '').replace(/\/$/, '');
  if (base) return `${base}/api/drive/callback`;
  return `${req.protocol}://${req.get('host')}/api/drive/callback`;
}
async function enforceRetention() {
  const retention = Math.max(3, parseInt(getSetting('backup_retention') || '7', 10) || 7);
  const rows = all<any>('SELECT * FROM backups ORDER BY created_at DESC');
  if (rows.length <= retention) return;
  // Never delete all backups: the newest `retention` rows (min 3) always stay.
  for (const r of rows.slice(retention)) {
    try { fs.unlinkSync(path.join(BACKUP_DIR, path.basename(r.file_name))); } catch {}
    if (r.drive_file_id) {
      try { const p = getDriveProvider(); if (p) await p.remove(r.drive_file_id); } catch (e) { log('retention drive delete failed', { id: r.id }); }
    }
    db.prepare('DELETE FROM backups WHERE id=?').run(r.id);
    log('backup retention deleted', { id: r.id, file: r.file_name });
  }
}
async function runAutoBackup(reason: string) {
  const keyRec = getAutoKey();
  if (!keyRec) {
    setSetting('backup_last_error', 'Auto backup chưa có khóa: hãy thiết lập passphrase trong Settings → Backup & Restore.');
    log('auto backup skipped (no key)', { reason });
    return;
  }
  try {
    const rec = createBackupFromKey(keyRec.key, keyRec.salt);
    const id = insertBackupRow(rec, 'local');
    setSetting('backup_last_run', new Date().toISOString());
    setSetting('backup_last_ok', new Date().toISOString());
    setSetting('backup_last_error', '');
    await enforceRetention();
    const provider = getDriveProvider();
    if (provider) {
      try {
        const data = fs.readFileSync(path.join(BACKUP_DIR, rec.fileName));
        const driveId = await provider.upload(rec.fileName, data);
        db.prepare('UPDATE backups SET drive_file_id=?, storage=? WHERE id=?').run(driveId, 'local+drive', id);
      } catch (e: any) { log('auto backup drive upload failed', { error: String(e?.message || e) }); }
    }
    log('auto backup ok', { file: rec.fileName, reason });
  } catch (e: any) {
    setSetting('backup_last_error', String(e?.message || e));
    log('auto backup failed', { error: String(e?.message || e) });
  }
}
let backupTimer: any = null;
function backupIntervalMs(): number | null {
  const s = getSetting('backup_schedule') || 'off';
  if (s === '6h') return 6 * 3600 * 1000;
  if (s === 'daily') return 24 * 3600 * 1000;
  if (s === 'weekly') return 7 * 24 * 3600 * 1000;
  if (s === 'custom') {
    const m = parseInt(getSetting('backup_custom_minutes') || '360', 10);
    return m >= 15 && m <= 43200 ? m * 60 * 1000 : null;
  }
  return null;
}
function scheduleBackup() {
  if (backupTimer) clearTimeout(backupTimer);
  const interval = backupIntervalMs();
  if (!interval) return;
  const lastRun = getSetting('backup_last_run');
  const next = lastRun ? new Date(lastRun).getTime() + interval : Date.now() + interval;
  // Missed schedule (e.g. server was down): catch up 60s after startup.
  const delay = Math.max(60_000, next - Date.now());
  backupTimer = setTimeout(async () => { await runAutoBackup('schedule'); scheduleBackup(); }, delay);
  log('backup scheduled', { inMs: delay });
}

app.get('/api/backup/status', requireAuth, requireAdmin, (_req, res) => {
  const driveTokens = getDriveTokens();
  const count = row<{ n: number }>('SELECT COUNT(*) n FROM backups')!.n;
  res.json({
    drive: { connected: !!driveTokens, email: getSetting('drive_email') || null, status: getSetting('drive_status') || 'disconnected' },
    schedule: getSetting('backup_schedule') || 'off',
    customMinutes: Number(getSetting('backup_custom_minutes') || 360),
    retention: Number(getSetting('backup_retention') || 7),
    autoKeySet: !!getAutoKey(),
    lastRun: getSetting('backup_last_run') || null,
    lastOk: getSetting('backup_last_ok') || null,
    lastError: getSetting('backup_last_error') || null,
    count,
  });
});
app.get('/api/backup/list', requireAuth, requireAdmin, (_req, res) => {
  res.json(all('SELECT id, file_name, storage, drive_file_id, size, counts_json, checksum, status, created_at FROM backups ORDER BY created_at DESC LIMIT 100'));
});
app.get('/api/backup/recovery-key', requireAuth, requireAdmin, (_req, res) => {
  // Generated fresh on each call, never stored or logged. The UI shows it
  // once and the user must save it outside the server.
  res.json({ key: generateRecoveryKey() });
});
app.post('/api/backup/create', requireAuth, requireAdmin, requireCsrf, async (req, res) => {
  const passphrase = typeof req.body?.passphrase === 'string' ? req.body.passphrase : '';
  let rec: ReturnType<typeof createBackupFromKey>;
  try {
    if (passphrase) rec = createBackupFromPassphrase(passphrase);
    else {
      const keyRec = getAutoKey();
      if (!keyRec) return res.status(400).json({ error: 'no passphrase given and no auto-backup key set' });
      rec = createBackupFromKey(keyRec.key, keyRec.salt);
    }
  } catch (e: any) {
    return res.status(400).json({ error: e.message });
  }
  const id = insertBackupRow(rec, 'local');
  setSetting('backup_last_run', new Date().toISOString());
  setSetting('backup_last_ok', new Date().toISOString());
  setSetting('backup_last_error', '');
  await enforceRetention();
  let driveFileId: string | null = null;
  let driveError: string | null = null;
  const provider = getDriveProvider();
  if (provider) {
    try {
      const data = fs.readFileSync(path.join(BACKUP_DIR, rec.fileName));
      driveFileId = await provider.upload(rec.fileName, data);
      db.prepare('UPDATE backups SET drive_file_id=?, storage=? WHERE id=?').run(driveFileId, 'local+drive', id);
    } catch (e: any) { driveError = String(e?.message || e); log('backup drive upload failed', { error: driveError }); }
  }
  log('backup created', { id, file: rec.fileName, size: rec.size, drive: !!driveFileId });
  res.status(201).json({ id, fileName: rec.fileName, size: rec.size, counts: rec.manifest.counts, checksum: rec.manifest.payloadSha256, fingerprint: datasetFingerprint(rec.manifest), createdAt: rec.createdAt, driveFileId, driveError });
});
app.get('/api/backup/:id/download', requireAuth, requireAdmin, (req, res) => {
  const b = row<any>('SELECT * FROM backups WHERE id=?', Number(req.params.id));
  if (!b) return res.status(404).json({ error: 'not found' });
  const full = path.join(BACKUP_DIR, path.basename(b.file_name));
  if (!full.startsWith(BACKUP_DIR) || !fs.existsSync(full)) return res.status(404).json({ error: 'backup file missing on disk' });
  res.download(full, b.file_name);
});
app.post('/api/backup/:id/verify', requireAuth, requireAdmin, requireCsrf, (req, res) => {
  const b = row<any>('SELECT * FROM backups WHERE id=?', Number(req.params.id));
  if (!b) return res.status(404).json({ error: 'not found' });
  const full = path.join(BACKUP_DIR, path.basename(b.file_name));
  if (!fs.existsSync(full)) return res.status(404).json({ error: 'backup file missing on disk' });
  const buf = fs.readFileSync(full);
  let payload: any;
  try {
    const passphrase = typeof req.body?.passphrase === 'string' ? req.body.passphrase : '';
    if (passphrase) payload = decryptBackupFile(buf, passphrase);
    else {
      const keyRec = getAutoKey();
      if (!keyRec) return res.status(400).json({ error: 'passphrase required (no auto-backup key set)' });
      payload = decryptBackupFileWithKey(buf, keyRec.key);
    }
  } catch (e: any) {
    return res.status(400).json({ error: e.message });
  }
  const v = verifyPayload(payload);
  if (!v.ok) return res.status(400).json({ error: 'verification failed: ' + v.errors.join('; ') });
  res.json({ ok: true, manifest: payload.manifest, fingerprint: datasetFingerprint(payload) });
});
const restoreUpload = multer({ dest: path.join(BACKUP_DIR, '.tmp'), limits: { fileSize: 200 * 1024 * 1024 } });
app.post('/api/backup/restore', requireAuth, requireAdmin, requireCsrf, restoreUpload.single('file'), (req, res) => {
  const passphrase = String(req.body?.passphrase || '');
  if (passphrase.length < 8) {
    if ((req as any).file) try { fs.unlinkSync((req as any).file.path); } catch {}
    return res.status(400).json({ error: 'passphrase required (at least 8 characters)' });
  }
  let buf: Buffer;
  try {
    if ((req as any).file) {
      buf = fs.readFileSync((req as any).file.path);
      try { fs.unlinkSync((req as any).file.path); } catch {}
    } else if (req.body?.backupId) {
      const b = row<any>('SELECT * FROM backups WHERE id=?', Number(req.body.backupId));
      if (!b) return res.status(404).json({ error: 'backup not found' });
      const full = path.join(BACKUP_DIR, path.basename(b.file_name));
      if (!fs.existsSync(full)) return res.status(404).json({ error: 'backup file missing on disk' });
      buf = fs.readFileSync(full);
    } else {
      return res.status(400).json({ error: 'backup file or backupId required' });
    }
  } catch (e: any) {
    return res.status(400).json({ error: 'cannot read backup: ' + e.message });
  }
  let payload: any;
  try {
    payload = decryptBackupFile(buf, passphrase);
  } catch (e: any) {
    return res.status(400).json({ error: e.message });
  }
  const v = verifyPayload(payload);
  if (!v.ok) return res.status(400).json({ error: 'verification failed: ' + v.errors.join('; ') });
  try {
    restoreFromPayload(payload);
  } catch (e: any) {
    return res.status(500).json({ error: 'restore failed: ' + e.message });
  }
  // All sessions (including this one) are revoked by design: the UI must
  // send the user back to the login screen.
  clearCookie(res, 'hn_session');
  log('backup restored', { counts: payload.manifest.counts });
  res.json({ ok: true, loggedOut: true, counts: payload.manifest.counts, fingerprint: datasetFingerprint(payload) });
});
app.delete('/api/backup/:id', requireAuth, requireAdmin, requireCsrf, async (req, res) => {
  const b = row<any>('SELECT * FROM backups WHERE id=?', Number(req.params.id));
  if (!b) return res.status(404).json({ error: 'not found' });
  const total = row<{ n: number }>('SELECT COUNT(*) n FROM backups')!.n;
  if (total <= 1) return res.status(400).json({ error: 'cannot delete the last remaining backup' });
  try { fs.unlinkSync(path.join(BACKUP_DIR, path.basename(b.file_name))); } catch {}
  if (b.drive_file_id) {
    try { const p = getDriveProvider(); if (p) await p.remove(b.drive_file_id); } catch {}
  }
  db.prepare('DELETE FROM backups WHERE id=?').run(b.id);
  res.json({ ok: true });
});
app.post('/api/backup/settings', requireAuth, requireAdmin, requireCsrf, (req, res) => {
  const schedule = String(req.body?.schedule || 'off');
  if (!['off', '6h', 'daily', 'weekly', 'custom'].includes(schedule))
    return res.status(400).json({ error: 'invalid schedule' });
  const customMinutes = Number(req.body?.customMinutes ?? 360);
  if (schedule === 'custom' && (!Number.isInteger(customMinutes) || customMinutes < 15 || customMinutes > 43200))
    return res.status(400).json({ error: 'custom interval must be 15..43200 minutes' });
  const retention = Number(req.body?.retention ?? 7);
  if (!Number.isInteger(retention) || retention < 3 || retention > 100)
    return res.status(400).json({ error: 'retention must be 3..100 backups' });
  setSetting('backup_schedule', schedule);
  setSetting('backup_custom_minutes', String(customMinutes));
  setSetting('backup_retention', String(retention));
  scheduleBackup();
  res.json({ ok: true, schedule, customMinutes, retention });
});
app.post('/api/backup/setup-auto', requireAuth, requireAdmin, requireCsrf, (req, res) => {
  const passphrase = String(req.body?.passphrase || '');
  if (passphrase.length < 8) return res.status(400).json({ error: 'passphrase must be at least 8 characters' });
  // The derived key is stored encrypted under the server key, so scheduled
  // backups can run unattended. The passphrase itself is never stored; any
  // backup file remains restorable with the passphrase alone.
  const salt = crypto.randomBytes(16);
  const key = deriveBackupKey(passphrase, salt);
  setSetting('backup_auto_salt', salt.toString('base64'));
  setSetting('backup_auto_key_enc', encryptWithServerKey(key));
  res.json({ ok: true });
});
app.post('/api/backup/auto-key/clear', requireAuth, requireAdmin, requireCsrf, (_req, res) => {
  db.prepare("DELETE FROM settings WHERE key IN ('backup_auto_salt','backup_auto_key_enc')").run();
  res.json({ ok: true });
});

// ---- Google Drive (Phase D: adapter implemented, NOT tested live) ----
const driveAuthStates = new Map<string, { userId: number; redirectUri: string; expiresAt: number }>();
function createDriveAuthState(userId: number, redirectUri: string): string {
  const state = crypto.randomBytes(32).toString('base64url');
  const now = Date.now();
  for (const [key, rec] of driveAuthStates) if (rec.expiresAt <= now) driveAuthStates.delete(key);
  driveAuthStates.set(state, { userId, redirectUri, expiresAt: now + 10 * 60 * 1000 });
  return state;
}
app.get('/api/drive/status', requireAuth, requireAdmin, (_req, res) => {
  const tokens = getDriveTokens();
  res.json({
    connected: !!tokens,
    email: getSetting('drive_email') || null,
    status: getSetting('drive_status') || 'disconnected',
    clientConfigured: !!getDriveClient(),
    note: 'Drive chưa được test với tài khoản Google thật (Phase D).',
  });
});
app.post('/api/drive/setup', requireAuth, requireAdmin, requireCsrf, (req, res) => {
  const clientId = String(req.body?.clientId || '').trim();
  const clientSecret = String(req.body?.clientSecret || '').trim();
  if (!clientId || !clientSecret) return res.status(400).json({ error: 'clientId and clientSecret required' });
  // Client secret is stored server-key-encrypted, never in plaintext.
  setSetting('drive_client_enc', encryptWithServerKey(Buffer.from(JSON.stringify({ clientId, clientSecret }), 'utf8')));
  res.json({ ok: true });
});
app.get('/api/drive/auth-url', requireAuth, requireAdmin, (req, res) => {
  const client = getDriveClient();
  if (!client) return res.status(400).json({ error: 'drive client not configured — save OAuth client ID/secret first' });
  const redirectUri = driveRedirectUri(req);
  const state = createDriveAuthState((req as any).auth.user.id, redirectUri);
  res.json({ url: driveAuthUrl(client.clientId, redirectUri, state) });
});
app.get('/api/drive/callback', async (req, res) => {
  const code = String(req.query.code || '');
  const error = String(req.query.error || '');
  const state = String(req.query.state || '');
  const stateRec = driveAuthStates.get(state);
  if (state) driveAuthStates.delete(state);
  if (!stateRec || stateRec.expiresAt <= Date.now() || !isAdmin(stateRec.userId))
    return res.status(400).send('<p>Google Drive authorization state không hợp lệ hoặc đã hết hạn.</p><p><a href="/">Về HomeNotes</a></p>');
  if (error || !code) return res.status(400).send(`<p>Google Drive authorization failed: ${escapeHtml(error || 'missing code')}</p><p><a href="/">Về HomeNotes</a></p>`);
  const client = getDriveClient();
  if (!client) return res.status(400).send('<p>Drive client chưa được cấu hình.</p><p><a href="/">Về HomeNotes</a></p>');
  try {
    const tokens = await exchangeDriveCode(client.clientId, client.clientSecret, code, stateRec.redirectUri);
    saveDriveTokens(tokens);
    res.send('<p>Đã kết nối Google Drive. Bạn có thể đóng tab này và quay lại HomeNotes → Backup &amp; Restore.</p><script>setTimeout(()=>window.close(), 1500)</script>');
  } catch (e: any) {
    setSetting('drive_status', 'error');
    log('drive oauth callback failed', { message: String(e?.message || e).slice(0, 200) });
    res.status(500).send('<p>Kết nối Drive thất bại. Kiểm tra cấu hình OAuth rồi thử lại.</p><p><a href="/">Về HomeNotes</a></p>');
  }
});
app.post('/api/drive/disconnect', requireAuth, requireAdmin, requireCsrf, (_req, res) => {
  db.prepare("DELETE FROM settings WHERE key IN ('drive_token_enc','drive_email','drive_status','drive_folder_id')").run();
  res.json({ ok: true });
});

// ---- AI (Phase E) ----
// Safety contract (see SECURITY.md + docs/ai-homelab.md):
// - The server NEVER calls a provider by itself. Every call comes from an
//   explicit user action (AI sidebar button / chat send).
// - Prompts and provider responses are NEVER written to the server log.
// - The OpenAI-compatible key is stored server-key-encrypted and is never
//   returned by any endpoint. 9router is NOT implemented (not approved).
// - AI is rate-limited per user: 20 calls / 10 min (in-memory, like login).
function getAISettings(): AISettings {
  return {
    provider: (getSetting('ai_provider') || 'ollama') as AISettings['provider'],
    ollamaBase: getSetting('ai_ollama_base') || 'http://127.0.0.1:11434',
    ollamaModel: getSetting('ai_ollama_model') || '',
    openaiBase: getSetting('ai_openai_base') || 'https://api.openai.com/v1',
    openaiModel: getSetting('ai_openai_model') || '',
    openaiKeySet: !!getSetting('ai_openai_key_enc'),
  };
}
function getOpenAIKey(): string {
  const enc = getSetting('ai_openai_key_enc');
  if (!enc) return '';
  try { return decryptWithServerKey(enc).toString('utf8'); } catch { return ''; }
}
function getAIProvider(): AIProvider {
  const s = getAISettings();
  if ((s.provider as string) === '9router') throw new Error('9router chưa được phê duyệt — chưa triển khai');
  if (s.provider !== 'ollama' && s.provider !== 'openai' && s.provider !== 'fake')
    throw new Error('AI provider chưa cấu hình');
  return buildProvider(s, getOpenAIKey());
}
function aiConfigPublic(req: any) {
  const s = getAISettings();
  const a = (req as any).auth as Authed;
  return {
    provider: s.provider, ollamaBase: s.ollamaBase, ollamaModel: s.ollamaModel,
    openaiBase: s.openaiBase, openaiModel: s.openaiModel, openaiKeySet: s.openaiKeySet,
    isAdmin: isAdmin(a.user.id),
    note: s.provider === 'openai'
      ? 'Provider remote: nội dung gửi đi sẽ rời khỏi server này.'
      : s.provider === 'ollama'
        ? 'Provider local (Ollama): nội dung không rời khỏi máy chủ.'
        : 'Fake provider — chỉ dùng cho test, không phải AI thật.',
  };
}
const aiCalls = new Map<number, { count: number; until: number }>();
function aiRateLimited(userId: number): boolean {
  const e = aiCalls.get(userId);
  return !!e && e.count >= 20 && Date.now() < e.until;
}
function recordAiCall(userId: number) {
  const e = aiCalls.get(userId) || { count: 0, until: Date.now() + 10 * 60 * 1000 };
  e.count += 1; e.until = Date.now() + 10 * 60 * 1000; aiCalls.set(userId, e);
}
function ragSearch(userId: number, query: string, limit = 5): { id: number; title: string; content: string }[] {
  // A natural-language question rarely matches a note on EVERY word, so
  // RAG uses OR semantics: any matching term counts, FTS5 `rank` orders the
  // most relevant notes first. (The /api/notes?q= search keeps AND semantics:
  // it is a keyword search, not a question.)
  const terms = String(query || '').replace(/["*]/g, ' ').split(/\s+/).filter(Boolean);
  if (!terms.length) return [];
  const orQuery = terms.map((t) => `"${t}"`).join(' OR ');
  try {
    return all<any>(`SELECT n.id, n.title, n.content FROM notes n JOIN notes_fts f ON f.rowid=n.id WHERE notes_fts MATCH ? AND n.deleted_at IS NULL AND n.user_id=? ORDER BY rank LIMIT ?`, orQuery, userId, limit);
  } catch { return []; }
}
const AI_ACTIONS = ['summarize', 'spellcheck', 'rewrite', 'translate', 'checklist', 'log', 'compose'] as const;
type AIAction = (typeof AI_ACTIONS)[number];
function actionPrompt(action: AIAction, title: string, body: string, targetLang?: string): string {
  const head = (t: string) => t + '\n\n';
  switch (action) {
    case 'summarize':
      return head('Tóm tắt ngắn gọn ghi chú sau bằng tiếng Việt, giữ lại ý chính và các dữ kiện quan trọng. Trả lời bằng Markdown.') + `[ACTION:summarize]\n[NOTE:${title}]\n${body}`;
    case 'spellcheck':
      return head('Kiểm tra chính tả và ngữ pháp đoạn văn sau (tiếng Việt), liệt kê lỗi và bản sửa. Không thay đổi ý nghĩa.') + `[ACTION:spellcheck]\n${body}`;
    case 'rewrite':
      return head('Viết lại đoạn văn sau cho mạch lạc, rõ ràng hơn, giữ nguyên ý và giọng điệu. Trả về chỉ bản viết lại.') + `[ACTION:rewrite]\n${body}`;
    case 'translate': {
      const toEn = targetLang === 'en';
      return head(`Dịch đoạn văn sau sang ${toEn ? 'tiếng Anh' : 'tiếng Việt'}, giữ nguyên định dạng Markdown.`) + `[ACTION:translate:${toEn ? 'en' : 'vi'}]\n${body}`;
    }
    case 'checklist':
      return head('Trích xuất các việc cần làm từ ghi chú sau thành checklist Markdown (mỗi dòng "- [ ] ...").') + `[ACTION:checklist]\n[NOTE:${title}]\n${body}`;
    case 'log':
      return head('Phân tích log sau, tóm tắt lỗi chính và gợi ý khắc phục, bằng tiếng Việt.') + `[ACTION:log]\n${body}`;
    case 'compose':
      return head('Tạo nội dung Markdown hoàn chỉnh theo mô tả sau. Nếu người dùng yêu cầu biểu mẫu, hãy tạo cấu trúc rõ ràng với tiêu đề, trường điền, bảng hoặc checklist phù hợp. Không giải thích quá trình; chỉ trả về nội dung cuối cùng để chèn vào ghi chú.') + `[ACTION:compose]\n${body}`;
  }
}

app.get('/api/ai/config', requireAuth, (req, res) => { res.json(aiConfigPublic(req)); });
app.post('/api/ai/config', requireAuth, requireAdmin, requireCsrf, (req, res) => {
  const b = req.body || {};
  const provider = String(b.provider || '');
  if (provider === '9router') return res.status(400).json({ error: '9router chưa được phê duyệt — chưa triển khai' });
  if (!['ollama', 'openai', 'fake'].includes(provider)) return res.status(400).json({ error: 'provider phải là ollama, openai hoặc fake' });
  const ollamaBase = String(b.ollamaBase || 'http://127.0.0.1:11434').trim();
  const ollamaModel = String(b.ollamaModel || '').trim().slice(0, 100);
  const openaiBase = String(b.openaiBase || 'https://api.openai.com/v1').trim();
  const openaiModel = String(b.openaiModel || '').trim().slice(0, 100);
  if (!/^https?:\/\//i.test(ollamaBase) || !/^https?:\/\//i.test(openaiBase))
    return res.status(400).json({ error: 'base URL phải là http(s)' });
  setSetting('ai_provider', provider);
  setSetting('ai_ollama_base', ollamaBase);
  setSetting('ai_ollama_model', ollamaModel);
  setSetting('ai_openai_base', openaiBase);
  setSetting('ai_openai_model', openaiModel);
  if (b.clearKey) db.prepare("DELETE FROM settings WHERE key='ai_openai_key_enc'").run();
  else if (typeof b.openaiKey === 'string' && b.openaiKey.length > 0)
    setSetting('ai_openai_key_enc', encryptWithServerKey(Buffer.from(b.openaiKey, 'utf8')));
  res.json({ ok: true, ...aiConfigPublic(req) });
});
app.post('/api/ai/test', requireAuth, requireAdmin, requireCsrf, async (req, res) => {
  const s = getAISettings();
  try {
    if (s.provider === 'fake') return res.json({ ok: true, models: [], note: 'Fake provider luôn sẵn sàng (chỉ dùng cho test).' });
    if (s.provider === 'ollama') {
      const r = await checkOllama(s.ollamaBase);
      return res.json({ ok: r.ok, models: r.models, error: r.error });
    }
    const key = getOpenAIKey();
    if (!key) return res.json({ ok: false, models: [], error: 'Chưa cấu hình API key' });
    const r = await checkOpenAI(s.openaiBase, key);
    return res.json({ ok: r.ok, models: r.models, error: r.error });
  } catch (e: any) {
    return res.json({ ok: false, models: [], error: String(e?.message || e) });
  }
});
// One-shot AI action on a note (or pasted text for log analysis).
app.post('/api/ai/run', requireAuth, requireCsrf, async (req, res) => {
  const a = (req as any).auth as Authed;
  if (aiRateLimited(a.user.id)) return res.status(429).json({ error: 'quá nhiều yêu cầu AI, thử lại sau 10 phút' });
  const b = req.body || {};
  const action = String(b.action || '') as AIAction;
  if (!AI_ACTIONS.includes(action)) return res.status(400).json({ error: 'action không hợp lệ' });
  let title = '';
  let body = '';
  if (action === 'log') {
    body = String(b.text || '').slice(0, 20000);
    if (!body.trim()) return res.status(400).json({ error: 'chưa có log để phân tích' });
  } else if (action === 'compose') {
    body = String(b.text || '').trim().slice(0, 8000);
    if (!body) return res.status(400).json({ error: 'chưa có mô tả nội dung cần tạo' });
    const n = b.noteId ? noteOf(a.user.id, Number(b.noteId)) : null;
    title = n?.title || 'Nội dung mới';
  } else {
    const n = noteOf(a.user.id, Number(b.noteId));
    if (!n) return res.status(404).json({ error: 'not found' });
    title = n.title;
    body = typeof b.text === 'string' ? b.text.slice(0, 50000) : n.content;
    if (!body.trim() && action !== 'translate') return res.status(400).json({ error: 'ghi chú trống' });
  }
  let provider: AIProvider;
  try { provider = getAIProvider(); } catch (e: any) { return res.status(400).json({ error: e.message }); }
  recordAiCall(a.user.id);
  const messages: ChatMessage[] = [
    { role: 'system', content: 'Bạn là trợ lý ghi chú trong HomeNotes AI. Trả lời bằng tiếng Việt trừ khi người dùng yêu cầu dịch.' },
    { role: 'user', content: actionPrompt(action, title, body, String(b.targetLang || 'en')) },
  ];
  try {
    const result = await provider.chat(messages);
    const s = getAISettings();
    res.json({ ok: true, result, provider: provider.id, providerLabel: provider.label, remote: provider.remote, model: s.provider === 'openai' ? s.openaiModel : s.ollamaModel, charsSent: body.length });
  } catch (e: any) {
    res.status(502).json({ error: 'AI lỗi: ' + String(e?.message || e).slice(0, 300) });
  }
});
// RAG chat with notes. Body: { chatId?, message, mode: 'current'|'selected'|'search',
// noteId?, noteIds?, stream?: boolean }. Sources are always returned.
app.post('/api/ai/chat', requireAuth, requireCsrf, async (req, res) => {
  const a = (req as any).auth as Authed;
  if (aiRateLimited(a.user.id)) return res.status(429).json({ error: 'quá nhiều yêu cầu AI, thử lại sau 10 phút' });
  const b = req.body || {};
  const message = String(b.message || '').trim().slice(0, 4000);
  if (!message) return res.status(400).json({ error: 'chưa có câu hỏi' });
  const mode = String(b.mode || 'search');
  let sources: { id: number; title: string; content: string }[] = [];
  if (mode === 'current' && b.noteId) {
    const n = noteOf(a.user.id, Number(b.noteId));
    if (n) sources = [{ id: n.id, title: n.title, content: n.content }];
  } else if (mode === 'selected' && Array.isArray(b.noteIds)) {
    for (const id of b.noteIds.slice(0, 10)) {
      const n = noteOf(a.user.id, Number(id));
      if (n) sources.push({ id: n.id, title: n.title, content: n.content });
    }
  } else {
    sources = ragSearch(a.user.id, message, 5);
  }
  const context = sources.length
    ? '[SOURCES]\n' + sources.map((s) => `Nguồn: ${s.title}\n${String(s.content || '').slice(0, 2000)}`).join('\n---\n') + '\n[/SOURCES]\n'
    : '[SOURCES]\n(không tìm thấy ghi chú liên quan)\n[/SOURCES]\n';
  const messages: ChatMessage[] = [
    { role: 'system', content: 'Bạn là trợ lý ghi chú trong HomeNotes AI. Chỉ trả lời dựa trên các nguồn ghi chú được cung cấp; với mỗi ý quan trọng, ghi rõ nguồn là ghi chú nào. Nếu không đủ thông tin, hãy nói rõ là không tìm thấy trong ghi chú. Trả lời bằng tiếng Việt.' },
    { role: 'user', content: context + '\nCâu hỏi: ' + message },
  ];
  let provider: AIProvider;
  try { provider = getAIProvider(); } catch (e: any) { return res.status(400).json({ error: e.message }); }
  recordAiCall(a.user.id);
  const srcMeta = sources.map((s) => ({ id: s.id, title: s.title }));
  const s = getAISettings();
  // Resolve / create the chat row (owned by the caller).
  let chatId = Number(b.chatId) || 0;
  if (chatId) {
    const c = row<any>('SELECT * FROM ai_chats WHERE id=? AND user_id=?', chatId, a.user.id);
    if (!c) return res.status(404).json({ error: 'chat not found' });
  } else {
    const r = db.prepare('INSERT INTO ai_chats (user_id, title) VALUES (?,?)').run(a.user.id, message.slice(0, 60));
    chatId = Number(r.lastInsertRowid);
  }
  db.prepare('INSERT INTO ai_messages (chat_id, role, content) VALUES (?,?,?)').run(chatId, 'user', message);
  db.prepare('UPDATE ai_chats SET updated_at=datetime(\'now\') WHERE id=?').run(chatId);
  const saveAssistant = (text: string) => {
    db.prepare('INSERT INTO ai_messages (chat_id, role, content, sources_json) VALUES (?,?,?,?)')
      .run(chatId, 'assistant', text, JSON.stringify(srcMeta));
    db.prepare('UPDATE ai_chats SET updated_at=datetime(\'now\') WHERE id=?').run(chatId);
  };
  if (b.stream) {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    let full = '';
    try {
      for await (const delta of provider.chatStream(messages)) {
        full += delta;
        res.write(`data: ${JSON.stringify({ delta })}\n\n`);
      }
      saveAssistant(full);
      res.write(`data: ${JSON.stringify({ done: true, chatId, sources: srcMeta, provider: provider.id, remote: provider.remote })}\n\n`);
    } catch (e: any) {
      res.write(`data: ${JSON.stringify({ error: 'AI lỗi: ' + String(e?.message || e).slice(0, 300) })}\n\n`);
    }
    res.end();
    return;
  }
  try {
    const reply = await provider.chat(messages);
    saveAssistant(reply);
    res.json({ ok: true, chatId, reply, sources: srcMeta, provider: provider.id, providerLabel: provider.label, remote: provider.remote, model: s.provider === 'openai' ? s.openaiModel : s.ollamaModel });
  } catch (e: any) {
    res.status(502).json({ error: 'AI lỗi: ' + String(e?.message || e).slice(0, 300) });
  }
});
app.get('/api/ai/chats', requireAuth, (req, res) => {
  const a = (req as any).auth as Authed;
  res.json(all('SELECT id, title, created_at, updated_at FROM ai_chats WHERE user_id=? ORDER BY updated_at DESC LIMIT 50', a.user.id));
});
app.get('/api/ai/chats/:id', requireAuth, (req, res) => {
  const a = (req as any).auth as Authed;
  const c = row<any>('SELECT * FROM ai_chats WHERE id=? AND user_id=?', Number(req.params.id), a.user.id);
  if (!c) return res.status(404).json({ error: 'not found' });
  res.json({ ...c, messages: all('SELECT id, role, content, sources_json, created_at FROM ai_messages WHERE chat_id=? ORDER BY id ASC', c.id)
    .map((m: any) => ({ ...m, sources: JSON.parse(m.sources_json || '[]') })) });
});
app.delete('/api/ai/chats/:id', requireAuth, requireCsrf, (req, res) => {
  const a = (req as any).auth as Authed;
  db.prepare('DELETE FROM ai_chats WHERE id=? AND user_id=?').run(Number(req.params.id), a.user.id);
  res.json({ ok: true });
});

// ---- Homelab (Phase E, admin-only, read-only collectors) ----
function serializeHLServer(s: any) {
  const st = row<any>('SELECT * FROM hl_status WHERE server_id=?', s.id);
  let metrics: HLMetrics | null = null;
  let collectedAt: string | null = null;
  let ok: boolean | null = null;
  let error: string | null = null;
  if (st) {
    try { metrics = JSON.parse(st.metrics_json || '{}'); } catch { metrics = null; }
    collectedAt = st.collected_at;
    ok = !!st.ok;
    error = st.error || null;
  }
  return { ...s, status: { collected: !!st, ok, metrics, error, collectedAt } };
}
function cleanSshUser(value: unknown): string {
  const user = String(value ?? 'muse-agent').trim();
  if (!/^[a-zA-Z0-9_][a-zA-Z0-9._-]{0,63}$/.test(user)) throw new Error('SSH user không hợp lệ');
  return user;
}
function cleanSshIdentityFile(value: unknown): string | null {
  const file = String(value ?? '').trim().slice(0, 300);
  if (!file) return null;
  if (file.startsWith('-') || /[\r\n\0]/.test(file)) throw new Error('identity file không hợp lệ');
  return file;
}
function cleanSshHost(value: unknown): string {
  const host = String(value ?? '').trim();
  if (!/^[a-zA-Z0-9][a-zA-Z0-9.:-]{0,199}$/.test(host)) throw new Error('SSH host không hợp lệ');
  return host;
}
app.get('/api/homelab/servers', requireAuth, requireAdmin, (_req, res) => {
  res.json(all('SELECT * FROM hl_servers ORDER BY name').map(serializeHLServer));
});
app.post('/api/homelab/servers', requireAuth, requireAdmin, requireCsrf, (req, res) => {
  const b = req.body || {};
  const name = String(b.name || '').trim().slice(0, 100);
  let host: string;
  let sshUser: string;
  let proxyJump: string | null;
  let identityFile: string | null;
  try { host = cleanSshHost(b.host); sshUser = cleanSshUser(b.sshUser); proxyJump = normalizeProxyJump(b.proxyCommand); identityFile = cleanSshIdentityFile(b.identityFile); }
  catch (e: any) { return res.status(400).json({ error: e.message }); }
  if (!name || !host) return res.status(400).json({ error: 'name và host là bắt buộc' });
  const port = Number(b.port ?? 22);
  if (!Number.isInteger(port) || port < 1 || port > 65535) return res.status(400).json({ error: 'port phải là 1..65535' });
  const role = ['server', 'docker', 'proxy', 'camera', 'router', 'other'].includes(String(b.role)) ? String(b.role) : 'server';
  const r = db.prepare('INSERT INTO hl_servers (name, role, host, port, ssh_user, identity_file, proxy_command, services, notes) VALUES (?,?,?,?,?,?,?,?,?)')
    .run(name, role, host, port, sshUser,
      identityFile,
      proxyJump,
      String(b.services || '').trim().slice(0, 300),
      String(b.notes || '').trim().slice(0, 2000));
  res.status(201).json(serializeHLServer(row('SELECT * FROM hl_servers WHERE id=?', Number(r.lastInsertRowid))));
});
app.put('/api/homelab/servers/:id', requireAuth, requireAdmin, requireCsrf, (req, res) => {
  const id = Number(req.params.id);
  const cur = row<any>('SELECT * FROM hl_servers WHERE id=?', id);
  if (!cur) return res.status(404).json({ error: 'not found' });
  const b = req.body || {};
  const port = b.port !== undefined ? Number(b.port) : cur.port;
  if (!Number.isInteger(port) || port < 1 || port > 65535) return res.status(400).json({ error: 'port phải là 1..65535' });
  let host: string;
  let sshUser: string;
  let proxyJump: string | null;
  let identityFile: string | null;
  try {
    host = cleanSshHost(b.host ?? cur.host);
    sshUser = cleanSshUser(b.sshUser ?? cur.ssh_user);
    proxyJump = b.proxyCommand !== undefined ? normalizeProxyJump(b.proxyCommand) : normalizeProxyJump(cur.proxy_command);
    identityFile = b.identityFile !== undefined ? cleanSshIdentityFile(b.identityFile) : cur.identity_file;
  } catch (e: any) { return res.status(400).json({ error: e.message }); }
  db.prepare(`UPDATE hl_servers SET name=?, role=?, host=?, port=?, ssh_user=?, identity_file=?, proxy_command=?, services=?, notes=?, updated_at=datetime('now') WHERE id=?`)
    .run(
      String(b.name ?? cur.name).trim().slice(0, 100) || cur.name,
      ['server', 'docker', 'proxy', 'camera', 'router', 'other'].includes(String(b.role)) ? String(b.role) : cur.role,
      host,
      port,
      sshUser,
      identityFile,
      proxyJump,
      String(b.services ?? cur.services).trim().slice(0, 300),
      String(b.notes ?? cur.notes).trim().slice(0, 2000),
      id);
  res.json(serializeHLServer(row('SELECT * FROM hl_servers WHERE id=?', id)));
});
app.delete('/api/homelab/servers/:id', requireAuth, requireAdmin, requireCsrf, (req, res) => {
  db.prepare('DELETE FROM hl_servers WHERE id=?').run(Number(req.params.id));
  res.json({ ok: true });
});
const collecting = new Set<number>();
app.post('/api/homelab/servers/:id/collect', requireAuth, requireAdmin, requireCsrf, async (req, res) => {
  const id = Number(req.params.id);
  const s = row<any>('SELECT * FROM hl_servers WHERE id=?', id);
  if (!s) return res.status(404).json({ error: 'not found' });
  if (collecting.has(id)) return res.status(409).json({ error: 'đang thu thập số liệu cho server này' });
  collecting.add(id);
  try {
    const result = await collectServer(s as HLServer);
    db.prepare(`INSERT INTO hl_status (server_id, ok, metrics_json, error, collected_at) VALUES (?,?,?,?,?)
      ON CONFLICT(server_id) DO UPDATE SET ok=excluded.ok, metrics_json=excluded.metrics_json, error=excluded.error, collected_at=excluded.collected_at`)
      .run(id, result.ok ? 1 : 0, JSON.stringify(result.metrics), result.error || null, result.collectedAt);
    res.json({ ok: result.ok, metrics: result.metrics, error: result.error, collectedAt: result.collectedAt });
  } finally {
    collecting.delete(id);
  }
});
app.get('/api/homelab/overview', requireAuth, requireAdmin, (_req, res) => {
  const servers = all('SELECT * FROM hl_servers ORDER BY name').map(serializeHLServer);
  const openIncidents = row<{ n: number }>("SELECT COUNT(*) n FROM hl_incidents WHERE status='open'")!.n;
  res.json({ servers, openIncidents });
});
app.get('/api/homelab/incidents', requireAuth, requireAdmin, (_req, res) => {
  res.json(all(`SELECT i.*, s.name server_name FROM hl_incidents i LEFT JOIN hl_servers s ON s.id=i.server_id ORDER BY i.occurred_at DESC LIMIT 100`));
});
app.post('/api/homelab/incidents', requireAuth, requireAdmin, requireCsrf, (req, res) => {
  const b = req.body || {};
  const title = String(b.title || '').trim().slice(0, 200);
  if (!title) return res.status(400).json({ error: 'title là bắt buộc' });
  const serverId = b.serverId ? Number(b.serverId) : null;
  if (serverId !== null && !row('SELECT id FROM hl_servers WHERE id=?', serverId)) return res.status(400).json({ error: 'server not found' });
  const r = db.prepare('INSERT INTO hl_incidents (server_id, title, description, status, occurred_at) VALUES (?,?,?,?,?)')
    .run(serverId, title, String(b.description || '').slice(0, 5000), String(b.status || 'open') === 'resolved' ? 'resolved' : 'open', String(b.occurredAt || new Date().toISOString()).slice(0, 30));
  res.status(201).json(row('SELECT * FROM hl_incidents WHERE id=?', Number(r.lastInsertRowid)));
});
app.put('/api/homelab/incidents/:id', requireAuth, requireAdmin, requireCsrf, (req, res) => {
  const id = Number(req.params.id);
  const cur = row<any>('SELECT * FROM hl_incidents WHERE id=?', id);
  if (!cur) return res.status(404).json({ error: 'not found' });
  const b = req.body || {};
  const status = String(b.status || cur.status) === 'resolved' ? 'resolved' : 'open';
  db.prepare(`UPDATE hl_incidents SET title=?, description=?, status=?, occurred_at=?, resolved_at=? WHERE id=?`)
    .run(String(b.title ?? cur.title).trim().slice(0, 200) || cur.title,
      String(b.description ?? cur.description).slice(0, 5000),
      status,
      String(b.occurredAt ?? cur.occurred_at).slice(0, 30),
      status === 'resolved' ? (cur.resolved_at || new Date().toISOString()) : null,
      id);
  res.json(row('SELECT * FROM hl_incidents WHERE id=?', id));
});
app.delete('/api/homelab/incidents/:id', requireAuth, requireAdmin, requireCsrf, (req, res) => {
  db.prepare('DELETE FROM hl_incidents WHERE id=?').run(Number(req.params.id));
  res.json({ ok: true });
});
app.get('/api/homelab/checklists', requireAuth, requireAdmin, (req, res) => {
  const serverId = req.query.server_id ? Number(req.query.server_id) : null;
  const lists = serverId !== null
    ? all('SELECT * FROM hl_checklists WHERE server_id=? ORDER BY created_at DESC', serverId)
    : all('SELECT * FROM hl_checklists ORDER BY created_at DESC');
  res.json(lists.map((l: any) => ({ ...l, items: all('SELECT * FROM hl_checklist_items WHERE checklist_id=? ORDER BY id', l.id).map((i: any) => ({ ...i, done: !!i.done })) })));
});
app.post('/api/homelab/checklists', requireAuth, requireAdmin, requireCsrf, (req, res) => {
  const b = req.body || {};
  const title = String(b.title || '').trim().slice(0, 200);
  if (!title) return res.status(400).json({ error: 'title là bắt buộc' });
  const serverId = b.serverId ? Number(b.serverId) : null;
  if (serverId !== null && !row('SELECT id FROM hl_servers WHERE id=?', serverId)) return res.status(400).json({ error: 'server not found' });
  const r = db.prepare('INSERT INTO hl_checklists (server_id, title) VALUES (?,?)').run(serverId, title);
  const id = Number(r.lastInsertRowid);
  for (const label of Array.isArray(b.items) ? b.items : []) {
    const t = String(label || '').trim().slice(0, 200);
    if (t) db.prepare('INSERT INTO hl_checklist_items (checklist_id, label) VALUES (?,?)').run(id, t);
  }
  res.status(201).json({ ...row('SELECT * FROM hl_checklists WHERE id=?', id), items: all('SELECT * FROM hl_checklist_items WHERE checklist_id=? ORDER BY id', id).map((i: any) => ({ ...i, done: !!i.done })) });
});
app.delete('/api/homelab/checklists/:id', requireAuth, requireAdmin, requireCsrf, (req, res) => {
  db.prepare('DELETE FROM hl_checklists WHERE id=?').run(Number(req.params.id));
  res.json({ ok: true });
});
app.post('/api/homelab/checklists/:id/items', requireAuth, requireAdmin, requireCsrf, (req, res) => {
  const cid = Number(req.params.id);
  if (!row('SELECT id FROM hl_checklists WHERE id=?', cid)) return res.status(404).json({ error: 'not found' });
  const label = String(req.body?.label || '').trim().slice(0, 200);
  if (!label) return res.status(400).json({ error: 'label là bắt buộc' });
  const r = db.prepare('INSERT INTO hl_checklist_items (checklist_id, label) VALUES (?,?)').run(cid, label);
  res.status(201).json({ ...row('SELECT * FROM hl_checklist_items WHERE id=?', Number(r.lastInsertRowid)), done: false });
});
app.put('/api/homelab/checklist-items/:id', requireAuth, requireAdmin, requireCsrf, (req, res) => {
  const id = Number(req.params.id);
  const cur = row<any>('SELECT * FROM hl_checklist_items WHERE id=?', id);
  if (!cur) return res.status(404).json({ error: 'not found' });
  db.prepare('UPDATE hl_checklist_items SET label=?, done=? WHERE id=?')
    .run(String(req.body?.label ?? cur.label).trim().slice(0, 200) || cur.label,
      req.body?.done !== undefined ? (req.body.done ? 1 : 0) : cur.done, id);
  const u = row<any>('SELECT * FROM hl_checklist_items WHERE id=?', id);
  res.json({ ...u, done: !!u.done });
});
app.delete('/api/homelab/checklist-items/:id', requireAuth, requireAdmin, requireCsrf, (req, res) => {
  db.prepare('DELETE FROM hl_checklist_items WHERE id=?').run(Number(req.params.id));
  res.json({ ok: true });
});

// ---- static frontend (production build) ----
const CLIENT = path.resolve(process.cwd(), 'dist-client');
if (fs.existsSync(CLIENT)) {
  app.use(express.static(CLIENT));
  app.get('*', (req, res) => {
    // Real static files were handled above. Do not turn scanner probes such as
    // /.env, /backup.sql or missing asset names into misleading HTTP 200 pages.
    const segments = req.path.split('/').filter(Boolean);
    if (segments.some((segment) => segment.startsWith('.') || segment.includes('.'))) {
      return res.status(404).type('text/plain').send('Not found');
    }
    res.sendFile(path.join(CLIENT, 'index.html'));
  });
}
app.use((err: any, _req: any, res: any, _next: any) => {
  log('error', { message: String(err?.message || err) });
  if (err instanceof multer.MulterError) {
    const message = err.code === 'LIMIT_FILE_SIZE' ? 'file too large' : 'invalid upload';
    return res.status(400).json({ error: message });
  }
  const status = Number(err?.status);
  if (status >= 400 && status < 500) return res.status(status).json({ error: 'bad request' });
  res.status(500).json({ error: 'server error' });
});

const server = app.listen(PORT, HOST, () => { log('listening', { host: HOST, port: PORT, dataDir: DATA_DIR }); scheduleBackup(); });
function shutdown(signal: string) {
  log('shutdown requested', { signal });
  if (backupTimer) clearTimeout(backupTimer);
  server.close(() => {
    try { db.exec('PRAGMA wal_checkpoint(TRUNCATE)'); } catch {}
    try { db.close(); } catch {}
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 15_000).unref();
}
process.once('SIGTERM', () => shutdown('SIGTERM'));
process.once('SIGINT', () => shutdown('SIGINT'));
