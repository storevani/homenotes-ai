# TEST REPORT — Phase B (MVP) — 2026-11-05

Môi trường: Muse VM, Node v24.22.1, npm 10.9.4. Test chạy local, dữ liệu test
chỉ nằm trong thư mục tạm `/tmp/hn-test-data` (đã xóa sau test); không có dữ
liệu test nào commit vào repo. Mật khẩu test không ghi trong báo cáo này.

## 1. Typecheck — PASS
Lệnh: `npm run typecheck`
- Lần 1 lỗi: server có biến thừa, client thiếu import `api`. Đã sửa.
- Lần cuối: không lỗi (server strict + client strict đều pass).

## 2. Build — PASS
Lệnh: `npm run build`
- Server TypeScript build pass (`dist-server/src/`).
- Client Vite build pass (~21s, `dist-client/` + `index.html`).
- Lưu ý: bundle chính ~2.6MB (chưa gzip) do Mermaid; cảnh báo chunk >500kB
  của Vite. Chấp nhận ở Phase B, Phase sau có thể code-split Mermaid.
- Đã sửa `package.json` start script và Dockerfile CMD cho khớp đường dẫn thật
  `dist-server/src/index.js`.

## 3. Chạy server local + smoke test — PASS
Lệnh: `DATA_DIR=/tmp/hn-test-data PORT=3000 HOST=127.0.0.1 node dist-server/src/index.js`
- Log: `listening host 127.0.0.1 port 3000`.
- `GET /api/health` → `{"ok":true,"version":"0.2.0","db":"sqlite"}`.
- `GET /` → trả về `index.html` của frontend đã build.

Lệnh: `BASE=http://127.0.0.1:3000 node scripts/smoke.mjs` — kết quả:
- ok: health 200
- setup-status: `{ needsSetup: true }` (DB trống)
- ok: setup admin
- ok: wrong password rejected 401
- ok: login ok
- ok: create notebook
- ok: create note
- ok: FTS5 search finds note (từ khóa `homelab`)
- ok: export .md
- ok: trash note
- ok: note in trash
- `SMOKE PASS`

## 4. Kiểm thử bổ sung (script tạm, đã xóa) — PASS
- ok: login extra
- ok: mutation without CSRF rejected 403
- ok: create note for attachment
- ok: upload txt attachment (allowlist, 10MB)
- ok: attachment listed + download 200
- ok: update note
- ok: version snapshot keeps v1
- ok: import .md (title lấy từ tên file)
- ok: export zip 200, export json 200
- `EXTRA PASS`
- Đối chiếu SQLite cuối test: 3 notes, 1 notebook, 1 attachment, 1 version.

## 5. Chưa kiểm thử / giới hạn (không tuyên bố xong)
- Docker build + `docker compose config`: **chưa chạy được** vì Muse VM không
  có Docker (`docker: command not found`). Dockerfile/compose chỉ được review
  bằng mắt; phải test build trên máy có Docker (codex222/docker220 khi được
  phê duyệt) trước khi coi Phase F xong.
- UI bằng trình duyệt thật (click, CodeMirror, Mermaid render, KaTeX,
  responsive mobile): chưa chạy browser test trong phiên này; logic API và
  build frontend đã pass, nhưng cần kiểm thử thủ công trên trình duyệt trước
  khi dùng hàng ngày.
- Rate limit login tới ngưỡng 429: logic đã viết (5 sai/5 phút) nhưng chưa có
  test tự động riêng trong phiên này.
- Phase C (Argon2id + TOTP 2FA) và Phase D (Google Drive backup mã hóa +
  CLI restore): **chưa triển khai, chưa test** — xem CHANGELOG.
- 2FA sau restore, backup/restore disaster recovery: chưa test vì chưa có
  tính năng.

## 6. Kết luận
Phase B MVP đạt tiêu chí "dùng được thật" ở mức API + build: tạo tài khoản,
đăng nhập, notebook/note, search FTS5, attachment, version, import/export đều
đã chạy thật trên SQLite. Giới hạn trên được ghi rõ, không tuyên bố hoàn thành
cho các mục chưa test.
