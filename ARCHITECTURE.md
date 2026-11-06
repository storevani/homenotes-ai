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
- AI (Phase E, v0.7.0 — xem docs/ai-homelab.md): `GET/POST /api/ai/config`
  (admin-only), `POST /api/ai/test` (admin-only), `POST /api/ai/run` (6 action,
  rate limit 20 lần/10 phút/user), `POST /api/ai/chat` (RAG FTS5 + SSE khi
  `stream:true`), `GET/POST /api/ai/chats`, `GET/DELETE /api/ai/chats/:id`.
- Homelab (Phase E, v0.7.0 — admin-only): `GET/POST /api/homelab/servers`,
  `PUT/DELETE /api/homelab/servers/:id`,
  `POST /api/homelab/servers/:id/collect`, `GET /api/homelab/overview`,
  incidents CRUD (`/api/homelab/incidents`), checklists + items CRUD
  (`/api/homelab/checklists`, `/api/homelab/checklists/:id/items`).

## Schema (migration 005, `PRAGMA user_version=5` — Phase E)
Nhánh `feature/phase-e-ai-homelab` tạo từ `feature/phase-d-backup` (v0.6.0)
nên chứa cả migration 004 (Phase D: bảng `backups` + settings backup).
- AI chat (lưu DB theo user, để xem lại): `ai_chats(id, user_id FK, title,
  mode, note_ids, created_at, updated_at)`, `ai_messages(id, chat_id FK,
  role, content, sources, created_at)` — `sources` là JSON `[{id, title}]`.
- Homelab: `hl_servers(id, name, role, host, port, ssh_user, identity_file,
  proxy_command, services, notes, created_at, updated_at)` — `services` là
  chuỗi tên service phân tách dấu phẩy; `hl_incidents(id, server_id FK NULL,
  title, description, status, created_at, resolved_at)`; `hl_checklists(id,
  server_id FK NULL, title, created_at, updated_at)`,
  `hl_checklist_items(id, checklist_id FK, title, done, created_at)`;
  `hl_status(server_id PK FK, ok, uptime, load_avg, mem_total_mb,
  mem_used_mb, disk_used_pct, docker, services, error, collected_at)` —
  cache kết quả thu thập gần nhất, kèm timestamp (UI hiển thị tuổi số liệu).
- Backup `.hnbak` gồm thêm các bảng Phase E; verify bỏ qua counts Phase E
  thiếu trong backup cũ (tương thích ngược với backup v0.6.0 trở xuống).

## AI (Phase E)
- Adapter `AIProvider` (`server/src/ai.ts`): `chat(messages, options)` +
  `chatStream()` (async generator). `OllamaProvider` gọi `/api/chat` (NDJSON
  stream), mặc định `http://127.0.0.1:11434`, model cấu hình được, không
  hardcode. `OpenAICompatibleProvider` gọi `/chat/completions` (SSE stream).
  `FakeProvider` chỉ dùng cho test (trả lời canned theo marker
  `[ACTION:...]`). **9router KHÔNG triển khai** (chưa được phép riêng) —
  cấu hình provider `9router` bị từ chối 400. `checkOllama`/`checkOpenAI`
  kiểm tra kết nối qua `/api/tags` / `/models`.
- RAG: `ragSearch` dùng FTS5 ngữ nghĩa OR, top 5 theo rank, context dạng
  `[SOURCES]…[/SOURCES]` kèm tiêu đề note; response chat luôn trả `sources`.
  `/api/notes?q=` giữ ngữ nghĩa AND. Prompts/responses KHÔNG ghi log server.
- Quy tắc không auto-send: AI chỉ chạy khi user bấm nút cho từng thao tác;
  UI hiển thị hộp consent (nội dung nào → provider nào, số ký tự) trước khi
  gửi; provider remote hiện cảnh báo; kết quả không tự ghi đè note (nút
  Chèn/Sao chép/Bỏ qua). Xem SECURITY.md.

## Homelab (Phase E)
- Collector SSH chỉ đọc (`server/src/homelab.ts`): `execFile ssh` với
  BatchMode, StrictHostKeyChecking=yes, `UserKnownHostsFile` từ env
  `HOMENOTES_SSH_KNOWN_HOSTS` hoặc `~/.ssh/known_hosts`, ConnectTimeout 10s,
  timeout 20s. Script kết hợp `uptime` + `free -m` + `df -h /` + `docker ps`
  (luôn exit 0) và `systemctl is-active` cho từng service trong `services`
  (fallback tên container Docker). Không sudo, không mount Docker socket,
  không đặt private key vào container; identity file và ProxyCommand lấy từ
  cấu hình từng server trong DB.
- KHÔNG BAO GIỜ fake số liệu: chưa cấu hình hoặc collector lỗi → UI hiển thị
  "Chưa thu thập"/"Không lấy được số liệu" + lý do ngắn gọn (lỗi SSH được
  sanitize, không lộ dòng lệnh/đường dẫn). `hl_status` cache kết quả cuối,
  UI hiển thị tuổi số liệu ("Vừa xong", "5 phút trước"…).
- Proxmox/K3s: chưa có collector riêng trong phase này. Traefik/CrowdSec:
  chỉ theo dõi qua `systemctl is-active` trên proxy210 khi có transport SSH
  tới đó (chưa cấu hình trong phase này).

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

## Chưa làm (Phase F trở đi)
- Phase D: đã xong (v0.6.0). Phase E: đã xong (v0.7.0) — xem CHANGELOG.
  9router chưa triển khai (chưa được phép riêng); Proxmox/K3s chưa có
  collector riêng; Traefik/CrowdSec chỉ qua `systemctl is-active` trên
  proxy210 khi có transport SSH tới đó (chưa cấu hình).
- Phase F (chưa bắt đầu): deploy docker220 (cần phê duyệt riêng), Traefik
  routing, hardening TOTP secret at-rest, rate limit bền vững trong SQLite.

## Hardening schema 007

- `notes.revision` hỗ trợ optimistic concurrency; client autosave gửi `expected_revision`.
- Index mới bao phủ session token/expiry, TOTP challenge, note list, note tags, versions, attachments và backlinks.
- OAuth Drive state lưu ngắn hạn trong memory; restart làm flow đang mở hết hạn an toàn.
- Homelab `proxy_command` được giữ để tương thích schema nhưng mang ý nghĩa ProxyJump đã validation, không còn thực thi shell tùy ý.
