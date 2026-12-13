// Stop before switching runtimes; the same disposable v7 database, attachment
// directory and server key follow the user from one implementation to the other.
import { strict as assert } from 'node:assert';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { DatabaseSync } from 'node:sqlite';
import { acquireFreeLoopbackPort, requireIsolatedTestTarget, stopTestChild } from './test-isolation.mjs';

const nonce = randomBytes(24).toString('hex');
const key = randomBytes(32).toString('hex');
const passphrase = randomBytes(24).toString('hex');
const credentials = { username: 'interop', password: randomBytes(24).toString('hex') };
const bytes = randomBytes(128);
const root = fs.mkdtempSync(path.join(tmpdir(), 'hn-rust-interop-'));
process.env.NODE_ENV = 'test';
process.env.HOMENOTES_TEST_NONCE = nonce;
let server, base, cookie = '', csrf = '';

async function start(backend, dir, requireEmpty) {
  if (server) await stopTestChild(server);
  const port = await acquireFreeLoopbackPort();
  base = 'http://127.0.0.1:' + port;
  const env = {
    NODE_ENV: 'test', HOMENOTES_TEST_NONCE: nonce, HOMENOTES_SERVER_KEY: key,
    DATA_DIR: dir, HOST: '127.0.0.1', PORT: String(port), COOKIE_SECURE: '0',
  };
  server = backend === 'rust'
    ? spawn('server-rust/target/debug/homenotes-server', [], { env, stdio: 'inherit' })
    : spawn(process.execPath, ['dist-server/src/index.js'], { env, stdio: 'inherit' });
  for (let i = 0; i < 100; i++) {
    if (server.exitCode !== null) throw new Error('Server exited early');
    if (await fetch(base + '/api/health', { signal: AbortSignal.timeout(1000) }).catch(() => null)) break;
    await delay(100);
  }
  await requireIsolatedTestTarget(base, { requireEmpty });
}

async function request(method, route, input, expected = 200, binary = false) {
  const headers = {};
  if (cookie) headers.Cookie = cookie;
  if (csrf && method !== 'GET') headers['X-CSRF-Token'] = csrf;
  const multipart = input instanceof FormData;
  if (input && !multipart) headers['Content-Type'] = 'application/json';
  const r = await fetch(base + '/api/' + route, {
    method, headers, body: multipart ? input : JSON.stringify(input), redirect: 'error',
    signal: AbortSignal.timeout(60_000),
  });
  assert.equal(r.status, expected, method + ' ' + route + ': got ' + r.status);
  const set = r.headers.get('set-cookie');
  if (set) cookie = set.split(';')[0];
  if (binary) return Buffer.from(await r.arrayBuffer());
  const j = await r.json();
  if (j.csrfToken) csrf = j.csrfToken;
  return j;
}

async function roundtrip(source, target) {
  cookie = csrf = '';
  const dir = path.join(root, source);
  const get = route => request('GET', route);
  const post = (route, body, expected) => request('POST', route, body, expected);
  await start(source, dir, true);
  await post('setup', credentials);
  await post('login', credentials);
  const book = await post('notebooks', { title: 'Thử nghiệm' }, 201);
  const parent = await post('notes', { title: 'Parent', notebook_id: book.id }, 201);
  const note = await post('notes', {
    title: 'Đồng bộ', content: '- [x] xuyên suốt\n\n[[Parent]]', parent_note_id: parent.id,
    properties_json: { locale: 'vi' }, tags: ['kiểm thử'],
  }, 201);
  const form = new FormData();
  const payload = Buffer.concat([Buffer.from('%PDF-1.4\n'), bytes]);
  form.append('file', new Blob([payload], { type: 'application/pdf' }), 'check.pdf');
  const attachment = await post('notes/' + note.id + '/attachments', form, 201);
  const backup = await post('backup/create', { passphrase }, 201);
  const oldTasks = await get('tasks');
  await start(target, dir, false);
  assert.equal((await get('me')).user.username, credentials.username);
  assert.deepEqual(await get('tasks'), oldTasks);
  assert.deepEqual(await get('notes/' + note.id), note);
  assert.deepEqual(await request('GET', 'attachments/' + attachment.id + '/download', undefined, 200, true), payload);
  assert.ok((await get('notes?q=xuy')).some(n => n.id === note.id));
  assert.equal((await post('backup/' + backup.id + '/verify', { passphrase })).ok, true);
  const url = 'notes/' + note.id;
  const changed = await request('PUT', url, { expected_revision: note.revision, content: 'target update' });
  const stale = await request('PUT', url, { expected_revision: note.revision, content: 'stale' }, 409);
  assert.equal(stale.code, 'NOTE_CONFLICT');
  assert.deepEqual(stale.current, changed);
  await post('notes/' + parent.id + '/trash', {});
  await post(url + '/restore', {});
  await request('DELETE', 'notes/' + parent.id);
  assert.equal((await get(url)).parent_note_id, null);
  assert.deepEqual(await request('GET', 'attachments/' + attachment.id + '/download', undefined, 200, true), payload);
  await start(source, dir, false);
  assert.equal((await get(url)).content, 'target update');
  await request('GET', 'notes/' + parent.id, undefined, 404);
  assert.deepEqual(await request('GET', 'attachments/' + attachment.id + '/download', undefined, 200, true), payload);
  await start(target, dir, false);
  // Verify a real cross-runtime restore, not just a manifest comparison.
  assert.equal((await post('backup/restore', { backupId: backup.id, passphrase })).loggedOut, true);
  await request('GET', 'me', undefined, 401);
  await start(source, dir, false);
  await post('login', credentials);
  assert.deepEqual(await get(url), note);
  assert.deepEqual(await request('GET', 'attachments/' + attachment.id + '/download', undefined, 200, true), payload);
  await stopTestChild(server); server = null;
  const db = new DatabaseSync(path.join(dir, 'homenotes.db'), { readOnly: true });
  try {
    assert.equal(db.prepare('PRAGMA user_version').get().user_version, 7);
    assert.equal(db.prepare('PRAGMA quick_check').get().quick_check, 'ok');
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  } finally { db.close(); }
  console.log(source + ' → ' + target + ' → ' + source + ': PASS, including encrypted backup/restore');
}
try {
  await roundtrip('node', 'rust');
  await roundtrip('rust', 'node');
} finally {
  if (server) await stopTestChild(server);
  fs.rmSync(root, { recursive: true, force: true });
}
