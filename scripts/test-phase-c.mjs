// Phase C test (no secrets printed, no test data committed).
// Runs against a locally started server. Usage:
//   DATA_DIR=/tmp/hn-c-test PORT=3101 node dist-server/src/index.js &
//   BASE=http://127.0.0.1:3101 node scripts/test-phase-c.mjs
// The migration section starts its own server on PORT+1 with a DB built
// from the REAL Phase B migration SQL (git show <phase-b>:server/src/db.ts).
import { spawn, execFileSync } from 'node:child_process';
import { assertLoopbackTestUrl, requireIsolatedTestTarget, stopTestChild } from './test-isolation.mjs';
import { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const BASE = assertLoopbackTestUrl(process.env.BASE);
const WORKSPACE = process.env.WORKSPACE || process.cwd();
const PHASE_B_COMMIT = '84bfb1d';

// ---------- independent TOTP (RFC 6238, SHA-1) — deliberately NOT otpauth,
// so the test verifies the server library instead of sharing its code ----------
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function base32Decode(s) {
  let bits = 0, value = 0; const out = [];
  for (const ch of s.replace(/=+$/, '')) {
    const v = B32.indexOf(ch); if (v < 0) throw new Error('bad base32');
    value = (value << 5) | v; bits += 5;
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 0xff); bits -= 8; }
  }
  return Buffer.from(out);
}
function totp(secret, stepOffset = 0) {
  const step = Math.floor(Date.now() / 30000) + stepOffset;
  const msg = Buffer.alloc(8); msg.writeBigUInt64BE(BigInt(step));
  const h = crypto.createHmac('sha1', base32Decode(secret)).update(msg).digest();
  const off = h[h.length - 1] & 0x0f;
  const code = ((h[off] & 0x7f) << 24 | (h[off + 1] & 0xff) << 16 | (h[off + 2] & 0xff) << 8 | (h[off + 3] & 0xff)) % 1000000;
  return String(code).padStart(6, '0');
}
function wrongTotp(secret) {
  // A code from an unrelated secret; astronomically unlikely to coincide.
  const other = totp('JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP');
  const right = totp(secret);
  return other === right ? '000000' : other;
}
// Replay protection means a code consumed in step S cannot be reused in S,
// so a must-succeed code is always taken from a fresh step. The server
// marks the activation step as used, hence the first login code needs this.
let lastTotpStep = null;
async function waitForNewStep() {
  while (lastTotpStep !== null && Math.floor(Date.now() / 30000) === lastTotpStep) {
    await new Promise(res => setTimeout(res, 500));
  }
}
async function freshCode(secret) {
  await waitForNewStep();
  const c = totp(secret);
  lastTotpStep = Math.floor(Date.now() / 30000);
  return c;
}

// ---------- http client with cookie jar ----------
let cookie = '', csrf = '';
function clearJar() { cookie = ''; csrf = ''; }
async function req(p, opts = {}) {
  const headers = { ...(opts.headers || {}) };
  if (cookie) headers.Cookie = cookie;
  if (csrf && opts.method && opts.method !== 'GET') headers['X-CSRF-Token'] = csrf;
  const r = await fetch(BASE + p, { ...opts, headers });
  const set = r.headers.get('set-cookie');
  const text = await r.text();
  let body = null; try { body = text ? JSON.parse(text) : null; } catch { body = text; }
  return { status: r.status, body, setCookie: set, raw: text };
}
function authed(r) { // adopt a login response's session
  if (r.setCookie) cookie = r.setCookie.split(';')[0];
  if (r.body && r.body.csrfToken) csrf = r.body.csrfToken;
}
function assert(cond, msg) { if (!cond) throw new Error('FAIL: ' + msg); console.log('ok:', msg); }
async function loginPw(username, password) {
  const r = await req('/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password }) });
  return r;
}
async function logout() {
  await req('/api/logout', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  clearJar();
}
function dbHash(dir) {
  const db = new DatabaseSync(path.join(dir, 'homenotes.db'));
  const row = db.prepare('SELECT password_hash FROM users WHERE username=?').get('alice');
  db.close();
  return row ? row.password_hash : null;
}
function dbTotpSecrets(dir) {
  const db = new DatabaseSync(path.join(dir, 'homenotes.db'));
  const value = db.prepare('SELECT totp_secret, totp_pending_secret FROM users WHERE username=?').get('alice');
  db.close();
  return value || { totp_secret: null, totp_pending_secret: null };
}

// Phases (rate limits are in-memory, so each phase runs on a fresh server
// start; see scripts/run-phase-c-tests.sh):
//   HN_PHASE=a       fresh-DB flow (setup, 2FA lifecycle, change password)
//   HN_PHASE=rate    2FA rate limit (runs on the Flow-A end-state DB)
//   HN_PHASE=enforce forced-enrollment flow (fresh DB)
//   HN_PHASE=mig     migration from a real Phase B DB
const PHASE = process.env.HN_PHASE || 'a';

// ================= Flow A: fresh DB =================
const DATA_DIR = process.env.DATA_DIR;
const TEST_RUN_ROOT = process.env.HOMENOTES_TEST_RUN_ROOT;
const NONCE = process.env.HOMENOTES_TEST_NONCE;
if (process.env.NODE_ENV !== 'test' || !TEST_RUN_ROOT || !DATA_DIR || !NONCE ||
    path.dirname(path.resolve(DATA_DIR)) !== path.resolve(TEST_RUN_ROOT)) {
  throw new Error('Refusing Phase C tests outside their disposable test root');
}
if (PHASE === 'a' || PHASE === 'enforce' || PHASE === 'rate') {
  await requireIsolatedTestTarget(BASE, { requireEmpty: PHASE !== 'rate' });
} else if (PHASE !== 'mig') {
  throw new Error('Unknown Phase C mode');
}
if (PHASE === 'a') {
console.log('--- Flow A (fresh DB) ---');
{
  const setup = await req('/api/setup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'alice', password: 'AlicePass123' }) });
  assert(setup.status === 200, 'setup user (Argon2id)');
  const hash = dbHash(DATA_DIR);
  assert(hash && hash.startsWith('$argon2id$'), 'new password stored as Argon2id (hash prefix checked, value not printed)');
}
let r = await loginPw('alice', 'AlicePass123');
assert(r.status === 200 && !r.body.needs2fa, 'login without 2FA yet succeeds directly');
authed(r);

// Pending secret must NOT enable 2FA login.
r = await req('/api/2fa/setup/start', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
assert(r.status === 200 && r.body.secret && r.body.qrDataUrl && r.body.qrDataUrl.startsWith('data:image/png'), 'setup start returns secret + QR data URL');
const secret = r.body.secret;
let storedSecrets = dbTotpSecrets(DATA_DIR);
assert(storedSecrets.totp_pending_secret?.startsWith('sk1:') && storedSecrets.totp_pending_secret !== secret, 'pending TOTP secret encrypted at rest');
await logout();
r = await loginPw('alice', 'AlicePass123');
assert(r.status === 200 && !r.body.needs2fa, 'pending secret does not trigger 2FA login');
authed(r);

// Wrong code must not activate.
r = await req('/api/2fa/setup/verify', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: wrongTotp(secret) }) });
assert(r.status === 401, 'setup verify with wrong code rejected');
r = await req('/api/2fa/status');
assert(r.status === 200 && r.body.enabled === false, '2FA still disabled after wrong verify');

// Correct code activates + returns 10 recovery codes.
r = await req('/api/2fa/setup/verify', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: totp(secret) }) });
assert(r.status === 200 && Array.isArray(r.body.recoveryCodes) && r.body.recoveryCodes.length === 10, 'setup verify with correct code activates + 10 recovery codes');
storedSecrets = dbTotpSecrets(DATA_DIR);
assert(storedSecrets.totp_secret?.startsWith('sk1:') && storedSecrets.totp_pending_secret === null, 'active TOTP secret remains encrypted at rest');
const recoveryCodes = r.body.recoveryCodes;
assert(recoveryCodes.every(c => /^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/.test(c)), 'recovery code format');
lastTotpStep = Math.floor(Date.now() / 30000); // activation step is now used
r = await req('/api/2fa/status');
assert(r.body.enabled === true, '2FA status enabled');

// Step-1 login must NOT issue a full session.
await logout();
r = await loginPw('alice', 'AlicePass123');
assert(r.status === 200 && r.body.needs2fa === true && r.body.challenge, 'password login with 2FA returns challenge, not session');
assert(!r.setCookie || !r.setCookie.includes('hn_session'), 'step-1 response sets no session cookie');
const challenge1 = r.body.challenge;
clearJar();
r = await req('/api/me');
assert(r.status === 401, 'no session before step 2');
r = await req('/api/notes');
assert(r.status === 401, 'notes API unauthorized before step 2');

// Wrong step-2 code rejected; correct code works.
r = await req('/api/login/2fa', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ challenge: challenge1, code: wrongTotp(secret) }) });
assert(r.status === 401, 'step-2 wrong code rejected');
const goodCode = await freshCode(secret);
r = await req('/api/login/2fa', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ challenge: challenge1, code: goodCode }) });
assert(r.status === 200 && r.body.csrfToken, 'step-2 correct code issues session');
authed(r);
r = await req('/api/me');
assert(r.status === 200 && r.body.user.username === 'alice', 'session works after step 2');

// Replay: same code in the same step must be rejected on a fresh challenge.
await logout();
r = await loginPw('alice', 'AlicePass123');
assert(r.body.needs2fa, 're-login returns challenge for replay test');
r = await req('/api/login/2fa', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ challenge: r.body.challenge, code: goodCode }) });
assert(r.status === 401, 'replayed TOTP code rejected');

// Recovery code: works once, never twice.
await logout();
r = await loginPw('alice', 'AlicePass123');
r = await req('/api/login/2fa', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ challenge: r.body.challenge, code: recoveryCodes[0] }) });
assert(r.status === 200, 'unused recovery code logs in');
authed(r);
await logout();
r = await loginPw('alice', 'AlicePass123');
r = await req('/api/login/2fa', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ challenge: r.body.challenge, code: recoveryCodes[0] }) });
assert(r.status === 401, 'used recovery code rejected on reuse');

// Regenerate: old unused codes die, new set works.
r = await loginPw('alice', 'AlicePass123');
assert(r.body.needs2fa, 'login for regenerate test');
r = await req('/api/login/2fa', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ challenge: r.body.challenge, code: await freshCode(secret) }) });
assert(r.status === 200, 'login for regenerate test (step 2)');
authed(r);
r = await req('/api/2fa/recovery/regenerate', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'AlicePass123', code: await freshCode(secret) }) });
assert(r.status === 200 && r.body.recoveryCodes.length === 10, 'regenerate returns new 10 codes');
const newCodes = r.body.recoveryCodes;
await logout();
r = await loginPw('alice', 'AlicePass123');
r = await req('/api/login/2fa', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ challenge: r.body.challenge, code: recoveryCodes[1] }) });
assert(r.status === 401, 'old recovery code invalid after regenerate');

// Disable without proper re-auth rejected; with re-auth works and logs out everywhere.
r = await loginPw('alice', 'AlicePass123');
r = await req('/api/login/2fa', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ challenge: r.body.challenge, code: await freshCode(secret) }) });
authed(r);
r = await req('/api/2fa/disable', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'WrongPass999', code: totp(secret) }) });
assert(r.status === 401, 'disable with wrong password rejected');
r = await req('/api/2fa/disable', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'AlicePass123', code: wrongTotp(secret) }) });
assert(r.status === 401, 'disable with wrong TOTP rejected');
r = await req('/api/2fa/status');
assert(r.body.enabled === true, '2FA still enabled after failed disables');
r = await req('/api/2fa/disable', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'AlicePass123', code: await freshCode(secret) }) });
assert(r.status === 200 && r.body.loggedOut === true, 'disable with password+TOTP succeeds and revokes sessions');
clearJar();
r = await req('/api/me');
assert(r.status === 401, 'session revoked after disable');
r = await loginPw('alice', 'AlicePass123');
assert(r.status === 200 && !r.body.needs2fa, 'login no longer needs 2FA after disable');
authed(r);

// Change password (Argon2id), old password dies.
r = await req('/api/change-password', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ currentPassword: 'AlicePass123', newPassword: 'AliceNewPass456', code: '' }) });
assert(r.status === 200, 'change password succeeds');
await logout();
r = await loginPw('alice', 'AliceNewPass456');
assert(r.status === 200, 'login with new password succeeds');
authed(r);
await logout();
r = await loginPw('alice', 'AlicePass123');
assert(r.status === 401, 'old password rejected after change');
assert(dbHash(DATA_DIR).startsWith('$argon2id$'), 'changed password still Argon2id');
console.log('--- Flow A PASS ---');
console.log('PHASE-C TESTS PASS (phase a)');
process.exit(0);
} // end Flow A

// ================= Rate limit (fresh server start, Flow-A end-state DB) =====
if (PHASE === 'rate') {
console.log('--- Flow B: rate limit ---');
let r;
// Re-enable 2FA for alice (Flow A ended with 2FA disabled).
r = await loginPw('alice', 'AliceNewPass456');
authed(r);
r = await req('/api/2fa/setup/start', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
const secret2 = r.body.secret;
r = await req('/api/2fa/setup/verify', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: totp(secret2) }) });
assert(r.status === 200, 're-enable 2FA for rate-limit test');
await logout();
let lastStatus = 0;
for (let i = 1; i <= 6; i++) {
  const l = await loginPw('alice', 'AliceNewPass456');
  const t = await req('/api/login/2fa', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ challenge: l.body.challenge, code: wrongTotp(secret2) }) });
  lastStatus = t.status;
  if (i <= 5) assert(t.status === 401, `2FA wrong attempt ${i} -> 401`);
}
assert(lastStatus === 429, '6th 2FA failure in 5 min -> 429 rate limit');
console.log('--- Flow B (rate limit) PASS ---');
console.log('PHASE-C TESTS PASS (phase rate)');
process.exit(0);
} // end rate phase

// ================= Enforced enrollment (fresh DB, fresh server) ============
if (PHASE === 'enforce') {
console.log('--- Flow B: enforced enrollment ---');
let r = await req('/api/setup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'alice', password: 'EnforcePass123' }) });
assert(r.status === 200, 'setup user for enforce test');
r = await loginPw('alice', 'EnforcePass123');
assert(r.status === 200 && !r.body.needsSetup2fa, 'no forced setup while policy off');
authed(r);
r = await req('/api/admin/require-2fa', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ require2fa: true }) });
assert(r.status === 200 && r.body.require2fa === true, 'admin enables require-2FA policy');
await logout();
r = await loginPw('alice', 'EnforcePass123');
assert(r.status === 200 && r.body.needsSetup2fa === true && r.body.challenge && !r.body.csrfToken, 'unenrolled login under policy returns setup challenge, not session');
assert(!r.setCookie || !r.setCookie.includes('hn_session'), 'forced-setup response sets no session cookie');
const enforceChallenge = r.body.challenge;
r = await req('/api/2fa/setup/start', { method: 'POST', headers: { 'X-Setup-Challenge': enforceChallenge, 'Content-Type': 'application/json' }, body: '{}' });
assert(r.status === 200 && r.body.secret, 'forced setup start works with challenge');
const secret3 = r.body.secret;
r = await req('/api/2fa/setup/verify', { method: 'POST', headers: { 'X-Setup-Challenge': enforceChallenge, 'Content-Type': 'application/json' }, body: JSON.stringify({ code: totp(secret3) }) });
assert(r.status === 200 && r.body.user && r.body.csrfToken && r.body.recoveryCodes.length === 10, 'forced setup verify issues full session + recovery codes');
authed(r);
r = await req('/api/2fa/status');
assert(r.body.enabled === true, '2FA enabled after forced setup');
r = await req('/api/admin/require-2fa', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ require2fa: false }) });
assert(r.body.require2fa === false, 'admin disables require-2FA policy (cleanup)');
console.log('--- Flow B (enforce) PASS ---');
console.log('PHASE-C TESTS PASS (phase enforce)');
process.exit(0);
} // end enforce phase

// ================= Migration: real Phase B DB -> v2 =================
if (PHASE === 'mig') {
console.log('--- Flow C: migration from Phase B DB ---');
{
  const migDir = fs.mkdtempSync(path.join(TEST_RUN_ROOT, 'migration-'));
  try {
  fs.mkdirSync(path.join(migDir, 'attachments'), { recursive: true });
  const oldSrc = execFileSync('git', ['-C', WORKSPACE, 'show', PHASE_B_COMMIT + ':server/src/db.ts'], { encoding: 'utf8' });
  const start = oldSrc.indexOf('const MIGRATIONS');
  const tick1 = oldSrc.indexOf('`', start);
  const tick2 = oldSrc.indexOf('`];', tick1);
  if (start < 0 || tick1 < 0 || tick2 < 0) throw new Error('Cannot extract Phase B migration SQL');
  const sql001 = oldSrc.slice(tick1 + 1, tick2);
  const db = new DatabaseSync(path.join(migDir, 'homenotes.db'));
  db.exec(sql001);
  const salt = crypto.randomBytes(16).toString('hex');
  const scryptHash = crypto.scryptSync('OldPass123', salt, 64).toString('hex');
  db.prepare('INSERT INTO users (username, password_hash) VALUES (?,?)').run('alice', `scrypt:${salt}:${scryptHash}`);
  db.prepare('INSERT INTO notes (title, content) VALUES (?,?)').run('Old Note', 'Noi dung cu tu Phase B, can giu lai sau migration.');
  db.exec('PRAGMA user_version = 1;');
  db.close();
  // Start the NEW server against the old DB on a second port.
  const port2 = String(process.env.HOMENOTES_TEST_MIG_PORT || '');
  const base2 = assertLoopbackTestUrl('http://127.0.0.1:' + port2);
  if (!/^\d+$/.test(port2) || port2 === new URL(BASE).port) throw new Error('Invalid migration test port');
  const child = spawn('node', ['dist-server/src/index.js'], {
    cwd: WORKSPACE, env: { ...process.env, NODE_ENV: 'test', HOMENOTES_TEST_NONCE: NONCE, DATA_DIR: migDir, PORT: port2, HOST: '127.0.0.1' }, stdio: 'ignore',
  });
  try {
    let ready = false;
    for (let i = 0; i < 100; i++) {
      if (child.exitCode !== null || child.signalCode !== null) break;
      try {
        const h = await fetch(base2 + '/api/health', { signal: AbortSignal.timeout(1000) });
        if (h.ok && h.headers.get('x-homenotes-test-instance') === NONCE) {
          ready = true;
          break;
        }
      } catch {}
      await new Promise(res => setTimeout(res, 150));
    }
    if (!ready) throw new Error('Migration test server did not start or nonce did not match');
    const db2 = new DatabaseSync(path.join(migDir, 'homenotes.db'));
    const ver = db2.prepare('PRAGMA user_version').get();
    // v0.5 adds migration 003 (per-user ownership), Phase D adds 004
    // (backups), Phase E adds 005 (AI chats + Homelab), and AppFlowy adds
    // 006 (nested pages, icon/cover, note_templates), so a Phase B DB
    // now upgrades to user_version 6, not 2, 3 or 5.
    assert(ver.user_version === 7, 'old DB upgraded to user_version=7');
    const cols = db2.prepare('PRAGMA table_info(users)').all().map(c => c.name);
    assert(cols.includes('totp_secret') && cols.includes('totp_enabled'), 'totp columns exist after migration');
    const eTables = db2.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('ai_chats','ai_messages','hl_servers','hl_incidents','hl_checklists','hl_checklist_items','hl_status','backups','note_templates')").all().map(r => r.name);
    assert(eTables.length === 9, 'Phase D+E+AppFlowy tables exist after migration (backups, ai_chats, ai_messages, hl_*, note_templates)');
    const noteRow = db2.prepare('SELECT title, user_id FROM notes WHERE title=?').get('Old Note');
    assert(!!noteRow, 'Phase B note preserved after migration');
    assert(noteRow.user_id === 1, 'legacy note backfilled to first user (migration 003)');
    db2.close();
    // Login with the legacy scrypt password: must succeed and rehash.
    const lr = await fetch(base2 + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'alice', password: 'OldPass123' }) });
    assert(lr.status === 200, 'legacy scrypt user logs in after migration');
    const db3 = new DatabaseSync(path.join(migDir, 'homenotes.db'));
    const newHash = db3.prepare('SELECT password_hash FROM users WHERE username=?').get('alice').password_hash;
    assert(newHash.startsWith('$argon2id$'), 'legacy scrypt hash rehashed to Argon2id on login');
    db3.close();
    // Notes API works on migrated DB (note preserved, FTS triggers intact).
    const setCookie = lr.headers.get('set-cookie');
    const notesRes = await fetch(base2 + '/api/notes', { headers: { Cookie: setCookie.split(';')[0] } });
    const notes = await notesRes.json();
    assert(Array.isArray(notes) && notes.some(n => n.title === 'Old Note'), 'notes API returns migrated note');
    const searchRes = await fetch(base2 + '/api/notes?q=Phase', { headers: { Cookie: setCookie.split(';')[0] } });
    const found = await searchRes.json();
    assert(Array.isArray(found) && found.some(n => n.title === 'Old Note'), 'FTS search works on migrated DB');
  } finally {
    await stopTestChild(child);
  }
  } finally {
    fs.rmSync(migDir, { recursive: true, force: true });
  }
  console.log('--- Flow C PASS ---');
  console.log('PHASE-C TESTS PASS (phase mig)');
  process.exit(0);
}
} // end mig phase
console.log('Unknown HN_PHASE:', PHASE);
process.exit(2);
