# Báo cáo kiểm thử: dọn thùng rác (2026-12-24)

Máy phát triển, SQLite tạm với dữ liệu giả, Joplin Server giả lập.

- Typecheck, build, `cargo fmt --check`, 20 test Rust: đạt.
- Backend Rust: features, ownership, browser, speed, smoke, hardening, device-sync, joplin, interop Rust ↔ Node, phase-c, backup-portability, totp-encryption: đạt.
- Backend Node: features, ownership, browser, speed, smoke, hardening: đạt.
- live-preview, pwa-offline, draft-durability, ux1, ux2, ux3, ux4a, ux7, ux8, v090: đạt.

Trường hợp mới: ghi chú khôi phục hoặc vào thùng rác sau khi xác nhận không bị xóa; tệp đính kèm bị xóa theo; không xóa được ghi chú của tài khoản khác; đồng bộ Joplin sau khi xóa vĩnh viễn (đã gửi, chưa gửi vào thùng rác, và bị sửa bên Joplin).

## Chưa kiểm tra
Joplin Server thật và điện thoại thật.
