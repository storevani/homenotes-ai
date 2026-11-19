// Fail-closed offline draft storage tests; fake localStorage, no network/DB.
import assert from 'node:assert/strict';
import {
  cacheLocalDraft, cacheOfflineData, cachedNoteUpdatedAt, clearSyncedOfflineCache, countLocalDraftBackups,
  getLocalDraft, getOfflineData, getOfflineDrafts, hasNewerLocalBackup, persistOfflineDraft, queueOfflineDraft,
  removeOfflineDraft, removeOfflineDraftIfUnchanged,
} from '../client/src/lib/offline.ts';

const values = new Map<string, string>();
let rejectQueue = false;
let rejectAll = false;
let rejectBackup = false;
let ignoreWrites = false;
const quota = () => { const error = new Error('storage quota exceeded'); error.name = 'QuotaExceededError'; throw error; };
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      if (rejectAll || (rejectQueue && key.endsWith('sync-queue')) ||
          (rejectBackup && key.includes('-draft-'))) quota();
      if (!ignoreWrites) values.set(key, String(value));
    },
    removeItem: (key: string) => { values.delete(key); },
    key: (index: number) => [...values.keys()][index] ?? null,
    get length() { return values.size; },
  },
});

const initial = { noteId: 20, title: 'A', content: 'first', tags: '', baseRevision: 4 };
const utc = Date.parse('2026-11-06T00:00:00Z');
assert.equal(cachedNoteUpdatedAt('2026-11-06 00:00:00'), utc, 'SQLite UTC timestamps parse');
assert.equal(cachedNoteUpdatedAt('2026-11-06T00:00:00Z'), utc, 'ISO cached timestamps must not gain an extra Z');
assert.equal(cachedNoteUpdatedAt('invalid'), 0, 'invalid cache timestamp favours recoverable backup');

assert.equal(cacheLocalDraft(7, 20, { title: 'A', content: 'backup', tags: '', savedAt: 1 }), true);
assert.equal(getLocalDraft(7, 20)?.content, 'backup');
assert.equal(countLocalDraftBackups(7), 1);

// Queue success is not a server acknowledgement; it has its own unique token.
const first = queueOfflineDraft(7, initial);
assert.ok(first?.mutationId, 'queued item has identity for compare-and-delete');
assert.equal(first?.baseRevision, 4);
const newer = queueOfflineDraft(7, { ...initial, content: 'second', baseRevision: 9 });
assert.ok(newer?.mutationId && first.mutationId !== newer.mutationId);
assert.equal(newer.baseRevision, 4, 'preserve earliest base revision');
assert.equal(removeOfflineDraftIfUnchanged(7, first), 'changed', 'stale HTTP completion must not remove a newer draft');
assert.equal(hasNewerLocalBackup(first, { title: 'A', content: 'newer backup', tags: '', savedAt: first.queuedAt + 1 }), true,
  'newer differing backup blocks replay of stale queued draft');
assert.equal(hasNewerLocalBackup(first, { title: 'A', content: 'first', tags: '', savedAt: first.queuedAt + 1 }), false,
  'matching backup does not block sync');
assert.equal(hasNewerLocalBackup(first, { title: 'A', content: 'older backup', tags: '', savedAt: first.queuedAt - 1 }), false,
  'older backup does not block newer queued draft');
assert.equal(getOfflineDrafts(7)[0].content, 'second');
assert.equal(removeOfflineDraftIfUnchanged(7, newer), 'removed');
assert.equal(getOfflineDrafts(7).length, 0);

// Error or no-op in localStorage must not be reported as saved.
rejectQueue = true;
assert.equal(persistOfflineDraft(7, initial), 'backup', 'fallback survives queue quota failure');
assert.equal(getLocalDraft(7, 20)?.content, 'first');
rejectAll = true;
assert.equal(persistOfflineDraft(7, initial), 'failed', 'both stores reject => never acknowledge success');
assert.equal(cacheLocalDraft(7, 20, { title: 'A', content: 'lost', tags: '', savedAt: 2 }), false);
rejectAll = false; rejectQueue = false;
ignoreWrites = true;
assert.equal(persistOfflineDraft(7, initial), 'failed', 'silent no-op storage must not appear durable');
ignoreWrites = false;

// Existing corrupted queue must not be overwritten by a new draft.
const corrupt = '{not-valid-json';
values.set('hn-offline-7-sync-queue', corrupt);
assert.equal(queueOfflineDraft(7, initial), null);
assert.equal(values.get('hn-offline-7-sync-queue'), corrupt);
assert.equal(removeOfflineDraft(7, initial.noteId), false);
values.delete('hn-offline-7-sync-queue');

// Verify failure while acknowledging a completed upload preserves the queue.
const retried = queueOfflineDraft(7, initial)!;
rejectQueue = true;
assert.equal(removeOfflineDraftIfUnchanged(7, retried), 'failed');
assert.equal(getOfflineDrafts(7)[0].mutationId, retried.mutationId);
rejectQueue = false;
assert.equal(removeOfflineDraftIfUnchanged(7, retried), 'removed');

// Legacy draft must only be deleted after a confirmed new-key write.
values.set('hn-draft-21', JSON.stringify({ title: 'Legacy', content: 'precious', tags: '', savedAt: 3 }));
rejectBackup = true;
assert.equal(getLocalDraft(7, 21)?.content, 'precious');
assert.equal(values.has('hn-draft-21'), true, 'failed migration preserves original');
rejectBackup = false;
assert.equal(getLocalDraft(7, 21)?.content, 'precious');
assert.equal(values.has('hn-draft-21'), false, 'successful migration clears original');

// Logging out removes only synced caches; both queued and backup drafts survive.
cacheOfflineData(7, 'notes-all', [{ id: 20, content: 'synced' }]);
cacheLocalDraft(7, 22, { title: 'Other draft', content: 'unsynced', tags: '', savedAt: 5 });
queueOfflineDraft(7, { ...initial, content: 'unsynced' });
clearSyncedOfflineCache(7);
assert.equal(getOfflineData(7, 'notes-all'), null);
assert.equal(getLocalDraft(7, 22)?.content, 'unsynced');
assert.equal(getOfflineDrafts(7)[0]?.content, 'unsynced');
assert.equal(getOfflineDrafts(8).length, 0, 'user data remains isolated');

console.log('DRAFT DURABILITY PASS (storage errors, quota, migration, race, logout)');
