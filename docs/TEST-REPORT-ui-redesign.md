# TEST-REPORT — UI Redesign 0.4.0 (branch feature/ui-redesign, commit LOCAL)

Ngày test: 2026-11-05. Server test riêng cổng 3001, DB tạm
`/tmp/hn-ui-test-data` (đã xóa sau test); server test cổng 3000 và DB
`~/workspace/homenotes-ai/data` không dùng cho test UI. Trình duyệt:
Playwright headless Chromium (đã cài sẵn, không cài lại). Script test ở
`/tmp/hn-ui-test/` (core.mjs, twofa.mjs, shot.mjs — không commit vào repo).

## Typecheck & build

- `npm run typecheck`: PASS (server + client, strict).
- `npm run build`: PASS (server tsc + Vite client; cảnh báo chunk Mermaid
  >500kB vẫn còn như trước, không phải lỗi mới).
- Smoke API (`scripts/smoke.mjs`, BASE=http://127.0.0.1:3001, DB trống):
  SMOKE PASS — health, setup admin, login sai 401, login đúng, tạo
  notebook/note, FTS5 search, export .md, trash/restore.

## Playwright core (32/32 PASS)

Login, tạo notebook, tạo note, toolbar Bold chèn `**in đậm**` thật vào
CodeMirror, pill "Đã lưu" sau auto-save, preview heading, split 2 pane,
upload attachment thật (chip tên file), danh sách version history, tìm +
mở note qua Command Palette (FTS5 thật), đổi theme Tối/Sáng qua palette,
đổi tên notebook bằng modal, xóa notebook bằng dialog xác nhận, header
mobile đúng 56px, drawer mobile mở/đóng, mobile editor chỉ 1 pane
(Soạn thảo HOẶC Xem trước), không tràn ngang ở cả list view và editor
view tại 360, 390, 430, 768, 1024, 1440, 1920 (scrollWidth == viewport
từng breakpoint).

## Playwright 2FA (6/6 PASS)

Login trước 2FA, mở Security → bắt đầu bật 2FA → QR + secret hiện,
nhập mã TOTP tự sinh từ secret → recovery codes hiện, logout → login
mật khẩu → UI challenge 2FA → nhập TOTP → vào app, mở Security → tắt
2FA (mật khẩu + TOTP) → dialog xác nhận → đăng xuất về màn hình login.
Lưu ý khi test: mã TOTP cùng time-step 30s không dùng lại được do chống
replay của backend — bước tắt 2FA phải chờ sang step mới, test đã xử lý.

## Lỗi thật phát hiện và đã sửa trong đợt này

1. Segmented desktop dùng nhãn tiếng Anh (Editor/Preview/Split) — đã đổi
   sang Soạn thảo/Xem trước/Chia đôi.
2. MarkdownPreview thiếu class `hn-preview` nên CSS typography preview
   (heading, table, code, quote) không được áp dụng — đã thêm class.
3. Mobile + view split hiện trùng 2 segmented (chính + mobile) — đã sửa:
   mobile + split chỉ hiện segmented mobile.
4. Nút "Danh sách" trên mobile gãy dòng — đã thêm whitespace-nowrap.
5. Hint footer "Ctrl+S…" bị toast che ở màn hẹp — đã ẩn dưới xl.

## Screenshot (đã chụp, /tmp — main agent chuyển cho user sau)

- `/tmp/hn-ui-test/desktop-light-1440.png` — shell 3 cột light.
- `/tmp/hn-ui-test/desktop-dark-1440.png` — shell 3 cột dark.
- `/tmp/hn-ui-test/desktop-2fa-setup.png` — setup 2FA + recovery codes.
- `/tmp/hn-ui-test/desktop-2fa-challenge.png` — màn hình challenge 2FA.
- `/tmp/hn-ui-test/mobile-light-390.png` — editor mobile light, 1 pane.
- `/tmp/hn-ui-test/mobile-dark-390.png` — list mobile dark.

## Chưa test / chưa làm

- Docker build (Muse VM không có Docker).
- Merge, push, deploy docker220: chưa thực hiện, cần phê duyệt riêng.
- Test DB tạm đã xóa; server 3001 vẫn chạy sau test (DB tạm, sẽ xóa khi
  dọn dẹp) — server 3000 không bị thay đổi dữ liệu (xem ghi chú trong
  báo cáo bàn giao về lần restart ngoài ý muốn).
