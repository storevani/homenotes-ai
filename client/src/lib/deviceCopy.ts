// This is a verified, replaceable replica, not the edit queue. Never write to
// the active generation while waiting for another page or for the network.
import { api, ApiError } from './api';
import { getOfflineUser, getOfflineDrafts, getOfflineNote, readDraftArchive } from './offline';
import type { Note } from './types';
import { vault } from './deviceVault';

export type DeviceOwner = { id: number; username: string; syncScope?: string };
type Identity = { userId: number; username: string; scope: string };
type Status = Identity & { snapshot: string; total: number };
export type CopyInfo = Status & {
  encrypted?: boolean;
  savedAt: string; versions: [number, number][];
  // Only exact, acknowledged POSTs since the last verified snapshot. A
  // missing ID in an arbitrary cache could just as easily be a purged note.
  createdSincePull?: number[];
};
type Slot = { generation: string; info: CopyInfo | null };
const mismatch = 'Tài khoản hoặc máy chủ đã thay đổi. Bản sao cũ được giữ riêng và không bị ghi đè.';
const incomplete = 'Bản tải chưa đầy đủ hoặc dữ liệu đã thay đổi. Hãy đồng bộ lại.';
const generation = () => Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-');
const changed = 'Bản sao đã thay đổi ở tab khác. Hãy mở lại bảng này.';
const unavailable = 'Không mở được bộ nhớ thiết bị. Kiểm tra dung lượng và quyền lưu dữ liệu.';
const fail = (message: string): never => { throw new Error(message); };
export const sameOwner = (user: DeviceOwner, other?: DeviceOwner | null) =>
  !!other && user.id === other.id && user.username === other.username && user.syncScope === other.syncScope;
const matches = (user: DeviceOwner, data: Identity) => !!user.syncScope &&
  data.scope === user.syncScope && data.userId === user.id && data.username === user.username;
export const serverUnavailable = (e: unknown) => e instanceof TypeError ||
  (e instanceof DOMException && e.name === 'TimeoutError') || (e instanceof ApiError && e.status >= 500);
export function deviceError(e: unknown): string {
  if (e instanceof DOMException && e.name === 'QuotaExceededError') return 'Không đủ dung lượng trên thiết bị. Hãy giải phóng bộ nhớ hoặc xuất JSON.';
  if (serverUnavailable(e)) return 'Không kết nối được máy chủ. Bạn vẫn có thể xem và xuất bản sao đã lưu.';
  if (e instanceof ApiError) {
    if (e.status === 409) return incomplete;
    if (e.status === 401) return 'Phiên đã hết hạn. Hãy đăng nhập lại để đồng bộ.';
    if (e.status === 412 || e.status === 403) return mismatch;
    return 'Máy chủ không hỗ trợ đồng bộ hoặc đang gặp lỗi (HTTP ' + e.status + ').';
  }
  if (e instanceof DOMException) return unavailable;
  return e instanceof Error ? e.message : unavailable;
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (!globalThis.indexedDB) return reject(new Error(unavailable));
    const req = indexedDB.open('hn-device-v1', 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore('copies');
      req.result.createObjectStore('notes');
    };
    req.onblocked = () => reject(new Error('Bộ nhớ đang bị khóa. Đóng các tab HomeNotes khác rồi thử lại.'));
    req.onerror = () => reject(req.error);
    req.onsuccess = () => resolve(req.result);
  });
}

// One transaction per read or publication. A failed put, aborted tab or
// quota exception rolls back both metadata and content. A generation also
// survives deletion to prevent a late pull from resurrecting a logged-out copy.
async function transact<T>(
  owner: DeviceOwner, write: boolean,
  action: (slot: Slot, tx: IDBTransaction) => () => T,
): Promise<T> {
  const db = await openDatabase();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(['copies', 'notes'], write ? 'readwrite' : 'readonly');
      const read = tx.objectStore('copies').get(owner.id);
      let finish: () => T;
      let cause: unknown;
      read.onsuccess = () => {
        try {
          const slot: Slot = read.result ?? { generation: '', info: null };
          if (slot.info && !matches(owner, slot.info)) fail(mismatch);
          finish = action(slot, tx);
        } catch (error) { cause = error; tx.abort(); }
      };
      tx.onabort = () => reject(cause || tx.error || new Error(unavailable));
      tx.oncomplete = () => {
        try { resolve(finish()); } catch (error) { reject(error); }
      };
    });
  } finally { db.close(); }
}
const keys = (id: number) => IDBKeyRange.bound([id, 0], [id, Number.MAX_SAFE_INTEGER]);
// Called only before a session is established, on an unreachable or empty
// backend. Never expose an old account's replica in another signed-in UI.
export async function recoveryOwner(cached: DeviceOwner): Promise<DeviceOwner | null> {
  const db = await openDatabase();
  try {
    const info = await new Promise<CopyInfo | null>((resolve, reject) => {
      const req = db.transaction('copies').objectStore('copies').get(cached.id);
      req.onsuccess = () => resolve(req.result?.info ?? null);
      req.onerror = () => reject(req.error);
    });
    return info && info.userId === cached.id && info.username === cached.username
      ? { id: info.userId, username: info.username, syncScope: info.scope } : null;
  } finally { db.close(); }
}
export async function copyInfo(owner: DeviceOwner) {
  return transact(owner, false, slot => () => slot.info);
}
export async function clearDeviceCopy(owner: DeviceOwner, expected?: CopyInfo) {
  if (!owner.syncScope || !globalThis.indexedDB) return;
  await transact(owner, true, (slot, tx) => {
    if (expected && expected.savedAt !== slot.info?.savedAt) fail(changed);
    tx.objectStore('notes').delete(keys(owner.id));
    tx.objectStore('copies').put({ generation: generation(), info: null }, owner.id);
    return () => undefined;
  });
}
export async function readCopy(owner: DeviceOwner) {
  const saved = await transact(owner, false, ({ info }, tx) => {
    const read = tx.objectStore('notes').getAll(keys(owner.id));
    return () => {
      if (!info) return null;
      return { info, rows: read.result };
    };
  });
  if (!saved) return null;
  const {info, rows} = saved;
  if (rows.length !== info.total) fail(incomplete);
  const device = info.encrypted ? await vault(info.scope) : null;
  const notes: Note[] = device ? await Promise.all(rows.map((data,index) => device.read<Note>(String(info.versions[index][0]),data))) : rows;
  if (notes.some((note,index) => note.id !== info.versions[index][0] || note.revision !== info.versions[index][1])) fail(incomplete);
  return {info,notes};
}

// Only allow note fields. Session, server settings and attachment bodies are
// never part of a saved copy, even if a future server expands the response.
function decodeNote(value: Note & { user_id?: number }, uid: number): Note {
  const nullableId = (n: number | null) => n === null || (Number.isSafeInteger(n) && n > 0);
  if (!value || !Number.isSafeInteger(value.id) || value.id < 1 ||
      (value.user_id !== undefined && value.user_id !== uid) ||
      !Number.isSafeInteger(value.revision) || value.revision < 1 ||
      typeof value.content !== 'string' || typeof value.title !== 'string' ||
      !Array.isArray(value.tags) || !value.tags.every(t => typeof t === 'string') ||
      !nullableId(value.notebook_id) || !nullableId(value.parent_note_id) ||
      (value.deleted_at !== null && typeof value.deleted_at !== 'string') ||
      typeof value.created_at !== 'string' || typeof value.updated_at !== 'string') fail(incomplete);
  const { id, revision, title, content, tags, notebook_id, parent_note_id, icon, sort_order,
    is_favorite, is_pinned, deleted_at, created_at, updated_at, properties_json, cover_attachment_id } = value;
  return { id, revision, title, content, tags, notebook_id, parent_note_id, icon, sort_order,
    is_favorite, is_pinned, deleted_at, created_at, updated_at, properties_json, cover_attachment_id };
}

// The full POST response is sufficient; requiring a follow-up GET loses a
// newly created note precisely when the server fails after acknowledging it.
// Keep it in the same atomic replica, never in the unsent draft queue.
export async function recordAcknowledgement(owner: DeviceOwner, value: Note, created: boolean) {
  if (!owner.syncScope || !globalThis.indexedDB) return;
  const previous = await copyInfo(owner);
  if (!previous) return;
  const sealed = previous.encrypted ? await (await vault(owner.syncScope)).seal(String(value.id),decodeNote(value,owner.id)) : null;
  await transact(owner, true, ({ info }, tx) => {
    const done = () => undefined;
    if (!info || info.encrypted !== previous.encrypted || !sameOwner(owner, getOfflineUser())) return done;
    const localIds = info.createdSincePull ?? [];
    const tracked = localIds.includes(value.id);
    if (!created && !tracked) return done;
    const note = decodeNote(value, owner.id);
    const versions = new Map(info.versions);
    const prior = versions.get(note.id);
    // A full pull or another tab may have already committed this response.
    if (prior !== undefined && (!tracked || prior >= note.revision)) return done;
    versions.set(note.id, note.revision);
    const next: CopyInfo = {
      ...info, versions: [...versions].sort(([a], [b]) => a - b), total: versions.size,
      createdSincePull: tracked ? localIds : [...localIds, note.id],
    };
    tx.objectStore('notes').put(sealed ?? note, [owner.id, note.id]);
    tx.objectStore('copies').put({ generation: generation(), info: next }, owner.id);
    return done;
  });
}

export async function pullCopy(
  owner: DeviceOwner, signal: AbortSignal, manual: boolean,
  progress: (received: number, total: number) => void,
): Promise<CopyInfo | null> {
  const original = await transact(owner, false, slot => () => slot);
  if (!original.info && !manual) return null; // opt-in is per device
  if (!owner.syncScope) fail('Máy chủ này chưa hỗ trợ lưu bản sao.');
  const guard = () => {
    if (signal.aborted) throw new DOMException('Đã hủy', 'AbortError');
    if (!sameOwner(owner, getOfflineUser())) fail('Không xác nhận được tài khoản trên thiết bị. Kiểm tra bộ nhớ hoặc đăng nhập lại.');
  };
  const page = async (path: string): Promise<Status & { notes: Note[]; nextCursor: string | null }> => {
    guard();
    const data = await api('/api/sync/' + path, { cache: 'no-store', signal });
    guard();
    if (!data || !matches(owner, data)) fail(mismatch);
    if (!Number.isSafeInteger(data.total) || data.total < 0 || typeof data.snapshot !== 'string' || !data.snapshot) fail(incomplete);
    return data;
  };
  const { scope, userId, username, snapshot, total } = await page('status');
  if (original.info?.encrypted && original.info.snapshot === snapshot && original.info.total === total && !original.info.createdSincePull?.length) return original.info;
  progress(0, total);
  const notes: Note[] = [];
  const seen = new Set<string>();
  let cursor = '';
  for (;;) {
    const data = await page('notes?limit=100' + (cursor ? '&cursor=' + encodeURIComponent(cursor) : ''));
    if (data.snapshot !== snapshot || data.total !== total || !Array.isArray(data.notes) ||
        data.notes.length > 100 || (!data.notes.length && total > 0)) fail(incomplete);
    for (const item of data.notes) {
      const note = decodeNote(item, userId);
      if ((notes.length && note.id <= notes[notes.length - 1].id) || notes.length >= total) fail(incomplete);
      notes.push(note);
    }
    progress(notes.length, total);
    if (data.nextCursor === null) break;
    cursor = data.nextCursor;
    if (typeof cursor !== 'string' || !cursor || seen.has(cursor) || notes.length === total) fail(incomplete);
    seen.add(cursor);
  }
  if (notes.length !== total) fail(incomplete);
  const revisions = new Map(notes.map(n => [n.id, n.revision]));
  const removed = original.info?.versions.filter(([id, rev]) => (revisions.get(id) ?? 0) < rev).length ?? 0;
  if (removed) {
    const warning = removed + ' ghi chú đã biến mất hoặc lùi phiên bản trên máy chủ.';
    if (!manual || !window.confirm(warning + ' Thay bản sao cũ? Chọn Hủy để xuất JSON trước.')) {
      fail(warning + ' Bản sao cũ vẫn còn. Xuất JSON trước khi đồng bộ thủ công.');
    }
  }
  const device = await vault(scope);
  const encrypted = await Promise.all(notes.map(note => device.seal(String(note.id),note)));
  const final = await page('status');
  if (final.snapshot !== snapshot || final.total !== total) fail(incomplete);
  const info: CopyInfo = { encrypted:true, scope, userId, username, snapshot, total, versions: [...revisions], savedAt: new Date().toISOString() };
  await transact(owner, true, (slot, tx) => {
    guard();
    if (slot.generation !== original.generation) fail(changed);
    const store = tx.objectStore('notes');
    store.delete(keys(userId));
    notes.forEach((note,index) => store.put(encrypted[index], [userId, note.id]));
    tx.objectStore('copies').put({ generation: generation(), info }, userId);
    return () => undefined;
  });
  return info;
}

export async function deviceNote(owner: DeviceOwner, noteId: number): Promise<Note | null> {
  const recent = getOfflineNote(owner.id, noteId);
  if (!owner.syncScope) return recent;
  const saved = await transact(owner, false, ({ info }, tx) => {
    const read = tx.objectStore('notes').get([owner.id, noteId]);
    return () => info && read.result ? {encrypted:info.encrypted,value:read.result} : null;
  }).catch(() => null);
  const archived: Note | null = saved?.encrypted ? await (await vault(owner.syncScope)).read(String(noteId),saved.value) : saved?.value ?? null;
  const note = !archived || (recent && recent.revision >= archived.revision) ? recent : archived;
  const draft = getOfflineDrafts(owner.id).find(d => d.noteId === noteId);
  return note && draft ? { ...note, title: draft.title, content: draft.content, revision: draft.baseRevision,
    tags: draft.tags.split(',').map(t => t.trim()).filter(Boolean) } : note;
}

export type ActiveEdit = { noteId: number; title: string; tags: string; content: string; baseRevision: number };
export async function exportCopy(owner: DeviceOwner, edit?: ActiveEdit, recovery?: () => boolean) {
  const copy = await readCopy(owner);
  if (!copy) throw new Error('Chưa có bản sao để xuất.');
  const cached = getOfflineUser();
  if (!sameOwner(owner, cached) && !(recovery?.() && cached?.id === owner.id && cached.username === owner.username)) fail(mismatch);
  const { drafts, backups, incomplete: draftsIncomplete } = readDraftArchive(owner.id, owner.syncScope, copy.info.versions);
  const data = { format: 'homenotes-device-v1', savedAt: copy.info.savedAt, notes: copy.notes,
    drafts, backups, draftsIncomplete, ...(edit ? { activeEdit: edit } : {}) };
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = 'homenotes-' + copy.info.savedAt.slice(0, 10) + '.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return draftsIncomplete;
}
