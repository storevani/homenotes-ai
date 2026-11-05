# AGENTS.md — HomeNotes AI (hướng dẫn cho agent làm việc trong repo này)

- Làm việc bằng năng lực của Muse. KHÔNG dùng Codex CLI, OpenCode, 9router,
  API AI trả phí để lập trình. KHÔNG tích hợp Gitea.
- KHÔNG chạm production: không SSH deploy, không sửa docker220/codex222,
  không `docker system prune`, không xóa volumes, không sửa cron/service hiện có.
- KHÔNG push lên GitHub khi chưa có xác thực; commit LOCAL trên branch riêng,
  kiểm tra secrets trước commit, không force-push, không xóa branch/lịch sử.
- KHÔNG commit `.env`, mật khẩu, private key, OAuth token, TOTP secret,
  SQLite chứa dữ liệu cá nhân, backup thật.
- Dữ liệu thật chỉ lưu vào SQLite (`DATA_DIR`), không dùng localStorage làm
  nguồn thật. Mọi nút UI phải có chức năng thật, hoặc disabled + ghi rõ phase
  chưa triển khai — không nút chết giả vờ.
- TypeScript strict, validation đầu vào, transaction khi cập nhật nhiều bảng,
  sanitize Markdown (DOMPurify), kiểm tra upload (MIME/kích thước/traversal).
- Sau mỗi thay đổi lớn: chạy `npm run typecheck`, `npm run build`, smoke test
  (`scripts/smoke.mjs` khi server đang chạy), ghi kết quả vào docs/TEST-REPORT*.
- Nếu phiên bị gián đoạn: tiếp tục từ CHANGELOG.md và git log, không viết lại
  toàn bộ. Không tuyên bố tính năng xong khi chưa có bằng chứng test.
