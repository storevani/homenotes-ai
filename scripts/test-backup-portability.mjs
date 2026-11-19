import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import { randomBytes } from 'node:crypto';
import { acquireFreeLoopbackPort } from './test-isolation.mjs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Secret, TOTP } from 'otpauth';

const tmpRoot = os.tmpdir();
const sourceDir = fs.mkdtempSync(path.join(tmpRoot, 'hn-backup-source-'));
const targetDir = fs.mkdtempSync(path.join(tmpRoot, 'hn-backup-target-'));
const backupFile = path.join(tmpRoot, `hn-portable-${Date.now()}.hnbak`);
const sourceKey = '11'.repeat(32);
const targetKey = '22'.repeat(32);
const passphrase = 'PortableBackupPass123!';
const secret = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP';
const port = await acquireFreeLoopbackPort();
const nonce = randomBytes(24).toString('hex');
const base = `http://127.0.0.1:${port}`;
let server;
let serverLog = '';

async function start(dataDir, key) {
  serverLog = '';
  server = spawn('node', ['dist-server/src/index.js'], {
    env: { ...process.env, NODE_ENV: 'test', HOMENOTES_TEST_NONCE: nonce, COOKIE_SECURE: '0', TRUST_PROXY: '', DATA_DIR: dataDir, HOMENOTES_SERVER_KEY: key, PORT: String(port), HOST: '127.0.0.1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  server.stdout.on('data', chunk => { serverLog += chunk; });
  server.stderr.on('data', chunk => { serverLog += chunk; });
  for (let attempt = 0; attempt < 80; attempt++) {
    try { const health = await fetch(`${base}/api/health`);
      if (health.ok && health.headers.get('x-homenotes-test-instance') === nonce) return; } catch {}
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error(`server did not start\n${serverLog}`);
}

async function stop() {
  if (!server || server.exitCode !== null) return;
  server.kill('SIGTERM');
  await new Promise(resolve => server.once('exit', resolve));
}

function client() {
  let cookie = '';
  let csrf = '';
  return async (urlPath, options = {}) => {
    const headers = new Headers(options.headers || {});
    if (cookie) headers.set('Cookie', cookie);
    if (csrf && options.method && options.method !== 'GET') headers.set('X-CSRF-Token', csrf);
    if (options.body && !(options.body instanceof FormData)) headers.set('Content-Type', 'application/json');
    const response = await fetch(base + urlPath, { ...options, headers });
    const setCookie = response.headers.get('set-cookie');
    if (setCookie) cookie = setCookie.split(';')[0];
    const bytes = Buffer.from(await response.arrayBuffer());
    let body = null;
    try { body = bytes.length ? JSON.parse(bytes.toString('utf8')) : null; } catch { body = bytes.toString('utf8'); }
    if (body?.csrfToken) csrf = body.csrfToken;
    return { status: response.status, body, bytes };
  };
}

function currentCode(stepOffset = 0) {
  return new TOTP({ issuer: 'HomeNotes AI', label: 'portable', secret: Secret.fromBase32(secret), algorithm: 'SHA1', digits: 6, period: 30 })
    .generate({ timestamp: Date.now() + stepOffset * 30_000 });
}

try {
  await start(sourceDir, sourceKey);
  let request = client();
  let response = await request('/api/setup', { method: 'POST', body: JSON.stringify({ username: 'portable', password: 'PortablePass123!' }) });
  assert.equal(response.status, 200);
  await stop();

  let db = new DatabaseSync(path.join(sourceDir, 'homenotes.db'));
  db.prepare('UPDATE users SET totp_secret=?, totp_enabled=1, totp_last_step=NULL WHERE username=?').run(secret, 'portable');
  db.close();

  await start(sourceDir, sourceKey);
  request = client();
  response = await request('/api/login', { method: 'POST', body: JSON.stringify({ username: 'portable', password: 'PortablePass123!' }) });
  response = await request('/api/login/2fa', { method: 'POST', body: JSON.stringify({ challenge: response.body.challenge, code: currentCode() }) });
  assert.equal(response.status, 200);
  response = await request('/api/backup/create', { method: 'POST', body: JSON.stringify({ passphrase }) });
  assert.equal(response.status, 201);
  response = await request(`/api/backup/${response.body.id}/download`);
  assert.equal(response.status, 200);
  fs.writeFileSync(backupFile, response.bytes);
  await stop();

  execFileSync('node', ['scripts/restore-backup.mjs', backupFile, '--data-dir', targetDir, '--force'], {
    cwd: process.cwd(),
    env: { ...process.env, TMPDIR: tmpRoot, HN_BACKUP_PASSPHRASE: passphrase, HOMENOTES_SERVER_KEY: targetKey },
    stdio: 'pipe',
  });
  db = new DatabaseSync(path.join(targetDir, 'homenotes.db'));
  const beforeStart = db.prepare('SELECT totp_secret FROM users WHERE username=?').get('portable').totp_secret;
  db.close();
  assert.equal(beforeStart, secret, 'CLI staging restore keeps portable secret until destination startup');

  await start(targetDir, targetKey);
  db = new DatabaseSync(path.join(targetDir, 'homenotes.db'));
  const afterStart = db.prepare('SELECT totp_secret FROM users WHERE username=?').get('portable').totp_secret;
  db.close();
  assert.match(afterStart, /^sk1:/, 'destination startup encrypts TOTP with destination key');

  request = client();
  response = await request('/api/login', { method: 'POST', body: JSON.stringify({ username: 'portable', password: 'PortablePass123!' }) });
  assert.equal(response.body.needs2fa, true);
  response = await request('/api/login/2fa', { method: 'POST', body: JSON.stringify({ challenge: response.body.challenge, code: currentCode(1) }) });
  assert.equal(response.status, 200, 'restored TOTP authenticates under different server key');
  console.log('BACKUP PORTABILITY PASS');
} finally {
  await stop();
  try { fs.unlinkSync(backupFile); } catch {}
  fs.rmSync(sourceDir, { recursive: true, force: true });
  fs.rmSync(targetDir, { recursive: true, force: true });
}
