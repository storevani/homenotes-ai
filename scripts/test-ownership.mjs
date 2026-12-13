import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import { randomBytes } from 'node:crypto';
import { acquireFreeLoopbackPort, stopTestChild } from './test-isolation.mjs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import argon2 from 'argon2';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hn-ownership-'));
const port = await acquireFreeLoopbackPort();
const nonce = randomBytes(24).toString('hex');
const base = `http://127.0.0.1:${port}`;
const server = spawn('node', ['dist-server/src/index.js'], {
  env: { ...process.env, NODE_ENV: 'test', HOMENOTES_TEST_NONCE: nonce, COOKIE_SECURE: '0', TRUST_PROXY: '', DATA_DIR: dataDir, PORT: String(port), HOST: '127.0.0.1' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let serverLog = '';
server.stdout.on('data', chunk => { serverLog += chunk; });
server.stderr.on('data', chunk => { serverLog += chunk; });

async function waitForServer() {
  for (let attempt = 0; attempt < 80; attempt++) {
    try { const health = await fetch(`${base}/api/health`);
      if (health.ok && health.headers.get('x-homenotes-test-instance') === nonce) return; } catch {}
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error(`server did not start\n${serverLog}`);
}

function createClient() {
  let cookie = '';
  let csrf = '';
  return {
    async req(urlPath, options = {}) {
      const headers = new Headers(options.headers || {});
      if (cookie) headers.set('Cookie', cookie);
      if (csrf && options.method && options.method !== 'GET') headers.set('X-CSRF-Token', csrf);
      if (options.body && !(options.body instanceof FormData)) headers.set('Content-Type', 'application/json');
      const response = await fetch(base + urlPath, { ...options, headers, redirect: 'manual' });
      const setCookie = response.headers.get('set-cookie');
      if (setCookie) cookie = setCookie.split(';')[0];
      const bytes = Buffer.from(await response.arrayBuffer());
      let body = null;
      try { body = bytes.length ? JSON.parse(bytes.toString('utf8')) : null; } catch { body = bytes.toString('utf8'); }
      if (body?.csrfToken) csrf = body.csrfToken;
      return { status: response.status, body, bytes };
    },
  };
}

function ok(condition, message) {
  assert.ok(condition, message);
  console.log('ok:', message);
}

try {
  await waitForServer();
  const owner = createClient();
  const attacker = createClient();

  let response = await owner.req('/api/setup', { method: 'POST', body: JSON.stringify({ username: 'owner', password: 'OwnerPass123!' }) });
  ok(response.status === 200, 'create owner account');

  const db = new DatabaseSync(path.join(dataDir, 'homenotes.db'));
  const attackerHash = await argon2.hash('AttackerPass123!', { type: argon2.argon2id });
  db.prepare('INSERT INTO users (username, password_hash) VALUES (?,?)').run('attacker', attackerHash);
  db.close();

  response = await owner.req('/api/login', { method: 'POST', body: JSON.stringify({ username: 'owner', password: 'OwnerPass123!' }) });
  ok(response.status === 200 && response.body.csrfToken, 'owner login');
  response = await attacker.req('/api/login', { method: 'POST', body: JSON.stringify({ username: 'attacker', password: 'AttackerPass123!' }) });
  ok(response.status === 200 && response.body.csrfToken, 'second user login');

  const notebook = await owner.req('/api/notebooks', { method: 'POST', body: JSON.stringify({ title: 'Owner notebook' }) });
  const note = await owner.req('/api/notes', { method: 'POST', body: JSON.stringify({ title: 'Owner secret', content: 'private', notebook_id: notebook.body.id }) });
  await owner.req(`/api/notes/${note.body.id}`, { method: 'PUT', body: JSON.stringify({ content: 'private v2', expected_revision: note.body.revision }) });
  const upload = new FormData();
  upload.append('file', new Blob(['owner attachment'], { type: 'text/plain' }), 'owner.txt');
  const attachment = await owner.req(`/api/notes/${note.body.id}/attachments`, { method: 'POST', body: upload });
  ok(notebook.status === 201 && note.status === 201 && attachment.status === 201, 'owner resources created');

  const foreignNoteChecks = [
    ['GET', `/api/notes/${note.body.id}`],
    ['GET', `/api/notes/${note.body.id}/ancestors`],
    ['GET', `/api/notes/${note.body.id}/versions`],
    ['GET', `/api/notes/${note.body.id}/backlinks`],
    ['GET', `/api/notes/${note.body.id}/attachments`],
    ['GET', `/api/notes/${note.body.id}/export`],
    ['PUT', `/api/notes/${note.body.id}`, { content: 'stolen', expected_revision: 2 }],
    ['POST', `/api/notes/${note.body.id}/trash`, {}],
    ['POST', `/api/notes/${note.body.id}/restore`, {}],
    ['POST', `/api/notes/${note.body.id}/move`, { notebook_id: null }],
    ['DELETE', `/api/notes/${note.body.id}`, {}],
  ];
  for (const [method, urlPath, body] of foreignNoteChecks) {
    const result = await attacker.req(urlPath, { method, ...(body ? { body: JSON.stringify(body) } : {}) });
    ok(result.status === 404, `${method} foreign note hidden`);
  }

  response = await attacker.req(`/api/notebooks/${notebook.body.id}`, { method: 'PUT', body: JSON.stringify({ title: 'stolen' }) });
  ok(response.status === 404, 'foreign notebook update hidden');
  response = await attacker.req(`/api/notebooks/${notebook.body.id}`, { method: 'DELETE', body: '{}' });
  ok(response.status === 404, 'foreign notebook delete hidden');

  const attackerNote = await attacker.req('/api/notes', { method: 'POST', body: JSON.stringify({ title: 'Attacker note' }) });
  response = await attacker.req('/api/tasks');
  ok(response.status === 200 && !response.body.some((item) => item.noteId === note.body.id), 'Task Center excludes foreign notes');
  response = await attacker.req(`/api/notes/${attackerNote.body.id}/move`, { method: 'POST', body: JSON.stringify({ notebook_id: notebook.body.id }) });
  ok(response.status === 400, 'cannot move own note into foreign notebook');
  response = await attacker.req('/api/notes', { method: 'POST', body: JSON.stringify({ title: 'Bad child', parent_note_id: note.body.id }) });
  ok(response.status === 400, 'cannot create child under foreign note');

  response = await attacker.req(`/api/attachments/${attachment.body.id}/download`);
  ok(response.status === 404, 'foreign attachment download hidden');
  response = await attacker.req(`/api/attachments/${attachment.body.id}`, { method: 'DELETE', body: '{}' });
  ok(response.status === 200, 'foreign attachment delete remains non-disclosing');
  response = await owner.req(`/api/attachments/${attachment.body.id}/download`);
  ok(response.status === 200 && response.bytes.toString('utf8') === 'owner attachment', 'foreign delete cannot remove attachment');

  response = await attacker.req('/api/backup/status');
  ok(response.status === 403, 'non-admin cannot access backups');
  response = await attacker.req('/api/homelab/overview');
  ok(response.status === 404, 'removed Homelab API stays unavailable');

  response = await owner.req(`/api/notes/${note.body.id}`);
  ok(response.status === 200 && response.body.content === 'private v2', 'owner note unchanged after IDOR attempts');

  // Recreate an older DB's partial restore: a live child still points to a
  // trashed parent. A separately trashed grandchild must stay recoverable.
  const oldRoot = await owner.req('/api/notes', { method: 'POST', body: JSON.stringify({ title: 'Legacy root' }) });
  const oldLeaf = await owner.req('/api/notes', { method: 'POST', body: JSON.stringify({ title: 'Legacy leaf', parent_note_id: note.body.id }) });
  await owner.req(`/api/notes/${oldRoot.body.id}/trash`, { method: 'POST' });
  await owner.req(`/api/notes/${oldLeaf.body.id}/trash`, { method: 'POST' });
  const legacy = new DatabaseSync(path.join(dataDir, 'homenotes.db'));
  try {
    legacy.prepare('UPDATE notes SET parent_note_id=? WHERE id=?').run(oldRoot.body.id, note.body.id);
  } finally { legacy.close(); }
  response = await owner.req(`/api/notes/${oldRoot.body.id}`, { method: 'DELETE' });
  ok(response.status === 200 && response.body.deleted === 1, 'legacy purge stops at a live child');
  response = await owner.req(`/api/notes/${note.body.id}`);
  ok(response.status === 200 && response.body.parent_note_id === null && !response.body.deleted_at, 'legacy live child becomes a root');
  response = await owner.req(`/api/notes/${oldLeaf.body.id}`);
  ok(response.status === 200 && response.body.parent_note_id === note.body.id && response.body.deleted_at, 'purge does not cross a live branch into its trash');
  response = await owner.req(`/api/attachments/${attachment.body.id}/download`);
  ok(response.status === 200 && response.body === 'owner attachment', 'legacy child retains attachment bytes');
  console.log('OWNERSHIP PASS');
} finally {
  try { await stopTestChild(server); }
  finally { fs.rmSync(dataDir, { recursive: true, force: true }); }
}
