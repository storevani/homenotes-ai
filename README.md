# HomeNotes AI — Full-stack Web Notes + AI

Ứng dụng ghi chú Markdown tự host, lấy cảm hứng từ Joplin / Obsidian / Notion.
Monolith đơn giản, ít tài nguyên: React + TypeScript + Vite + Tailwind (frontend),
Express + TypeScript + SQLite (node:sqlite) + FTS5 (backend), Docker Compose.

## Trạng thái — v0.8.6 hardening — 2026-11-09
- ✅ Phase A: kiến trúc, schema, API, docs nền tảng.
- ✅ Phase B: login, notebooks nhiều cấp, notes CRUD, pin/favorite, tags + lọc,
  trash + restore, editor CodeMirror 6 + live preview + split view, search FTS5,
  backlinks [[...]] cơ bản, version history, upload attachment, import/export
  Markdown, import cây thư mục Joplin thành notebook nhiều cấp, auto-save,
  dark/light/system theme, responsive.
- ✅ Phase C: mật khẩu Argon2id (user scrypt cũ tự rehash khi đăng nhập),
  TOTP 2FA (QR + secret nhập tay, kích hoạt sau khi xác minh mã), login 2
  bước bằng challenge dùng 1 lần, chống replay và rate limit bước 2FA,
  10 recovery codes dùng 1 lần (chỉ lưu hash), tắt/tạo lại 2FA cần xác thực
  lại, đổi mật khẩu, chính sách bắt buộc 2FA (mặc định tắt), secret TOTP mã hóa
  AES-256-GCM bằng server key ngoài SQLite.
  Xem `docs/TEST-REPORT-phase-c.md`.
- ✅ Phase D: backup mã hóa, restore CLI/UI, lịch backup và Google Drive adapter.
- ✅ Phase E: AI Assistant và RAG theo user.
- ✅ Hardening: OAuth `state`, optimistic note revisions, upload magic-byte checks,
  ownership/IDOR tests, DB indexes, Docker log rotation và lazy-loaded panels.

## Chạy nhanh (dev, trên Muse VM / máy dev)
```bash
npm install
npm run build        # build server + client
DATA_DIR=./data PORT=3000 node dist-server/src/index.js
# Mở http://127.0.0.1:3000 — lần đầu chưa có user: tạo admin qua màn hình Setup.
# Sau đó đăng nhập, tạo notebook/note, thử search, upload, export.
```
Dev frontend riêng: `npm run dev:server` (tsx) + Vite dev server port 5173 (proxy /api).

## Phân trang danh sách ghi chú

Ở cuối danh sách, bấm **Tải thêm ghi chú** để xem trang kế tiếp. Bộ lọc
thẻ áp dụng trên toàn bộ kết quả trước khi phân trang. Thứ tự hiển thị
được áp dụng cho các trang đã tải; bản lưu ngoại tuyến của danh sách
chỉ giữ trang đầu.

`GET /api/notes` vẫn trả về mảng JSON. Mỗi trang tối đa 200 ghi chú,
hoặc 100 nếu có truy vấn tìm kiếm `q`. Có thể yêu cầu ít hơn bằng `limit`.
Nếu có header `X-Next-Cursor`, truyền giá trị này trong tham số `cursor`
của lần gọi tiếp theo và giữ nguyên các bộ lọc. Không có header này nghĩa
là đã hết kết quả. Sau khi sửa dữ liệu, tải lại từ trang đầu để cập nhật.

## Import thư mục Joplin

Trong sidebar chọn **Công cụ → Import thư mục Joplin**, sau đó chọn thư mục export
Markdown của Joplin. HomeNotes tạo một notebook gốc mới và giữ nguyên cây thư mục
con; mỗi file `.md` trở thành một ghi chú trong notebook tương ứng. Giới hạn mỗi
lần: 1.000 file, 5MB/file, khoảng 95MB tổng. Thư mục `_resources` và file đính kèm
chưa được nhập trong bước này.

## Chạy bằng Docker
```bash
cp .env.example .env
docker compose up -d --build
# Mặc định chỉ bind 127.0.0.1:3000; Traefik khác host xem docs/deployment.md
```

## Cấu trúc
- `server/src/` — Express API, `node:sqlite`, migrations trong `db.ts`.
- `client/src/` — React app: `App.tsx` (shell/orchestrator) +
  `components/` (Sidebar, NoteList, EditorPane, MarkdownToolbar,
  CommandPalette, LoginView, SecurityPanel, Editor CodeMirror 6),
  `lib/markdown.ts` (marked + DOMPurify + highlight.js + KaTeX + Mermaid).
  Phím tắt: Ctrl+K Command Palette, Ctrl+S lưu, Esc thoát Focus Mode.
  Chi tiết giao diện xem `docs/UI-REDESIGN.md`.
- `docs/` — deployment, backup-restore, test report.
- Dữ liệu thật lưu ở `DATA_DIR` (mặc định `./data`): `homenotes.db` + `attachments/`.
  Thư mục `data/` và `.env` KHÔNG commit (xem `.gitignore`).

## Bảo mật nhanh
- Session cookie HttpOnly, SameSite=Lax, Secure khi production HTTPS.
- CSRF token double-check cho mọi mutation.
- Rate limit login: 5 lần sai / 5 phút / IP+username; bước 2FA cũng có rate
  limit riêng 5 lần sai / 5 phút / IP+user, chống replay mã trong cùng step.
- Không đăng ký công khai: chỉ setup admin khi chưa có user nào.
- Upload: allowlist MIME, tối đa 10MB, tên file sanitize, chống path traversal.
- Markdown render qua DOMPurify, cấm script/iframe/form — chống XSS.
- Chi tiết: xem `SECURITY.md`. Không commit secret, xem `docs/backup-restore.md`
  về việc secrets phải cấu hình lại sau restore.
