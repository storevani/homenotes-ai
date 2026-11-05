import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import archiver from 'archiver';
import multer from 'multer';
import { db, row, all, ATTACH_DIR, DATA_DIR } from './db.js';
import { hashPassword, verifyPassword, createSession, getSession, parseCookies, sha256 } from './auth.js';
import {
  generateTotpSecret, totpQrDataUrl, verifyTotpCode, createRecoveryCodes,
  consumeRecoveryCode, createChallenge, getChallenge, consumeChallenge, failChallenge,
  getSetting, setSetting,
} from './totp.js';

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '127.0.0.1';
const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '5mb' }));
app.use((req, res, next) => { res.setHeader('X-Content-Type-Options', 'nosniff'); next(); });

// ---- helpers ----
function log(msg: string, extra: Record<string, unknown> = {}) {
  console.log(JSON.stringify({ ts: new Date().toISOString(), msg, ...extra }));
}
function cookies(res: any, name: string, value: string, maxAge: number) {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  res.setHeader('Set-Cookie', `${name}=${encodeURIComponent(value)}; HttpOnly; Path=/; Max-Age=${maxAge}; SameSite=Lax${secure}`);
}
function clearCookie(res: any, name: string) { res.setHeader('Set-Cookie', `${name}=; HttpOnly; Path=/; Max-Age=0; SameSite=Lax`); }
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
  return !!e && e.count >= 5 && Date.now() < e.until;
}
// 2FA-step rate limit: 5 failed attempts / 5 min per IP+user (in-memory, as in Phase B)
const twoFaFails = new Map<string, { count: number; until: number }>();
function twoFaBlocked(key: string): boolean {
  const e = twoFaFails.get(key);
  return !!e && e.count >= 5 && Date.now() < e.until;
}
function recordTwoFaFail(key: string) {
  const e = twoFaFails.get(key) || { count: 0, until: Date.now() + 5 * 60 * 1000 };
  e.count += 1; e.until = Date.now() + 5 * 60 * 1000; twoFaFails.set(key, e);
}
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
function serializeNote(n: any) {
  return { ...n, is_pinned: !!n.is_pinned, is_favorite: !!n.is_favorite, tags: noteTags(n.id) };
}
function cleanTitle(t: unknown): string { return String(t ?? '').trim().slice(0, 200) || 'Untitled'; }

// ---- public ----
app.get('/api/health', (_req, res) => res.json({ ok: true, version: '0.5.0', db: 'sqlite' }));
app.get('/api/setup-status', (_req, res) => {
  const c = row<{ n: number }>('SELECT COUNT(*) n FROM users')!;
  res.json({ needsSetup: c.n === 0 });
});
app.post('/api/setup', async (req, res) => {
  const c = row<{ n: number }>('SELECT COUNT(*) n FROM users')!;
  if (c.n !== 0) return res.status(409).json({ error: 'setup already done' });
  const { username, password } = req.body || {};
  if (typeof username !== 'string' || username.trim().length < 3 || typeof password !== 'string' || password.length < 8)
    return res.status(400).json({ error: 'username >=3 chars, password >=8 chars required' });
  const r = db.prepare('INSERT INTO users (username, password_hash) VALUES (?,?)').run(username.trim(), await hashPassword(password));
  log('admin setup created', { userId: Number(r.lastInsertRowid) });
  res.json({ ok: true });
});
app.post('/api/login', async (req, res) => {
  const { username, password } = req.body || {};
  const key = `${req.ip}:${String(username || '')}`;
  if (loginBlocked(key)) return res.status(429).json({ error: 'too many attempts, try again in 5 minutes' });
  const u = row<any>('SELECT * FROM users WHERE username=?', String(username || ''));
  const v = u ? await verifyPassword(String(password || ''), u.password_hash) : { ok: false, needsRehash: false };
  if (!u || !v.ok) {
    const e = loginFails.get(key) || { count: 0, until: Date.now() + 5 * 60 * 1000 };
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

// ---- notes (scoped to the caller, v0.5) ----
app.get('/api/notes', requireAuth, (req, res) => {
  const a = (req as any).auth as Authed;
  const q = String(req.query.q || '').trim();
  const tag = String(req.query.tag || '');
  const notebook = req.query.notebook_id ? Number(req.query.notebook_id) : null;
  const filter = String(req.query.filter || ''); // favorites | pinned | trash | recent
  let notes: any[];
  if (q) {
    const safe = q.replace(/["*]/g, ' ').split(/\s+/).filter(Boolean).map(t => `"${t}"`).join(' ');
    notes = all(`SELECT n.* FROM notes n JOIN notes_fts f ON f.rowid=n.id WHERE notes_fts MATCH ? AND n.deleted_at IS NULL AND n.user_id=? ORDER BY n.updated_at DESC LIMIT 100`, safe, a.user.id);
  } else if (filter === 'trash') {
    notes = all('SELECT * FROM notes WHERE deleted_at IS NOT NULL AND user_id=? ORDER BY deleted_at DESC', a.user.id);
  } else {
    let sql = 'SELECT * FROM notes WHERE deleted_at IS NULL AND user_id=?';
    const params: any[] = [a.user.id];
    if (notebook !== null) { sql += ' AND notebook_id=?'; params.push(notebook); }
    if (filter === 'favorites') sql += ' AND is_favorite=1';
    if (filter === 'pinned') sql += ' AND is_pinned=1';
    sql += ' ORDER BY is_pinned DESC, updated_at DESC LIMIT 200';
    notes = all(sql, ...params);
  }
  let out = notes.map(serializeNote);
  if (tag) out = out.filter(n => n.tags.includes(tag));
  res.json(out);
});
app.get('/api/tags', requireAuth, (req, res) => {
  const a = (req as any).auth as Authed;
  res.json(all(`SELECT t.name, COUNT(nt.note_id) count FROM tags t
    LEFT JOIN note_tags nt ON nt.tag_id=t.id LEFT JOIN notes n ON n.id=nt.note_id AND n.user_id=?
    GROUP BY t.id ORDER BY t.name`, a.user.id));
});
app.post('/api/notes', requireAuth, requireCsrf, (req, res) => {
  const a = (req as any).auth as Authed;
  const nbId = req.body?.notebook_id ?? null;
  if (nbId !== null && !notebookOf(a.user.id, nbId)) return res.status(400).json({ error: 'notebook not found' });
  const r = db.prepare('INSERT INTO notes (notebook_id, title, content, user_id) VALUES (?,?,?,?)').run(nbId, cleanTitle(req.body?.title), String(req.body?.content || ''), a.user.id);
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
  const nbId = req.body?.notebook_id !== undefined ? req.body.notebook_id : old.notebook_id;
  if (nbId !== null && nbId !== undefined && !notebookOf(a.user.id, nbId)) return res.status(400).json({ error: 'notebook not found' });
  const title = req.body?.title !== undefined ? cleanTitle(req.body.title) : old.title;
  const content = req.body?.content !== undefined ? String(req.body.content) : old.content;
  db.exec('BEGIN');
  try {
    if (content !== old.content || title !== old.title) db.prepare('INSERT INTO note_versions (note_id, title, content) VALUES (?,?,?)').run(id, old.title, old.content);
    db.prepare(`UPDATE notes SET notebook_id=?, title=?, content=?, is_pinned=?, is_favorite=?, updated_at=datetime('now') WHERE id=?`)
      .run(nbId, title, content,
        req.body?.is_pinned !== undefined ? (req.body.is_pinned ? 1 : 0) : old.is_pinned,
        req.body?.is_favorite !== undefined ? (req.body.is_favorite ? 1 : 0) : old.is_favorite, id);
    if (Array.isArray(req.body?.tags)) setTags(id, req.body.tags);
    if (content !== old.content) refreshBacklinks(id, content, a.user.id);
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  res.json(serializeNote(row('SELECT * FROM notes WHERE id=?', id)));
});
app.post('/api/notes/:id/trash', requireAuth, requireCsrf, (req, res) => {
  const a = (req as any).auth as Authed;
  if (!noteOf(a.user.id, Number(req.params.id))) return res.status(404).json({ error: 'not found' });
  db.prepare(`UPDATE notes SET deleted_at=datetime('now') WHERE id=?`).run(Number(req.params.id)); res.json({ ok: true });
});
app.post('/api/notes/:id/restore', requireAuth, requireCsrf, (req, res) => {
  const a = (req as any).auth as Authed;
  if (!noteOf(a.user.id, Number(req.params.id))) return res.status(404).json({ error: 'not found' });
  db.prepare('UPDATE notes SET deleted_at=NULL WHERE id=?').run(Number(req.params.id)); res.json({ ok: true });
});
app.delete('/api/notes/:id', requireAuth, requireCsrf, (req, res) => {
  const a = (req as any).auth as Authed;
  const id = Number(req.params.id);
  const n = noteOf(a.user.id, id);
  if (!n) return res.status(404).json({ error: 'not found' });
  const atts = all<any>('SELECT stored_name FROM attachments WHERE note_id=?', id);
  db.prepare('DELETE FROM notes WHERE id=? AND deleted_at IS NOT NULL').run(id);
  for (const a2 of atts) { try { fs.unlinkSync(path.join(ATTACH_DIR, a2.stored_name)); } catch {} }
  res.json({ ok: true });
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
  db.prepare(`UPDATE notes SET title=?, content=?, updated_at=datetime('now') WHERE id=?`).run(v.title, v.content, old.id);
  refreshBacklinks(old.id, v.content, a.user.id);
  res.json(serializeNote(row('SELECT * FROM notes WHERE id=?', old.id)));
});
app.get('/api/notes/:id/backlinks', requireAuth, (req, res) => {
  const a = (req as any).auth as Authed;
  if (!noteOf(a.user.id, Number(req.params.id))) return res.status(404).json({ error: 'not found' });
  res.json(all('SELECT n.id, n.title, n.updated_at FROM backlinks b JOIN notes n ON n.id=b.source_note_id WHERE b.target_note_id=? AND n.deleted_at IS NULL AND n.user_id=?', Number(req.params.id), a.user.id).map(serializeNote));
});

// ---- attachments ----
const ALLOWED = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'application/pdf', 'text/plain', 'text/markdown']);
const upload = multer({ storage: multer.diskStorage({ destination: ATTACH_DIR, filename: (_req, file, cb) => cb(null, `${Date.now()}-${crypto.randomBytes(8).toString('hex')}-${path.basename(file.originalname).replace(/[^a-zA-Z0-9._-]/g, '_')}`) }), limits: { fileSize: 10 * 1024 * 1024 }, fileFilter: (_req, file, cb) => cb(null, ALLOWED.has(file.mimetype)) });
app.post('/api/notes/:id/attachments', requireAuth, requireCsrf, upload.single('file'), (req, res) => {
  const a = (req as any).auth as Authed;
  const noteId = Number(req.params.id);
  if (!noteOf(a.user.id, noteId)) return res.status(404).json({ error: 'note not found' });
  const f = (req as any).file; if (!f) return res.status(400).json({ error: 'file type not allowed (png/jpg/gif/webp/pdf/txt/md, max 10MB)' });
  const r = db.prepare('INSERT INTO attachments (note_id, stored_name, original_name, mime, size) VALUES (?,?,?,?,?)').run(noteId, f.filename, f.originalname, f.mimetype, f.size);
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
app.post('/api/import', requireAuth, requireCsrf, upload.single('file'), (req, res) => {
  const a = (req as any).auth as Authed;
  const f = (req as any).file; if (!f) return res.status(400).json({ error: 'only .md/.txt files' });
  const content = fs.readFileSync(f.path, 'utf8'); fs.unlinkSync(f.path);
  const title = path.basename(f.originalname).replace(/\.(md|txt)$/i, '') || 'Imported';
  const r = db.prepare('INSERT INTO notes (title, content, user_id) VALUES (?,?,?)').run(title.slice(0, 200), content, a.user.id);
  const id = Number(r.lastInsertRowid); refreshBacklinks(id, content, a.user.id);
  res.status(201).json(serializeNote(row('SELECT * FROM notes WHERE id=?', id)));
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
  res.json({ app: 'homenotes-ai', version: '0.5.0', exportedAt: new Date().toISOString(), notes });
});
app.get('/api/export/zip', requireAuth, (req, res) => {
  const a = (req as any).auth as Authed;
  const notes = all<any>('SELECT * FROM notes WHERE deleted_at IS NULL AND user_id=?', a.user.id);
  res.setHeader('Content-Disposition', 'attachment; filename="homenotes-export.zip"');
  const archive = archiver('zip', { zlib: { level: 9 } });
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

// ---- static frontend (production build) ----
const CLIENT = path.resolve(process.cwd(), 'dist-client');
if (fs.existsSync(CLIENT)) {
  app.use(express.static(CLIENT));
  app.get('*', (_req, res) => res.sendFile(path.join(CLIENT, 'index.html')));
}
app.use((err: any, _req: any, res: any, _next: any) => {
  log('error', { message: String(err?.message || err) });
  res.status(err?.status || 500).json({ error: err?.message || 'server error' });
});

app.listen(PORT, HOST, () => { log('listening', { host: HOST, port: PORT, dataDir: DATA_DIR }); });
