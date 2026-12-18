// Fail-closed offline draft storage tests; fake localStorage, no network/DB.
import assert from 'node:assert/strict';
import {
  cacheLocalDraft, cacheOfflineData, cacheOfflineNote, clearSyncedOfflineCache, countLocalDraftBackups,
  getLocalDraft, getOfflineData, getOfflineDrafts, getOfflineNote, hasDivergentLocalBackup, canReadOfflineDraftQueue,
  canFinalizeOfflineDraft,
  persistOfflineDraft, queueOfflineDraft, removeOfflineDraft, removeOfflineDraftIfUnchanged,
  removeLocalDraft, removeLocalDraftIfMatching, sameDraftContent, unlockCache,
} from '../client/src/lib/offline.ts';

const values = new Map<string, string>();
let rejectQueue = false;
let rejectAll = false;
let rejectBackup = false;
let rejectDelete = false;
let rejectReads = false;
let ignoreWrites = false;
const quota = () => { const error = new Error('storage quota exceeded'); error.name = 'QuotaExceededError'; throw error; };
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: {
    getItem: (key: string) => { if (rejectReads) throw new Error('storage unavailable'); return values.get(key) ?? null; },
    setItem: (key: string, value: string) => {
      if (rejectAll || (rejectQueue && key.endsWith('sync-queue')) ||
          (rejectBackup && key.includes('-draft-'))) quota();
      if (!ignoreWrites) values.set(key, String(value));
    },
    removeItem: (key: string) => { if (rejectDelete) quota(); values.delete(key); },
    key: (index: number) => [...values.keys()][index] ?? null,
    get length() { return values.size; },
  },
});

const secret = crypto.getRandomValues(new Uint8Array(32));
assert.equal(cacheLocalDraft(7, 20, { title: 'A', content: 'protected', tags: '', savedAt: 1 }),false);
unlockCache(secret);
const initial = { noteId: 20, title: 'A', content: 'first', tags: '', baseRevision: 4 };
const sampleCachedNote = {
  id: 20, notebook_id: null, parent_note_id: null, title: 'Old', content: 'old cache',
  icon: null, cover_attachment_id: null, sort_order: 0, properties_json: {}, revision: 4,
  is_pinned: false, is_favorite: false, deleted_at: null, created_at: '', updated_at: '', tags: [],
};


assert.equal(cacheLocalDraft(7, 20, { title: 'A', content: 'backup', tags: '', savedAt: 1 }), true);
assert.equal(getLocalDraft(7, 20)?.content, 'backup');
const encrypted = values.get('hn-offline-7-draft-20')!;
assert.ok(encrypted.startsWith('hn1:') && !encrypted.includes('backup'));
values.set('hn-offline-7-draft-21',encrypted);
assert.equal(getLocalDraft(7,21),null);
values.delete('hn-offline-7-draft-21');
assert.equal(countLocalDraftBackups(7), 1);
assert.equal(removeLocalDraftIfMatching(7, 20, { title: 'A', content: 'other', tags: '' }), 'changed',
  'a different recovery copy must not be cleared after an async response');
assert.equal(getLocalDraft(7, 20)?.content, 'backup');
rejectDelete = true;
assert.equal(removeLocalDraftIfMatching(7, 20, { title: 'A', content: 'backup', tags: '' }), 'failed');
assert.equal(removeLocalDraft(7, 20), false, 'failed deletion is not acknowledged');
rejectDelete = false;
assert.equal(removeLocalDraftIfMatching(7, 20, { title: 'A', content: 'backup', tags: '' }), 'removed');
assert.equal(getLocalDraft(7, 20), null);
assert.equal(cacheLocalDraft(7, 20, { title: 'A', content: 'backup', tags: '', savedAt: 1 }), true);
rejectReads = true;
assert.equal(canReadOfflineDraftQueue(7), false, 'logout/sync must not treat unreadable queue as empty');
rejectReads = false;
assert.equal(canReadOfflineDraftQueue(7), true);

// Queue success is not a server acknowledgement; it has its own unique token.
cacheOfflineNote(7, sampleCachedNote);
const first = queueOfflineDraft(7, initial);
assert.equal(getOfflineNote(7, 20)?.content, 'first',
  'an unsynced queued draft must take precedence over a stale note cache');
assert.ok(first?.mutationId, 'queued item has identity for compare-and-delete');
assert.equal(first?.baseRevision, 4);
const newer = queueOfflineDraft(7, { ...initial, content: 'second', baseRevision: 9 });
assert.ok(newer?.mutationId && first.mutationId !== newer.mutationId);
assert.equal(newer.baseRevision, 4, 'preserve earliest base revision');
assert.equal(removeOfflineDraftIfUnchanged(7, first), 'changed', 'stale HTTP completion must not remove a newer draft');
assert.equal(hasDivergentLocalBackup(first, { title: 'A', content: 'newer backup', tags: '', savedAt: first.queuedAt + 1 }), true,
  'newer differing recovery copy blocks unsafe replay');
assert.equal(hasDivergentLocalBackup(first, { title: 'A', content: 'first', tags: '', savedAt: first.queuedAt + 1 }), false,
  'matching backup can be safely reconciled');
assert.equal(hasDivergentLocalBackup(first, { title: 'A', content: 'older backup', tags: '', savedAt: first.queuedAt - 1 }), true,
  'a different older recovery copy must not be automatically discarded');
assert.equal(hasDivergentLocalBackup(first, null), false);
assert.equal(sameDraftContent(first, { title: 'A', content: 'first', tags: '' }), true,
  'server acknowledgement for the exact queued content may clear it');
assert.equal(sameDraftContent(first, { title: 'A', content: 'another edit', tags: '' }), false,
  'server acknowledging different online content must preserve older queued data');
assert.equal(canFinalizeOfflineDraft(first, first, null, false), true,
  'unchanged queued draft may be resolved explicitly');
assert.equal(canFinalizeOfflineDraft(first, newer, null, false), false,
  'never finalize a stale conflict after a queued mutation changes');
assert.equal(canFinalizeOfflineDraft(first, first, null, true), false,
  'never finalize a conflict while new edits are unsaved');
assert.equal(canFinalizeOfflineDraft(first, first,
  { title: 'A', content: 'different backup', tags: '', savedAt: 0 }, false), false,
  'older divergent backup still blocks destructive conflict resolution');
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
assert.equal(persistOfflineDraft(7, { ...initial, content: 'never persisted by no-op storage' }), 'failed', 'silent no-op storage must not appear durable');
ignoreWrites = false;

// Existing corrupted queue must not be overwritten by a new draft.
const corrupt = '{not-valid-json';
values.set('hn-offline-7-sync-queue', corrupt);
assert.equal(queueOfflineDraft(7, initial), null);
assert.equal(canReadOfflineDraftQueue(7), false, 'unreadable queue must block logout');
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
