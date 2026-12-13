// Stop before switching runtimes; the same disposable v7 database, attachment
// directory and server key follow the user from one implementation to the other.
import { strict as assert } from 'node:assert';
import { spawn, spawnSync } from 'node:child_process';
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

async function request(method, route, input, expected = 200, binary = false, additionalHeaders = {}) {
  const headers = {};
  if (cookie) headers.Cookie = cookie;
  if (csrf && method !== 'GET') headers['X-CSRF-Token'] = csrf;
  const multipart = input instanceof FormData;
  if (input && !multipart) headers['Content-Type'] = 'application/json';
  const r = await fetch(base + '/api/' + route, {
    method, headers: { ...headers, ...additionalHeaders }, body: multipart ? input : JSON.stringify(input), redirect: 'error',
    signal: AbortSignal.timeout(60_000),
  });
  assert.equal(r.status, expected, method + ' ' + route + ': got ' + r.status);
  if (route.startsWith('sync/')) assert.equal(r.headers.get('cache-control'), 'no-store');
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
  let originalScope = source === 'rust' ? (await get('sync/status')).scope : null;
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
  if (target === 'rust') originalScope = (await get('sync/status')).scope;
  // Verify a real cross-runtime restore, not just a manifest comparison.
  assert.equal((await post('backup/restore', { backupId: backup.id, passphrase })).loggedOut, true);
  await request('GET', 'me', undefined, 401);
  if (target === 'rust') {
    await post('login', credentials);
    assert.notEqual((await get('sync/status')).scope, originalScope);
  }
  await start(source, dir, false);
  await post('login', credentials);
  assert.deepEqual(await get(url), note);
  if (source === 'rust') assert.notEqual((await get('sync/status')).scope, originalScope);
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
async function recovery(sample) {
  await stopTestChild(server); server = null;
  cookie = csrf = '';
  const file = path.join(root, 'export.json');
  const output = path.join(root, 'recovered');
  const title = '../khôi phục? 😃';
  const body = 'Trọn vẹn\n\n**Markdown**\n'.repeat(100);
  const draft = { noteId: 1, title, content: 'đang sửa' };
  const archive = {
    format: 'homenotes-device-v1', savedAt: new Date().toISOString(), draftsIncomplete: false,
    notes: [{ ...sample[0], title, content: body }, sample[1], { ...sample[2], title },
      { ...sample[3], content: 'manual\0only' }],
    drafts: [draft, draft], backups: [draft], activeEdit: draft,
  };
  const run = () => spawnSync(process.execPath, ['scripts/recover-device-copy.mjs', file, output],
    { encoding: 'utf8', env: {}, timeout: 15_000 });
  for (const invalid of [{ ...archive, format: 'future' }, { ...archive, notes: [sample[0],sample[0]] }]) {
    fs.writeFileSync(file, JSON.stringify(invalid));
    assert.equal(run().status, 1);
    assert.ok(!fs.existsSync(output));
  }
  fs.truncateSync(file, 129 * 1024 * 1024);
  assert.equal(run().status, 1);
  assert.ok(!fs.existsSync(output));
  fs.writeFileSync(file, JSON.stringify(archive));
  const converted = run();
  assert.equal(converted.status, 0, converted.stderr);
  assert.equal(run().status, 1, 'must refuse an existing target');
  assert.ok(fs.existsSync(path.join(output, 'COMPLETE.txt')));
  for (const [group, count] of [['drafts-queued',2],['drafts-editor',1],['drafts-local',1],['trash',1],['manual',1]]) {
    assert.equal(fs.readdirSync(path.join(output,group)).length, count);
  }
  const part = path.join(output, 'notes-0001');
  const names = fs.readdirSync(part).sort();
  assert.equal(names.length, 2);
  assert.ok(names.every(name => !name.includes('..') && name.endsWith('.md')));
  assert.equal(fs.readFileSync(path.join(part, names[0]),'utf8'), body);

  await start('rust', path.join(root, 'recovery'), true);
  await request('POST', 'setup', credentials);
  await request('POST', 'login', credentials);
  async function uploadFolder() {
    const form = new FormData();
    for (const name of names) form.append('files', new Blob([fs.readFileSync(path.join(part, name))]),name);
    form.append('paths', JSON.stringify(names.map(name => 'notes-0001/' + name)));
    return request('POST', 'import/folder', form, 201);
  }
  const imported = await uploadFolder();
  assert.equal(imported.notesCreated, 2);
  assert.equal(imported.firstNote.content, body);
  assert.notEqual((await uploadFolder()).rootNotebookId, imported.rootNotebookId);
  const copy = await request('GET', 'sync/notes');
  assert.equal(copy.total, 4);
  assert.deepEqual(copy.notes.map(n => n.content), [body,sample[2].content,body,sample[2].content]);
  console.log('DEVICE RECOVERY PASS: offline CLI, separate trash and drafts, input guards, repeat folder import');
}

async function sync() {
  cookie = csrf = '';
  const dir = path.join(root, 'sync');
  const get = (route, code = 200, headers) => request('GET', route, undefined, code, false, headers);
  const post = (route, body, code = 200, headers) => request('POST', route, body, code, false, headers);
  const aware = { 'X-HomeNotes-Sync': '1' };
  const asDevice = () => ({ cookie, csrf });
  await start('rust', dir, true);
  await get('sync/status', 401);
  await get('sync/notes', 401);
  await post('setup', credentials);
  const { user } = await post('login', credentials, 200, aware);
  assert.equal((await get('me')).user.syncScope, undefined);
  assert.equal((await get('me', 200, aware)).user.syncScope, user.syncScope);
  const first = asDevice();
  const empty = await get('sync/notes');
  assert.equal(empty.total, 0);
  assert.equal(empty.nextCursor, null);
  assert.deepEqual(empty.notes, []);
  assert.match(empty.scope, /^[a-f0-9]{64}$/);
  assert.equal(empty.scope, user.syncScope);
  const pin = { 'X-HomeNotes-Sync-Scope': empty.scope };
  const parent = await post('notes', { title: 'Parent' }, 201, pin);
  const body = 'Tiếng Việt 😃\n'.repeat(160);
  const child = await post('notes', { title: 'Child', content: body, parent_note_id: parent.id, tags: ['thử'] }, 201);
  await stopTestChild(server); server = null;
  const db = new DatabaseSync(path.join(dir, 'homenotes.db'));
  try {
    db.exec(`
      BEGIN;
      INSERT INTO users(username,password_hash) SELECT 'peer',password_hash FROM users WHERE id=1;
      INSERT INTO notes(user_id,title) VALUES (2,'peer only');
      WITH RECURSIVE ids(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM ids WHERE i<1001)
      INSERT INTO notes(user_id,title,content) SELECT 1,'Note '||i,'# Body '||i FROM ids;
      COMMIT;`);
  } finally { db.close(); }
  await start('rust', dir, false);
  const old = await get('sync/status', 200, pin);
  assert.equal(old.total, 1003);
  assert.equal(old.userId, user.id);
  assert.equal(old.scope, empty.scope);
  assert.notEqual(old.snapshot, empty.snapshot);
  for (const query of ['limit=0','limit=101','limit=text','cursor=abc','cursor=']) {
    await get('sync/notes?' + query, 400);
  }
  const part = await get('sync/notes?limit=2');
  assert.deepEqual(part.notes, [parent, child]);
  assert.equal(part.notes[1].content, body);
  const more = 'sync/notes?cursor=' + encodeURIComponent(part.nextCursor);
  await post('login', { ...credentials, username: 'peer' });
  const peer = await get('sync/notes?user_id=1');
  assert.equal(peer.total, 1);
  assert.equal(peer.notes[0].title, 'peer only');
  assert.notEqual(peer.scope, old.scope);
  await get(more, 409);
  await post('notes', { title: 'wrong owner' }, 412, pin);
  const login = await post('login', credentials, 200, aware);
  assert.equal(login.user.syncScope, user.syncScope);
  assert.notEqual(first.cookie, cookie);
  await post('notes', { title: 'invalid CSRF' }, 403, { ...pin, 'X-CSRF-Token': '' });
  const route = 'notes/' + child.id;
  const save = (content, code) => request('PUT', route,
    { content, expected_revision: child.revision }, code, false, pin);
  const current = await save('second device', 200);
  ({ cookie, csrf } = first);
  assert.equal((await get(more, 409)).code, 'SYNC_RESTART');
  assert.deepEqual((await save('stale write', 409)).current, current);
  await post(route + '/trash', {});
  const status = await get('sync/status');
  let url = 'sync/notes', pages = 0;
  const all = [];
  while (url) {
    const page = await get(url, 200, pin);
    const { notes, nextCursor, ...meta } = page;
    assert.deepEqual(meta, status);
    assert.ok(notes.length <= 100 && notes.length > 0);
    all.push(...notes);
    assert.ok(++pages <= 11);
    url = nextCursor ? 'sync/notes?cursor=' + encodeURIComponent(nextCursor) : '';
  }
  assert.equal(pages, 11);
  assert.equal(all.length, 1003);
  assert.ok(all.every((n, i) => n.user_id === user.id && (!i || all[i-1].id < n.id)));
  assert.equal(all[1].content, 'second device');
  assert.ok(all[1].deleted_at);
  assert.equal(all.at(-1).content, '# Body 1001');
  await request('DELETE', route);
  const after = await get('sync/status');
  assert.equal(after.total, 1002);
  assert.notEqual(after.snapshot, status.snapshot);
  // Roll back to Node without restoring a backup. Its regular SQL writes must
  // also invalidate the snapshot without changing account identity.
  await start('node', dir, false);
  await post('notes', { title: 'Node created' }, 201);
  await start('rust', dir, false);
  const rollback = await get('sync/status');
  assert.equal(rollback.scope, after.scope);
  assert.notEqual(rollback.snapshot, after.snapshot);
  assert.equal(rollback.total, 1003);
  console.log('DEVICE SYNC API PASS: 1,003 notes, 11 pages, owner, two sessions, 409/412, trash, purge, restart and Node rollback');
  await recovery(all);
}
try {
  await sync();
  await roundtrip('node', 'rust');
  await roundtrip('rust', 'node');
} finally {
  if (server) await stopTestChild(server);
  fs.rmSync(root, { recursive: true, force: true });
}
