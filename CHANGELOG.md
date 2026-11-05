# CHANGELOG — HomeNotes AI

## [0.4.0] — 2026-11-05 — UI Redesign (local, chưa push, chưa deploy)
### Changed
- Viết lại toàn bộ giao diện từ App.tsx nguyên khối thành App Shell +
  components (`Sidebar`, `NoteList`, `EditorPane`, `MarkdownToolbar`,
  `CommandPalette`, `LoginView`, `SecurityPanel`, `Toast`,
  `ConfirmDialog`…); backend, schema và API giữ nguyên, mọi nút đang hoạt
  động vẫn hoạt động.
- Design system Tailwind v4 tự viết (không thêm shadcn): tokens Light
  bg #FAFAFC / sidebar #F5F6F9 / surface #FFFFFF / text #18181B/#71717A
  / border #E4E4E7; Dark bg #101114 / sidebar #17181C / surface #1D1F24
  / text #F4F4F5/#A1A1AA / border #2B2D33; accent Indigo/Violet tiết chế;
  icon Lucide thống nhất, không emoji; theme Light/Dark/System.
- Sidebar 252px thu gọn được (drawer + overlay trên mobile), cây
  notebook có menu đổi tên/xóa bằng modal xác nhận; Note List 320px với
  sort client-side (updated/created/title), skeleton, empty state, quick
  actions pin/favorite/trash; nhóm Coming Soon gọn (AI/Homelab Phase E,
  Backup & Restore Phase D — disabled, ghi rõ phase).
- Editor: header breadcrumb + tiêu đề lớn + trạng thái auto-save tinh tế
  (đang lưu/đã lưu/lưu lỗi + thử lại, vẫn hỗ trợ Ctrl+S), Focus Mode (Esc
  thoát), toolbar markdown thật sự chèn vào CodeMirror, footer word/char
  count + đính kèm + lịch sử version + backlinks; preview typography đẹp
  (heading, table cuộn ngang, code block + nút Copy, quote border accent).
- Mobile thật: header 1 hàng 56px, drawer, list full màn hình, editor chỉ
  1 pane tại 1 thời điểm (split trên mobile tự thành Soạn thảo/Xem trước);
  không tràn ngang ở 360–1920 (đã kiểm chứng bằng Playwright).
- Command Palette kiểu Linear/Raycast (Ctrl+K): search FTS5 thật, tạo
  note, điều hướng filter/notebook, chuyển theme, mở Security.
- Trạng thái: toast thay `alert()`, modal thay `confirm()` (xóa vĩnh viễn,
  xóa notebook, tắt 2FA, đăng xuất tất cả); Backup & Restore hiển thị
  trạng thái thật của Phase D + link Export có sẵn.
- Sửa lỗi phát hiện khi test: nhãn segmented tiếng Anh, thiếu class
  `hn-preview` khiến CSS preview không áp dụng, trùng segmented trên
  mobile + split, nút "Danh sách" gãy dòng.
### Chưa làm (không tuyên bố xong)
- Phase D, Phase E vẫn chưa triển khai; sort vẫn client-side; Docker
  build chưa test (Muse VM không có Docker); chưa merge, chưa push, chưa
  deploy docker220 (cần phê duyệt riêng).

## [0.3.0] — 2026-11-05 — Phase C (local, chưa push, chưa deploy)
### Added
- Argon2id cho mật khẩu mới và đổi mật khẩu (m=19456, t=2, p=1); user cũ
  dùng scrypt (Phase B) khi đăng nhập đúng sẽ tự rehash sang Argon2id;
  scrypt không còn được ghi mới và sẽ bị gỡ khi không còn row scrypt.
- TOTP 2FA (otpauth, RFC 6238, tương thích Google/Microsoft Authenticator,
  2FAS): QR code + secret nhập tay, secret chờ kích hoạt không dùng để
  đăng nhập, chỉ kích hoạt sau khi nhập đúng mã hiện tại.
- Login 2 bước: mật khẩu đúng mà chưa có 2FA thì chưa có session; challenge
  dùng 1 lần, hết hạn 5 phút; chống replay bằng step đã dùng gần nhất;
  rate limit riêng cho bước 2FA (5 sai / 5 phút -> 429).
- Recovery codes: 10 mã dùng 1 lần, chỉ hiển thị 1 lần (UI copy/tải txt),
  chỉ lưu hash SHA-256 có salt riêng; tạo lại sau khi xác thực lại.
- Tắt/tạo lại 2FA và đổi mật khẩu cần xác thực lại (mật khẩu + mã TOTP hoặc
  recovery code); tắt 2FA thu hồi mọi session; đổi mật khẩu đăng xuất các
  phiên khác.
- Chính sách bắt buộc 2FA cho admin (tài khoản đầu tiên), mặc định TẮT; khi
  bật, tài khoản chưa có 2FA phải hoàn thành setup 2FA bằng challenge trước
  khi có session đầy đủ.
- UI Security Settings: trạng thái 2FA, bật/tắt, recovery codes, đổi mật
  khẩu, danh sách phiên + đăng xuất tất cả, công tắc chính sách (admin).
- Migration 002 (`user_version=2`): cột totp, bảng recovery_codes,
  totp_challenges, settings; giữ nguyên dữ liệu Phase B (đã test migrate
  từ DB Phase B thật).
- Test Phase C (`scripts/test-phase-c.mjs` + `scripts/run-phase-c-tests.sh`)
  và `docs/TEST-REPORT-phase-c.md`; hồi quy smoke Phase B vẫn pass.
- Dockerfile: bổ sung build tools Alpine cho module native argon2.
### Chưa làm (không tuyên bố xong)
- Phase D: Google Drive backup mã hóa + CLI restore + schedule/retention.
- Phase E: AI Assistant + Homelab monitoring.
- Docker build chưa test được trên Muse VM (không có Docker); UI trình duyệt
  thật chưa click thử. Deploy lên docker220: chưa thực hiện, cần phê duyệt
  riêng của Robert.
### Lưu ý
- TOTP secret lưu trong file SQLite: bảo vệ file DB bằng quyền hệ thống và
  backup mã hóa (Phase D); chưa có mã hóa secret tại chỗ trong Phase C.
- Git: commit LOCAL trên branch feature/phase-c-2fa; chưa push.

## [0.2.0] — 2026-11-05 — Phase A + Phase B (local, chưa push, chưa deploy)
### Added
- Phase A: README, AGENTS, ARCHITECTURE, SECURITY, docs/deployment,
  docs/backup-restore; schema SQLite migration 001 + FTS5; API design.
- Phase B MVP: setup admin lần đầu, login/logout/logout-all, session cookie
  HttpOnly + CSRF, rate limit login; notebooks nhiều cấp; notes CRUD,
  pin/favorite, tags + lọc, trash + restore + xóa vĩnh viễn; editor CodeMirror 6,
  preview + split view, Markdown GFM, code highlight, KaTeX, Mermaid;
  search FTS5; backlinks [[...]]; version history + restore; upload attachment;
  import/export Markdown, JSON, ZIP; auto-save (debounce) + cảnh báo rời trang
  khi chưa lưu; dark/light/system theme; responsive (sidebar thu gọn mobile).
- Dockerfile multi-stage, docker-compose.yml, .env.example, healthcheck,
  non-root user, volumes SQLite + attachments.
- Smoke test `scripts/smoke.mjs` và `docs/TEST-REPORT-phase-b.md`.
### Chưa làm (không tuyên bố xong)
- Phase C: Argon2id + TOTP 2FA + recovery codes.
- Phase D: Google Drive backup mã hóa + CLI restore + schedule/retention.
- Phase E: AI Assistant + Homelab monitoring.
- Deploy lên docker220: chưa thực hiện, cần phê duyệt riêng của Robert.
### Lưu ý
- Mật khẩu Phase B dùng scrypt (tạm); Phase C chuyển Argon2id.
- Git: commit LOCAL trên branch feature/phase-a-b; chưa push (gh chưa login).
