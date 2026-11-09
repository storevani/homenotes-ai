import type { Note } from './types';

export type OfflineDraft = {
  noteId: number;
  title: string;
  content: string;
  tags: string;
  baseRevision: number;
  queuedAt: number;
};

export type LocalDraftBackup = {
  title: string;
  content: string;
  tags: string;
  savedAt: number;
};

const USER_KEY = 'hn-offline-user';

function readJson<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) as T : null;
  } catch { return null; }
}

function writeJson(key: string, value: unknown): void {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch {}
}

function scoped(userId: number, name: string): string {
  return `hn-offline-${userId}-${name}`;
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
  const keys: string[] = [];
  try {
    for (let index = 0; index < localStorage.length; index++) {
      const key = localStorage.key(index);
      if (key && ((key.startsWith(prefix) && key !== preservedQueue) || key.startsWith('hn-draft-'))) keys.push(key);
    }
    for (const key of keys) localStorage.removeItem(key);
  } catch {}
  return keys.length;
}

export function cacheOfflineData(userId: number, name: string, value: unknown): void {
  writeJson(scoped(userId, name), value);
}

export function getOfflineData<T>(userId: number, name: string): T | null {
  return readJson<T>(scoped(userId, name));
}

export function cacheOfflineNote(userId: number, note: Note): void {
  cacheOfflineData(userId, `note-${note.id}`, note);
}

export function getOfflineNote(userId: number, noteId: number): Note | null {
  return getOfflineData<Note>(userId, `note-${noteId}`);
}

function queueKey(userId: number): string {
  return scoped(userId, 'sync-queue');
}

function localDraftKey(userId: number, noteId: number): string {
  return scoped(userId, `draft-${noteId}`);
}

export function cacheLocalDraft(userId: number, noteId: number, draft: LocalDraftBackup): void {
  writeJson(localDraftKey(userId, noteId), draft);
}

export function getLocalDraft(userId: number, noteId: number): LocalDraftBackup | null {
  const current = readJson<LocalDraftBackup>(localDraftKey(userId, noteId));
  if (current) return current;
  const legacyKey = `hn-draft-${noteId}`;
  const legacy = readJson<LocalDraftBackup>(legacyKey);
  if (legacy) {
    writeJson(localDraftKey(userId, noteId), legacy);
    try { localStorage.removeItem(legacyKey); } catch {}
  }
  return legacy;
}

export function removeLocalDraft(userId: number, noteId: number): void {
  try { localStorage.removeItem(localDraftKey(userId, noteId)); } catch {}
}

export function getOfflineDrafts(userId: number): OfflineDraft[] {
  const drafts = readJson<Record<string, OfflineDraft>>(queueKey(userId)) || {};
  return Object.values(drafts).sort((left, right) => left.queuedAt - right.queuedAt);
}

export function queueOfflineDraft(userId: number, draft: Omit<OfflineDraft, 'queuedAt'>): void {
  const key = queueKey(userId);
  const drafts = readJson<Record<string, OfflineDraft>>(key) || {};
  const existing = drafts[String(draft.noteId)];
  drafts[String(draft.noteId)] = {
    ...draft,
    baseRevision: existing?.baseRevision ?? draft.baseRevision,
    queuedAt: Date.now(),
  };
  writeJson(key, drafts);
}

export function removeOfflineDraft(userId: number, noteId: number): void {
  const key = queueKey(userId);
  const drafts = readJson<Record<string, OfflineDraft>>(key) || {};
  delete drafts[String(noteId)];
  writeJson(key, drafts);
}

