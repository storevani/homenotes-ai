// One history row can represent a local file, a Drive file or both. A
// destination may expire only its own copy; keep the row until both are gone.
import fs from 'node:fs';
import path from 'node:path';
import { BACKUP_DIR, type createBackupFromKey } from './backup.js';
import { all, db, row } from './db.js';
import type { StorageProvider } from './drive.js';
import { getSetting, setSetting } from './totp.js';

type Artifact = ReturnType<typeof createBackupFromKey>;
type BackupRow = {
  id: number; file_name: string; storage: string; drive_file_id: string | null; status: string;
};
// IDs track insertion order even for timestamp ties or clock corrections.
const newest = 'ORDER BY id DESC';
const localPath = (b: BackupRow) => path.join(BACKUP_DIR, path.basename(b.file_name));

export class BackupError extends Error {
  constructor(public code: number, message: string) { super(message); }
}

// This app runs one server. Serialize manual/automatic writes and deletes;
// never hold a SQLite transaction open while awaiting a network operation.
let busy = false;
async function exclusive<T>(work: () => Promise<T>): Promise<T> {
  if (busy) throw new BackupError(409, 'Đang xử lý bản sao lưu khác. Vui lòng thử lại.');
  busy = true;
  try { return await work(); } finally { busy = false; }
}

function removeLocal(b: BackupRow) {
  // Missing files are already gone. Other errors must preserve the row so
  // that the next run can retry without forgetting a copy.
  fs.rmSync(localPath(b), { force: true });
  if (b.drive_file_id) db.prepare("UPDATE backups SET storage='drive' WHERE id=?").run(b.id);
  else db.prepare('DELETE FROM backups WHERE id=?').run(b.id);
}

function pruneLocal(keep: number) {
  let kept = 0, failed = false;
  for (const b of all<BackupRow>(`SELECT * FROM backups WHERE storage!='drive' ${newest}`)) {
    try {
      if (kept < keep && fs.statSync(localPath(b), { throwIfNoEntry: false })?.isFile()) {
        kept++;
        continue;
      }
      removeLocal(b);
    } catch { failed = true; }
  }
  setSetting('backup_retention_error', failed ? 'Chưa dọn được một số bản cũ trên máy chủ. Sẽ thử lại ở lần sao lưu sau.' : '');
}

async function removeDrive(b: BackupRow, provider: StorageProvider) {
  await provider.remove(b.drive_file_id!);
  if (b.storage === 'drive') db.prepare('DELETE FROM backups WHERE id=?').run(b.id);
  else db.prepare("UPDATE backups SET storage='local', drive_file_id=NULL, status='ok' WHERE id=?").run(b.id);
}

async function pruneDrive(provider: StorageProvider, keep: number) {
  let verified = 0, failed = false;
  for (const b of all<BackupRow>(`SELECT * FROM backups WHERE drive_file_id IS NOT NULL ${newest}`)) {
    // Old versions did not verify their uploads. Never count those or a
    // failed verification towards the minimum number of good newer copies.
    if (verified < keep) {
      if (b.status === 'drive_verified') verified++;
      continue;
    }
    try { await removeDrive(b, provider); }
    catch { failed = true; } // Keep ID and row, including Drive-only rows.
  }
  setSetting('drive_retention_error', failed ? 'Chưa dọn được một số bản cũ trên Drive. Sẽ thử lại sau lần tải lên được xác minh tiếp theo.' : '');
}

export function backupHealth() {
  return {
    lastRun: getSetting('backup_last_run') || null,
    lastOk: getSetting('backup_last_ok') || null, // Existing keys refer to the local artifact.
    lastError: getSetting('backup_last_error') || null,
    retentionError: getSetting('backup_retention_error') || null,
    drive: {
      lastRun: getSetting('drive_backup_last_run') || null,
      lastOk: getSetting('drive_backup_last_ok') || null,
      lastError: getSetting('drive_backup_last_error') || null,
      retentionError: getSetting('drive_retention_error') || null,
    },
  };
}

export function saveBackup(create: () => Artifact, provider: StorageProvider | null) {
  return exclusive(async () => {
    const keep = Math.max(3, parseInt(getSetting('backup_retention') || '7', 10) || 7);
    let rec: Artifact, id: number;
    try {
      rec = create();
      const saved = db.prepare("INSERT INTO backups (file_name, storage, size, counts_json, checksum) VALUES (?, 'local', ?, ?, ?)")
        .run(rec.fileName, rec.size, JSON.stringify(rec.manifest.counts), rec.manifest.payloadSha256);
      id = Number(saved.lastInsertRowid);
    } catch (e) {
      setSetting('backup_last_error', 'Không tạo được bản sao lưu trên máy chủ.');
      throw e;
    }
    setSetting('backup_last_run', rec.createdAt);
    setSetting('backup_last_ok', rec.createdAt);
    setSetting('backup_last_error', '');
    pruneLocal(keep);

    let driveFileId: string | null = null;
    let driveError: string | null = null;
    if (provider) {
      setSetting('drive_backup_last_run', new Date().toISOString());
      try {
        const bytes = fs.readFileSync(rec.filePath);
        const remoteId = await provider.upload(rec.fileName, bytes);
        if (!remoteId) throw new Error('Missing Drive ID');
        // Persist the ID before verification: a timeout must not orphan the file.
        db.prepare("UPDATE backups SET drive_file_id=?, storage='local+drive', status='drive_unverified' WHERE id=?").run(remoteId, id);
        const verified = provider.verifyUpload
          ? await provider.verifyUpload(remoteId, bytes)
          : (await provider.download(remoteId)).equals(bytes);
        if (!verified) throw new Error('Drive verification failed');
        db.prepare("UPDATE backups SET status='drive_verified' WHERE id=?").run(id);
        driveFileId = remoteId;
      } catch {
        // Do not persist provider responses or expose them through the API.
        driveError = 'Không tải lên hoặc xác minh được bản sao trên Drive. Các bản cũ trên Drive được giữ lại.';
      }
      setSetting('drive_backup_last_error', driveError || '');
      if (driveFileId) {
        setSetting('drive_backup_last_ok', new Date().toISOString());
        await pruneDrive(provider, keep);
      }
    }
    return { rec, id, driveFileId, driveError };
  });
}

export function deleteBackup(id: number, provider: StorageProvider | null) {
  return exclusive(async () => {
    const b = row<BackupRow>('SELECT * FROM backups WHERE id=?', id);
    if (!b) throw new BackupError(404, 'not found');
    const copies = all<BackupRow>('SELECT * FROM backups');
    if (copies.length <= 1) throw new BackupError(400, 'cannot delete the last remaining backup');
    if (b.storage !== 'drive' && !copies.some(x => x.id !== id && x.storage !== 'drive' && fs.existsSync(localPath(x)))) {
      throw new BackupError(400, 'Không thể xóa bản sao lưu cuối cùng trên máy chủ.');
    }
    if (b.drive_file_id) {
      if (!provider) throw new BackupError(409, 'Hãy kết nối lại Drive trước khi xóa bản này.');
      try { await removeDrive(b, provider); }
      catch { throw new BackupError(502, 'Chưa xóa được bản trên Drive. Hãy thử lại.'); }
    }
    if (b.storage !== 'drive') {
      try { removeLocal({ ...b, drive_file_id: null }); }
      catch { throw new BackupError(500, 'Chưa xóa được bản trên máy chủ. Hãy thử lại.'); }
    }
  });
}
