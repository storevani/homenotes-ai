# CHANGELOG — HomeNotes AI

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
