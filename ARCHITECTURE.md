# ARCHITECTURE.md — HomeNotes AI

## Tổng quan
Monolith 1 container: Express phục vụ API `/api/*` và static frontend đã build
(`dist-client`). Không tách frontend/backend thành 2 service ở Phase B để giảm
tài nguyên và độ phức tạp vận hành. Nâng cấp sau: tách AI worker / backup worker
thành tiến trình riêng nếu cần, giữ nguyên API.

## Công nghệ
- Frontend: React 19 + TypeScript + Vite 7 + Tailwind CSS v4, CodeMirror 6
  (lang-markdown), marked + DOMPurify + highlight.js + KaTeX + Mermaid.
- Backend: Node.js 24 + TypeScript + Express 4, `node:sqlite` (DatabaseSync),
  FTS5, multer (upload), archiver (export ZIP), argon2 (Argon2id), otpauth
  (TOTP RFC 6238), qrcode (QR setup).
- DB: SQLite WAL, `PRAGMA foreign_keys=ON`, file duy nhất + thư mục attachments.
- Deploy: Dockerfile multi-stage (cả 2 stage đều cần build tools Alpine cho
  module native argon2), non-root user `app`, healthcheck `/api/health`,
  volume `/app/data`, Traefik (Phase F, chưa deploy).

## Schema (migration 001, `PRAGMA user_version=1`)
- `users(id, username UNIQUE, email, password_hash, created_at)`
- `sessions(id, user_id FK, token_hash, csrf_token, expires_at, created_at, user_agent)`
  — chỉ lưu hash của session token, không lưu token thô.
- `notebooks(id, title, parent_id FK NULL, created_at, updated_at)` — nhiều cấp
  qua parent_id; xóa notebook -> notes về NULL, notebook con về root.
- `notes(id, notebook_id FK NULL, title, content, is_pinned, is_favorite,
  deleted_at NULL, created_at, updated_at)` — trash = soft-delete bằng deleted_at.
- `tags(id, name UNIQUE)`, `note_tags(note_id, tag_id)` PK kép.
- `note_versions(id, note_id FK, title, content, created_at)` — snapshot bản cũ
  mỗi lần title/content thay đổi qua PUT.
- `attachments(id, note_id FK, stored_name, original_name, mime, size, created_at)`
  — file thật trong `DATA_DIR/attachments/`, tên lưu trữ là timestamp+random+basename
  đã sanitize; download qua API có auth, kiểm tra path nằm trong ATTACH_DIR.
- `backlinks(source_note_id, target_note_id)` — suy ra từ `[[Tên ghi chú]]`
  trong content, đối chiếu title chính xác, làm mới khi note được lưu.
- `notes_fts` — FTS5 virtual table `content='notes'`, triggers insert/delete/update.
  Query search: tách từ, bọc mỗi từ trong dấu ngoặc kép, dùng MATCH.

## Schema (migration 002, `PRAGMA user_version=2` — Phase C)
- `users` thêm: `totp_secret` (secret đã kích hoạt), `totp_pending_secret`
  (secret chờ kích hoạt, không dùng để đăng nhập), `totp_enabled`,
  `totp_last_step` (step đã dùng gần nhất, chống replay). `password_hash`
  giờ là `$argon2id$...`; row scrypt cũ được rehash khi đăng nhập đúng.
- `recovery_codes(id, user_id FK, code_hash, used, created_at)` — chỉ lưu
  hash SHA-256 có salt riêng, mã dùng 1 lần.
- `totp_challenges(id, user_id FK, challenge_hash, purpose, attempts, used,
  expires_at, created_at)` — chỉ lưu hash của challenge token; challenge
  dùng 1 lần, hết hạn 5 phút, khóa sau 5 lần sai.
- `settings(key PK, value)` — hiện chỉ có `require_2fa` (`0` mặc định).

## API (REST, JSON, cookie session + header X-CSRF-Token cho mutation)
- Public: `GET /api/health`, `GET /api/setup-status`, `POST /api/setup`
  (chỉ khi chưa có user), `POST /api/login` (rate limit 5 sai/5 phút),
  `POST /api/login/2fa` (rate limit riêng cho bước 2FA).
- Auth: `GET /api/me`, `POST /api/logout`, `POST /api/logout-all`,
  `GET /api/sessions`.
- 2FA (Phase C): `GET /api/2fa/status`, `POST /api/2fa/setup/start`,
  `POST /api/2fa/setup/verify`, `POST /api/2fa/disable`,
  `POST /api/2fa/recovery/regenerate`, `POST /api/change-password`,
  `GET/POST /api/admin/require-2fa` (chỉ tài khoản đầu tiên = admin).

## Luồng 2FA (Phase C)
1. Setup (đã đăng nhập): start -> secret chờ kích hoạt + QR data URL, UI
   hiển thị secret 1 lần; verify mã hiện tại đúng -> secret được promote,
   bật 2FA, sinh 10 recovery codes (chỉ trả 1 lần), các session khác bị
   thu hồi. Secret chờ kích hoạt không bao giờ dùng để đăng nhập.
2. Login: mật khẩu đúng + đã bật 2FA -> chỉ trả challenge (không session,
   không cookie); bước 2 nhận mã TOTP (cửa sổ ±1 step, step phải lớn hơn
   step đã dùng) hoặc recovery code chưa dùng -> cấp session + CSRF.
3. Bắt buộc 2FA (admin bật): tài khoản chưa có 2FA sau khi nhập đúng mật
   khẩu sẽ nhận challenge `enforce` thay vì session; setup start/verify
   chấp nhận header `X-Setup-Challenge` thay cho session, và verify thành
   công sẽ cấp session đầy đủ.
4. Tắt/tạo lại 2FA, đổi mật khẩu: đều cần xác thực lại (mật khẩu + mã
   TOTP/recovery). Tắt 2FA xóa secret + recovery codes và thu hồi mọi
   session (kể cả session hiện tại).
- Notebooks: `GET/POST /api/notebooks`, `PUT/DELETE /api/notebooks/:id`.
- Notes: `GET /api/notes?q=&tag=&notebook_id=&filter=favorites|pinned|trash`,
  `POST /api/notes`, `GET/PUT /api/notes/:id`, `POST /api/notes/:id/trash|restore`,
  `DELETE /api/notes/:id` (chỉ khi đã ở trash; đồng thời xóa file đính kèm),
  `GET /api/notes/:id/versions`, `POST /api/notes/:id/versions/:vid/restore`,
  `GET /api/notes/:id/backlinks`.
- Attachments: `POST /api/notes/:id/attachments` (multipart, allowlist, 10MB),
  `GET /api/notes/:id/attachments`, `GET /api/attachments/:id/download`,
  `DELETE /api/attachments/:id`.
- Import/Export: `POST /api/import` (.md/.txt -> note mới),
  `GET /api/notes/:id/export` (.md), `GET /api/export/all` (JSON),
  `GET /api/export/zip` (ZIP các file .md).

## Bảo mật (Phase C — xem SECURITY.md cho giới hạn)
- Mật khẩu: Argon2id (m=19456, t=2, p=1); row scrypt cũ rehash khi đăng nhập
  đúng, scrypt không còn được ghi mới.
- TOTP: otpauth RFC 6238, cửa sổ ±1 step, chống replay bằng last step,
  challenge 1 lần/5 phút, recovery codes chỉ lưu hash.
- Session: token ngẫu nhiên 32 byte, lưu SHA-256 hash, hết hạn 7 ngày,
  cookie HttpOnly + SameSite=Lax (+Secure khi production).
- CSRF: token ngẫu nhiên theo session, frontend lấy từ `/api/me`, gửi header
  (luồng setup 2FA khi đã đăng nhập cũng cần CSRF; luồng ép setup dùng
  challenge token làm bearer thay cho CSRF).
- Rate limit login và bước 2FA trong bộ nhớ (không bền vững qua restart —
  chấp nhận ở Phase C).
- Upload/Markdown: allowlist MIME, giới hạn 10MB, sanitize tên file, DOMPurify.

## Chưa làm (Phase D/E)
- Phase D: backup engine (SQLite backup API / snapshot nhất quán), manifest +
  checksum, mã hóa age/AES-256-GCM, Google Drive OAuth (quyền tối thiểu),
  lịch + retention, CLI restore, rollback khi restore lỗi.
- Phase E: AI provider adapter (Ollama / OpenAI-compatible / 9router khi được
  phép), RAG trên FTS5, Homelab inventory read-only (không mount Docker socket
  root, không đưa SSH root key vào container).
