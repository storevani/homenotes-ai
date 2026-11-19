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
  return getOfflineData<Note>(userId, 'note-' + noteId);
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

// Cached notes can contain SQLite UTC timestamps or ISO timestamps. Do not
// append another "Z" to an already valid ISO string during recovery checks.
export function cachedNoteUpdatedAt(value: string): number {
  const raw = String(value || '');
  const timestamp = new Date(raw.endsWith('Z') || raw.includes('T') ? raw : raw + 'Z').getTime();
  return Number.isFinite(timestamp) ? timestamp : 0;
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

export function removeLocalDraft(userId: number, noteId: number): void {
  try { localStorage.removeItem(localDraftKey(userId, noteId)); } catch {}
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

// The request may finish after another edit has replaced this queue entry.
// Do not clear a newer mutation just because it has the same note ID.
// Never replay an older queued mutation over a newer locally preserved draft.
export function hasNewerLocalBackup(draft: OfflineDraft, backup: LocalDraftBackup | null): boolean {
  return !!backup && backup.savedAt >= draft.queuedAt &&
    (backup.title !== draft.title || backup.content !== draft.content || backup.tags !== draft.tags);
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
