import { requireIsolatedTestTarget } from './test-isolation.mjs';
// Destructive smoke test: run only through the isolated npm test runner.
// Uses cookie jar manually. Exits non-zero on failure. No secrets printed.
const BASE = await requireIsolatedTestTarget(process.env.BASE);
let cookie = '', csrf = '';
async function req(path, opts = {}) {
  const headers = { ...(opts.headers || {}) };
  if (cookie) headers.Cookie = cookie;
  if (csrf && opts.method && opts.method !== 'GET') headers['X-CSRF-Token'] = csrf;
  const r = await fetch(BASE + path, { ...opts, headers });
  const set = r.headers.get('set-cookie');
  if (set) cookie = set.split(';')[0];
  const t = await r.text();
  let j = null; try { j = t ? JSON.parse(t) : null; } catch { j = t; }
  return { status: r.status, body: j };
}
function assert(cond, msg) { if (!cond) { console.error('FAIL:', msg); process.exit(1); } console.log('ok:', msg); }
const health = await req('/api/health'); assert(health.status === 200 && health.body.ok, 'health 200');
const setupStatus = await req('/api/setup-status'); console.log('setup-status:', setupStatus.body);
if (setupStatus.body.needsSetup) {
  const s = await req('/api/setup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'smokeadmin', password: 'SmokePass123' }) });
  assert(s.status === 200, 'setup admin (status ' + s.status + ')');
}
const bad = await req('/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'smokeadmin', password: 'WrongPass999' }) });
assert(bad.status === 401, 'wrong password rejected 401 (got ' + bad.status + ')');
const login = await req('/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'smokeadmin', password: 'SmokePass123' }) });
assert(login.status === 200 && login.body.csrfToken, 'login ok'); csrf = login.body.csrfToken;
const nb = await req('/api/notebooks', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title: 'Smoke Notebook' }) });
assert(nb.status === 201, 'create notebook');
const note = await req('/api/notes', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title: 'Smoke Note', content: '# Hello\n\nNội dung kiểm thử FTS5 homelab.\n\nXem thêm [[Smoke Note]]', notebook_id: nb.body.id, tags: ['smoke', 'test'] }) });
assert(note.status === 201, 'create note');
const search = await req('/api/notes?q=homelab');
assert(search.status === 200 && search.body.some(n => n.id === note.body.id), 'FTS5 search finds note');
const exp = await req('/api/notes/' + note.body.id + '/export');
assert(exp.status === 200, 'export .md');
const del = await req('/api/notes/' + note.body.id + '/trash', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
assert(del.status === 200, 'trash note');
const trash = await req('/api/notes?filter=trash');
assert(trash.body.some(n => n.id === note.body.id), 'note in trash');
console.log('SMOKE PASS');
