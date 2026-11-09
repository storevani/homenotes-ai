// CLI restore for a dead server (Phase D).
// Usage:
//   npm run restore -- <backup.hnbak> --data-dir <dir> [--dry-run] [--force]
//   node scripts/restore-backup.mjs <backup.hnbak> --data-dir ./data [--dry-run] [--force]
//
// - The backup passphrase is read from an interactive hidden prompt, or from
//   the HN_BACKUP_PASSPHRASE environment variable (less safe: it stays in
//   the shell environment; prefer the prompt). It is NEVER printed or logged.
// - --dry-run only decrypts and verifies checksums; nothing is written.
// - Without --force, you must type RESTORE to confirm (current data is
//   replaced and all sessions are revoked).
// - Rollback: the backup is restored into a TEMP database first and verified
//   there. Only then are files swapped into place, with safety copies
//   (homenotes.db.pre-restore-<ts>, attachments.pre-restore-<ts>) kept next
//   to the live data. If verification or the swap fails, the live data is
//   left untouched (or restored from the safety copies).
// - Requires a build first: `npm run build` (this script imports the
//   compiled backup engine from dist-server).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const fileArg = args.find((a) => !a.startsWith('--'));
const getOpt = (name) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : null;
};
const dryRun = args.includes('--dry-run');
const force = args.includes('--force');
const dataDir = path.resolve(getOpt('--data-dir') || process.env.DATA_DIR || path.join(process.cwd(), 'data'));
const dbPath = path.resolve(process.env.DB_PATH || path.join(dataDir, 'homenotes.db'));
const attachDir = path.join(dataDir, 'attachments');

function fail(msg) { console.error(`restore: ${msg}`); process.exit(1); }
async function promptHidden(question) {
  if (!process.stdin.isTTY) {
    // Piped stdin (e.g. `echo pass | ...`): read one line, no echo control.
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    const line = await new Promise((res) => rl.question(question, (a) => { rl.close(); res(a); }));
    return line;
  }
  return new Promise((resolve) => {
    process.stdout.write(question);
    const stdin = process.stdin;
    stdin.setRawMode(true);
    stdin.resume();
    let input = '';
    const cleanup = () => { stdin.setRawMode(false); stdin.pause(); stdin.removeListener('data', onData); };
    const onData = (ch) => {
      const s = ch.toString('utf8');
      if (s === '\r' || s === '\n' || s === '\u0004') { cleanup(); process.stdout.write('\n'); resolve(input); }
      else if (s === '\u0003') { cleanup(); process.exit(130); }
      else if (s === '\u007f') { input = input.slice(0, -1); }
      else input += s;
    };
    stdin.on('data', onData);
  });
}
async function promptLine(question) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const line = await new Promise((res) => rl.question(question, (a) => { rl.close(); res(a); }));
  return line;
}

if (!fileArg) fail('usage: restore-backup.mjs <backup.hnbak> --data-dir <dir> [--dry-run] [--force]');
const backupPath = path.resolve(fileArg);
if (!fs.existsSync(backupPath)) fail(`backup file not found: ${backupPath}`);

const distBackup = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist-server', 'src', 'backup.js');
if (!fs.existsSync(distBackup)) fail('dist-server not built — run `npm run build` first');

// The temp dir + DATA_DIR must be set BEFORE the first import of the backup
// engine: db.js opens its database at import time, and a second import
// returns the cached module (wrong database).
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hn-restore-'));
process.env.DATA_DIR = tmpDir;
const backup = await import(distBackup);

const passphrase = process.env.HN_BACKUP_PASSPHRASE || (await promptHidden('Backup passphrase: '));
if (!passphrase || passphrase.length < 8) fail('passphrase required (at least 8 characters)');

// 1. Decrypt + verify (nothing is written yet).
const buf = fs.readFileSync(backupPath);
let payload;
try {
  payload = backup.decryptBackupFile(buf, passphrase);
} catch (e) {
  fail(`cannot decrypt backup: ${e.message}`);
}
const v = backup.verifyPayload(payload);
if (!v.ok) fail('backup verification failed: ' + v.errors.join('; '));
const fingerprint = backup.datasetFingerprint(payload);
console.log('Backup verified OK');
console.log(`  created:   ${payload.createdAt} (app ${payload.appVersion}, schema ${payload.schemaVersion})`);
console.log(`  counts:    ${JSON.stringify(payload.manifest.counts)}`);
console.log(`  fingerprint: ${fingerprint}`);
if (dryRun) { console.log('Dry run: nothing written.'); process.exit(0); }

if (!force) {
  console.log(`\nWARNING: restore will REPLACE all data in ${dataDir}`);
  console.log('All sessions will be revoked; every user must log in again (2FA stays enabled).');
  const ans = await promptLine('Type RESTORE to confirm: ');
  if (ans.trim() !== 'RESTORE') fail('aborted by user');
}

// 2. Restore into the TEMP database (fresh schema, created at import
// above), verify there, then swap.
const safetyStamp = new Date().toISOString().replace(/[:.]/g, '-');
let swapped = false;
try {
  // Keep TOTP plaintext only inside the temporary restore DB. The first
  // server start against the destination encrypts it with that host's key.
  backup.restoreFromPayload(payload, { encryptTotpSecrets: false });
  // Verify the temp DB by reopening it read-only and re-checking counts.
  const { DatabaseSync } = await import('node:sqlite');
  const check = new DatabaseSync(path.join(tmpDir, 'homenotes.db'), { readOnly: true });
  try {
    const counts = {};
    for (const [table, key] of [['users', 'users'], ['notebooks', 'notebooks'], ['notes', 'notes'], ['note_versions', 'versions'], ['attachments', 'attachments']]) {
      counts[key] = check.prepare(`SELECT COUNT(*) n FROM ${table}`).get().n;
    }
    for (const [k, want] of Object.entries(payload.manifest.counts)) {
      if (k in counts && counts[k] !== want) throw new Error(`temp DB count mismatch for ${k}: ${counts[k]} vs ${want}`);
    }
    console.log(`Temp DB verified: ${JSON.stringify(counts)}`);
  } finally {
    check.close();
  }
  // Checkpoint + close the temp DB so the file is self-contained.
  const tmpDb = (await import(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist-server', 'src', 'db.js'))).db;
  tmpDb.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  tmpDb.close();
  for (const suffix of ['-wal', '-shm']) { try { fs.unlinkSync(path.join(tmpDir, 'homenotes.db') + suffix); } catch {} }

  // 3. Swap into place, keeping safety copies. (Copy, not rename: the temp
  // dir may live on a different filesystem than the data dir.)
  const liveDbBackup = `${dbPath}.pre-restore-${safetyStamp}`;
  const liveAttBackup = `${attachDir}.pre-restore-${safetyStamp}`;
  fs.mkdirSync(dataDir, { recursive: true });
  if (fs.existsSync(dbPath)) fs.copyFileSync(dbPath, liveDbBackup);
  try {
    fs.copyFileSync(path.join(tmpDir, 'homenotes.db'), dbPath);
  } catch (e) {
    if (fs.existsSync(liveDbBackup)) fs.copyFileSync(liveDbBackup, dbPath);
    throw e;
  }
  swapped = true;
  const tmpAtt = path.join(tmpDir, 'attachments');
  if (fs.existsSync(attachDir)) fs.renameSync(attachDir, liveAttBackup);
  try {
    fs.cpSync(tmpAtt, attachDir, { recursive: true });
  } catch (e) {
    try { fs.rmSync(attachDir, { recursive: true, force: true }); } catch {}
    fs.renameSync(liveAttBackup, attachDir);
    if (fs.existsSync(liveDbBackup)) fs.copyFileSync(liveDbBackup, dbPath);
    throw e;
  }
  console.log('\nRestore complete.');
  console.log(`  data dir:  ${dataDir}`);
  console.log(`  safety copies (keep until you are sure): ${liveDbBackup}`);
  if (fs.existsSync(liveAttBackup)) console.log(`  safety copy: ${liveAttBackup}`);
  console.log('  All sessions were revoked. Start the server and log in again (2FA still applies).');
} catch (e) {
  fail(`restore failed: ${e.message}${swapped ? ' (files were swapped; check the .pre-restore safety copies)' : ' (live data untouched)'}`);
} finally {
  try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
}
