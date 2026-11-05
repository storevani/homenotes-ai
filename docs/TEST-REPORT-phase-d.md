# TEST REPORT — Phase D: Encrypted Backup Engine (v0.6.0)

> Branch: `feature/phase-d-backup` (commit LOCAL, CHƯA push, CHƯA merge,
> CHƯA deploy). Tất cả test chạy trên Muse VM ngày 2026-11-05, trên DB tạm
> trong `/tmp` — KHÔNG dùng server test cổng 3000 / DB thật của Robert.
> Không passphrase, recovery key hay mật khẩu test nào được ghi trong
> báo cáo này (chúng chỉ nằm trong script test tạm ở `/tmp`, không commit).

## 1. Thiết kế mã hóa

- **Thuật toán:** AES-256-GCM qua `node:crypto` (thư viện chuẩn, không thêm
  dependency lạ). Mỗi backup dùng IV ngẫu nhiên 12 byte; GCM tag 16 byte
  đính cuối file — sai 1 bit là giải mã thất bại, không cho dữ liệu nửa vời.
- **KDF:** scrypt(passphrase, salt 16 byte ngẫu nhiên, N=32768, r=8, p=1,
  32 byte). Lưu ý kỹ thuật: N=32768 cần ~33.5 MiB nên phải truyền
  `maxmem: 64 MiB` — Node mặc định giới hạn 32 MiB và sẽ lỗi
  "Invalid scrypt params" nếu thiếu (đã gặp và sửa trong lúc test).
- **Định dạng file `.hnbak`:** `[magic "HNB1"][4-byte BE header length]
  [header JSON][ciphertext][16-byte GCM tag]`. Header là plaintext tối
  thiểu: format version, app version, created_at, KDF params, salt, IV.
  Payload mã hóa chứa manifest + toàn bộ dữ liệu.
- **Manifest:** schema version (`user_version`), số lượng users /
  notebooks / notes / tags / noteTags / versions / attachments /
  recoveryCodes, SHA-256 từng note (`id|title|content|updated_at`),
  SHA-256 từng file đính kèm, SHA-256 toàn bộ payload. Verify recompute
  toàn bộ checksum trước khi restore.
- **Snapshot nhất quán:** `VACUUM INTO` file tạm rồi export từ snapshot
  (đã kiểm tra: `DatabaseSync.backup()` là `undefined` trên Node 24.22
  nên backup API không khả dụng — VACUUM INTO là lựa chọn có tài liệu).
- **Phạm vi dữ liệu:** users (password hash, TOTP secret, recovery-code
  hash — để sau restore vẫn đăng nhập được, 2FA còn nguyên), notebooks,
  notes, tags, note_tags, versions, attachments (cả bytes file, base64 +
  sha256), recovery codes, settings TRỪ các key `drive_*`.
  **Sessions KHÔNG restore** — sau restore toàn bộ session bị vô hiệu,
  user phải đăng nhập lại (quyết định bảo mật có chủ ý).
- **Recovery key:** do hệ thống sinh, 8 nhóm × 4 ký tự từ bảng chữ cái
  không gây nhầm lẫn, hiển thị MỘT LẦN duy nhất, user tự lưu ngoài server.
- **Khóa server (at-rest):** env `HOMENOTES_SERVER_KEY` (32 byte hex)
  hoặc file `DATA_DIR/.server-key` tự sinh (0600). Dùng để mã hóa khóa
  auto-backup đã lưu và token Drive. Token OAuth KHÔNG nằm trong backup —
  sau restore phải kết nối Drive lại.
- **Schema:** migration 004 là schema change duy nhất của phase: bảng
  `backups` (history) mới + seed các key settings (`backup_schedule`,
  `backup_custom_minutes`, `backup_retention`). Bảng `settings` đã có
  từ migration 002. `user_version` 3 → 4.

## 2. Google Drive — đã xong code, CHƯA test thật

- Đã xong: interface `StorageProvider` + `LocalProvider` +
  `FakeDriveProvider` (chỉ dùng trong test) + `GoogleDriveProvider`
  (fetch-based OAuth2, scope least-privilege `drive.file` — chỉ file do
  app tạo, thư mục "HomeNotes AI Backups", multipart upload, refresh
  token, list/download/delete). UI hiển thị trạng thái "Chưa kết nối" +
  hướng dẫn credential cần (OAuth client ID/secret) khi Robert phê duyệt.
- CHƯA làm: kết nối tài khoản Google thật, gọi Drive API thật. Không ai
  được hỏi Robert lấy Google Drive access trong phase này. Khi Robert
  phê duyệt sẽ cần: OAuth client ID + client secret (tạo trong Google
  Cloud Console, app chưa verified thì chỉ tài khoản test mới đăng nhập
  được), rồi chạy flow kết nối trong UI Settings → Backup & Restore.

## 3. Kết quả test restore thật (bắt buộc)

Server test A cổng 3005 (`DATA_DIR=/tmp/hn-phase-d-a`), server B cổng
3006 (`DATA_DIR=/tmp/hn-phase-d-b`, restore bằng CLI). Dữ liệu mẫu trên A:
user `admin` có 2FA đang bật, 2 notebooks, 4 notes, 4 tags, 2 versions,
3 attachments (png + txt + pdf), 10 recovery codes.

### API test — 52/52 checks PASS (`/tmp/hn-phase-d-test/api.mjs`)
- Setup, tạo dữ liệu mẫu, backup create/verify (đúng passphrase OK, sai
  bị từ chối), fingerprint khớp.
- API restore: sai passphrase bị từ chối, dữ liệu còn nguyên; đúng
  passphrase → session bị thu hồi (401), đăng nhập lại cần 2FA, mã TOTP
  hoạt động, checksum note giống hệt, bytes attachment còn nguyên,
  recovery code tạo trước backup vẫn đăng nhập được.
- Auto key setup, schedule custom 15 phút, retention < 3 bị từ chối,
  retention giữ đúng 3 bản sau khi tạo thêm 4 bản, xóa hàng loạt vẫn giữ
  lại bản cuối cùng.
- Drive status: chưa kết nối; auth-url không client bị từ chối; auth-url
  trả URL OAuth Google với scope `drive.file`; disconnect OK.
- Manifest của backup test: users 1, notebooks 2, notes 4, tags 4,
  noteTags 4, versions 2, attachments 3, recoveryCodes 10.

### CLI restore test — 18/18 checks PASS (`/tmp/hn-phase-d-test/cli-restore.mjs`)
- `--dry-run` chỉ verify, không ghi gì; sai passphrase thất bại, không
  ghi gì; restore đúng hoàn tất.
- Server B khỏe trên 0.6.0; đăng nhập trên B cần 2FA, mã TOTP hoạt động.
- Số lượng giống hệt A → B: 4 notes, 2 notebooks, 4 tags, 2 versions,
  3 attachments. Checksum note giống 100%. Attachment txt bytes nguyên vẹn.
- Backup mới tạo trên B có cùng fingerprint với A:
  `542cfd2e44c56cb598018f06d1b41e82dbd7e76c187153bcee4091bc1f6d833a`.
- Session cookie của A không dùng được trên B đã restore.

### Migration test — PASS
- DB v0.5 thật (build từ worktree `feature/phase-a-b`, seed 2 notes /
  1 version / 1 notebook, checkpoint WAL trước khi copy) chạy trên 0.6.0:
  `user_version` 3 → 4, dữ liệu còn nguyên, đăng nhập được.
- Bài học ghi lại: kill server rồi xóa file WAL sẽ mất dữ liệu chưa
  checkpoint — phải `PRAGMA wal_checkpoint(TRUNCATE)` trước khi copy DB.

### Scheduler + FakeDrive — PASS
- Đặt `backup_last_run` lùi 2 giờ, restart server: sau ~60 giây catch-up
  có backup mới (1 → 2), `last_ok` cập nhật, không lỗi.
- FakeDriveProvider roundtrip upload/list/download/remove PASS.

### Smoke + Phase C (hồi quy trên v0.6.0) — PASS
- `scripts/smoke.mjs` PASS trên DB mới (cổng 3009).
- `scripts/test-phase-c.mjs` PASS (PHASE-C TESTS PASS, cổng 3101) —
  2FA/recovery codes/rate limit không bị Phase D làm hỏng.

### Playwright UI test — 18/18 checks PASS (`/tmp/hn-phase-d-test/ui.mjs`)
- Login qua UI với 2FA OK; panel Backup & Restore mở được; Drive hiển
  thị "Chưa kết nối"; history render; recovery key hiển thị 1 lần;
  Backup Now tạo `.hnbak` + link tải; verify qua UI báo "Backup hợp lệ
  — checksum khớp."; lưu schedule daily OK.
- Restore qua UI: app quay về màn hình login (session bị thu hồi);
  đăng nhập lại bằng 2FA, note trước restore vẫn còn trong list.
- Dark mode render OK; mobile 390: không tràn ngang (panel + list),
  header 56px; không tràn ngang ở 360/768/1024 (login view).
- Không page error (401 của `/api/me` trước login là hành vi có chủ ý
  từ v0.3, đã loại khỏi danh sách lỗi của test).

## 4. Bug tìm thấy trong lúc test (đã sửa)

1. **scrypt maxmem** — N=32768 vượt giới hạn mặc định 32 MiB của Node;
   sửa bằng `maxmem: 64*1024*1024` (`server/src/backup.ts`).
2. **`sqlite_sequence` không có UNIQUE** — `ON CONFLICT` thất bại trong
   `resetSequences`; sửa bằng UPDATE rồi INSERT nếu chưa có
   (`server/src/backup.ts`).
3. **CLI import sớm** — CLI import `backup.js` trước khi đặt `DATA_DIR`
   nên `db.js` mở nhầm DB (module cache); sửa bằng cách tạo thư mục tạm
   và đặt `process.env.DATA_DIR` TRƯỚC import đầu tiên
   (`scripts/restore-backup.mjs`).
4. **Nested modal double-close (bug thật, nghiêm trọng)** — sau khi verify
   thành công, đóng modal Verify (nút X hoặc "Đóng") làm cả panel
   Backup & Restore biến mất và toàn bộ app trắng trang. Nguyên nhân:
   `verifyFor.created_at` không có `?.` trong khối kết quả verify; khi
   `setVerifyFor(null)` thì React vẫn evaluate children của Modal (dù
   `open=false` trả null), `verifyResult` còn set trong khi `verifyFor`
   đã null → throw → app unmount (không có error boundary). Sửa:
   guard `verifyFor?.created_at` + clear `verifyResult` khi đóng modal
   (`client/src/components/BackupPanel.tsx`).
5. **ErrorBoundary** — thêm boundary tối thiểu ở `client/src/main.tsx`:
   lỗi render sau này hiện màn hình khôi phục + nút tải lại, không trắng
   trang.
6. **`fmtDateTime` với chuỗi ISO** — hàm cộng thêm `'Z'` vào chuỗi ISO
   đã có `'Z'` nên ra Invalid Date và hiển thị ISO thô ở card "Lần backup
   thành công". Sửa để nhận cả datetime SQLite lẫn ISO
   (`client/src/lib/types.ts`).

## 5. Giới hạn đã biết (không tuyên bố xong)

- Drive CHƯA test với tài khoản Google thật (xem mục 2).
- TOTP secret vẫn lưu chưa mã hóa trong SQLite — backup mã hóa chỉ bảo
  vệ FILE backup lúc xuất, không mã hóa secret tại chỗ trong DB đang chạy.
  Ai đọc được file DB vẫn lấy được secret (giới hạn từ Phase C, còn tồn tại).
- Rate limit in-memory, reset khi restart (giới hạn từ Phase C).
- Docker build chưa test (Muse VM không có Docker); Dockerfile/compose
  đã rà soát, image tag 0.6.0. Deploy docker220: CHƯA làm, cần phê duyệt riêng.
- Mobile keyboard/cursor chỉ kiểm chứng bằng Playwright emulation, chưa
  test trên thiết bị thật.
- Bundle main chunk ~2.6MB (gzip ~800KB) do Mermaid (cảnh báo Vite đã có
  từ trước).
- Test scripts tạm (`/tmp/hn-phase-d-test/*.mjs`) KHÔNG commit.
- Server test A/B (cổng 3005/3006) và DB tạm `/tmp/hn-phase-d-*` cần dọn
  sau khi báo cáo xong; server test cổng 3000 của Robert không bị chạm.

## 6. Lệnh chạy lại test (tham khảo)

```bash
npm run typecheck && npm run build
# API + CLI restore (server A 3005, server B 3006, DB /tmp/hn-phase-d-a|b)
node /tmp/hn-phase-d-test/api.mjs
node /tmp/hn-phase-d-test/cli-restore.mjs
# UI (Playwright, dùng node_modules ở /tmp/hn-browser-test)
node /tmp/hn-phase-d-test/ui.mjs
# Hồi quy
DATA_DIR=/tmp/hn-c-test PORT=3101 node dist-server/src/index.js &
BASE=http://127.0.0.1:3101 node scripts/test-phase-c.mjs
```

## 7. Screenshot

- `/tmp/hn-phase-d-test/desktop-light-1440.png` — panel Backup & Restore, light
- `/tmp/hn-phase-d-test/desktop-dark-1440.png` — panel Backup & Restore, dark
- `/tmp/hn-phase-d-test/mobile-390.png` — panel trên mobile 390px
