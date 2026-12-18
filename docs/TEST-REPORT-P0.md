# P0 — kiểm thử local 18/12/2026

Node, SQLite tạm, tài khoản thử. Không kết nối production.

- PASS: `npm run typecheck`, `npm run build`, `npm run test:smoke`, `npm run test:features` (84 kiểm tra), `npm run test:hardening`.
- PASS: `npm audit` (0 cảnh báo), `git diff --check`. Build còn cảnh báo kích thước bundle.
- PASS: `npm run test:pwa-offline`, `npm run test:draft-durability`.
- PASS: `HOMENOTES_TEST_BACKEND=node node scripts/test-device-sync-browser.mjs` trên Chromium. Kiểm tra nhiều trang, bản sao mã hóa, mất mạng, tải lại, tạo mới, gửi trùng, sai tài khoản, lỗi dung lượng, dừng hẳn server, tìm và xuất dữ liệu.
- PASS: `npm run test:backup-portability` với FakeDriveProvider. Từ chối dữ liệu tải về sai, phục hồi .hnbak qua CLI vào DB khác, xác nhận 2FA, nội dung và thẻ.
- PASS: `HOMENOTES_TEST_WEBKIT=1 npm run test:browser` trên desktop và thiết bị giả lập iPhone SE, iPad Mini, iPhone 13, iPad Pro. Bộ này kiểm tra bố cục, không kiểm tra kho mã hóa trên thiết bị Apple thật.

PASS: mã hóa cache, nháp và hàng đợi; từ chối nháp bị tráo khóa lưu trữ. JSON xuất ra vẫn là văn bản rõ.

Chưa xác nhận: Docker image, Rust, Google Drive thật, lịch sao lưu production, khôi phục dữ liệu thật và trình duyệt iOS thật. Trước khi nâng cấp phải gửi hết nháp cũ, lưu .hnbak ngoài máy chủ và giữ passphrase riêng.
