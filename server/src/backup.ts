// Encrypted backup engine (Phase D).
//
// Design (see docs/backup-restore.md for the full spec):
// - Snapshot: `VACUUM INTO` a temp file (node:sqlite has NO backup() API on
//   Node 24.22 — verified: typeof db.backup === 'undefined'), then export
//   rows from the snapshot connection. Export runs synchronously, so no
//   write can interleave mid-export.
// - Encryption: AES-256-GCM, key = scrypt(passphrase, salt, N=32768, r=8,
//   p=1, 32 bytes). The passphrase is NEVER stored, logged, or committed.
//   The auto-backup key is the same derived key, stored encrypted under a
//   server key (env HOMENOTES_SERVER_KEY or DATA_DIR/.server-key, 0600).
//   Losing the server key only stops scheduled backups; any backup file
//   remains restorable with its passphrase/recovery key.
// - File format (.hnbak): [magic "HNB1"][4-byte BE header length]
//   [header JSON][ciphertext][16-byte GCM tag]. Header is minimal plaintext:
//   format, app version, created_at, KDF params, salt, IV. Everything else
//   (manifest + data) is inside the encrypted payload.
// - Manifest: schema version, counts, SHA-256 per note (id|title|content|
//   updated_at) and per attachment file, plus SHA-256 of the payload data.
//   Verify recomputes every checksum before any restore writes anything.
// - Restore NEVER restores sessions: all sessions are deleted, every user
//   must log in again (deliberate security decision). 2FA state (TOTP
//   secret, recovery-code hashes) IS restored, so TOTP keeps working.
// - OAuth tokens / drive credentials are NEVER included in a backup.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { DATA_DIR, DB_PATH, ATTACH_DIR, db, row, all } from './db.js';

export const BACKUP_FORMAT = 1;
// Schema 6 = migration 006 (AppFlowy workspace: nested pages, icon/cover,
// properties_json, note_templates). Phase E's migration uses 5 for its own
// tables (ai_chats/ai_messages/hl_*); the merged CURRENT_SCHEMA_VERSION
// stays >= both. Backups with a newer schemaVersion than this are rejected.
export const CURRENT_SCHEMA_VERSION = 7;
export const BACKUP_MAGIC = 'HNB1';
export const BACKUP_EXT = '.hnbak';
export const BACKUP_DIR = path.join(DATA_DIR, 'backups');
export const APP_VERSION = '0.8.5';

export function sha256Hex(data: string | Buffer): string {
  return crypto.createHash('sha256').update(data).digest('hex');
}

// ---- Server key (encrypts stored secrets at rest: auto-backup key, Drive
// tokens). Env var wins; otherwise a key file is generated once, 0600. ----
const SERVER_KEY_FILE = path.join(DATA_DIR, '.server-key');
export function getServerKey(): Buffer {
  const env = process.env.HOMENOTES_SERVER_KEY;
  if (env) {
    const b = Buffer.from(env.trim(), 'hex');
    if (b.length !== 32) throw new Error('HOMENOTES_SERVER_KEY must be 32 bytes, hex-encoded');
    return b;
  }
  if (fs.existsSync(SERVER_KEY_FILE)) return fs.readFileSync(SERVER_KEY_FILE);
  const key = crypto.randomBytes(32);
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(SERVER_KEY_FILE, key, { mode: 0o600 });
  try { fs.chmodSync(SERVER_KEY_FILE, 0o600); } catch {}
  return key;
}
export function encryptWithServerKey(data: Buffer): string {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', getServerKey(), iv);
  const ct = Buffer.concat([c.update(data), c.final()]);
  return `sk1:${iv.toString('base64')}:${c.getAuthTag().toString('base64')}:${ct.toString('base64')}`;
}
export function decryptWithServerKey(enc: string): Buffer {
  const parts = String(enc || '').split(':');
  if (parts.length !== 4 || parts[0] !== 'sk1') throw new Error('bad server-key envelope');
  const iv = Buffer.from(parts[1], 'base64');
  const tag = Buffer.from(parts[2], 'base64');
  const ct = Buffer.from(parts[3], 'base64');
  const d = crypto.createDecipheriv('aes-256-gcm', getServerKey(), iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(ct), d.final()]);
}

// ---- Backup passphrase / recovery key ----
const RC_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export function generateRecoveryKey(): string {
  const bytes = crypto.randomBytes(32);
  const groups: string[] = [];
  for (let g = 0; g < 8; g++) {
    let s = '';
    for (let i = 0; i < 4; i++) s += RC_ALPHABET[bytes[g * 4 + i] % RC_ALPHABET.length];
    groups.push(s);
  }
  return groups.join('-');
}
export function deriveBackupKey(passphrase: string, salt: Buffer): Buffer {
  if (typeof passphrase !== 'string' || passphrase.length < 8)
    throw new Error('backup passphrase must be at least 8 characters');
  // N=32768, r=8 needs ~33.5 MiB, above Node's 32 MiB default scrypt maxmem.
  return crypto.scryptSync(passphrase, salt, 32, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
}

// ---- .hnbak envelope ----
interface BackupHeader {
  format: number;
  appVersion: string;
  createdAt: string;
  kdf: { name: 'scrypt'; N: number; r: number; p: number; keyLen: number };
  salt: string; // base64
  iv: string; // base64
}
export function encryptBackupPayload(payloadObj: any, key: Buffer, salt: Buffer): Buffer {
  const payloadStr = JSON.stringify(payloadObj);
  const iv = crypto.randomBytes(12);
  const header: BackupHeader = {
    format: BACKUP_FORMAT,
    appVersion: APP_VERSION,
    createdAt: new Date().toISOString(),
    kdf: { name: 'scrypt', N: 32768, r: 8, p: 1, keyLen: 32 },
    salt: salt.toString('base64'),
    iv: iv.toString('base64'),
  };
  const headerBytes = Buffer.from(JSON.stringify(header), 'utf8');
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([c.update(Buffer.from(payloadStr, 'utf8')), c.final()]);
  const tag = c.getAuthTag();
  const len = Buffer.alloc(4);
  len.writeUInt32BE(headerBytes.length, 0);
  return Buffer.concat([Buffer.from(BACKUP_MAGIC, 'ascii'), len, headerBytes, ct, tag]);
}
export function parseBackupHeader(buf: Buffer): BackupHeader {
  if (buf.length < 8 || buf.subarray(0, 4).toString('ascii') !== BACKUP_MAGIC)
    throw new Error('not a HomeNotes backup file (bad magic)');
  const headerLen = buf.readUInt32BE(4);
  if (headerLen <= 0 || headerLen > 65536 || 8 + headerLen + 16 > buf.length)
    throw new Error('corrupt backup header');
  const header = JSON.parse(buf.subarray(8, 8 + headerLen).toString('utf8')) as BackupHeader;
  if (header.format !== BACKUP_FORMAT || header.kdf?.name !== 'scrypt')
    throw new Error(`unsupported backup format ${header.format}`);
  return header;
}
export function decryptBackupFile(buf: Buffer, passphrase: string): any {
  const header = parseBackupHeader(buf);
  const headerLen = buf.readUInt32BE(4);
  const salt = Buffer.from(header.salt, 'base64');
  const iv = Buffer.from(header.iv, 'base64');
  const key = deriveBackupKey(passphrase, salt);
  const ct = buf.subarray(8 + headerLen, buf.length - 16);
  const tag = buf.subarray(buf.length - 16);
  const d = crypto.createDecipheriv('aes-256-gcm', key, iv);
  d.setAuthTag(tag);
  let plain: Buffer;
  try {
    plain = Buffer.concat([d.update(ct), d.final()]);
  } catch {
    throw new Error('wrong passphrase or corrupted backup file');
  }
  try {
    return JSON.parse(plain.toString('utf8'));
  } catch {
    throw new Error('corrupted backup payload');
  }
}
export function decryptBackupFileWithKey(buf: Buffer, key: Buffer): any {
  const header = parseBackupHeader(buf);
  const headerLen = buf.readUInt32BE(4);
  const iv = Buffer.from(header.iv, 'base64');
  const ct = buf.subarray(8 + headerLen, buf.length - 16);
  const tag = buf.subarray(buf.length - 16);
  const d = crypto.createDecipheriv('aes-256-gcm', key, iv);
  d.setAuthTag(tag);
  let plain: Buffer;
  try {
    plain = Buffer.concat([d.update(ct), d.final()]);
  } catch {
    throw new Error('stored backup key does not match this backup file');
  }
  return JSON.parse(plain.toString('utf8'));
}

// ---- Payload: manifest + data ----
export function noteChecksum(n: any): string {
  return sha256Hex(`${n.id}\n${n.title}\n${n.content}\n${n.updated_at}`);
}
export function buildBackupPayload(snap: DatabaseSync): any {
  const users = snap.prepare('SELECT * FROM users ORDER BY id').all();
  const notebooks = snap.prepare('SELECT * FROM notebooks ORDER BY id').all();
  const notes = snap.prepare('SELECT * FROM notes ORDER BY id').all();
  const tags = snap.prepare('SELECT * FROM tags ORDER BY id').all();
  const noteTags = snap.prepare('SELECT * FROM note_tags ORDER BY note_id, tag_id').all();
  const versions = snap.prepare('SELECT * FROM note_versions ORDER BY id').all();
  const recoveryCodes = snap.prepare('SELECT * FROM recovery_codes ORDER BY id').all();
  const settings = snap
    .prepare("SELECT key, value FROM settings WHERE key NOT LIKE 'drive\\_%' ESCAPE '\\' ORDER BY key")
    .all();
  const attachments: any[] = [];
  for (const a of snap.prepare('SELECT * FROM attachments ORDER BY id').all() as any[]) {
    const full = path.join(ATTACH_DIR, path.basename(a.stored_name));
    if (!fs.existsSync(full)) throw new Error(`attachment file missing on disk: ${a.original_name} (id ${a.id})`);
    const bytes = fs.readFileSync(full);
    attachments.push({ ...a, sha256: sha256Hex(bytes), base64: bytes.toString('base64') });
  }
  const schemaVersion = (snap.prepare('PRAGMA user_version').get() as any)?.user_version ?? 0;
  const templates = snap.prepare('SELECT * FROM note_templates ORDER BY id').all();
  const data = { users, notebooks, notes, tags, noteTags, versions, attachments, recoveryCodes, settings, templates,
    aiChats: snap.prepare('SELECT * FROM ai_chats ORDER BY id').all(),
    aiMessages: snap.prepare('SELECT * FROM ai_messages ORDER BY id').all(),
    hlServers: snap.prepare('SELECT * FROM hl_servers ORDER BY id').all(),
    hlIncidents: snap.prepare('SELECT * FROM hl_incidents ORDER BY id').all(),
    hlChecklists: snap.prepare('SELECT * FROM hl_checklists ORDER BY id').all(),
    hlChecklistItems: snap.prepare('SELECT * FROM hl_checklist_items ORDER BY id').all(),
  };
  const manifest = {
    schemaVersion,
    counts: {
      users: users.length, notebooks: notebooks.length, notes: notes.length,
      tags: tags.length, noteTags: noteTags.length, versions: versions.length,
      attachments: attachments.length, recoveryCodes: recoveryCodes.length,
      aiChats: (data.aiChats as any[]).length, aiMessages: (data.aiMessages as any[]).length,
      hlServers: (data.hlServers as any[]).length, hlIncidents: (data.hlIncidents as any[]).length,
      hlChecklists: (data.hlChecklists as any[]).length, hlChecklistItems: (data.hlChecklistItems as any[]).length,
      templates: templates.length,
    },
    noteChecksums: (notes as any[]).map((n) => ({ id: n.id, sha256: noteChecksum(n) })),
    attachmentChecksums: attachments.map((a) => ({ id: a.id, sha256: a.sha256 })),
    payloadSha256: sha256Hex(JSON.stringify(data)),
  };
  return { format: BACKUP_FORMAT, appVersion: APP_VERSION, schemaVersion, createdAt: new Date().toISOString(), manifest, data };
}
export function verifyPayload(payload: any): { ok: boolean; errors: string[] } {
  const errors: string[] = [];
  if (!payload || payload.format !== BACKUP_FORMAT) errors.push('bad payload format');
  const m = payload?.manifest;
  const d = payload?.data;
  if (!m || !d) { errors.push('missing manifest/data'); return { ok: false, errors }; }
  if (typeof payload.schemaVersion !== 'number' || payload.schemaVersion > CURRENT_SCHEMA_VERSION)
    errors.push(`backup schema version ${payload.schemaVersion} is newer than this app supports (${CURRENT_SCHEMA_VERSION})`);
  if (sha256Hex(JSON.stringify(d)) !== m.payloadSha256) errors.push('payload checksum mismatch');
  const counts: any = {
    users: d.users?.length, notebooks: d.notebooks?.length, notes: d.notes?.length,
    tags: d.tags?.length, noteTags: d.noteTags?.length, versions: d.versions?.length,
    attachments: d.attachments?.length, recoveryCodes: d.recoveryCodes?.length,
    aiChats: d.aiChats?.length ?? 0, aiMessages: d.aiMessages?.length ?? 0,
    hlServers: d.hlServers?.length ?? 0, hlIncidents: d.hlIncidents?.length ?? 0,
    hlChecklists: d.hlChecklists?.length ?? 0, hlChecklistItems: d.hlChecklistItems?.length ?? 0,
    // Templates did not exist before schema 6: old backups legitimately
    // have no templates count or rows.
    templates: d.templates?.length ?? 0,
  };
  for (const [k, v] of Object.entries(counts)) {
    // Old backups (schema < 5) have no Phase E counts in the manifest, and
    // templates did not exist before schema 6 — only compare keys the
    // manifest actually has.
    if (m.counts?.[k] === undefined) continue;
    if (m.counts?.[k] !== v) errors.push(`count mismatch for ${k}: manifest ${m.counts?.[k]} vs data ${v}`);
  }
  const noteById = new Map((m.noteChecksums || []).map((c: any) => [c.id, c.sha256]));
  for (const n of d.notes || []) {
    if (noteById.get(n.id) !== noteChecksum(n)) errors.push(`note checksum mismatch (id ${n.id})`);
  }
  const attById = new Map((m.attachmentChecksums || []).map((c: any) => [c.id, c.sha256]));
  for (const a of d.attachments || []) {
    const bytes = Buffer.from(a.base64 || '', 'base64');
    if (sha256Hex(bytes) !== a.sha256) errors.push(`attachment content checksum mismatch (id ${a.id})`);
    if (attById.get(a.id) !== a.sha256) errors.push(`attachment manifest checksum mismatch (id ${a.id})`);
  }
  return { ok: errors.length === 0, errors };
}
/** Dataset fingerprint for before/after restore comparison. */
export function datasetFingerprint(payloadOrManifest: any): string {
  const m = payloadOrManifest.manifest || payloadOrManifest;
  const parts = [
    JSON.stringify(m.counts),
    ...(m.noteChecksums || []).map((c: any) => `${c.id}:${c.sha256}`),
    ...(m.attachmentChecksums || []).map((c: any) => `${c.id}:${c.sha256}`),
  ];
  return sha256Hex(parts.join('\n'));
}

// ---- Snapshot (VACUUM INTO) ----
export function createSnapshot(): { snap: DatabaseSync; cleanup: () => void } {
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  const tmp = path.join(BACKUP_DIR, `.snapshot-${Date.now()}-${crypto.randomBytes(4).toString('hex')}.db`);
  db.exec(`VACUUM INTO '${tmp.replace(/'/g, "''")}'`);
  const snap = new DatabaseSync(tmp, { readOnly: true });
  return { snap, cleanup: () => { try { snap.close(); } catch {} try { fs.unlinkSync(tmp); } catch {} } };
}

/** Create an encrypted backup file from the live DB. Returns file info + manifest. */
export function createBackupFromKey(key: Buffer, salt: Buffer): { fileName: string; filePath: string; size: number; manifest: any; createdAt: string } {
  const { snap, cleanup } = createSnapshot();
  let payload: any;
  try {
    payload = buildBackupPayload(snap);
  } finally {
    cleanup();
  }
  const fileBuf = encryptBackupPayload(payload, key, salt);
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const fileName = `homenotes-backup-${stamp}${BACKUP_EXT}`;
  const filePath = path.join(BACKUP_DIR, fileName);
  fs.writeFileSync(filePath, fileBuf, { mode: 0o600 });
  return { fileName, filePath, size: fileBuf.length, manifest: payload.manifest, createdAt: payload.createdAt };
}
export function createBackupFromPassphrase(passphrase: string): { fileName: string; filePath: string; size: number; manifest: any; createdAt: string } {
  const salt = crypto.randomBytes(16);
  return createBackupFromKey(deriveBackupKey(passphrase, salt), salt);
}

// ---- Restore ----
const AUTO_INCREMENT_TABLES = ['users', 'sessions', 'notebooks', 'notes', 'tags', 'note_versions', 'attachments', 'recovery_codes', 'totp_challenges', 'ai_chats', 'ai_messages', 'hl_servers', 'hl_incidents', 'hl_checklists', 'hl_checklist_items', 'note_templates'];
function resetSequences(target: DatabaseSync) {
  // sqlite_sequence has NO unique constraint on name, so ON CONFLICT is
  // invalid here — use UPDATE-then-INSERT instead.
  for (const t of AUTO_INCREMENT_TABLES) {
    const m = target.prepare(`SELECT MAX(id) AS m FROM ${t}`).get() as any;
    if (m?.m != null) {
      const upd = target.prepare('UPDATE sqlite_sequence SET seq=? WHERE name=?').run(m.m, t);
      if ((upd as any).changes === 0) target.prepare('INSERT INTO sqlite_sequence(name, seq) VALUES (?,?)').run(t, m.m);
    } else {
      target.prepare('DELETE FROM sqlite_sequence WHERE name=?').run(t);
    }
  }
}
function rebuildBacklinks(target: DatabaseSync) {
  target.prepare('DELETE FROM backlinks').run();
  const notes = target.prepare('SELECT id, user_id, content FROM notes').all() as any[];
  for (const n of notes) {
    const names = [...new Set([...String(n.content || '').matchAll(/\[\[([^\]]+)\]\]/g)].map((mm: any) => mm[1].trim()))];
    for (const name of names) {
      const t = target.prepare('SELECT id FROM notes WHERE title=? AND deleted_at IS NULL AND user_id=?').get(name, n.user_id) as any;
      if (t && t.id !== n.id) target.prepare('INSERT OR IGNORE INTO backlinks VALUES (?,?)').run(n.id, t.id);
    }
  }
}
/** Replace ALL data rows in `target` with the payload (one transaction).
 * Sessions are deliberately NOT restored: every user must log in again. */
export function restorePayloadIntoDb(target: DatabaseSync, payload: any): void {
  const v = verifyPayload(payload);
  if (!v.ok) throw new Error('backup verification failed: ' + v.errors.join('; '));
  const d = payload.data;
  target.exec('BEGIN');
  // Restore replaces interdependent tables in one transaction. Defer FK
  // checks until COMMIT so notes may reference attachments/parents that are
  // inserted later in the same restore, and old users may be removed before
  // all dependent rows are replaced.
  target.exec('PRAGMA defer_foreign_keys=ON');
  try {
    target.prepare('DELETE FROM sessions').run();
    target.prepare('DELETE FROM recovery_codes').run();
    target.prepare('DELETE FROM note_versions').run();
    target.prepare('DELETE FROM backlinks').run();
    target.prepare('DELETE FROM note_tags').run();
    target.prepare('DELETE FROM tags').run();
    target.prepare('DELETE FROM attachments').run();
    // Templates did not exist before schema 6: an old backup has no
    // templates key at all — leave the seeded templates alone instead of
    // wiping them. A schema-6 backup always carries the key (possibly an
    // empty array when the user deleted every template), and then the
    // table is replaced like every other table.
    if (d.templates !== undefined) {
      target.prepare('DELETE FROM note_templates').run();
    }
    target.prepare('DELETE FROM notes').run();
    target.prepare('DELETE FROM notebooks').run();
    target.prepare('DELETE FROM users').run();
    target.prepare('DELETE FROM ai_messages').run();
    target.prepare('DELETE FROM ai_chats').run();
    target.prepare('DELETE FROM hl_checklist_items').run();
    target.prepare('DELETE FROM hl_checklists').run();
    target.prepare('DELETE FROM hl_incidents').run();
    target.prepare('DELETE FROM hl_servers').run();
    target.prepare("DELETE FROM settings WHERE key NOT LIKE 'drive\\_%' ESCAPE '\\'").run();
    const ins = (table: string, cols: string[], rows: any[], defaults: Record<string, unknown> = {}) => {
      if (!rows?.length) return;
      const stmt = target.prepare(`INSERT INTO ${table} (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`);
      for (const r of rows) stmt.run(...cols.map((c) => r[c] ?? defaults[c] ?? null));
    };
    ins('users', ['id', 'username', 'email', 'password_hash', 'totp_secret', 'totp_pending_secret', 'totp_enabled', 'totp_last_step', 'created_at'], d.users);
    ins('notebooks', ['id', 'title', 'parent_id', 'user_id', 'created_at', 'updated_at'], d.notebooks);
    // New columns default safely for pre-schema-6 backups (rows without
    // them): nested-page fields are null, sort_order 0, properties '{}'.
    ins('notes', ['id', 'notebook_id', 'parent_note_id', 'title', 'content', 'icon', 'cover_attachment_id', 'sort_order', 'properties_json', 'is_pinned', 'is_favorite', 'deleted_at', 'user_id', 'revision', 'created_at', 'updated_at'], d.notes, { sort_order: 0, properties_json: '{}', revision: 1 });
    // Templates: only present in schema-6+ backups (see the conditional
    // DELETE above); ins() no-ops on undefined for old backups.
    ins('note_templates', ['id', 'title', 'icon', 'content', 'created_at'], d.templates);
    ins('tags', ['id', 'name'], d.tags);
    ins('note_tags', ['note_id', 'tag_id'], d.noteTags);
    ins('note_versions', ['id', 'note_id', 'title', 'content', 'created_at'], d.versions);
    ins('attachments', ['id', 'note_id', 'stored_name', 'original_name', 'mime', 'size', 'created_at'], d.attachments);
    ins('recovery_codes', ['id', 'user_id', 'code_hash', 'used', 'created_at'], d.recoveryCodes);
    ins('settings', ['key', 'value'], d.settings);
    // Phase E tables: old backups (schema < 5) have no such arrays — ins()
    // no-ops on empty input, so restores stay backward compatible.
    ins('ai_chats', ['id', 'user_id', 'title', 'created_at', 'updated_at'], d.aiChats || []);
    ins('ai_messages', ['id', 'chat_id', 'role', 'content', 'sources_json', 'created_at'], d.aiMessages || []);
    ins('hl_servers', ['id', 'name', 'role', 'host', 'port', 'ssh_user', 'identity_file', 'proxy_command', 'services', 'notes', 'created_at', 'updated_at'], d.hlServers || []);
    ins('hl_incidents', ['id', 'server_id', 'title', 'description', 'status', 'occurred_at', 'resolved_at', 'created_at'], d.hlIncidents || []);
    ins('hl_checklists', ['id', 'server_id', 'title', 'created_at'], d.hlChecklists || []);
    ins('hl_checklist_items', ['id', 'checklist_id', 'label', 'done', 'created_at'], d.hlChecklistItems || []);
    resetSequences(target);
    rebuildBacklinks(target);
    target.prepare("INSERT INTO notes_fts(notes_fts) VALUES('rebuild')").run();
    target.exec('COMMIT');
  } catch (e) {
    try { target.exec('ROLLBACK'); } catch {}
    throw e;
  }
}
/** Write attachment files from the payload into a staging dir (checksums verified). */
export function stageAttachments(payload: any, stageDir: string): void {
  fs.mkdirSync(stageDir, { recursive: true });
  for (const a of payload.data.attachments || []) {
    const bytes = Buffer.from(a.base64 || '', 'base64');
    if (sha256Hex(bytes) !== a.sha256) throw new Error(`attachment checksum mismatch (id ${a.id})`);
    fs.writeFileSync(path.join(stageDir, path.basename(a.stored_name)), bytes, { mode: 0o600 });
  }
}
/**
 * Replace the live attachment dir with staged files. Current files are kept
 * aside until the caller confirms; returns a rollback function.
 */
export function replaceAttachments(stageDir: string, attachDir: string): () => void {
  const aside = `${attachDir}.pre-restore-${Date.now()}`;
  fs.renameSync(attachDir, aside);
  try {
    fs.renameSync(stageDir, attachDir);
  } catch (e) {
    fs.renameSync(aside, attachDir);
    throw e;
  }
  let done = false;
  return () => {
    if (done) return;
    done = true;
    try { fs.rmSync(attachDir, { recursive: true, force: true }); } catch {}
    try { fs.renameSync(aside, attachDir); } catch {}
  };
}
/** Server-side restore (server running): stage files, swap attachments, then
 * replace DB rows. On DB failure the attachment swap is rolled back. */
export function restoreFromPayload(payload: any): void {
  const stageDir = path.join(BACKUP_DIR, `.restore-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`);
  stageAttachments(payload, stageDir);
  const rollbackAtt = replaceAttachments(stageDir, ATTACH_DIR);
  try {
    restorePayloadIntoDb(db, payload);
  } catch (e) {
    rollbackAtt();
    throw e;
  }
  // Success: drop the aside copy of the old attachments.
  try {
    const parent = path.dirname(ATTACH_DIR);
    for (const f of fs.readdirSync(parent)) {
      if (f.startsWith('attachments.pre-restore-')) fs.rmSync(path.join(parent, f), { recursive: true, force: true });
    }
  } catch {}
}
