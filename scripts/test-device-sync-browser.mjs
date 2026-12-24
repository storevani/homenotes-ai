// npm run build:client && cargo build --locked --manifest-path server-rust/Cargo.toml
// node scripts/test-device-sync-browser.mjs
// The test stops its own Rust process to exercise the installed shell; does
// not accept a BASE, real database path or any existing account.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { acquireFreeLoopbackPort, requireIsolatedTestTarget, spawnTestServer, stopTestChild } from './test-isolation.mjs';

const port = await acquireFreeLoopbackPort();
const base = 'http://127.0.0.1:' + port;
const temp = await mkdtemp(join(tmpdir(), 'hn-device-'));
const nonce = randomBytes(32).toString('hex');
const credentials = { username: 'local-device-test', password: randomBytes(24).toString('hex') };
Object.assign(process.env, { NODE_ENV: 'test', HOMENOTES_TEST_NONCE: nonce, HOMENOTES_TEST_BACKEND: process.env.HOMENOTES_TEST_BACKEND || 'rust' });
const child = spawnTestServer({ env: {
  NODE_ENV: 'test', HOMENOTES_TEST_NONCE: nonce, HOMENOTES_SERVER_KEY: randomBytes(32).toString('hex'),
  DATA_DIR: join(temp, 'synthetic'), PORT: String(port), HOST: '127.0.0.1', COOKIE_SECURE: '0',
}, stdio: ['ignore', 'ignore', 'inherit'] });
let browser;
const current = page => page.getByRole('dialog', { name: 'Bản sao trên thiết bị' });
const button = (root, name) => root.getByRole('button', { name, exact: true });
// On a phone the list and the note are separate screens.
const toList = async page => {
  await page.locator('.hn-workspace').waitFor();
  const back = button(page, 'Danh sách');
  await back.or(button(page, 'Mở menu')).first().waitFor();
  if (await back.isVisible()) await back.click();
};
const open = async page => {
  await toList(page);
  await button(page, 'Mở menu').click();
  await button(page, 'Cài đặt').click();
  const settings = page.getByRole('dialog', { name: 'Cài đặt' });
  await settings.getByRole('tab', { name: 'Đồng bộ' }).click();
  await button(settings, 'Bản sao trên thiết bị').click();
  await current(page).waitFor();
  return current(page);
};
async function download(page, convert = false) {
  const [file] = await Promise.all([page.waitForEvent('download'), button(current(page), 'Xuất JSON').click()]);
  const raw = await readFile(await file.path(), 'utf8');
  assert(!raw.includes(credentials.password));
  assert(!/"(csrfToken|syncScope|password_hash|totp_secret|recovery_codes)"\s*:/.test(raw));
  const copy = JSON.parse(raw);
  assert.equal(copy.format, 'homenotes-device-v1');
  if (convert) {
    const output = join(temp, 'recovered');
    execFileSync(process.execPath, ['scripts/recover-device-copy.mjs', await file.path(), output]);
    const report = await readFile(join(output, 'COMPLETE.txt'), 'utf8');
    assert.match(report, /notes-0001: /);
    assert.match(report, /drafts-queued: 1/);
    const source = copy.notes.find(n => n.id === copy.drafts[0].noteId);
    const files = await readdir(join(output, 'notes-0001'));
    const md = files.find(name => name.includes('-' + source.id + '-'));
    assert(md);
    assert.equal(await readFile(join(output, 'notes-0001', md), 'utf8'), source.content);
  }
  return copy;
}
try {
  let ready = false;
  for (let i = 0; i < 100; i++) {
    if (child.exitCode !== null) break;
    try { await requireIsolatedTestTarget(base); ready = true; break; } catch { await delay(100); }
  }
  assert(ready, 'Fresh nonce-verified server required');
  browser = await chromium.launch({ headless: true, executablePath: process.env.TEST_CHROMIUM_PATH || undefined });
  const writer = await browser.newContext();
  const reader = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const setup = await writer.request.post(base + '/api/setup', { data: credentials });
  assert(setup.ok());
  const sessions = [];
  for (const context of [writer, reader]) {
    const login = await context.request.post(base + '/api/login', { data: credentials });
    assert(login.ok());
    sessions.push(await login.json());
  }
  const headers = { 'X-CSRF-Token': sessions[0].csrfToken };
  const original = 'Nội dung dài '.repeat(200) + 'HẾT GHI CHÚ';
  async function create(title, content) {
    const res = await writer.request.post(base + '/api/notes', { data: { title, content }, headers });
    assert.equal(res.status(), 201);
    return res.json();
  }
  const note = await create('Ghi chú thiết bị A', original);
  for (let i = 0; i < 101; ++i) await create('Trang ' + i, 'Mục ' + i);
  const baseline = await (await writer.request.get(base + '/api/sync/status')).json();
  assert(baseline.total > 100);
  const page = await reader.newPage();
  page.setDefaultTimeout(20_000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(base);
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  const panel = await open(page);
  await button(panel, 'Lưu bản sao trên thiết bị').click();
  await panel.getByText('Đã đối chiếu với máy chủ.').waitFor();
  const saved = await download(page);
  assert.equal(saved.notes.length, baseline.total);
  assert.equal(saved.notes.find(n => n.id === note.id).content, original);
  assert(await page.evaluate(async () => {
    const db = await new Promise(resolve => { const req = indexedDB.open('hn-device-v1'); req.onsuccess = () => resolve(req.result); });
    const rows = await new Promise(resolve => { const req = db.transaction('notes').objectStore('notes').getAll(); req.onsuccess = () => resolve(req.result); });
    db.close();
    return rows.length > 100 && rows.every(row => row.ciphertext instanceof ArrayBuffer && !row.title && !row.content);
  }));
  assert(await panel.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
  console.log('PASS: independent devices, pagination, untruncated Markdown, mobile UI and local export');

  const added = await create('Bổ sung', 'Nội dung bổ sung');
  const route = '**/api/sync/notes?*cursor=*';
  await page.route(route, request => request.fulfill({ status: 409, json: { code: 'SYNC_RESTART' } }));
  await button(panel, 'Đồng bộ ngay').click();
  await panel.getByText(/chưa đầy đủ/).waitFor();
  assert.deepEqual((await download(page)).notes, saved.notes);
  await page.unroute(route);
  await page.evaluate(() => {
    const original = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args) {
      if (this.name === 'notes') {
        IDBObjectStore.prototype.put = original;
        throw new DOMException('Synthetic quota', 'QuotaExceededError');
      }
      return original.apply(this, args);
    };
  });
  await button(panel, 'Đồng bộ ngay').click();
  await panel.getByText(/Không đủ dung lượng/).waitFor();
  assert.deepEqual((await download(page)).notes, saved.notes);
  await button(panel, 'Đồng bộ ngay').click();
  await panel.getByText('Đã đối chiếu với máy chủ.').waitFor();
  const latest = await download(page);
  assert(latest.notes.some(n => n.id === added.id));
  console.log('PASS: interrupted page and quota failure retain the previous commit; retry advances it');

  // Never permit a new full pull to hide a lost-create crash window.
  await button(panel, 'Đóng').click();
  if (process.env.HOMENOTES_TEST_BACKEND === 'node') {
    await reader.setOffline(true);
    await page.goto(base+'/?action=capture');
    const inbox = page.getByRole('dialog',{name:'Ghi chú ngoại tuyến'});
    await inbox.waitFor();
    assert.equal(new URL(page.url()).search,'');
    await button(inbox,'Đóng').click();
    await toList(page);
    await button(page,'Tạo ghi chú mới').click();
    await page.getByLabel('Tiêu đề ngoại tuyến').fill('Offline unique');
    await page.getByLabel('Nội dung ngoại tuyến').fill('Survives reload');
    await button(page,'Lưu trên thiết bị').click();
    await page.getByText('Chờ gửi · Offline unique').waitFor();
    await page.reload({ waitUntil:'domcontentloaded' });
    await button(page,'1 ghi chú trên máy chờ gửi').waitFor();
    const sending = page.waitForResponse(response => response.url() === base + '/api/sync/create');
    await reader.setOffline(false);
    const sent = await sending;
    assert.equal(sent.status(),200);
    const result = await sent.json();
    const data = sent.request().postDataJSON();
    const scoped = { ...headers, 'X-HomeNotes-Sync-Scope': baseline.scope };
    const retry = await writer.request.post(base+'/api/sync/create',{data,headers:scoped});
    assert.equal((await retry.json()).note.id,result.note.id);
    assert.equal(result.note.content,'Survives reload');
    assert.equal((await writer.request.post(base+'/api/sync/create',{data:{...data,content:'Changed'},headers:scoped})).status(),409);
    assert.equal((await writer.request.post(base+'/api/sync/create',{data,headers:{...scoped,'X-HomeNotes-Sync-Scope':'wrong'}})).status(),412);
    await button(page,'1 ghi chú trên máy chờ gửi').waitFor({state:'hidden'});
    await page.reload();
    await toList(page);
    console.log('PASS: encrypted device copy, offline creation across reload, retry, collision and scope checks');
  }
  await page.route('**/api/sync/**', req => req.abort());
  await page.keyboard.press('Control+Shift+n');
  const capture = page.getByRole('dialog', { name: 'Ghi chú nhanh' });
  await capture.getByLabel('Tiêu đề').fill('Tạo nhanh trước sự cố');
  await capture.getByLabel('Nội dung Markdown').fill('Nội dung chỉ có trong POST');
  await button(capture, 'Tạo ghi chú').click();
  await capture.waitFor({ state: 'hidden' });
  await toList(page);
  const post = page.waitForResponse(r => r.url() === base + '/api/notes' && r.request().method() === 'POST');
  await button(page, 'Tạo ghi chú mới').click();
  const fresh = await (await post).json();
  const title = page.getByRole('textbox', { name: 'Tiêu đề ghi chú' });
  await page.waitForFunction(() => document.querySelector('[aria-label="Tiêu đề ghi chú"]')?.value === 'Ghi chú mới');
  await title.fill('Tạo mới trước sự cố');
  const text = 'Máy chủ đã lưu nhưng chưa hề đồng bộ toàn bộ.';
  const put = page.waitForResponse(r => r.url() === base + '/api/notes/' + fresh.id &&
    r.request().method() === 'PUT' && r.request().postDataJSON()?.content === text);
  await page.locator('.cm-content').click();
  await page.keyboard.insertText(text);
  await page.keyboard.press('Control+s');
  assert((await put).ok());
  const confirmed = await (await writer.request.get(base + '/api/notes/' + fresh.id)).json();
  assert.equal(confirmed.content, text);
  await stopTestChild(child);
  await page.unroute('**/api/sync/**');
  await page.reload({ waitUntil: 'domcontentloaded' });
  assert.equal(await page.evaluate(() => navigator.onLine), true);
  await toList(page);
  await button(page,'Tìm kiếm').click();
  const palette = page.getByRole('dialog',{name:'Command Palette'});
  await palette.getByRole('textbox').fill('het ghi chu');
  await palette.getByText('Bản sao trên thiết bị · 1 kết quả').waitFor();
  await palette.getByRole('button',{name:/Ghi chú thiết bị A/}).waitFor();
  await button(palette,'Đóng').click();
  const offline = await open(page);
  const afterCrash = await download(page);
  const recovered = afterCrash.notes.find(n => n.id === fresh.id);
  assert.equal(recovered.content, text);
  assert.equal(recovered.title, confirmed.title);
  assert.equal(recovered.revision, confirmed.revision);
  assert(afterCrash.notes.some(n => n.content === 'Nội dung chỉ có trong POST'));
  assert.deepEqual(afterCrash.notes.filter(n => latest.notes.some(previous => previous.id === n.id)), latest.notes);
  await offline.getByLabel('Tìm trong bản sao').fill('chưa hề đồng bộ');
  await button(offline, confirmed.title).click();
  assert.equal(await offline.locator('pre').textContent(), text);
  await button(offline, '← Danh sách bản sao').click();
  console.log('PASS: acknowledged new note and quick capture survive shutdown before the next sync');
  await offline.getByLabel('Tìm trong bản sao').fill('HẾT GHI CHÚ');
  await button(offline, note.title).click();
  assert.equal(await offline.locator('pre').textContent(), original);
  assert.deepEqual((await download(page)).notes, afterCrash.notes);
  await button(offline, 'Mở trong trình soạn thảo').click();
  await page.getByRole('textbox', { name: 'Tiêu đề ghi chú' }).fill('Đang sửa khi máy chủ tắt');
  await page.keyboard.press('Control+s');
  await page.waitForFunction(() => Object.keys(localStorage).some(k =>
    k.endsWith('-sync-queue') && localStorage.getItem(k)?.startsWith('hn1:')));
  assert(!await page.evaluate(() => JSON.stringify(localStorage).includes('Đang sửa khi máy chủ tắt')));
  await open(page);
  const withDraft = await download(page, true);
  assert.equal(withDraft.drafts.find(d => d.noteId === note.id)?.baseRevision, note.revision);
  assert.equal(withDraft.notes.find(n => n.id === note.id)?.title, note.title);
  assert.deepEqual(errors, []);
  console.log('PASS: server process stopped, installed shell reopened, searched, exported, edited and kept queued revisions');
} finally {
  await browser?.close();
  await stopTestChild(child);
  await rm(temp, { force: true, recursive: true });
}
