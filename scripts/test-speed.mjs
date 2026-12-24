// Loading and typing behaviour that keeps the app fast, checked by what the
// browser requests instead of by timings (those depend on the machine).
import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const base = process.env.BASE;
const rust = process.env.HOMENOTES_TEST_BACKEND === 'rust';
const account = { username: 'speed', password: 'Speed-test-2026!' };
const post = (path, body, headers = {}) => fetch(base + path, {
  method: 'POST', headers: { 'content-type': 'application/json', origin: base, ...headers }, body: JSON.stringify(body),
});
assert.ok((await post('/api/setup', account)).ok);
const login = await post('/api/login', account);
const auth = { cookie: login.headers.get('set-cookie').split(';')[0], 'x-csrf-token': (await login.json()).csrfToken };
const TOTAL = 430;
for (let i = 0; i < TOTAL; i++) {
  const response = await post('/api/notes', { title: 'Ghi chú ' + String(i).padStart(3, '0'), content: 'Nội dung ' + i }, auth);
  assert.ok(response.ok, 'seed note ' + i);
}

// Static files: hashed names are immutable, the page itself always revalidates.
const page = await fetch(base + '/');
assert.match(page.headers.get('cache-control'), /max-age=0/);
const html = await page.text();
assert.doesNotMatch(html, /mermaid|katex/i, 'heavy renderers are not preloaded');
const asset = await fetch(base + html.match(/\/assets\/index-[^"]+\.js/)[0], { headers: { 'accept-encoding': 'br' } });
assert.match(asset.headers.get('cache-control'), /immutable/);
const lost = await fetch(base + '/assets/lost-12345678.js');
assert.equal(lost.status, 404);
assert.doesNotMatch(lost.headers.get('cache-control') || '', /immutable/, 'a missing file is never cached forever');
if (rust) {
  assert.equal(asset.headers.get('content-encoding'), 'br');
  assert.match(asset.headers.get('content-type'), /javascript/);
  const list = await fetch(base + '/api/notes', { headers: { ...auth, 'accept-encoding': 'gzip' } });
  assert.equal(list.headers.get('content-encoding'), 'gzip');
  assert.equal(list.headers.get('cache-control'), 'no-store');
  assert.equal((await list.json()).length, 200);
}
console.log('ok: static caching, compression and startup files');

const browser = await chromium.launch();
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' });
  context.setDefaultTimeout(10000);
  const tab = await context.newPage();
  const errors = [];
  tab.on('pageerror', error => errors.push(error.message));
  let calls = [];
  tab.on('request', request => { const url = new URL(request.url()); calls.push(request.method() + ' ' + url.pathname); });
  await tab.goto(base);
  await tab.locator('input').first().fill(account.username);
  await tab.locator('input[type=password]').fill(account.password);
  await tab.keyboard.press('Enter');
  await tab.waitForSelector('.cm-content');
  await tab.getByRole('tab', { name: 'Chia đôi' }).click();
  await tab.waitForSelector('.hn-preview');
  await tab.waitForLoadState('networkidle');
  assert.ok(!calls.some(call => /mermaid|katex-.*\.js/i.test(call)), 'a plain note loads no diagram or math code');

  // A note must show its new text in the list without downloading the lists.
  calls = [];
  const saved = tab.waitForResponse(r => r.request().method() === 'PUT' && r.ok());
  const title = tab.getByLabel('Tiêu đề ghi chú');
  await title.fill('Tiêu đề vừa sửa');
  await tab.locator('.cm-content').click();
  await tab.keyboard.press('Control+End');
  await tab.keyboard.type('\n\n$$x^2$$');
  await saved;
  await tab.locator('.hn-note-card').first().getByText('Tiêu đề vừa sửa').waitFor();
  await tab.locator('.hn-preview .katex').waitFor();
  await tab.waitForLoadState('networkidle');
  for (const path of ['/api/notes', '/api/notes/tree', '/api/notebooks', '/api/tags']) {
    assert.ok(!calls.includes('GET ' + path), 'saving does not reload ' + path);
  }
  console.log('ok: save updates one row, math loads on demand');

  // Changing tags does refresh the tag counts.
  await tab.getByRole('button', { name: 'Chi tiết', exact: true }).click();
  const tagged = tab.waitForResponse(r => r.url().endsWith('/api/tags'));
  await tab.getByLabel('Thẻ', { exact: true }).fill('nhanh');
  await tagged;

  // Scrolling reaches every note, exactly once.
  const cards = tab.locator('.hn-note-card');
  assert.equal(await cards.count(), 200);
  for (let i = 0; i < 40 && await cards.count() < TOTAL; i++) {
    await tab.locator('.hn-list-scroll').evaluate(el => { el.scrollTop = el.scrollHeight; });
    await tab.waitForTimeout(150);
  }
  const titles = await cards.locator('button[aria-current], button').evaluateAll(nodes =>
    [...new Set(nodes.map(n => n.getAttribute('aria-label')).filter(v => v?.startsWith('Thao tác ')))]);
  assert.equal(await cards.count(), TOTAL);
  assert.equal(titles.length, TOTAL);
  assert.equal(await tab.getByRole('button', { name: 'Tải thêm ghi chú' }).count(), 0);

  // A refresh (here: pinning) keeps the pages that are already loaded.
  await cards.last().getByRole('button', { name: /^Thao tác/ }).click();
  await tab.getByRole('menuitem', { name: 'Ghim' }).click();
  await tab.locator('.hn-note-card').getByLabel('Đã ghim', { exact: true }).waitFor();
  await tab.waitForLoadState('networkidle');
  assert.equal(await cards.count(), TOTAL);

  // Title order is only correct with every note loaded.
  await tab.reload();
  await tab.waitForSelector('.hn-note-card');
  await tab.getByLabel('Sắp xếp ghi chú').selectOption('title');
  await tab.waitForFunction(n => document.querySelectorAll('.hn-note-card').length === n, TOTAL);
  assert.match(await cards.first().innerText(), /Ghi chú 000/);
  assert.deepEqual(errors, []);
  console.log('ok: every note reachable, refresh keeps loaded pages, title order complete');
} finally { await browser.close(); }
console.log('SPEED PASS');
