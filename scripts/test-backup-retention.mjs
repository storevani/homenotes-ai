// Disposable DB + synthetic files only. No server, OAuth or real Drive endpoint.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hn-backup-retention-'));
process.env.DATA_DIR = tmp;
process.env.DB_PATH = path.join(tmp, 'history.db');
process.env.HOMENOTES_SERVER_KEY = randomBytes(32).toString('hex');
const { db } = await import('../dist-server/src/db.js');
try {
  const { BACKUP_DIR } = await import('../dist-server/src/backup.js');
  const { FakeDriveProvider } = await import('../dist-server/src/drive.js');
  const { backupHealth, saveBackup, deleteBackup } = await import('../dist-server/src/backup-history.js');
  const { setSetting } = await import('../dist-server/src/totp.js');
  setSetting('backup_retention', '3');
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  // Force timestamp ties so the ordering must also use the monotonically increasing ID.
  db.exec("CREATE TRIGGER equal_time AFTER INSERT ON backups BEGIN UPDATE backups SET created_at='2026-01-01 00:00:00' WHERE id=new.id; END");
  const drive = new FakeDriveProvider();
  const upload = drive.upload.bind(drive), download = drive.download.bind(drive), remove = drive.remove.bind(drive);
  const removed = [];
  let offline = false, corrupt = false, failDelete = false;
  drive.upload = async (...args) => {
    if (offline) throw new Error('private provider response');
    return upload(...args);
  };
  drive.download = async id => corrupt ? Buffer.from('unexpected data') : download(id);
  drive.remove = async id => {
    if (failDelete) throw new Error('delete unavailable');
    removed.push(id);
    return remove(id);
  };
  let seq = 0;
  function create() {
    const fileName = 'fixture-' + (++seq) + '.hnbak';
    const filePath = path.join(BACKUP_DIR, fileName);
    const data = Buffer.from('synthetic-' + seq);
    fs.writeFileSync(filePath, data);
    return { fileName, filePath, size: data.length, createdAt: new Date(2026, 0, seq).toISOString(), manifest: { counts: {}, payloadSha256: 'fixture' } };
  }
  const history = () => db.prepare('SELECT * FROM backups ORDER BY id').all();
  const localIds = () => history().filter(b => b.storage !== 'drive').map(b => b.id);
  const remoteIds = () => history().filter(b => b.drive_file_id).map(b => b.id);
  const run = () => saveBackup(create, drive);
  const first = await run();
  await run();
  await run();
  const lastVerified = backupHealth().drive.lastOk;
  assert.ok(lastVerified);
  offline = true;
  for (let i = 0; i < 4; i++) {
    const result = await run();
    assert.equal(result.driveFileId, null);
    assert.ok(result.driveError && !result.driveError.includes('private provider response'));
    assert.equal(backupHealth().lastOk, result.rec.createdAt);
    assert.equal(backupHealth().lastError, null);
    assert.equal(backupHealth().drive.lastError, result.driveError);
    assert.equal(backupHealth().drive.lastOk, lastVerified);
  }
  assert.deepEqual(localIds(), [5, 6, 7]);
  assert.equal(fs.readdirSync(BACKUP_DIR).length, 3);
  assert.deepEqual(remoteIds(), [1, 2, 3]);
  assert.equal((await download(first.driveFileId)).toString(), 'synthetic-1');
  await saveBackup(create, null); // Disconnected: local rotation must not drop Drive IDs.
  assert.deepEqual(remoteIds(), [1, 2, 3]);
  await assert.rejects(deleteBackup(first.id, null), { code: 409 });
  offline = false;
  corrupt = true;
  assert.ok((await run()).driveError);
  assert.equal(history().at(-1).status, 'drive_unverified');
  assert.deepEqual(removed, []);
  assert.equal(backupHealth().drive.lastOk, lastVerified);
  corrupt = false;
  failDelete = true;
  await run();
  assert.equal(backupHealth().drive.lastError, null);
  assert.ok(backupHealth().drive.retentionError);
  assert.deepEqual(remoteIds(), [1, 2, 3, 9, 10]);
  await assert.rejects(deleteBackup(first.id, drive), { code: 502 });
  assert.equal(history()[0].drive_file_id, first.driveFileId);
  failDelete = false;
  await run();
  assert.equal(backupHealth().drive.retentionError, null);
  assert.deepEqual(remoteIds(), [3, 9, 10, 11], 'unverified upload must not displace a good copy');
  assert.ok(removed.includes(first.driveFileId), 'failed delete retries after verified upload');
  await run();
  assert.deepEqual(remoteIds(), [10, 11, 12]);
  assert.deepEqual(localIds(), [10, 11, 12]);
  assert.equal((await drive.list()).length, 3);

  // Explicit delete failures must also leave the local file and Drive ID retryable.
  const latest = history().at(-1);
  failDelete = true;
  await assert.rejects(deleteBackup(latest.id, drive), { code: 502 });
  assert.ok(fs.existsSync(path.join(BACKUP_DIR, latest.file_name)));
  assert.equal(history().at(-1).drive_file_id, latest.drive_file_id);
  failDelete = false;
  await deleteBackup(latest.id, drive);
  assert.equal(fs.existsSync(path.join(BACKUP_DIR, latest.file_name)), false);
  assert.deepEqual(remoteIds(), [10, 11]);
  const localOk = backupHealth().lastOk;
  await assert.rejects(saveBackup(() => { throw new Error('disk full'); }, drive));
  assert.equal(backupHealth().lastOk, localOk);
  assert.ok(backupHealth().lastError);
  assert.equal(backupHealth().drive.lastError, null);
  console.log('BACKUP RETENTION PASS');
} finally {
  db.close();
  fs.rmSync(tmp, { recursive: true, force: true });
}
