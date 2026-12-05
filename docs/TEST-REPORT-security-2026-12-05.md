# Kiểm thử bản vá bảo mật 1–3 — 2026-12-05

Phạm vi: hạn phiên và chỉ mục session; Google Drive OAuth `state`; kiểm tra quyền trước upload và dọn file khi DB lỗi. Chỉ dùng SQLite và server loopback tạm, không chạm production.

| Kiểm tra | Kết quả |
|---|---|
| `npm run typecheck` | PASS |
| `npm run build` | PASS; Vite cảnh báo chunk >500 kB, ngoài phạm vi bản vá |
| `node scripts/test-security-fixes.mjs` | PASS: phiên hợp lệ/hết hạn, chỉ mục; OAuth state thiếu/sai/hết hạn/dùng lại; upload ID không tồn tại/ghi chú người khác, upload hợp lệ, dọn file khi DB lỗi; `scripts/smoke.mjs` trên server và dữ liệu tạm |
| Google OAuth thực | Chưa thử: không gửi mã OAuth hoặc token tới dịch vụ ngoài |
| Production | Không triển khai theo `AGENTS.md` |

Lưu ý: migration 007 tạo chỉ mục và bảng state ngắn hạn, `CURRENT_SCHEMA_VERSION` cập nhật thành 7 để backup mới không bị từ chối khi restore. Script test dùng `DATA_DIR` tạm và xóa sau khi hoàn tất. Không có dữ liệu người dùng thật.
