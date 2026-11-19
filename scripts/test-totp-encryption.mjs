import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import { randomBytes } from 'node:crypto';
import { acquireFreeLoopbackPort } from './test-isolation.mjs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Secret, TOTP } from 'otpauth';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hn-totp-encryption-'));
const port = await acquireFreeLoopbackPort();
const nonce = randomBytes(24).toString('hex');
const base = `http://127.0.0.1:${port}`;
let child;
let log = '';

async function start() {
  log = '';
  child = spawn('node', ['dist-server/src/index.js'], {
    env: { ...process.env, NODE_ENV: 'test', HOMENOTES_TEST_NONCE: nonce, COOKIE_SECURE: '0', TRUST_PROXY: '', DATA_DIR: dataDir, PORT: String(port), HOST: '127.0.0.1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', chunk => { log += chunk; });
  child.stderr.on('data', chunk => { log += chunk; });
  for (let attempt = 0; attempt < 80; attempt++) {
    try { const health = await fetch(`${base}/api/health`);
      if (health.ok && health.headers.get('x-homenotes-test-instance') === nonce) return; } catch {}
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error(`server did not start\n${log}`);
}

async function stop() {
  if (!child || child.exitCode !== null) return;
  child.kill('SIGTERM');
  await new Promise(resolve => child.once('exit', resolve));
}

async function json(urlPath, options = {}) {
  const response = await fetch(base + urlPath, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
  });
  return { status: response.status, body: await response.json(), setCookie: response.headers.get('set-cookie') };
}

try {
  await start();
  let response = await json('/api/setup', { method: 'POST', body: JSON.stringify({ username: 'legacy', password: 'LegacyPass123!' }) });
  assert.equal(response.status, 200);
  await stop();

  const legacySecret = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP';
  let db = new DatabaseSync(path.join(dataDir, 'homenotes.db'));
  db.prepare('UPDATE users SET totp_secret=?, totp_enabled=1, totp_last_step=NULL WHERE username=?').run(legacySecret, 'legacy');
  db.close();

  await start();
  db = new DatabaseSync(path.join(dataDir, 'homenotes.db'));
  const stored = db.prepare('SELECT totp_secret FROM users WHERE username=?').get('legacy').totp_secret;
  const marker = db.prepare("SELECT value FROM settings WHERE key='totp_secret_encryption'").get()?.value;
  db.close();
  assert.match(stored, /^sk1:/, 'legacy TOTP secret must migrate to encrypted envelope');
  assert.notEqual(stored, legacySecret, 'plaintext TOTP secret must not remain in SQLite');
  assert.equal(marker, 'sk1', 'encryption migration marker stored');
  console.log('ok: legacy plaintext TOTP secret encrypted on startup');

  response = await json('/api/login', { method: 'POST', body: JSON.stringify({ username: 'legacy', password: 'LegacyPass123!' }) });
  assert.equal(response.status, 200);
  assert.equal(response.body.needs2fa, true);
  const code = new TOTP({ issuer: 'HomeNotes AI', label: 'legacy', secret: Secret.fromBase32(legacySecret), algorithm: 'SHA1', digits: 6, period: 30 }).generate();
  response = await json('/api/login/2fa', { method: 'POST', body: JSON.stringify({ challenge: response.body.challenge, code }) });
  assert.equal(response.status, 200);
  assert.match(response.setCookie || '', /hn_session=/, 'migrated TOTP secret must still authenticate');
  console.log('ok: migrated TOTP secret still authenticates');
  console.log('TOTP ENCRYPTION PASS');
} finally {
  await stop();
  fs.rmSync(dataDir, { recursive: true, force: true });
}
