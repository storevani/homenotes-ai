# TEST REPORT — HomeNotes AI v0.5.0 (UI/UX Polish, Bug Fix & Security Hardening)

Ngày: 2026-11-05. Branch: `feature/v0.5-polish` (từ `feature/ui-redesign`).
Phạm vi: P0 bảo mật 2FA, P1 lỗi attachment + quyền truy cập, P2 desktop,
P3 mobile editor, P4 markdown editor, P5 login/2FA UI, P6 test toàn diện.
Không merge vào branch mặc định, không deploy docker220.

## 0. Môi trường test

- Muse VM: Node v24.22.1, npm 10.9.4, Git 2.43.0. Không có Docker.
- Server test riêng cổng 3002, `DATA_DIR=/tmp/hn-v05-test-data` (xóa sau mỗi
  lần chạy), tài khoản test mới tạo qua API. Server cổng 3000 với DB thật
  của Robert KHÔNG bị chạm (kiểm tra cuối: vẫn trả `version 0.4.0`).
- Playwright 1.55.0 tái sử dụng từ `/tmp/hn-browser-test/node_modules`.
  Test tạm nằm trong `/tmp/hn-v05-test/` (KHÔNG commit vào repo):
  `api-security.mjs`, `ui.mjs`, `debug*.mjs`, `check-note.mjs`,
  `migrate-seed.mjs`, `migrate-verify.mjs`, `export.zip`, `server3002.log`,
  `ui-final.log`, screenshot `*.png`.
- Dự án KHÔNG có lint: không có script lint và không có eslint được cấu
  hình — chỉ chạy typecheck + build, không bịa kết quả lint.

## 1. P0 — Bảo mật 2FA: code review + test thật

### 1.1 Recovery codes — tái tạo có vô hiệu hóa mã cũ không?
Kết quả code review (`server/src/totp.ts`, `server/src/index.ts`):
- `createRecoveryCodes` DELETE toàn bộ mã cũ trước (`DELETE FROM
  recovery_codes WHERE user_id=?`) rồi mới INSERT 10 mã mới; các caller
  bọc trong transaction (setup/verify và regenerate).
- Mã chỉ lưu dạng hash SHA-256 có salt (`sha256:salt:hash`), không plaintext.
- Mã mới chỉ hiển thị một lần (trả về trong response tạo/tái tạo duy nhất);
  tải file .txt qua Blob, copy qua clipboard, không ghi mã vào log/console;
  mã bị xóa khỏi state UI khi đóng Security panel + nút "Đã lưu xong".

Test tự động chứng minh (`api-security.mjs`, 36 checks — xem 1.4):
tạo mã → dùng 1 mã cũ đăng nhập được → tái tạo → mã cũ đó (và 1 mã cũ
khác) đăng nhập KHÔNG được nữa → mã mới dùng được. **Không phát hiện mã
cũ còn dùng được sau tái tạo** — không có lỗi bảo mật ở đây.

### 1.2 Rate limit, replay, session
- Login bước 1 và bước 2 TOTP: 5 lần sai / 5 phút; bước 2: lần sai thứ 6
  trả 429 (test thật). Challenge TOTP 5 phút, single-use, hủy sau 5 lần
  sai; không cấp session trước bước 2; TOTP replay: cùng mã trong cùng
  step 30 giây bị từ chối ở lần đăng nhập thứ hai (test thật).
- Tắt 2FA thu hồi session cũ (session cũ sau đó 401 — test thật); đổi mật
  khẩu yêu cầu mật khẩu hiện tại đúng; đăng xuất tất cả thu hồi session.
- Thông báo đăng nhập giống nhau cho sai username và sai password
  (`invalid credentials`) — không tiết lộ tài khoản tồn tại (test thật).

### 1.3 Bug UI 2FA đã sửa
- Toast "Đã tạo tài khoản admin" đọng lại màn hình 2FA: nguyên nhân là
  toast toàn cục không bị clear khi đổi auth step (dễ gặp khi setup →
  login trong 3.5 giây). Sửa: `toastMsg` clear timer cũ; effect clear
  toast khi `loginStep` đổi. Test UI xác nhận không còn toast cũ ở màn
  hình 2FA.
- Sau khi bắt buộc setup 2FA trong lúc login, user bị set ngay nên
  LoginView unmount trước khi kịp thấy recovery codes. Sửa: `verifySetup`
  tự mở Security panel để mã hiển thị được.
- Login/2FA form: loading state (disable nút + "Đang xác minh…", chống
  double-submit), autocomplete username/current-password/new-password/
  one-time-code, `inputMode="numeric"` cho ô TOTP, paste mã 6 số tự điền,
  tự focus ô mã khi vào bước 2FA (sửa bug React tái sử dụng DOM node
  input khiến `autoFocus` không chạy lại khi đổi step — kiểm chứng bằng
  `document.activeElement`).

## 2. P1 — Lỗi markdown attachment + quyền truy cập

### 2.1 Nguyên nhân và sửa chữa
- Nguyên nhân: `EditorPane.tsx` chèn upload luôn bằng cú pháp
  `![tên](/api/attachments/<id>/download)` bất kể MIME, nên file .txt
  render thành `<img>` lỗi. Sửa: ảnh → Markdown image; file khác → link
  thường. `MarkdownPreview` thay link non-image bằng attachment card
  (icon theo loại file, tên, loại + kích thước, nút Tải xuống); ảnh legacy
  bị hỏng cũng được thay bằng card. Không render `<img>` cho non-image.
- Bug phát hiện khi xem screenshot: card đính kèm bị lồng nhau sau khi
  đổi theme — effect xử lý HTML chạy lại khi đổi theme mà React không
  render lại innerHTML, nên nó thay cả link "Tải xuống" trong card cũ
  thành card mới. Sửa: selector loại trừ `.hn-attach-dl`. Đã thêm test
  hồi quy: sau khi đổi theme, chỉ còn đúng 1 `.hn-attach-card`.
- Note-list preview: `plainPreview` viết lại — strip code block, image/
  link syntax (giữ text của link), wiki link, URL trần, đường dẫn `/api/`,
  dòng phân cách bảng (`---`).

### 2.2 Lỗ hổng quyền truy cập (phát hiện khi review)
- Notes/notebooks trước đây KHÔNG có `user_id`: tài khoản nào cũng đọc/
  tải được note và attachment của tài khoản khác.
- Sửa (migration 003 — schema change duy nhất trong v0.5): thêm `user_id`
  cho notes/notebooks, backfill về user đầu tiên (admin), thêm index,
  `user_version` → 3. Mọi endpoint notes/notebooks/tags/versions/backlinks/
  attachments/import/export đều scope theo người gọi (`noteOf` /
  `notebookOf` / `attachmentOf`); foreign row trả 404 (không lộ sự tồn
  tại); tạo note trong notebook của người khác trả 400.
- Kiểm chứng migration thật: build v0.4 (commit 8b1a208) chạy trên DB mới
  (cổng 3003), seed user + note + attachment, dừng đúng PID, rồi chạy
  server v0.5 trên cùng DATA_DIR: `user_version` = 3, note legacy
  backfilled `user_id=1`, login/note/attachment/download đều hoạt động.
  Worktree tạm đã xóa sau kiểm chứng.
- Export ZIP nay kèm attachment của từng note dưới
  `attachments/<noteId>-<tên file>` (test thật: ZIP chứa
  `1-Alice_Note.md`, `attachments/1-attach.txt`, `attachments/1-dot.png`).

## 3. P2–P5 — Desktop, mobile, editor, login UI

- Desktop: bỏ logo trùng ở header (chỉ sidebar giữ logo); bỏ nút search
  thừa ở sidebar (header search + Ctrl+K còn lại); tăng tương phản chữ
  Dark Mode (`--hn-muted` #A1A1AA → #B3B3BA, `--hn-faint` #71717A →
  #86868F); sidebar và note list resize bằng kéo thả (sidebar 200–360px,
  note list 240–480px, lưu localStorage) và thu gọn được (nút collapse +
  rail mở lại). Sửa bug resize chỉ cộng một bước do stale closure (nay
  dùng functional `setState`).
- Mobile: viewport `viewport-fit=cover, interactive-widget=resizes-content`;
  toolbar cuộn ngang một hàng, scrollbar ẩn; editor `scrollIntoView` dòng
  đang nhập khi focus và sau khi chèn từ toolbar; header luôn 1 hàng 56px
  ở 360px; không tràn ngang 360/390/430/768/1024 (kiểm chứng Playwright).
- Offline: pill "Ngoại tuyến — chưa đồng bộ" khi mất mạng (navigator.onLine
  + sự kiện online/offline), tự retry lần lưu đang chờ khi có mạng lại.
- Editor: sửa bug hỏng nội dung khi gõ nhanh (effect thay toàn bộ doc khi
  React value stale — quan sát được `- [] - [x] Việc xong`); nay chỉ thay
  doc khi thay đổi từ bên ngoài (đổi note, restore version, toggle
  checklist), giữ nguyên con trỏ; con trỏ bắt đầu ở cuối tài liệu khi mở
  note; auto-save có sequence guard (`saveSeq` — chỉ lần lưu mới nhất cập
  nhật UI); draft backup localStorage (`hn-draft-<noteId>`, debounce 500ms,
  xóa sau khi lưu thành công) + banner "Khôi phục nháp / Bỏ qua" khi có
  nháp mới hơn server — server luôn là source of truth, không áp dụng ngầm.
- Checklist trong preview tương tác được (click đổi `- []` ↔ `- [x]` trong
  source). Command Palette sửa race focus (focus đồng bộ thay vì
  `setTimeout(..., 30)` — trước đây gõ nhanh có thể vào khoảng trống và
  Enter tạo note mới thay vì mở note tìm được).
- Modal max-height `92dvh`; Security panel inputs có autocomplete.
- Lưu ý: CodeMirror tự tiếp tục list khi Enter (như Obsidian) là hành vi
  đúng, không phải bug; test gõ list theo cách người dùng gõ thật.

## 4. Kết quả test (đều chạy thật, không bịa số)

### 4.1 Typecheck + build
- `npm run typecheck` (server + client, strict): **PASS**.
- `npm run build`: **PASS** (~22–25s; chỉ cảnh báo chunk Mermaid đã có
  từ trước: main chunk ~2.6MB, gzip ~800KB).
- Lint: dự án chưa có lint — không chạy, không tuyên bố kết quả lint.

### 4.2 API security test — PASS (36 checks)
`node /tmp/hn-v05-test/api-security.mjs`, server cổng 3002, DB tạm mới.
Chạy lại lần 2 sau các sửa cuối vẫn **API-SECURITY PASS**.
Bao gồm: setup/login; 401 giống nhau cho sai username vs sai password;
2FA setup trả 10 mã; recovery code đăng nhập 1 lần rồi bị từ chối khi
dùng lại; TOTP đăng nhập được, cùng TOTP bị từ chối ở lần đăng nhập thứ
hai (replay); tái tạo trả 10 mã mới, 2 mã cũ khác nhau bị từ chối sau tái
tạo, mã mới đăng nhập được; challenge dùng 1 lần rồi bị từ chối khi dùng
lại; 5 mã 2FA sai bị từ chối, lần thứ 6 trả 429; cross-user: user B nhận
404 cho note của A, 404 cho download txt và png của A, danh sách note
trống, 400 khi tạo note trong notebook của A, 404 khi trash note của A;
export ZIP chứa đủ note + attachments; tắt 2FA thu hồi session (session
cũ 401); đổi mật khẩu từ chối mật khẩu hiện tại sai. Kiểm tra DB:
`user_version=3`, notes có `user_id`, recovery rows của Alice = 0 sau khi
tắt 2FA.

### 4.3 Bộ test Phase C hiện có — PASS cả 4 phase
`scripts/test-phase-c.mjs` chạy trên server v0.5 (cổng 3101, DB tạm mới):
phase a, phase rate, phase enforce, phase mig — đều
**PHASE-C TESTS PASS**. Phase mig ban đầu FAIL vì test cũ kỳ vọng
`user_version=2`; đã cập nhật test theo migration 003 (`user_version=3`)
và thêm assert backfill `user_id` cho note legacy, sau đó PASS (note
Phase B giữ nguyên, scrypt legacy đăng nhập được và rehash sang Argon2id,
FTS search hoạt động trên DB đã migrate).

### 4.4 Smoke test — PASS
`BASE=http://127.0.0.1:3004 node scripts/smoke.mjs` (DB tạm mới, build
cuối): health 200, setup admin, sai mật khẩu 401, login, tạo notebook,
tạo note, FTS5 search, export .md, trash note, note trong trash —
**SMOKE PASS**.

### 4.5 Playwright UI test — PASS (52 checks, 0 fail)
`node /tmp/hn-v05-test/ui.mjs` (log cuối: `/tmp/hn-v05-test/ui-final.log`),
server cổng 3002, DB tạm mới, lần chạy cuối sau mọi sửa chữa:
**UI-TESTS PASS — 52 ok, 0 FAIL**.
Bao gồm: setup/login qua UI; header 56px một hàng; không logo trùng;
không tràn ngang ở 1440; auto-save pill "Đã lưu"; toolbar Bold bọc
selection; preview H1 / 2 checkbox task / table / code block / nút Copy;
checklist toggle đổi source thành `[x]`; txt attachment dạng link (không
phải image syntax) với attachment card (tên, "20 B", nút Tải xuống,
không `<img>` lỗi); png render thành `<img>`; preview danh sách không
còn đường dẫn `/api/`; favorite toggle qua nút sao ở editor header cập
nhật ngay (kiểm chứng qua API `is_favorite`); palette search mở đúng
note; đổi theme dark/light qua palette; card đính kèm không lồng nhau sau
khi đổi theme (hồi quy); sidebar resize kéo 252 → 312px + lưu
localStorage; note list thu gọn/mở lại; offline pill + retry lưu thành
công khi có mạng lại; banner khôi phục draft sau reload + khôi phục đưa
text chưa đồng bộ trở lại editor; note 30KB sửa + auto-save trong ~1.7s
không lag; 2FA setup hiển thị secret + 10 recovery codes + nút dismiss
xóa grid mã; không còn toast "admin created" cũ ở màn hình 2FA;
`autocomplete="one-time-code"`; paste TOTP tự điền; focus tự động vào ô
mã 2FA; đăng nhập challenge 2FA thành công; mobile: header 56px một hàng,
không tràn ngang 360/390/430/768/1024, drawer mở/đóng, toolbar Bold chèn
`** **` giữ đúng vị trí con trỏ (gõ `X` ngay sau đó thay đúng từ đã bôi
đen thành `**X**`), toolbar một hàng cuộn được (49px), dark theme mobile,
chuyển Soạn thảo/Xem trước không mất nội dung.
Giới hạn: kiểm tra bàn phím/cursor trên mobile chỉ trong giới hạn
Playwright mobile emulation (không có thiết bị thật / bàn phím thật).

## 5. Screenshot trước/sau

Trước (v0.4, `/tmp/hn-ui-test/`): desktop-light/dark-1440,
mobile-light/dark-390, desktop-2fa-setup/challenge.
Sau (v0.5, `/tmp/hn-v05-test/` — chụp mới trong lần chạy UI cuối):
- `desktop-light-1440.png` — 3 cột, 1 logo, card attach.txt đơn, sao yêu thích vàng, preview danh sách sạch `---`.
- `desktop-dark-1440.png`
- `mobile-light-390.png`, `mobile-dark-390.png`
- `2fa-challenge.png`
- `attachment-card.png` — card attach.txt (Văn bản · 20 B, nút Tải xuống), không `<img>` lỗi.
Đã xem trực quan các ảnh sau: desktop-light và mobile-light đúng như mô tả.

## 6. Docker

Đã rà soát Dockerfile + docker-compose.yml (multi-stage, argon2 build
tools đã có từ Phase C); image tag cập nhật 0.2.0 → 0.5.0.
**Dockerfile sẵn sàng cho build mới nhưng CHƯA build và CHƯA thay thế
bản đang chạy** (Muse VM không có Docker) — cần build/deploy riêng trên
docker220 khi Robert phê duyệt.

## 7. Chưa làm / giới hạn đã biết

- Phase D (backup Google Drive mã hóa + CLI restore) và Phase E (AI +
  Homelab): chưa triển khai.
- Sort vẫn client-side.
- Docker build chưa test (Muse VM không có Docker); chưa deploy docker220.
- TOTP secret lưu chưa mã hóa trong SQLite (file DB phải được bảo vệ).
- Rate limit in-memory, reset khi restart.
- Login rate-limit key gồm username nên có thể bị khóa có chủ đích (đánh đổi theo thiết kế).
- Không có second-user creation path nên toggle enforce-2FA cho non-admin chưa được test trực tiếp (chỉ test qua admin policy flow).
- Bundle main chunk ~2.6MB (gzip ~800KB) do Mermaid (cảnh báo Vite đã có từ trước).
- Mobile keyboard/cursor chỉ kiểm chứng trong giới hạn Playwright emulation.

## 8. Files thay đổi (branch `feature/v0.5-polish`)

Backend (commit `7808543`): `server/src/db.ts`, `server/src/index.ts`.
Client + version + test (commit `e1e3f3c`): `client/src/App.tsx`,
`client/src/components/Editor.tsx`, `EditorPane.tsx`,
`MarkdownPreview.tsx`, `MarkdownToolbar.tsx`, `LoginView.tsx`,
`SecurityPanel.tsx`, `Sidebar.tsx`, `NoteList.tsx`, `CommandPalette.tsx`,
`client/src/components/ui.tsx`, `client/src/lib/types.ts`,
`client/src/index.css`, `client/index.html` (viewport meta),
`package.json` (0.5.0), `docker-compose.yml` (image tag 0.5.0),
`scripts/test-phase-c.mjs` (kỳ vọng migration 003).
Docs (commit này): `CHANGELOG.md`, `docs/TEST-REPORT-v0.5.md`.
