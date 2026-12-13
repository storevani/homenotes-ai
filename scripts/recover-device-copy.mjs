// Offline recovery only. No application runtime, credentials, or network.
// Keep the original JSON for metadata, exact titles and future recovery.
import fs from 'node:fs';
import path from 'node:path';

const MiB = 1024 * 1024;
const maxInput = 128 * MiB;
const maxFiles = 50000;

function check(valid, message = 'Tệp bản sao không hợp lệ.') {
  if (!valid) throw new Error(message);
}
function loadArchive(filename) {
  const fd = fs.openSync(filename, 'r');
  try {
    const stat = fs.fstatSync(fd);
    check(stat.isFile() && stat.size > 0 && stat.size <= maxInput, 'Chỉ nhận tệp JSON từ 1 byte đến 128 MiB.');
    const bytes = Buffer.alloc(stat.size);
    let offset = 0;
    while (offset < bytes.length) {
      const count = fs.readSync(fd, bytes, offset, bytes.length - offset);
      check(count > 0);
      offset += count;
    }
    check(fs.fstatSync(fd).size === stat.size);
    try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
    catch { throw new Error('Không đọc được JSON UTF-8.'); }
  } finally { fs.closeSync(fd); }
}

function plan(archive) {
  check(archive?.format === 'homenotes-device-v1', 'Không hỗ trợ định dạng này. Không dùng tệp .hnbak ở đây.');
  const { notes, drafts, backups, activeEdit, savedAt, draftsIncomplete } = archive;
  check(typeof savedAt === 'string' && Number.isFinite(Date.parse(savedAt)) && typeof draftsIncomplete === 'boolean');
  check(Array.isArray(notes) && Array.isArray(drafts) && Array.isArray(backups));
  check(notes.length + drafts.length + backups.length + Number(activeEdit !== undefined) <= maxFiles,
    'Vượt giới hạn 50.000 tệp mỗi lần chuyển đổi.');
  const records = [];
  const seen = new Set();
  let part = 1, partBytes = 0, partNotes = 0;
  function add(row, group) {
    const id = group ? row?.noteId : row?.id;
    check(Number.isSafeInteger(id) && id > 0 && typeof row.title === 'string' && typeof row.content === 'string');
    check(row.title.length <= 4096 && row.content.isWellFormed());
    if (!group) {
      check(!seen.has(id), 'Trùng mã ghi chú. Giữ tệp gốc để kiểm tra.');
      seen.add(id);
      check(row.deleted_at === null || (typeof row.deleted_at === 'string' && row.deleted_at.length > 0));
      const bytes = Buffer.byteLength(row.content);
      if (row.deleted_at !== null) group = 'trash';
      else if (bytes > 5 * MiB || row.content.includes('\0')) group = 'manual';
      else {
        // Leave room below the app's limits of 1,000 files / 95 MiB.
        if (partNotes >= 500 || partBytes + bytes > 64 * MiB) {
          part++; partBytes = 0; partNotes = 0;
        }
        partNotes++; partBytes += bytes;
        group = 'notes-' + String(part).padStart(4, '0');
      }
    }
    // A numeric prefix prevents reserved filenames and separates all drafts
    // even when two titles and note IDs coincide. No input controls a path.
    const label = Array.from(row.title.normalize('NFC').replace(/[^\p{L}\p{M}\p{N} _-]+/gu, ' '))
      .slice(0, 40).join('').trim() || 'Untitled';
    const filename = String(records.length + 1).padStart(5, '0') + '-' + id + '-' + label + '.md';
    records.push({ group, filename, content: row.content });
  }
  for (const note of notes) add(note);
  for (const draft of drafts) add(draft, 'drafts-queued');
  for (const backup of backups) add(backup, 'drafts-local');
  if (activeEdit !== undefined) add(activeEdit, 'drafts-editor');
  return records;
}

function recover(source, target) {
  const archive = loadArchive(source);
  const records = plan(archive); // Validate everything before creating output.
  const destination = path.resolve(target);
  // No recursive mkdir: an existing directory or symlink must never be reused.
  fs.mkdirSync(destination, { mode: 0o700 });
  const counts = new Map();
  const options = { encoding: 'utf8', flag: 'wx', mode: 0o600 };
  for (const { group, filename, content } of records) {
    const dir = path.join(destination, group);
    if (!counts.has(group)) fs.mkdirSync(dir, { mode: 0o700 });
    fs.writeFileSync(path.join(dir, filename), content, options);
    counts.set(group, (counts.get(group) || 0) + 1);
  }
  const report = [
    'Đã ghi ' + records.length + ' tệp. Giữ lại JSON gốc.',
    ...Array.from(counts, ([group, count]) => group + ': ' + count),
    'Chỉ nhập từng thư mục notes-… vào HomeNotes, mỗi thư mục một lần.',
    'Xem riêng trash, drafts-… và manual. Không có tệp đính kèm.',
    ...(archive.draftsIncomplete ? ['Cảnh báo: thiết bị không đọc đủ mọi bản nháp khi xuất.'] : []),
  ].join('\n') + '\n';
  fs.writeFileSync(path.join(destination, 'COMPLETE.txt'), report, options);
  process.stdout.write(report);
}

try {
  check(process.argv.length === 4, 'Cách dùng: node scripts/recover-device-copy.mjs bản-sao.json thư-mục-mới');
  recover(process.argv[2], process.argv[3]);
} catch (error) {
  const message = error.code === 'EEXIST' ? 'Đích đã tồn tại. Chọn thư mục mới.' : error.message;
  console.error('Không hoàn tất: ' + message);
  process.exitCode = 1;
}
