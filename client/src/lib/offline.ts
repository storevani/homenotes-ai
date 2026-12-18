import type { Note } from './types';
import { xchacha20poly1305 } from '@noble/ciphers/chacha.js';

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
const marker = 'hn1:';
const encoder = new TextEncoder();
let secret: Uint8Array | undefined;
const sensitive = (key: string) => /^hn-(?:offline-\d+-|scoped-\d+-|draft-\d+)/.test(key);

function protect(key: string, raw: string) {
  if (!sensitive(key)) return raw;
  if (!secret) throw new Error('Không mở được khóa bộ nhớ thiết bị.');
  const nonce = crypto.getRandomValues(new Uint8Array(24));
  const bytes = xchacha20poly1305(secret, nonce, encoder.encode(key)).encrypt(encoder.encode(raw));
  let binary = String.fromCharCode(...nonce);
  for (let offset = 0; offset < bytes.length; offset += 8192) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
  }
  return marker + btoa(binary);
}

function parseStored(key: string, raw: string) {
  if (!raw.startsWith(marker)) return JSON.parse(raw);
  if (!secret) throw new Error('Không mở được khóa bộ nhớ thiết bị.');
  const bytes = Uint8Array.from(atob(raw.slice(marker.length)), char => char.charCodeAt(0));
  const cipher = xchacha20poly1305(secret, bytes.subarray(0,24), encoder.encode(key));
  return JSON.parse(new TextDecoder().decode(cipher.decrypt(bytes.subarray(24))));
}

export function unlockCache(key: Uint8Array) {
  if (key.length !== 32) throw new Error('Khóa bộ nhớ không hợp lệ.');
  secret = key;
  let complete = true;
  const keys = Object.keys(localStorage).filter(sensitive);
  for (const name of keys) {
    try {
      const raw = localStorage.getItem(name);
      if (!raw || raw.startsWith(marker)) continue;
      JSON.parse(raw);
      const sealed = protect(name,raw);
      if (localStorage.getItem(name) !== raw) { complete = false; continue; }
      localStorage.setItem(name,sealed);
      if (localStorage.getItem(name) !== sealed) complete = false;
    } catch { complete = false; }
  }
  return complete;
}

function readJson<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? parseStored(key,raw) as T : null;
  } catch { return null; }
}

// Storage can be unavailable, full, or configured to silently reject writes.
// A successful write is only reported after the exact value is readable.
function writeJson(key: string, value: unknown): boolean {
  try {
    const json = JSON.stringify(value);
    if (typeof json !== 'string') return false;
    const stored = protect(key,json);
    localStorage.setItem(key, stored);
    return localStorage.getItem(key) === stored;
  } catch { return false; }
}

// Keep the old namespace for its first account. A different installation can
// reuse the same numeric ID; never replay the first account's pending writes
// into the replacement or delete them when the new account logs out.
const namespaces = new Map<number, string>();
function scoped(userId: number, name: string): string {
  return (namespaces.get(userId) || 'hn-offline-' + userId + '-') + name;
}
function hasUnboundData(userId: number) {
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k?.startsWith('hn-offline-' + userId + '-') || k?.startsWith('hn-draft-')) return true;
    }
    return false;
  } catch { return true; }
}
export function hasUnverifiedDrafts(userId: number) {
  const prefix = 'hn-offline-' + userId + '-';
  if (readJson<string>('hn-device-owner-' + userId) !== 'legacy') return false;
  try {
    const old = readQueueForWrite(userId, prefix + 'sync-queue');
    if (!old || Object.keys(old).length) return true;
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k?.startsWith(prefix + 'draft-') || k?.startsWith('hn-draft-')) return true;
    }
    return false;
  } catch { return true; }
}
export function bindOfflineUser(user: { id: number; username: string; syncScope?: string }) {
  const key = 'hn-device-owner-' + user.id;
  let bound = readJson<string>(key);
  const identity = user.syncScope || 'legacy';
  if (!bound && user.syncScope) {
    // Older queues have no trustworthy server identity. Reserve their keys
    // for the previous installation; never auto-adopt them on first sign-in.
    const first = hasUnboundData(user.id) ? 'legacy' : identity;
    if (writeJson(key, first)) bound = first;
  }
  const useOriginal = bound ? bound === identity : !user.syncScope;
  if (useOriginal) namespaces.delete(user.id);
  else namespaces.set(user.id, 'hn-scoped-' + user.id + '-' + identity + '-');
}
export function cacheOfflineUser(user: any): void {
  if (!user?.id) return;
  bindOfflineUser(user);
  writeJson(USER_KEY, { id: user.id, username: user.username, syncScope: user.syncScope, offlineCreate:user.offlineCreate });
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

function readQueueForWrite(userId: number, key = queueKey(userId)): Record<string, OfflineDraft> | null {
  try {
    const raw = localStorage.getItem(key);
    if (raw === null) return {};
    const parsed: unknown = parseStored(key,raw);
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
  if (namespaces.has(userId)) return null;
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
    const current: unknown = parseStored(key,raw);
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
    drafts = parseStored(key,raw);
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

// Export is read-only. Do not migrate legacy drafts or mutate a recovery copy
// when the user only asks to download the archive.
export function readDraftArchive(userId: number, scope: string | undefined, versions: [number, number][]) {
  const binding = readJson<string>('hn-device-owner-' + userId);
  const prefix = scope ? binding === scope ? 'hn-offline-' + userId + '-' : 'hn-scoped-' + userId + '-' + scope + '-' : scoped(userId, '');
  const drafts: OfflineDraft[] = [];
  const backups: (LocalDraftBackup & { noteId: number; cachedRevision?: number })[] = [];
  const committed = new Map(versions);
  const queue = readQueueForWrite(userId, prefix + 'sync-queue');
  let incomplete = queue === null;
  const valid = (value: LocalDraftBackup | OfflineDraft | null) => value && typeof value.title === 'string' &&
    typeof value.tags === 'string' && typeof value.content === 'string';
  for (const d of Object.values(queue ?? {})) {
    if (!valid(d) || !Number.isSafeInteger(d.noteId)) { incomplete = true; continue; }
    const { noteId, title, content, tags, queuedAt, baseRevision } = d;
    drafts.push({ noteId, title, content, tags, queuedAt, baseRevision });
  }
  try {
    const backupPrefix = prefix + 'draft-';
    const recentPrefix = prefix + 'note-';
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      // The server can disappear just after acknowledging an edit, before
      // the next verified pull. Keep that newer cache as a separate backup.
      if (key?.startsWith(recentPrefix)) {
        const recent = readJson<Note>(key);
        if (recent && key === recentPrefix + recent.id && Number.isSafeInteger(recent.revision) &&
            recent.revision > (committed.get(recent.id) ?? Infinity) &&
            typeof recent.title === 'string' && typeof recent.content === 'string' && Array.isArray(recent.tags)) {
          backups.push({ noteId: recent.id, title: recent.title, content: recent.content,
            tags: recent.tags.join(', '), savedAt: Date.parse(recent.updated_at) || 0, cachedRevision: recent.revision });
        }
      }
      if (!key?.startsWith(backupPrefix)) continue;
      const noteId = Number(key.slice(backupPrefix.length));
      const item = readJson<LocalDraftBackup>(key);
      if (!item || !valid(item) || !Number.isSafeInteger(noteId)) { incomplete = true; continue; }
      const { title, content, tags, savedAt } = item;
      backups.push({ noteId, title, content, tags, savedAt });
    }
  } catch { incomplete = true; }
  return { drafts, backups, incomplete };
}
