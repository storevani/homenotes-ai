import type { Note } from './types';

export type OfflineDraft = {
  noteId: number;
  title: string;
  content: string;
  tags: string;
  baseRevision: number;
  queuedAt: number;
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

