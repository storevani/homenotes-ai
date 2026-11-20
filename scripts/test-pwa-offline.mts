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
    key: (index: number) => [...values.keys()][index] ?? null,
    get length() { return values.size; },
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
offline.cacheLocalDraft(7, 9, { title: 'Local', content: 'Draft', tags: '', savedAt: 1 });
assert.equal(offline.getLocalDraft(7, 9)?.content, 'Draft', 'local draft backup must be user-scoped');
values.set('hn-draft-10', JSON.stringify({ title: 'Legacy', content: 'Migrated', tags: '', savedAt: 2 }));
assert.equal(offline.getLocalDraft(7, 10)?.content, 'Migrated', 'legacy local draft migrates into user scope');
assert.equal(values.has('hn-draft-10'), false, 'legacy unscoped draft is removed after migration');

offline.queueOfflineDraft(7, { noteId: 9, title: 'First', content: 'A', tags: 'one', baseRevision: 4 });
offline.queueOfflineDraft(7, { noteId: 9, title: 'Latest', content: 'B', tags: 'two', baseRevision: 8 });
const queued = offline.getOfflineDrafts(7);
assert.equal(queued.length, 1, 'one latest draft per note');
assert.equal(queued[0].title, 'Latest', 'latest content replaces previous draft');
assert.equal(queued[0].baseRevision, 4, 'earliest base revision is preserved');
offline.removeOfflineDraft(7, 9);
assert.equal(offline.getOfflineDrafts(7).length, 0);
offline.queueOfflineDraft(7, { noteId: 9, title: 'Keep', content: 'Unsynced', tags: '', baseRevision: 4 });
const cleared = offline.clearSyncedOfflineCache(7);
assert.ok(cleared >= 1, 'logout cleanup removes synced note caches while preserving unsynced backups');
assert.equal(offline.getOfflineNote(7, 9), null, 'synced note cache removed on logout');
assert.equal(offline.getLocalDraft(7, 9)?.content, 'Draft', 'unsynced local backup survives logout cleanup');
assert.equal(offline.getOfflineDrafts(7).length, 1, 'unsynced queue survives logout cleanup');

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
assert.doesNotMatch(app, /setNoteEditorMode|noteEditorMode|BlockEditor/, 'the active app must never select the legacy block editor');
assert.doesNotMatch(readFileSync(resolve('client/src/components/EditorPane.tsx'), 'utf8'), /<BlockEditor|Soạn khối/, 'no block editor switch is exposed in the UI');
assert.match(app, /title: draft\.title, content: draft\.content/, 'AI actions must receive the current editor draft');
assert.doesNotMatch(app, /HomelabView|mainView === 'homelab'/, 'removed Homelab module must stay out of the app bundle');
const sidebarSource = readFileSync(resolve('client/src/components/Sidebar.tsx'), 'utf8');
assert.doesNotMatch(sidebarSource, /> Homelab</, 'removed Homelab navigation must stay hidden');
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
