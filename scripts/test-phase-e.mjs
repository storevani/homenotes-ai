// Phase E API tests (AI adapter + RAG chat + Homelab, read-only collector).
// Usage: BASE=http://127.0.0.1:3007 DATA_DIR=/tmp/hn-phase-e-test-data node scripts/test-phase-e.mjs
// The server must already be running with an EMPTY database. All accounts
// and data here are temporary fixtures in that throwaway DB — never run this
// against the real test server on port 3000 or any production data.
// Exits non-zero on the first failure; prints a PASS count on success.
import crypto from 'node:crypto';
import http from 'node:http';
import { DatabaseSync } from 'node:sqlite';

const BASE = process.env.BASE || 'http://127.0.0.1:3007';
const DATA_DIR = process.env.DATA_DIR || '/tmp/hn-phase-e-test-data';
const ADMIN = { username: 'eadmin', password: 'TestPass123!' };
const ALICE = { username: 'alice', password: 'TestPass123!' };
let passed = 0;

async function req(path, opts = {}, jar = null) {
  const headers = { ...(opts.headers || {}) };
  if (jar?.cookie) headers.Cookie = jar.cookie;
  if (jar?.csrf && opts.method && opts.method !== 'GET') headers['X-CSRF-Token'] = jar.csrf;
  const r = await fetch(BASE + path, { ...opts, headers });
  const set = r.headers.get('set-cookie');
  if (set && jar) jar.cookie = set.split(';')[0];
  const t = await r.text();
  let j = null;
  try { j = t ? JSON.parse(t) : null; } catch { j = t; }
  return { status: r.status, body: j, text: t };
}
function check(cond, msg) {
  if (!cond) { console.error('FAIL:', msg); process.exit(1); }
  passed++;
  console.log('ok:', msg);
}
async function loginAs(jar, username, password) {
  const r = await req('/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password }) }, jar);
  check(r.status === 200 && r.body.csrfToken, `login as ${username}`);
  jar.csrf = r.body.csrfToken;
  return r.body.user;
}

const admin = {};
const health = await req('/api/health');
check(health.status === 200 && health.body.version === '0.8.0', 'health version 0.8.0');
const setup = await req('/api/setup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(ADMIN) });
check(setup.status === 200, 'setup admin');
await loginAs(admin, ADMIN.username, ADMIN.password);

// Second user inserted directly into the throwaway DB (there is no
// self-registration endpoint by design) to test admin-only + isolation.
{
  const db = new DatabaseSync(`${DATA_DIR}/homenotes.db`);
  const saltHex = crypto.randomBytes(16).toString('hex');
  // verifyScrypt passes parts[1] as a *string* salt — hash with the same string.
  const hash = crypto.scryptSync(ALICE.password, saltHex, 64).toString('hex');
  db.prepare('INSERT INTO users (username, password_hash) VALUES (?,?)').run(ALICE.username, `scrypt:${saltHex}:${hash}`);
  db.close();
}
const alice = {};
await loginAs(alice, ALICE.username, ALICE.password);

// ---- AI config ----
const cfg0 = await req('/api/ai/config', {}, admin);
check(cfg0.status === 200 && cfg0.body.provider === 'ollama' && cfg0.body.isAdmin === true, 'AI config default ollama, admin sees isAdmin');
const cfgBad = await req('/api/ai/config', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ provider: '9router' }) }, admin);
check(cfgBad.status === 400, '9router config rejected 400');
const cfgAlice = await req('/api/ai/config', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ provider: 'fake' }) }, alice);
check(cfgAlice.status === 403, 'non-admin cannot change AI config (403)');
const cfgFake = await req('/api/ai/config', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ provider: 'fake' }) }, admin);
check(cfgFake.status === 200 && cfgFake.body.provider === 'fake', 'AI config set to fake provider');
const testFake = await req('/api/ai/test', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }, admin);
check(testFake.status === 200 && testFake.body.ok === true, 'AI test endpoint ok for fake provider');

// ---- Notes for AI actions + RAG ----
const noteHL = await req('/api/notes', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title: 'Homelab của tôi', content: '# Homelab\n\nServer codex222 chạy GDrive NVR trên cổng 9895. Docker220 là Docker host chính. Proxy210 chạy Traefik và CrowdSec.\n\n- [ ] Cập nhật Frigate\n- [ ] Kiểm tra backup' }) }, admin);
check(noteHL.status === 201, 'create homelab note');
const noteCook = await req('/api/notes', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title: 'Nấu ăn', content: 'Công thức phở bò: xương bò hầm 6 tiếng, quế, hồi, thảo quả.' }) }, admin);
check(noteCook.status === 201, 'create cooking note');

// ---- AI actions (FakeProvider) ----
const sum = await req('/api/ai/run', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'summarize', noteId: noteHL.body.id }) }, admin);
check(sum.status === 200 && typeof sum.body.result === 'string' && sum.body.result.startsWith('Tóm tắt:'), 'AI summarize via fake provider');
check(sum.body.provider === 'fake' && sum.body.remote === false, 'AI run reports fake provider, not remote');
const spell = await req('/api/ai/run', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'spellcheck', noteId: noteHL.body.id }) }, admin);
check(spell.status === 200 && spell.body.result.includes('Chính tả'), 'AI spellcheck');
const tr = await req('/api/ai/run', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'translate', noteId: noteCook.body.id, targetLang: 'en' }) }, admin);
check(tr.status === 200 && tr.body.result.startsWith('[EN]'), 'AI translate to English');
const cl = await req('/api/ai/run', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'checklist', noteId: noteHL.body.id }) }, admin);
check(cl.status === 200 && cl.body.result.includes('- [ ]'), 'AI checklist generation');
const lg = await req('/api/ai/run', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'log', text: 'May 01 10:00:00 app[1]: ERROR connection timeout to db\nMay 01 10:00:01 app[1]: INFO retrying' }) }, admin);
check(lg.status === 200 && lg.body.result.includes('Phân tích log'), 'AI log analysis');
const badAction = await req('/api/ai/run', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'explode', noteId: noteHL.body.id }) }, admin);
check(badAction.status === 400, 'AI invalid action 400');
const foreignNote = await req('/api/ai/run', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'summarize', noteId: noteHL.body.id }) }, alice);
check(foreignNote.status === 404, "AI run on another user's note -> 404");

// ---- AI RAG chat ----
const chat = await req('/api/ai/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ message: 'homelab codex222 chạy gì', mode: 'search' }) }, admin);
check(chat.status === 200 && Array.isArray(chat.body.sources) && chat.body.sources.some((s) => s.title === 'Homelab của tôi'), 'RAG chat cites the homelab note as source');
check(!chat.body.sources.some((s) => s.title === 'Nấu ăn'), 'RAG chat does not cite the unrelated cooking note');
const chatId = chat.body.chatId;
const chatGet = await req(`/api/ai/chats/${chatId}`, {}, admin);
check(chatGet.status === 200 && chatGet.body.messages.length === 2 && chatGet.body.messages[1].role === 'assistant', 'chat history saved with user+assistant messages');
const chatList = await req('/api/ai/chats', {}, admin);
check(chatList.status === 200 && chatList.body.some((c) => c.id === chatId), 'chat listed in history');
const chatAlice = await req(`/api/ai/chats/${chatId}`, {}, alice);
check(chatAlice.status === 404, "another user cannot read someone else's AI chat (404)");
const chatCurrent = await req('/api/ai/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ message: 'tóm tắt note này', mode: 'current', noteId: noteCook.body.id }) }, admin);
check(chatCurrent.status === 200 && chatCurrent.body.sources.some((s) => s.title === 'Nấu ăn'), 'chat with current note cites that note');
// Streaming chat (SSE)
{
  const r = await fetch(BASE + '/api/ai/chat', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, 'X-CSRF-Token': admin.csrf }, body: JSON.stringify({ message: 'homelab có gì', mode: 'search', stream: true }) });
  const t = await r.text();
  check(r.status === 200 && r.headers.get('content-type')?.includes('text/event-stream'), 'streaming chat returns SSE');
  check(t.includes('"delta"') && t.includes('"done":true'), 'streaming chat yields deltas + done event');
}
const delChat = await req(`/api/ai/chats/${chatId}`, { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: '{}' }, admin);
check(delChat.status === 200, 'delete AI chat');
const chatGone = await req(`/api/ai/chats/${chatId}`, {}, admin);
check(chatGone.status === 404, 'deleted chat is gone');

// ---- Mock Ollama (real adapter code path, fake HTTP server) ----
{
  const mock = http.createServer((rq, rs) => {
    if (rq.url === '/api/tags') { rs.writeHead(200, { 'Content-Type': 'application/json' }); rs.end(JSON.stringify({ models: [{ name: 'llama3.1:8b' }, { name: 'qwen2.5:3b' }] })); return; }
    if (rq.url === '/api/chat') {
      let b = '';
      rq.on('data', (c) => { b += c; });
      rq.on('end', () => {
        const j = JSON.parse(b || '{}');
        if (j.stream) {
          rs.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
          rs.end(JSON.stringify({ model: j.model, message: { role: 'assistant', content: 'Mock Ollama ' }, done: false }) + '\n' + JSON.stringify({ model: j.model, message: { role: 'assistant', content: 'trả lời.' }, done: true }) + '\n');
        } else {
          rs.writeHead(200, { 'Content-Type': 'application/json' });
          rs.end(JSON.stringify({ model: j.model, message: { role: 'assistant', content: 'Mock Ollama trả lời tóm tắt.' }, done: true }));
        }
      });
      return;
    }
    rs.writeHead(404); rs.end();
  });
  await new Promise((res) => mock.listen(18080, '127.0.0.1', res));
  try {
    const setOl = await req('/api/ai/config', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ provider: 'ollama', ollamaBase: 'http://127.0.0.1:18080', ollamaModel: 'llama3.1:8b' }) }, admin);
    check(setOl.status === 200 && setOl.body.provider === 'ollama', 'AI config set to mock Ollama');
    const t = await req('/api/ai/test', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }, admin);
    check(t.status === 200 && t.body.ok === true && t.body.models.includes('llama3.1:8b'), 'Ollama /api/tags test lists mock models');
    const run = await req('/api/ai/run', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'summarize', noteId: noteHL.body.id }) }, admin);
    check(run.status === 200 && run.body.result === 'Mock Ollama trả lời tóm tắt.' && run.body.provider === 'ollama', 'Ollama adapter non-streaming chat works via mock');
    const runStream = await fetch(BASE + '/api/ai/chat', { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: admin.cookie, 'X-CSRF-Token': admin.csrf }, body: JSON.stringify({ message: 'homelab', mode: 'search', stream: true }) });
    const st = await runStream.text();
    check(runStream.status === 200 && st.includes('Mock Ollama'), 'Ollama adapter streaming works via mock');
  } finally {
    await new Promise((res) => mock.close(res));
  }
  // Back to fake provider for the remaining tests.
  await req('/api/ai/config', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ provider: 'fake' }) }, admin);
}

// ---- Homelab: admin-only ----
const hlAlice = await req('/api/homelab/servers', {}, alice);
check(hlAlice.status === 403, 'non-admin cannot list homelab servers (403)');
const hlEmpty = await req('/api/homelab/servers', {}, admin);
check(hlEmpty.status === 200 && Array.isArray(hlEmpty.body) && hlEmpty.body.length === 0, 'homelab servers start empty');
const badServer = await req('/api/homelab/servers', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: '', host: '' }) }, admin);
check(badServer.status === 400, 'server without name/host rejected 400');
const dead = await req('/api/homelab/servers', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'dead-host', role: 'server', host: '192.0.2.1', port: 22, sshUser: 'muse-agent', notes: 'Host TEST-NET-1, không tồn tại — dùng để test trạng thái unavailable.' }) }, admin);
check(dead.status === 201 && dead.body.status.collected === false, 'create unreachable server, status not collected');
const deadCollect = await req(`/api/homelab/servers/${dead.body.id}/collect`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }, admin);
check(deadCollect.status === 200 && deadCollect.body.ok === false && typeof deadCollect.body.error === 'string' && deadCollect.body.error.length > 0, 'collect on unreachable host returns ok:false + error (no fake metrics)');
check(!/ssh -o|known_hosts|ProxyCommand/.test(deadCollect.body.error), 'collect error does not leak the raw ssh command line or internal paths');
check(!deadCollect.body.metrics || deadCollect.body.metrics.uptime === undefined, 'unreachable collect has no uptime metric');
const ov = await req('/api/homelab/overview', {}, admin);
check(ov.status === 200 && ov.body.servers.length === 1 && ov.body.servers[0].status.ok === false, 'overview shows failed collection honestly');

// Real collector: codex222 over the existing Tailscale SSH (read-only).
// Requires the test server process to have HTTPS_PROXY set (for the proxy
// helper) and the verified known_hosts — same environment as the shell.
const codex = await req('/api/homelab/servers', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'codex222', role: 'server', host: '100.66.10.33', port: 22, sshUser: 'muse-agent', identityFile: '/home/hatch/.ssh/id_ed25519', proxyCommand: 'python3 /home/hatch/workspace/homelab/tailscale-connect-proxy.py %h %p', services: 'gdrive-nvr', notes: 'Dev server — Git, Node, Python. GDrive NVR chạy tại đây.' }) }, admin);
check(codex.status === 201, 'create codex222 server entry');
const cx = await req(`/api/homelab/servers/${codex.body.id}/collect`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }, admin);
check(cx.status === 200 && cx.body.ok === true, 'collect on codex222 succeeds (real SSH)');
check(typeof cx.body.metrics.uptime === 'string' && cx.body.metrics.uptime.length > 0, 'codex222 real uptime collected: ' + cx.body.metrics.uptime);
check(typeof cx.body.metrics.memTotalMb === 'number' && cx.body.metrics.memTotalMb > 0, 'codex222 real RAM total collected: ' + cx.body.metrics.memTotalMb + ' MB');
check(typeof cx.body.metrics.diskPct === 'number', 'codex222 real disk % collected: ' + cx.body.metrics.diskPct + '%');
check(cx.body.metrics.dockerAvailable === false, 'codex222 docker ps unavailable for muse-agent (no docker group) — reported honestly, not faked');
const upd = await req(`/api/homelab/servers/${codex.body.id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ notes: 'Dev server — cập nhật ghi chú.' }) }, admin);
check(upd.status === 200 && upd.body.notes.includes('cập nhật'), 'update server notes');

// Incidents
const inc = await req('/api/homelab/incidents', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title: 'Test incident', serverId: codex.body.id, description: 'Sự cố test — sẽ xóa sau test.' }) }, admin);
check(inc.status === 201 && inc.body.status === 'open', 'create incident');
const incList = await req('/api/homelab/incidents', {}, admin);
check(incList.body.some((i) => i.id === inc.body.id && i.server_name === 'codex222'), 'incident listed with server name');
const incResolve = await req(`/api/homelab/incidents/${inc.body.id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status: 'resolved' }) }, admin);
check(incResolve.status === 200 && incResolve.body.status === 'resolved' && incResolve.body.resolved_at, 'resolve incident sets resolved_at');
const incDel = await req(`/api/homelab/incidents/${inc.body.id}`, { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: '{}' }, admin);
check(incDel.status === 200, 'delete incident');

// Checklists
const clist = await req('/api/homelab/checklists', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title: 'Bảo trì tháng', serverId: codex.body.id, items: ['Kiểm tra backup', 'Cập nhật packages'] }) }, admin);
check(clist.status === 201 && clist.body.items.length === 2, 'create checklist with 2 items');
const item = clist.body.items[0];
const tick = await req(`/api/homelab/checklist-items/${item.id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ done: true }) }, admin);
check(tick.status === 200 && tick.body.done === true, 'tick checklist item');
const addItem = await req(`/api/homelab/checklists/${clist.body.id}/items`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ label: 'Khởi động lại sau cập nhật' }) }, admin);
check(addItem.status === 201, 'add checklist item');
const clDel = await req(`/api/homelab/checklists/${clist.body.id}`, { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: '{}' }, admin);
check(clDel.status === 200, 'delete checklist');

// Backup now includes Phase E tables (ai_chats + hl_servers exist).
const bk = await req('/api/backup/create', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ passphrase: 'BackupTestPass123!' }) }, admin);
check(bk.status === 201 && bk.body.counts && bk.body.counts.hlServers >= 2 && bk.body.counts.aiChats >= 1, 'encrypted backup counts include Phase E tables (hlServers>=2, aiChats>=1)');
const bkVerify = await req(`/api/backup/${bk.body.id}/verify`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ passphrase: 'BackupTestPass123!' }) }, admin);
check(bkVerify.status === 200 && bkVerify.body.ok === true, 'backup with Phase E data verifies OK');

console.log(`PHASE-E API PASS (${passed} checks)`);
