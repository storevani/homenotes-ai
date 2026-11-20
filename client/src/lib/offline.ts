import type { Note } from './types';

export type OfflineDraft = {
  noteId: number;
  title: string;
  content: string;
  tags: string;
  baseRevision: number;
  queuedAt: number;
  // Unique token for compare-and-delete after a network call. Legacy
  // drafts without a token remain readable and safely comparable.
  mutationId?: string;
};

export type LocalDraftBackup = {
  title: string;
  content: string;
  tags: string;
  savedAt: number;
};

export type DraftPersistence = 'queued' | 'backup' | 'failed';
export type QueueRemoval = 'removed' | 'changed' | 'failed';

const USER_KEY = 'hn-offline-user';

function readJson<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) as T : null;
  } catch { return null; }
}

// Storage can be unavailable, full, or configured to silently reject writes.
// A successful write is only reported after the exact value is readable.
function writeJson(key: string, value: unknown): boolean {
  try {
    const json = JSON.stringify(value);
    if (typeof json !== 'string') return false;
    localStorage.setItem(key, json);
    return localStorage.getItem(key) === json;
  } catch { return false; }
}

function scoped(userId: number, name: string): string {
  return 'hn-offline-' + userId + '-' + name;
}

export function cacheOfflineUser(user: any): void {
  if (user?.id) writeJson(USER_KEY, user);
}

export function getOfflineUser(): any | null {
  return readJson<any>(USER_KEY);
}

export function clearOfflineUser(): void {
  try { localStorage.removeItem(USER_KEY); } catch {}
}

export function clearSyncedOfflineCache(userId: number): number {
  const prefix = scoped(userId, '');
  const preservedQueue = queueKey(userId);
  const preservedBackups = scoped(userId, 'draft-');
  const keys: string[] = [];
  try {
    for (let index = 0; index < localStorage.length; index++) {
      const key = localStorage.key(index);
      // Unsynced backups are not disposable synced caches. Keep them, and
      // keep unscoped legacy drafts until a future explicit migration.
      if (key && key.startsWith(prefix) && key !== preservedQueue && !key.startsWith(preservedBackups)) keys.push(key);
    }
    for (const key of keys) localStorage.removeItem(key);
  } catch {}
  return keys.length;
}

export function countLocalDraftBackups(userId: number): number {
  try {
    let count = 0;
    const prefix = scoped(userId, 'draft-');
    for (let i = 0; i < localStorage.length; i++) {
      if (localStorage.key(i)?.startsWith(prefix)) count++;
    }
    return count;
  } catch { return -1; }
}

export function cacheOfflineData(userId: number, name: string, value: unknown): void {
  writeJson(scoped(userId, name), value);
}

export function getOfflineData<T>(userId: number, name: string): T | null {
  return readJson<T>(scoped(userId, name));
}

export function cacheOfflineNote(userId: number, note: Note): void {
  cacheOfflineData(userId, 'note-' + note.id, note);
}

export function getOfflineNote(userId: number, noteId: number): Note | null {
  const cached = getOfflineData<Note>(userId, 'note-' + noteId);
  if (!cached) return null;
  // The queue is the durable copy when refreshing the note cache failed
  // (for example because storage quota was reached).
  const queued = getOfflineDrafts(userId).find(item => item.noteId === noteId);
  return queued ? {
    ...cached, title: queued.title, content: queued.content,
    tags: queued.tags.split(',').map(tag => tag.trim()).filter(Boolean),
  } : cached;
}

function readQueueForWrite(userId: number): Record<string, OfflineDraft> | null {
  try {
    const raw = localStorage.getItem(queueKey(userId));
    if (raw === null) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    return parsed as Record<string, OfflineDraft>;
  } catch { return null; }
}

function queueKey(userId: number): string {
  return scoped(userId, 'sync-queue');
}

function localDraftKey(userId: number, noteId: number): string {
  return scoped(userId, 'draft-' + noteId);
}

export function cacheLocalDraft(userId: number, noteId: number, draft: LocalDraftBackup): boolean {
  return writeJson(localDraftKey(userId, noteId), draft);
}

export function getLocalDraft(userId: number, noteId: number): LocalDraftBackup | null {
  const current = readJson<LocalDraftBackup>(localDraftKey(userId, noteId));
  if (current) return current;
  const legacyKey = 'hn-draft-' + noteId;
  const legacy = readJson<LocalDraftBackup>(legacyKey);
  if (legacy) {
    // Never remove the only surviving draft after a failed migration.
    if (writeJson(localDraftKey(userId, noteId), legacy)) {
      try { localStorage.removeItem(legacyKey); } catch {}
    }
  }
  return legacy;
}

// Report deletion failure so the UI never hides an unremoved recovery copy.
export function removeLocalDraft(userId: number, noteId: number): boolean {
  try {
    const key = localDraftKey(userId, noteId);
    localStorage.removeItem(key);
    return localStorage.getItem(key) === null;
  } catch { return false; }
}

export function sameDraftContent(
  left: Pick<LocalDraftBackup, 'title' | 'content' | 'tags'>,
  right: Pick<LocalDraftBackup, 'title' | 'content' | 'tags'>,
): boolean {
  return left.title === right.title && left.content === right.content && left.tags === right.tags;
}

export function removeLocalDraftIfMatching(
  userId: number, noteId: number, expected: Pick<LocalDraftBackup, 'title' | 'content' | 'tags'> & Partial<Pick<LocalDraftBackup, 'savedAt'>>,
): QueueRemoval {
  try {
    const key = localDraftKey(userId, noteId);
    const raw = localStorage.getItem(key);
    if (raw === null) return 'removed';
    const current: unknown = JSON.parse(raw);
    if (!current || typeof current !== 'object' || !('content' in current) ||
        !('title' in current) || !('tags' in current)) return 'failed';
    if (!sameDraftContent(current as LocalDraftBackup, expected) ||
        (expected.savedAt !== undefined && (current as LocalDraftBackup).savedAt !== expected.savedAt)) return 'changed';
    localStorage.removeItem(key);
    return localStorage.getItem(key) === null ? 'removed' : 'failed';
  } catch { return 'failed'; }
}

export function getOfflineDrafts(userId: number): OfflineDraft[] {
  const drafts = readJson<Record<string, OfflineDraft>>(queueKey(userId)) || {};
  return Object.values(drafts).filter(d => !!d && Number.isInteger(d.noteId))
    .sort((left, right) => left.queuedAt - right.queuedAt);
}

export function queueOfflineDraft(userId: number, draft: Omit<OfflineDraft, 'queuedAt' | 'mutationId'>): OfflineDraft | null {
  const key = queueKey(userId);
  const drafts = readQueueForWrite(userId);
  if (!drafts) return null;
  const existing = drafts[String(draft.noteId)];
  const stored: OfflineDraft = {
    ...draft,
    baseRevision: existing?.baseRevision ?? draft.baseRevision,
    queuedAt: Date.now(),
    mutationId: globalThis.crypto?.randomUUID?.() || String(Date.now()) + '-' + Math.random().toString(36).slice(2),
  };
  drafts[String(draft.noteId)] = stored;
  return writeJson(key, drafts) ? stored : null;
}

// Wall clocks, queue timestamps and cross-tab writes cannot prove that a
// different backup is disposable. Require explicit user resolution instead
// of uploading a queued version that differs from any recovery copy.
export function hasDivergentLocalBackup(draft: OfflineDraft, backup: LocalDraftBackup | null): boolean {
  return !!backup && !sameDraftContent(draft, backup);
}

export function canReadOfflineDraftQueue(userId: number): boolean {
  return readQueueForWrite(userId) !== null;
}

export function canFinalizeOfflineDraft(
  snapshot: OfflineDraft, latest: OfflineDraft | null,
  backup: LocalDraftBackup | null, hasUnsavedEdits: boolean,
): boolean {
  return !hasUnsavedEdits && !!latest &&
    JSON.stringify(snapshot) === JSON.stringify(latest) &&
    !hasDivergentLocalBackup(snapshot, backup);
}

export function removeOfflineDraftIfUnchanged(userId: number, snapshot: OfflineDraft): QueueRemoval {
  const key = queueKey(userId);
  let drafts: Record<string, OfflineDraft>;
  try {
    const raw = localStorage.getItem(key);
    if (raw === null) return 'removed';
    drafts = JSON.parse(raw);
    if (!drafts || typeof drafts !== 'object' || Array.isArray(drafts)) return 'failed';
  } catch { return 'failed'; }
  const current = drafts[String(snapshot.noteId)];
  if (!current) return 'removed';
  if (JSON.stringify(current) !== JSON.stringify(snapshot)) return 'changed';
  const next = { ...drafts };
  delete next[String(snapshot.noteId)];
  return writeJson(key, next) ? 'removed' : 'failed';
}

export function persistOfflineDraft(
  userId: number, draft: Omit<OfflineDraft, 'queuedAt' | 'mutationId'>,
): DraftPersistence {
  if (queueOfflineDraft(userId, draft)) return 'queued';
  return cacheLocalDraft(userId, draft.noteId, {
    title: draft.title, content: draft.content, tags: draft.tags, savedAt: Date.now(),
  }) ? 'backup' : 'failed';
}

export function removeOfflineDraft(userId: number, noteId: number): boolean {
  const key = queueKey(userId);
  const drafts = readQueueForWrite(userId);
  if (!drafts) return false;
  delete drafts[String(noteId)];
  return writeJson(key, drafts);
}
