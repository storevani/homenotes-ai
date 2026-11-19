import { requireIsolatedTestTarget } from './test-isolation.mjs';
const BASE = await requireIsolatedTestTarget(process.env.BASE);
let cookie = '';
let csrf = '';

function assert(condition, message) {
  if (!condition) throw new Error(message);
  console.log('ok:', message);
}

async function req(path, options = {}) {
  const headers = new Headers(options.headers || {});
  if (cookie) headers.set('Cookie', cookie);
  if (csrf && options.method && options.method !== 'GET') headers.set('X-CSRF-Token', csrf);
  if (options.body && !(options.body instanceof FormData)) headers.set('Content-Type', 'application/json');
  const response = await fetch(BASE + path, { ...options, headers, redirect: 'manual' });
  const setCookie = response.headers.get('set-cookie');
  if (setCookie) cookie = setCookie.split(';')[0];
  const text = await response.text();
  let body = text;
  try { body = text ? JSON.parse(text) : null; } catch {}
  return { status: response.status, body, text, headers: response.headers };
}

const setup = await req('/api/setup-status');
assert(setup.headers.get('cache-control') === 'no-store', 'API responses disable shared/browser caching');
assert(setup.headers.get('content-security-policy')?.includes("object-src 'none'"), 'Content Security Policy blocks active object content');
assert(setup.headers.get('x-frame-options') === 'SAMEORIGIN', 'clickjacking protection is enabled');
assert(setup.headers.get('x-robots-tag') === 'noindex, nofollow', 'private app requests no search indexing');
if (setup.body.needsSetup) {
  const created = await req('/api/setup', { method: 'POST', body: JSON.stringify({ username: 'hardening-admin', password: 'hardening-pass-123' }) });
  assert(created.status === 200, 'setup admin');
}
const login = await req('/api/login', { method: 'POST', body: JSON.stringify({ username: 'hardening-admin', password: 'hardening-pass-123' }) });
assert(login.status === 200 && login.body.csrfToken, 'login');
csrf = login.body.csrfToken;

const created = await req('/api/notes', { method: 'POST', body: JSON.stringify({ title: 'Revision test', content: 'v1' }) });
assert(created.status === 201 && created.body.revision === 1, 'new note starts at revision 1');
const noteId = created.body.id;
const updated = await req(`/api/notes/${noteId}`, { method: 'PUT', body: JSON.stringify({ content: 'v2', expected_revision: 1 }) });
assert(updated.status === 200 && updated.body.revision === 2, 'matching revision updates note');
const stale = await req(`/api/notes/${noteId}`, { method: 'PUT', body: JSON.stringify({ content: 'stale', expected_revision: 1 }) });
assert(stale.status === 409 && stale.body.code === 'NOTE_CONFLICT', 'stale revision rejected');
const current = await req(`/api/notes/${noteId}`);
assert(current.body.content === 'v2', 'stale save cannot overwrite newer content');

const zipResponse = await fetch(BASE + '/api/export/zip', { headers: { Cookie: cookie } });
const zipBytes = Buffer.from(await zipResponse.arrayBuffer());
assert(zipResponse.status === 200 && zipBytes.subarray(0, 2).toString('ascii') === 'PK', 'ZIP export works with Archiver 8');

const badImport = new FormData();
badImport.append('file', new Blob(['not an image'], { type: 'image/png' }), 'fake.png');
const importResult = await req('/api/import', { method: 'POST', body: badImport });
assert(importResult.status === 400, 'import rejects non-Markdown extension');

const badAttachment = new FormData();
badAttachment.append('file', new Blob(['not a png'], { type: 'image/png' }), 'fake.png');
const attachmentResult = await req(`/api/notes/${noteId}/attachments`, { method: 'POST', body: badAttachment });
assert(attachmentResult.status === 400, 'attachment rejects spoofed MIME');

const driveSetup = await req('/api/drive/setup', { method: 'POST', body: JSON.stringify({ clientId: 'test-client', clientSecret: 'test-secret' }) });
assert(driveSetup.status === 200, 'Drive test client configured');
const authUrl = await req('/api/drive/auth-url');
const state = new URL(authUrl.body.url).searchParams.get('state');
assert(authUrl.status === 200 && state, 'Drive auth URL includes state');
const callback = await req(`/api/drive/callback?state=${encodeURIComponent(state)}&error=%3Cscript%3Ealert(1)%3C%2Fscript%3E`);
assert(callback.status === 400 && !callback.text.includes('<script>alert(1)</script>'), 'Drive callback validates state and escapes error HTML');
const reusedState = await req(`/api/drive/callback?state=${encodeURIComponent(state)}&error=again`);
assert(reusedState.status === 400 && reusedState.text.includes('state không hợp lệ'), 'Drive state is single-use');

const sensitiveProbe = await req('/backup.sql');
assert(sensitiveProbe.status === 404 && !sensitiveProbe.text.includes('<div id="root">'), 'missing file probes do not receive SPA shell');
const removedApi = await req('/api/homelab/overview');
assert(removedApi.status === 404 && removedApi.body.error === 'not found', 'removed API routes do not fall through to SPA shell');

console.log('HARDENING PASS');
