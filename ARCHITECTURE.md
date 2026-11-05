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
  FTS5, multer (upload), archiver (export ZIP).
- DB: SQLite WAL, `PRAGMA foreign_keys=ON`, file duy nhất + thư mục attachments.
- Deploy: Dockerfile multi-stage, non-root user `app`, healthcheck `/api/health`,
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

## API (REST, JSON, cookie session + header X-CSRF-Token cho mutation)
- Public: `GET /api/health`, `GET /api/setup-status`, `POST /api/setup`
  (chỉ khi chưa có user), `POST /api/login` (rate limit 5 sai/5 phút).
- Auth: `GET /api/me`, `POST /api/logout`, `POST /api/logout-all`,
  `GET /api/sessions`.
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

## Bảo mật (Phase B — xem SECURITY.md cho giới hạn)
- Mật khẩu: scrypt (Node crypto) + salt ngẫu nhiên, định dạng `scrypt:salt:hash`.
  **Tạm cho Phase B; Phase C chuyển Argon2id + TOTP.**
- Session: token ngẫu nhiên 32 byte, lưu SHA-256 hash, hết hạn 7 ngày,
  cookie HttpOnly + SameSite=Lax (+Secure khi production).
- CSRF: token ngẫu nhiên theo session, frontend lấy từ `/api/me`, gửi header.
- Rate limit login trong bộ nhớ (không bền vững qua restart — chấp nhận ở Phase B).
- Upload/Markdown: allowlist MIME, giới hạn 10MB, sanitize tên file, DOMPurify.

## Chưa làm (Phase C/D/E)
- Phase C: Argon2id, TOTP 2FA + recovery codes (hash), chính sách bắt buộc 2FA.
- Phase D: backup engine (SQLite backup API / snapshot nhất quán), manifest +
  checksum, mã hóa age/AES-256-GCM, Google Drive OAuth (quyền tối thiểu),
  lịch + retention, CLI restore, rollback khi restore lỗi.
- Phase E: AI provider adapter (Ollama / OpenAI-compatible / 9router khi được
  phép), RAG trên FTS5, Homelab inventory read-only (không mount Docker socket
  root, không đưa SSH root key vào container).
