// Isolated integration tests: new temporary SQLite DB, loopback-only server.
import assert from 'node:assert/strict';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:net';
import { DatabaseSync } from 'node:sqlite';

const dataDir = mkdtempSync(join(tmpdir(), 'homenotes-security-test-'));
const execFileAsync = promisify(execFile);
const socket = createServer();
await new Promise((resolve, reject) => socket.once('error', reject).listen(0, '127.0.0.1', resolve));
const port = socket.address().port;
await new Promise(resolve => socket.close(resolve));
const child = spawn(process.execPath, ['dist-server/src/index.js'], {
  cwd: process.cwd(), env: { ...process.env, DATA_DIR: dataDir, HOST: '127.0.0.1', PORT: String(port) },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let serverOutput = '';
child.stdout.on('data', b => { serverOutput += b.toString(); });
child.stderr.on('data', b => { serverOutput += b.toString(); });
const base = `http://127.0.0.1:${port}`;
let cookie = '';
let csrf = '';
async function request(path, method = 'GET', body) {
  const headers = {};
  if (cookie) headers.Cookie = cookie;
  if (csrf && method !== 'GET') headers['X-CSRF-Token'] = csrf;
  if (body && !(body instanceof FormData)) headers['Content-Type'] = 'application/json';
  const r = await fetch(base + path, { method, headers, body: body instanceof FormData ? body : body && JSON.stringify(body), redirect: 'manual' });
  const setCookie = r.headers.get('set-cookie');
  if (setCookie && !cookie) cookie = setCookie.split(';')[0];
  const text = await r.text();
  let data;
  try { data = JSON.parse(text); } catch { data = text; }
  return { status: r.status, data };
}
function files() { return readdirSync(join(dataDir, 'attachments')); }
function upload() { const body = new FormData(); body.set('file', new Blob(['test'], { type: 'text/plain' }), 'test.txt'); return body; }
try {
  let ready = false;
  for (let i = 0; i < 100; i++) {
    if (child.exitCode !== null) break;
    try { if ((await request('/api/health')).status === 200) { ready = true; break; } } catch {}
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.ok(ready, `server did not start: ${serverOutput}`);
  assert.equal((await request('/api/setup', 'POST', { username: 'smokeadmin', password: 'SmokePass123' })).status, 200);
  const login = await request('/api/login', 'POST', { username: 'smokeadmin', password: 'SmokePass123' });
  assert.equal(login.status, 200);
  csrf = login.data.csrfToken;
  const db = new DatabaseSync(join(dataDir, 'homenotes.db'));
  try {
    const index = db.prepare("SELECT name FROM sqlite_master WHERE type='index' AND name='idx_sessions_token_hash'").get();
    assert.ok(index, 'session token index exists');
    assert.equal((await request('/api/me')).status, 200, 'valid session accepted');
    // ISO timestamp expired minutes ago (same UTC date): must reject immediately.
    db.prepare('UPDATE sessions SET expires_at=?').run(new Date(Date.now() - 60_000).toISOString());
    assert.equal((await request('/api/me')).status, 401, 'expired session rejected immediately');
    db.prepare('UPDATE sessions SET expires_at=?').run(new Date(Date.now() + 3600_000).toISOString());
    assert.equal((await request('/api/me')).status, 200);

    const drive = await request('/api/drive/setup', 'POST', { clientId: 'test-client', clientSecret: 'test-secret' });
    assert.equal(drive.status, 200);
    const authUrl = await request('/api/drive/auth-url');
    assert.equal(authUrl.status, 200);
    const state = new URL(authUrl.data.url).searchParams.get('state');
    assert.match(state, /^[a-f0-9]{64}$/);
    assert.equal((await request('/api/drive/callback?code=irrelevant')).status, 403, 'callback without state rejected');
    assert.equal((await request('/api/drive/callback?code=irrelevant&state=' + 'a'.repeat(64))).status, 403, 'wrong state rejected');
    assert.equal((await request('/api/drive/callback?error=access_denied&state=' + state)).status, 400, 'valid state consumed');
    assert.equal((await request('/api/drive/callback?error=access_denied&state=' + state)).status, 403, 'replay rejected');
    const second = new URL((await request('/api/drive/auth-url')).data.url).searchParams.get('state');
    db.prepare('UPDATE drive_oauth_states SET expires_at=? WHERE state_hash=?')
      .run(new Date(Date.now() - 60_000).toISOString(), (await import('node:crypto')).createHash('sha256').update(second).digest('hex'));
    assert.equal((await request('/api/drive/callback?error=access_denied&state=' + second)).status, 403, 'expired state rejected');

    const note = await request('/api/notes', 'POST', { title: 'Test upload' });
    assert.equal(note.status, 201);
    assert.equal((await request('/api/notes/999999/attachments', 'POST', upload())).status, 404);
    const passHash = db.prepare("SELECT password_hash FROM users WHERE username='smokeadmin'").get().password_hash;
    const otherUser = db.prepare('INSERT INTO users (username, password_hash) VALUES (?,?)').run('another-user', passHash).lastInsertRowid;
    const foreignNote = db.prepare('INSERT INTO notes (title, user_id) VALUES (?,?)').run('Private', otherUser).lastInsertRowid;
    assert.equal((await request(`/api/notes/${foreignNote}/attachments`, 'POST', upload())).status, 404, 'foreign note rejected');
    assert.equal(files().length, 0, 'missing and foreign notes do not write files');
    const ok = await request(`/api/notes/${note.data.id}/attachments`, 'POST', upload());
    assert.equal(ok.status, 201);
    assert.equal(files().length, 1, 'valid upload persists');
    db.exec("CREATE TRIGGER reject_test_attachment BEFORE INSERT ON attachments BEGIN SELECT RAISE(ABORT, 'test insert failure'); END");
    assert.equal((await request(`/api/notes/${note.data.id}/attachments`, 'POST', upload())).status, 500);
    assert.equal(files().length, 1, 'failed DB insert removes uploaded file');
  } finally { db.close(); }
  const { stdout, stderr } = await execFileAsync(process.execPath, ['scripts/smoke.mjs'], {
    cwd: process.cwd(), env: { ...process.env, BASE: base },
  });
  assert.match(stdout, /SMOKE PASS/, `smoke output: ${stdout}\n${stderr}`);
  console.log('PASS: smoke test on isolated server');
  console.log('PASS: session expiry/index, OAuth state/replay/expiry, upload ownership/cleanup');
} finally {
  child.kill('SIGTERM');
  await new Promise(resolve => { if (child.exitCode !== null) resolve(); else child.once('exit', resolve); });
  rmSync(dataDir, { recursive: true, force: true });
}
