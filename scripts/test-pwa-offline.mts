import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

const values = new Map<string, string>();
Object.defineProperty(globalThis, 'localStorage', {
  value: {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, String(value)); },
    removeItem: (key: string) => { values.delete(key); },
    clear: () => values.clear(),
  },
});

const offline = await import('../client/src/lib/offline.ts');
const note = {
  id: 9, notebook_id: null, parent_note_id: null, title: 'Cached', content: 'Body', icon: null,
  cover_attachment_id: null, sort_order: 0, properties_json: {}, revision: 4, is_pinned: false,
  is_favorite: false, deleted_at: null, created_at: '2026-11-06 00:00:00', updated_at: '2026-11-06 00:00:00', tags: ['offline'],
};

offline.cacheOfflineUser({ id: 7, username: 'tester' });
assert.equal(offline.getOfflineUser()?.id, 7);
offline.cacheOfflineNote(7, note);
assert.equal(offline.getOfflineNote(7, 9)?.content, 'Body');
assert.equal(offline.getOfflineNote(8, 9), null, 'cache must be user-scoped');

offline.queueOfflineDraft(7, { noteId: 9, title: 'First', content: 'A', tags: 'one', baseRevision: 4 });
offline.queueOfflineDraft(7, { noteId: 9, title: 'Latest', content: 'B', tags: 'two', baseRevision: 8 });
const queued = offline.getOfflineDrafts(7);
assert.equal(queued.length, 1, 'one latest draft per note');
assert.equal(queued[0].title, 'Latest', 'latest content replaces previous draft');
assert.equal(queued[0].baseRevision, 4, 'earliest base revision is preserved');
offline.removeOfflineDraft(7, 9);
assert.equal(offline.getOfflineDrafts(7).length, 0);

const dist = resolve('dist-client');
for (const file of ['index.html', 'manifest.webmanifest', 'sw.js', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-maskable-512.png']) {
  assert.ok(existsSync(resolve(dist, file)), `missing PWA artifact: ${file}`);
}
const manifest = JSON.parse(readFileSync(resolve(dist, 'manifest.webmanifest'), 'utf8'));
assert.equal(manifest.display, 'standalone');
assert.equal(manifest.icons.length, 3);
const sw = readFileSync(resolve(dist, 'sw.js'), 'utf8');
assert.match(sw, /pathname\.startsWith\('\/api\/'\)/, 'service worker must bypass private API responses');

const sidebar = readFileSync(resolve('client/src/components/Sidebar.tsx'), 'utf8');
assert.doesNotMatch(sidebar, /<PageTree/, 'sidebar must not expand note trees below notebooks');
assert.match(sidebar, /Chưa phân loại/, 'sidebar must expose unfiled notes');
assert.match(sidebar, /hn-sidebar-group/, 'secondary sidebar sections must be collapsible');
const app = readFileSync(resolve('client/src/App.tsx'), 'utf8');
assert.match(app, /mobileOpen=\{sidebarOpen\}/, 'mobile sidebar wiring must remain available');
assert.match(app, /hidden xl:contents/, 'responsive note-list breakpoint must remain available');
assert.match(app, /hn-app-header/, 'app header must use the PWA safe-area class');
assert.match(app, /noteEditorMode === 'block'\) setBlockKey/, 'AI insert must refresh the block editor');
assert.match(app, /title: draft\.title, content: draft\.content/, 'AI actions must receive the current editor draft');
const css = readFileSync(resolve('client/src/index.css'), 'utf8');
assert.match(css, /safe-area-inset-top/, 'mobile PWA header must account for the status-bar safe area');
const blockEditor = readFileSync(resolve('client/src/components/BlockEditor.tsx'), 'utf8');
assert.doesNotMatch(blockEditor, /nội dung được giữ nguyên dạng gốc/, 'block editor must not show the preserved-content warning banner');
const noteList = readFileSync(resolve('client/src/components/NoteList.tsx'), 'utf8');
assert.match(noteList, /Chọn notebook để xem/, 'middle note list must expose notebook selection');
assert.match(noteList, /Chưa phân loại/, 'middle notebook selection must expose unfiled notes');
const aiPanel = readFileSync(resolve('client/src/components/AIPanel.tsx'), 'utf8');
assert.match(aiPanel, /Tạo nội dung theo mô tả/, 'AI panel must expose description-based content generation');

console.log('PWA/OFFLINE PASS');
