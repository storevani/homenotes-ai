# Backup & Restore — HomeNotes AI (Phase D, v0.6.0)

> Đã triển khai trên branch `feature/phase-d-backup` (commit LOCAL, CHƯA
> push, CHƯA merge, CHƯA deploy docker220). Chi tiết test: xem
> `docs/TEST-REPORT-phase-d.md`.

## Đã làm ở Phase D
- **Snapshot nhất quán:** `VACUUM INTO` file tạm rồi export từ snapshot
  (`DatabaseSync.backup()` là `undefined` trên Node 24.22 nên không dùng
  được backup API). Gồm users, notebooks, notes, tags, note_tags,
  versions, attachments (cả bytes file), recovery codes, settings (trừ
  key `drive_*`). Sessions KHÔNG restore — sau restore toàn bộ session bị
  vô hiệu, user phải đăng nhập lại (quyết định bảo mật có chủ ý).
- **Mã hóa:** AES-256-GCM + scrypt KDF (N=32768, r=8, p=1, `maxmem` 64 MiB).
  File `.hnbak`: `[magic "HNB1"][4-byte BE header length][header JSON]
  [ciphertext][16-byte GCM tag]`. Header plaintext tối thiểu: format
  version, app version, created_at, KDF params, salt, IV. Manifest gồm
  schema version, số lượng từng loại, SHA-256 từng note và từng file đính
  kèm, SHA-256 toàn bộ payload. Verify recompute checksum trước restore.
- **Khóa:** suy ra từ passphrase user nhập hoặc recovery key do hệ thống
  sinh (8 nhóm × 4 ký tự, hiển thị MỘT LẦN). Passphrase/khóa KHÔNG bao giờ
  hardcode, log, lưu DB hay commit. Mất passphrase thì không khôi phục
  được backup — không có đường vòng.
- **Khóa server (at-rest):** env `HOMENOTES_SERVER_KEY` (32 byte hex)
  hoặc file `DATA_DIR/.server-key` tự sinh (0600). Mã hóa khóa auto-backup
  đã lưu và token Drive.
- **Schema:** migration 004 — bảng `backups` (history) mới + seed key
  settings (`backup_schedule`, `backup_custom_minutes`,
  `backup_retention`). `user_version` 3 → 4. Không mất dữ liệu cũ khi
  migrate (đã test trên DB v0.5 thật).
- **UI Settings → Backup & Restore:** trạng thái Drive, lần backup thành
  công, lịch tự động; Backup Now (passphrase hoặc recovery key, lưu vào
  `DATA_DIR/backups` + tải file về); lịch auto-backup (6h/daily/weekly/
  custom 15–43200 phút, scheduler chạy trong tiến trình server, sau
  restart tự lên lịch lại và chạy bù nếu lỡ lịch sau ~60 giây); lịch sử
  backup (Download / Verify / Restore / Delete); last successful +
  failure notices (toast + history). Restore có modal xác nhận cảnh báo
  dữ liệu hiện tại sẽ bị thay thế; restore vào DB tạm, verify xong mới
  swap, thất bại thì giữ nguyên DB cũ.
- **Retention:** mặc định giữ 7 bản, tối thiểu giữ 3 bản, KHÔNG BAO GIỜ
  tự xóa hết; chỉ xóa bản cũ nhất vượt retention. Xóa tay từ chối xóa bản
  cuối cùng còn lại.
- **Google Drive:** interface `StorageProvider` + `LocalProvider` +
  `GoogleDriveProvider` (OAuth2, scope least-privilege `drive.file`,
  thư mục "HomeNotes AI Backups"). Code đầy đủ nhưng CHƯA test với tài
  khoản Google thật (không gọi Drive API thật trong test — dùng fake
  adapter). UI chỉ hiển thị "Chưa kết nối" + hướng dẫn credential cần
  (OAuth client ID/secret) khi Robert phê duyệt.
- **CLI restore:** `scripts/restore-backup.mjs` + npm script `restore`,
  chạy độc lập không cần server: đọc file + passphrase (prompt ẩn qua
  stdin hoặc env `HN_BACKUP_PASSPHRASE`), giải mã, verify checksum,
  restore vào thư mục tạm rồi swap; cờ `--dry-run` (chỉ verify, không
  ghi) và `--force` (ghi đè sau xác nhận gõ RESTORE). Thất bại thì giữ
  nguyên DB cũ + bản sao an toàn (`homenotes.db.pre-restore-<ts>`).

## Giới hạn còn tồn tại
- Drive chưa test thật (xem trên). Token OAuth KHÔNG nằm trong backup —
  sau restore phải kết nối Drive lại.
- TOTP secret vẫn lưu chưa mã hóa trong SQLite — backup mã hóa chỉ bảo vệ
  FILE backup lúc xuất, không mã hóa secret tại chỗ trong DB đang chạy.
- Export thủ công JSON/ZIP (Phase B) vẫn KHÔNG mã hóa — không thay thế
  disaster recovery; dùng backup `.hnbak` cho mục đích đó.
- Snapshot volume Docker (`homenotes-data`) trước thay đổi lớn vẫn là
  biện pháp bổ sung hữu ích.
